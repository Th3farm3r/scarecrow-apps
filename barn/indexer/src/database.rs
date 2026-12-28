//! The Barn's database: SQLite in WAL mode, with the indexer as its only
//! writer. The tables are in `schema.sql`.
//!
//! Every change goes through a [`Writer`], which is one database
//! transaction. Whoever reads sees all of it or nothing, so a reader never
//! meets half of a reorganization.
//!
//! SQLite's integers have 63 bits and a sign. A number that does not fit is
//! an error, and nothing is written.

use std::fmt;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction as SqlTransaction, params};
use sc_primitives::Network;
use sc_primitives::constants::{MAX_UNCLE_DEPTH, PAYOUT_WINDOW_SHARES};

use crate::node::{Block, Payouts, Share, Tip};
use crate::warnings::{Cause, Field, Measure, Rule, Thresholds, Warning, Work, judge};

/// The version of `schema.sql`. A database of another version is refused and
/// can be rebuilt: nothing is converted.
pub const SCHEMA_VERSION: i64 = 3;

const SCHEMA: &str = include_str!("schema.sql");

/// Why the database could not be used.
#[derive(Debug)]
pub enum DatabaseError {
    /// The database was made by another version of the indexer.
    OtherVersion(i64),
    /// A sum of difficulties passes 128 bits, or a stored one is no number.
    Difficulty,
    /// SQLite failed.
    Sqlite(rusqlite::Error),
}

impl fmt::Display for DatabaseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DatabaseError::OtherVersion(version) => write!(
                f,
                "the database has version {version} of the tables, and this indexer writes \
                 version {SCHEMA_VERSION}: start it once with --rebuild"
            ),
            DatabaseError::Difficulty => write!(f, "the difficulties of the shares do not add up"),
            DatabaseError::Sqlite(error) => write!(f, "the database failed: {error}"),
        }
    }
}

impl std::error::Error for DatabaseError {}

impl From<rusqlite::Error> for DatabaseError {
    fn from(error: rusqlite::Error) -> DatabaseError {
        DatabaseError::Sqlite(error)
    }
}

/// The database, open for writing.
pub struct Database {
    connection: Connection,
    thresholds: Thresholds,
}

impl Database {
    /// Opens the database, or makes an empty one. If its warnings were judged
    /// by other thresholds, they are judged anew.
    pub fn open(path: &Path, thresholds: Thresholds) -> Result<Database, DatabaseError> {
        let mut database = Database::connect(path, thresholds)?;
        match database.version()? {
            SCHEMA_VERSION => {}
            0 => database.clear()?,
            other => return Err(DatabaseError::OtherVersion(other)),
        }
        let writer = database.write()?;
        writer.judge_by_current_thresholds()?;
        writer.commit()?;
        Ok(database)
    }

    /// Opens the database and empties it, whatever version it has. The
    /// record of deep reorganizations stays, because no node can give it
    /// again.
    pub fn open_empty(path: &Path, thresholds: Thresholds) -> Result<Database, DatabaseError> {
        let mut database = Database::connect(path, thresholds)?;
        database.clear()?;
        Ok(database)
    }

    fn connect(path: &Path, thresholds: Thresholds) -> Result<Database, DatabaseError> {
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        // A power cut can undo the last changes, and cannot harm the file.
        // The indexer then fetches them again.
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        Ok(Database {
            connection,
            thresholds,
        })
    }

