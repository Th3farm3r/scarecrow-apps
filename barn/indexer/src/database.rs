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

use crate::node::{Block, Payouts, Share, Tip};

/// The version of `schema.sql`. A database of another version is refused and
/// can be rebuilt: nothing is converted.
pub const SCHEMA_VERSION: i64 = 1;

const SCHEMA: &str = include_str!("schema.sql");

/// Why the database could not be used.
#[derive(Debug)]
pub enum DatabaseError {
    /// The database was made by another version of the indexer.
    OtherVersion(i64),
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
}

impl Database {
    /// Opens the database, or makes an empty one.
    pub fn open(path: &Path) -> Result<Database, DatabaseError> {
        let mut database = Database::connect(path)?;
        match database.version()? {
            SCHEMA_VERSION => {}
            0 => database.clear()?,
            other => return Err(DatabaseError::OtherVersion(other)),
        }
        Ok(database)
    }

    /// Opens the database and empties it, whatever version it has.
    pub fn open_empty(path: &Path) -> Result<Database, DatabaseError> {
        let mut database = Database::connect(path)?;
        database.clear()?;
        Ok(database)
    }

    fn connect(path: &Path) -> Result<Database, DatabaseError> {
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        // A power cut can undo the last changes, and cannot harm the file.
        // The indexer then fetches them again.
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        Ok(Database { connection })
    }

    fn version(&self) -> Result<i64, DatabaseError> {
        Ok(self
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))?)
    }

    /// Drops everything and makes the tables anew, in one transaction, so
    /// that the web site can stay connected.
    fn clear(&mut self) -> Result<(), DatabaseError> {
        let transaction = self.connection.transaction()?;
        let old: Vec<(String, String)> = transaction
            .prepare(
                "SELECT type, name FROM sqlite_schema
                 WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'",
            )?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        for (kind, name) in old {
            transaction.execute_batch(&format!("DROP {kind} \"{name}\""))?;
        }
        transaction.execute_batch(SCHEMA)?;
        let treasury = sc_crypto::encode_address(Network::Testnet, &sc_crypto::treasury_address());
        transaction.execute("INSERT INTO treasury (address) VALUES (?1)", [treasury])?;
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
        })
    }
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
}

impl Writer<'_> {
    /// Makes the change visible, all at once.
    pub fn commit(self) -> Result<(), DatabaseError> {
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
    /// they include.
    pub fn remove_shares_above(&self, height: u64) -> Result<(), DatabaseError> {
        self.transaction
            .execute("DELETE FROM shares WHERE chain_height > ?1", [height])?;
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
        self.transaction
            .prepare_cached(
                "INSERT INTO blocks (height, id, timestamp, reward, fees, treasury,
                     unlocks_at_height)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?
            .execute(params![
                height,
                block.id,
                block.timestamp,
                payouts.reward.0,
                payouts.fees.0,
                payouts.treasury.0,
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