    fn version(&self) -> Result<i64, DatabaseError> {
        Ok(self
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))?)
    }

    /// Drops everything and makes the tables anew, in one transaction, so
    /// that the web site can stay connected.
    fn clear(&mut self) -> Result<(), DatabaseError> {
        let keep = if self.version()? == SCHEMA_VERSION {
            "reorganizations"
        } else {
            ""
        };
        let transaction = self.connection.transaction()?;
        let old: Vec<(String, String)> = transaction
            .prepare(
                "SELECT type, name FROM sqlite_schema
                 WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
                     AND name <> ?1",
            )?
            .query_map([keep], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        for (kind, name) in old {
            transaction.execute_batch(&format!("DROP {kind} \"{name}\""))?;
        }
        transaction.execute_batch(SCHEMA)?;
        let treasury = sc_crypto::encode_address(Network::Testnet, &sc_crypto::treasury_address());
        transaction.execute("INSERT INTO treasury (address) VALUES (?1)", [treasury])?;
        transaction.execute(
            "INSERT INTO thresholds (json) VALUES (?1)",
            [json(&self.thresholds)],
        )?;
        transaction.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        transaction.commit()?;
        Ok(())
    }

    /// The last block, or nothing while the database is empty.
    pub fn best_block(&self) -> Result<Option<Tip>, DatabaseError> {
        best_block(&self.connection)
    }

    /// The last share of the best share chain.
    pub fn best_share(&self) -> Result<Option<Tip>, DatabaseError> {
        tip(
            &self.connection,
            "SELECT chain_height, id FROM shares WHERE uncle_index IS NULL
             ORDER BY chain_height DESC LIMIT 1",
        )
    }

    /// The ID of the block at this height.
    pub fn block_id(&self, height: u64) -> Result<Option<String>, DatabaseError> {
        Ok(self
            .connection
            .query_row("SELECT id FROM blocks WHERE height = ?1", [height], |row| {
                row.get(0)
            })
            .optional()?)
    }

    /// Begins a change. It is undone if the writer is dropped before
    /// [`Writer::commit`].
    pub fn write(&mut self) -> Result<Writer<'_>, DatabaseError> {
        Ok(Writer {
            transaction: self.connection.transaction()?,
            thresholds: &self.thresholds,
        })
    }
}

fn json(thresholds: &Thresholds) -> String {
    serde_json::to_string(thresholds).expect("numbers have a JSON form")
}

fn tip(connection: &Connection, query: &str) -> Result<Option<Tip>, DatabaseError> {
    Ok(connection
        .query_row(query, [], |row| {
            Ok(Tip {
                height: row.get(0)?,
                id: row.get(1)?,
            })
        })
        .optional()?)
}

fn best_block(connection: &Connection) -> Result<Option<Tip>, DatabaseError> {
    tip(
        connection,
        "SELECT height, id FROM blocks ORDER BY height DESC LIMIT 1",
    )
}

/// One change of the database: a single transaction.
pub struct Writer<'a> {
    transaction: SqlTransaction<'a>,
    thresholds: &'a Thresholds,
}

impl Writer<'_> {
    /// Measures after the shares that were added, and makes the change
    /// visible, all at once.
    pub fn commit(self) -> Result<(), DatabaseError> {
        self.measure_new_shares()?;
        Ok(self.transaction.commit()?)
    }

    /// The last block, counting what this change has done so far.
    pub fn best_block(&self) -> Result<Option<Tip>, DatabaseError> {
        best_block(&self.transaction)
    }

    /// Removes every block above `height`, with all that came with it. The
    /// shares stay until [`Writer::remove_shares_above`] is called.
    pub fn remove_blocks_above(&self, height: u64) -> Result<(), DatabaseError> {
        for delete in [
            "DELETE FROM releases WHERE block_height > ?1",
            "DELETE FROM payouts WHERE block_height > ?1",
            "DELETE FROM transactions WHERE block_height > ?1",
            "DELETE FROM blocks WHERE height > ?1",
        ] {
            self.transaction.execute(delete, [height])?;
        }
        Ok(())
    }

    /// Removes the best-chain shares above this share height, and the uncles
    /// they include, with what was measured after them.
    pub fn remove_shares_above(&self, height: u64) -> Result<(), DatabaseError> {
        self.transaction
            .execute("DELETE FROM shares WHERE chain_height > ?1", [height])?;
        let measures = self
            .transaction
            .execute("DELETE FROM measures WHERE chain_height > ?1", [height])?;
        if measures > 0 {
            for rule in &self.thresholds.rules() {
                self.rewind_warnings(rule, height)?;
            }
        }
        Ok(())
    }

    /// The share height of this share, if it is on the best share chain as
    /// the database has it.
    pub fn chain_height_of(&self, share: &str) -> Result<Option<u64>, DatabaseError> {
        Ok(self
            .transaction
            .query_row(
                "SELECT chain_height FROM shares WHERE id = ?1 AND uncle_index IS NULL",
                [share],
                |row| row.get(0),
            )
            .optional()?)
    }

    /// Adds a share of the best share chain, and the uncles it includes, in
    /// the order it names them.
    pub fn add_share(&self, share: &Share, uncles: &[Share]) -> Result<(), DatabaseError> {
        self.insert_share(share, share.share_height, None)?;
        for (index, uncle) in (0..).zip(uncles) {
            self.insert_share(uncle, share.share_height, Some(index))?;
        }
        Ok(())
    }

    fn insert_share(
        &self,
        share: &Share,
        chain_height: u64,
        uncle_index: Option<i64>,
    ) -> Result<(), DatabaseError> {
        self.transaction
            .prepare_cached(
                "INSERT INTO shares (id, chain_height, uncle_index, share_height, prev_share,
                     miner, share_difficulty, timestamp, block_commitment, nonce, block_height,
                     prev_block, tx_root, state_root, block_difficulty)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            )?
            .execute(params![
                share.id,
                chain_height,
                uncle_index,
                share.share_height,
                share.prev_share,
                share.miner,
                share.share_difficulty,
                share.timestamp,
                share.block_commitment,
                share.nonce,
                share.candidate.height,
                share.candidate.prev_block,
                share.candidate.tx_root,
                share.candidate.state_root,
                share.candidate.block_difficulty,
            ])?;
        Ok(())
    }

    /// Adds the next block of the best chain: its transactions, what it pays,
    /// and what it unlocks.
    pub fn add_block(&self, block: &Block, payouts: &Payouts) -> Result<(), DatabaseError> {
        let height = block.height;
        if height == 0 {
            // What a rebuild kept may be from a network that was reset.
            self.transaction.execute(
                "DELETE FROM reorganizations WHERE genesis <> ?1",
                [&block.id],
            )?;
        }
        self.transaction
            .prepare_cached(
                "INSERT INTO blocks (height, id, timestamp, reward, fees, treasury,
                     burned, unlocks_at_height)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )?
            .execute(params![
                height,
                block.id,
                block.timestamp,
                payouts.reward.0,
                payouts.fees.0,
                payouts.treasury.0,
                payouts.burned.0,
                payouts.unlocks_at_height,
            ])?;
        let mut insert = self.transaction.prepare_cached(
            "INSERT INTO transactions (id, block_height, block_index, sender, recipient, amount,
                 fee, nonce, size, carries_key)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        )?;
        for (index, transaction) in (0i64..).zip(&block.transactions) {
            insert.execute(params![
                transaction.id,
                height,
                index,
                transaction.sender,
                transaction.recipient,
                transaction.amount.0,
                transaction.fee.0,
                transaction.nonce,
                transaction.size,
                transaction.carries_key,
            ])?;
        }
        let mut insert = self.transaction.prepare_cached(
            "INSERT INTO payouts (block_height, miner, amount) VALUES (?1, ?2, ?3)",
        )?;
        for payout in &payouts.miners {
            insert.execute(params![height, payout.address, payout.amount.0])?;
        }
        // The node names the height at which each block's payouts unlock, so
        // what this block releases follows from the payouts recorded before.
        self.transaction
            .prepare_cached(
                "INSERT INTO releases (block_height, address, amount)
                 SELECT ?1, payouts.miner, SUM(payouts.amount)
                     FROM blocks JOIN payouts ON payouts.block_height = blocks.height
                     WHERE blocks.unlocks_at_height = ?1
                     GROUP BY payouts.miner",
            )?
            .execute([height])?;
        Ok(())
    }
}

// ---- Hashrate warnings ----

impl Writer<'_> {
    /// Measures after every share that has no measure yet, and judges.
    fn measure_new_shares(&self) -> Result<(), DatabaseError> {
        let last: Option<(u64, u64)> = self
            .transaction
            .query_row(
                "SELECT chain_height, time FROM measures ORDER BY chain_height DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let next = last.map_or(0, |(height, _)| height + 1);
        if next >= self.next_share_height()? {
            return Ok(());
        }
        let from = match last {
            Some((height, time)) => self.first_share_needed(height, time)?,
            None => 0,
        };
        let mut field = Field::starting_at(from, self.measured_time(1)?);
        let mut judged = self.open_warnings()?;
        let mut insert = self.transaction.prepare_cached(
            "INSERT INTO measures (chain_height, time, miner, part, surge)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        self.each_share_from(from, |timestamp, share, uncles| {
            let measure = field
                .add(timestamp, share, uncles)
                .ok_or(DatabaseError::Difficulty)?;
            // The shares before are read again only to measure the new ones.
            if measure.chain_height < next {
                return Ok(());
            }
            insert.execute(params![
                measure.chain_height,
                measure.time,
                measure.miner,
                measure.part,
                measure.surge,
            ])?;
            self.judge(&mut judged, &measure)
        })?;
        self.save_open_warnings(&judged)
    }

    /// The time of the share at this height, if it was measured.
    fn measured_time(&self, height: u64) -> Result<Option<u64>, DatabaseError> {
        Ok(self
            .transaction
            .query_row(
                "SELECT time FROM measures WHERE chain_height = ?1",
                [height],
                |row| row.get(0),
            )
            .optional()?)
    }

    fn next_share_height(&self) -> Result<u64, DatabaseError> {
        Ok(self.transaction.query_row(
            "SELECT COALESCE(MAX(chain_height) + 1, 0) FROM shares",
            [],
            |row| row.get(0),
        )?)
    }

    /// The first share that a measure after the one at `last` depends on. It is
    /// the first one later than some time, so its own timestamp is the latest
    /// so far, or it is older than all that is measured by time. Either way
    /// the shares before it are not needed to tell the time.
    fn first_share_needed(&self, last: u64, time: u64) -> Result<u64, DatabaseError> {
        let by_time: u64 = self.transaction.query_row(
            "SELECT chain_height FROM measures WHERE time > ?1 ORDER BY chain_height LIMIT 1",
            [Field::looks_back_to(time)],
            |row| row.get(0),
        )?;
        Ok(by_time.min((last + 1).saturating_sub(PAYOUT_WINDOW_SHARES)))
    }

    /// Calls `with` for every best-chain share from this height on, with its
    /// timestamp, its work and that of its uncles.
    fn each_share_from(
        &self,
        from: u64,
        mut with: impl FnMut(u64, Work, Vec<Work>) -> Result<(), DatabaseError>,
    ) -> Result<(), DatabaseError> {
        let mut select = self.transaction.prepare_cached(
            "SELECT uncle_index IS NULL, timestamp, miner, share_difficulty,
                 chain_height - share_height <= ?2 AND EXISTS (
                     SELECT 1 FROM shares AS parent
                     WHERE parent.id = shares.prev_share AND parent.uncle_index IS NULL)
             FROM shares
             WHERE chain_height >= ?1 ORDER BY chain_height, uncle_index DESC",
        )?;
        let mut rows = select.query([from, MAX_UNCLE_DEPTH])?;
        // The uncles come before the share that includes them.
        let mut uncles = Vec::new();
        while let Some(row) = rows.next()? {
            let difficulty: String = row.get(3)?;
            let work = Work {
                miner: row.get(2)?,
                difficulty: difficulty.parse().map_err(|_| DatabaseError::Difficulty)?,
                is_beside: row.get(4)?,
            };
            if row.get(0)? {
                with(row.get(1)?, work, std::mem::take(&mut uncles))?;
            } else {
                uncles.push(work);
            }
        }
        Ok(())
    }

    /// Judges by every rule, and stores what clears.
    fn judge(
        &self,
        judged: &mut [(Rule, Option<Warning>)],
        measure: &Measure,
    ) -> Result<(), DatabaseError> {
        for (rule, open) in judged {
            if let Some(cleared) = judge(rule, self.thresholds.clear_after(), open, measure) {
                self.save_warning(rule, &cleared)?;
            }
        }
        Ok(())
    }

    /// Each rule with its warning that stands, if there is one.
    fn open_warnings(&self) -> Result<Vec<(Rule, Option<Warning>)>, DatabaseError> {
        let mut select = self.transaction.prepare_cached(
            "SELECT started_height, started_at, peak, peak_height, miner, false_since
             FROM warnings WHERE cause = ?1 AND level = ?2 AND ended_height IS NULL",
        )?;
        self.thresholds
            .rules()
            .into_iter()
            .map(|rule| {
                let open = select
                    .query_row(params![rule.cause.name(), rule.level], |row| {
                        Ok(Warning {
                            started_height: row.get(0)?,
                            started_at: row.get(1)?,
                            ended: None,
                            peak: row.get(2)?,
                            peak_height: row.get(3)?,
                            miner: row.get(4)?,
                            false_since: row.get(5)?,
                        })
                    })
                    .optional()?;
                Ok((rule, open))
            })
            .collect()
    }

    fn save_open_warnings(&self, judged: &[(Rule, Option<Warning>)]) -> Result<(), DatabaseError> {
        for (rule, open) in judged {
            if let Some(open) = open {
                self.save_warning(rule, open)?;
            }
        }
        Ok(())
    }

    fn save_warning(&self, rule: &Rule, warning: &Warning) -> Result<(), DatabaseError> {
        let (ended_height, ended_at) = warning.ended.unzip();
        self.transaction
            .prepare_cached(
                "INSERT OR REPLACE INTO warnings (cause, level, started_height, started_at,
                     ended_height, ended_at, peak, peak_height, miner, false_since)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )?
            .execute(params![
                rule.cause.name(),
                rule.level,
                warning.started_height,
                warning.started_at,
                ended_height,
                ended_at,
                warning.peak,
                warning.peak_height,
                warning.miner,
                warning.false_since,
            ])?;
        Ok(())
    }

    /// Brings one rule's warnings back to how they were after the share at
    /// `height`, the last one that still has a measure.
    fn rewind_warnings(&self, rule: &Rule, height: u64) -> Result<(), DatabaseError> {
        let cause = rule.cause.name();
        self.transaction.execute(
            "DELETE FROM warnings WHERE cause = ?1 AND level = ?2 AND started_height > ?3",
            params![cause, rule.level, height],
        )?;
        // At most one warning stood at that share.
        self.transaction.execute(
            "UPDATE warnings SET ended_height = NULL, ended_at = NULL
             WHERE cause = ?1 AND level = ?2 AND ended_height > ?3",
            params![cause, rule.level, height],
        )?;
        let miner = match rule.cause {
            Cause::Part => "miner",
            Cause::Surge => "NULL",
        };
        self.transaction.execute(
            &format!(
                "UPDATE warnings SET (peak, peak_height, miner) =
                     (SELECT {cause}, chain_height, {miner} FROM measures
                      WHERE chain_height BETWEEN started_height AND ?3
                      ORDER BY {cause} DESC, chain_height LIMIT 1)
                 WHERE cause = ?1 AND level = ?2 AND ended_height IS NULL AND peak_height > ?3"
            ),
            params![cause, rule.level, height],
        )?;
        // False since the share after the last one for which it was true.
        self.transaction.execute(
            &format!(
                "UPDATE warnings SET false_since =
                     (SELECT time FROM measures WHERE chain_height = 1 +
                         (SELECT chain_height FROM measures WHERE {cause} > ?3
                          ORDER BY chain_height DESC LIMIT 1))
                 WHERE cause = ?1 AND level = ?2 AND ended_height IS NULL"
            ),
            params![cause, rule.level, rule.above],
        )?;
        Ok(())
    }

    /// Judges every measure again if the thresholds are not the ones the
    /// warnings were judged by.
    fn judge_by_current_thresholds(&self) -> Result<(), DatabaseError> {
        let current = json(self.thresholds);
        let used: String =
            self.transaction
                .query_row("SELECT json FROM thresholds", [], |row| row.get(0))?;
        if used == current {
            return Ok(());
        }
        self.transaction
            .execute("UPDATE thresholds SET json = ?1", [current])?;
        self.transaction.execute("DELETE FROM warnings", [])?;
        let mut judged = self.open_warnings()?;
        let mut select = self.transaction.prepare(
            "SELECT chain_height, time, miner, part, surge FROM measures ORDER BY chain_height",
        )?;
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            let measure = Measure {
                chain_height: row.get(0)?,
                time: row.get(1)?,
                miner: row.get(2)?,
                part: row.get(3)?,
                surge: row.get(4)?,
            };
            self.judge(&mut judged, &measure)?;
        }
        self.save_open_warnings(&judged)
    }

    /// Records that the blocks from `lost` back to the one after `fork` were
    /// undone, if that is deeper than the threshold. Called once the new
    /// branch is in place.
    pub fn record_reorganization(&self, lost: &Tip, fork: &Tip) -> Result<(), DatabaseError> {
        let depth = lost.height - fork.height;
        if depth <= u64::from(self.thresholds.deep_reorganization_blocks) {
            return Ok(());
        }
        self.transaction.execute(
            "INSERT INTO reorganizations (genesis, time, depth, fork_height, lost_block, new_block)
             SELECT genesis.id, best.timestamp, ?1, ?2, ?3, best.id
                 FROM (SELECT id FROM blocks WHERE height = 0) AS genesis,
                      (SELECT id, timestamp FROM blocks ORDER BY height DESC LIMIT 1) AS best",
            params![depth, fork.height, lost.id],
        )?;
        Ok(())
    }
}
