//! The wallet's own records: its addresses, and what the best chain holds for
//! them. Nothing here is secret. Everything but the labels, the contacts, the
//! notes and the transfers that are not in a block yet comes from the chain, so
//! a lost file is filled again. The contacts and notes are kept across every
//! change of the other tables, and go into the backup file.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::Serialize;

use crate::node::{Block, NodeClient, NodeError};

/// Changes with every change of the tables.
const SCHEMA_VERSION: u32 = 1;
/// Blocks searched in one transaction, so that a break loses little.
const BLOCKS_AT_ONCE: u64 = 200;
/// Entries on one page of the activity.
pub const PAGE: u32 = 50;
const TABLES: [&str; 5] = ["addresses", "blocks", "activity", "sent", "notes"];
/// What the person wrote and the chain cannot give back. These tables are made
/// if they are missing, and never dropped when the others change.
const KEPT: &str = "
CREATE TABLE IF NOT EXISTS contacts (
    address TEXT PRIMARY KEY,
    name    TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS transfer_notes (
    transaction_id TEXT PRIMARY KEY,
    note           TEXT NOT NULL
) STRICT, WITHOUT ROWID;
";
/// The longest name of a contact, in characters.
pub const MOST_NAME: usize = 60;
/// The longest note on a transfer, in characters.
pub const MOST_NOTE: usize = 200;
/// The note with the number of the address to give out.
const CURRENT_ADDRESS: &str = "current address";
/// The note that a restored wallet's addresses are still to be found.
const FIND_ADDRESSES: &str = "find addresses";

/// Why the records could not be kept.
#[derive(Debug)]
pub enum RecordsError {
    Database(rusqlite::Error),
    Node(NodeError),
    /// The file could not be made, or made private.
    File(std::io::Error),
}

impl std::fmt::Display for RecordsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RecordsError::Database(error) => write!(f, "The wallet's records: {error}."),
            RecordsError::Node(error) => error.fmt(f),
            RecordsError::File(error) => write!(f, "The wallet's records: {error}."),
        }
    }
}

impl std::error::Error for RecordsError {}

impl From<rusqlite::Error> for RecordsError {
    fn from(error: rusqlite::Error) -> RecordsError {
        RecordsError::Database(error)
    }
}

impl From<NodeError> for RecordsError {
    fn from(error: NodeError) -> RecordsError {
        RecordsError::Node(error)
    }
}

/// One of the wallet's addresses.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct OwnAddress {
    pub number: u32,
    pub address: String,
    pub label: String,
}

/// What an entry of the activity is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Sent,
    Received,
    /// The mining payouts of one day, by the computer's clock, as one entry.
    Mined,
}

/// A name the person gave an address they send to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct Contact {
    pub name: String,
    pub address: String,
}

/// One entry of the activity, newest first.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub kind: Kind,
    /// When: of the day's newest block for payouts. Unix seconds.
    pub time: u64,
    /// The block, or the day's newest one. None while the transfer waits.
    pub height: Option<u64>,
    pub address: Option<String>,
    pub other: Option<String>,
    #[serde(serialize_with = "as_text")]
    pub amount: u64,
    #[serde(serialize_with = "as_text")]
    pub fee: u64,
    pub transaction: Option<String>,
    /// How many blocks paid, for payouts.
    pub payouts: u64,
    /// Why the node does not take a transfer that waits.
    pub refused: Option<String>,
    /// The person's own note on a transfer sent from here.
    pub note: Option<String>,
}

/// Amounts go to the interface as text: JavaScript rounds large numbers.
pub fn as_text<S: serde::Serializer>(wisps: &u64, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_str(wisps)
}

/// A transfer sent from here that is in no block yet.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Waiting {
    pub id: String,
    pub address: String,
    pub amount: u64,
    pub fee: u64,
    pub signed: Vec<u8>,
    pub refused: Option<String>,
}

/// A signed transfer to keep.
pub struct Outgoing<'a> {
    pub id: &'a str,
    pub address: &'a str,
    pub recipient: &'a str,
    pub amount: u64,
    pub fee: u64,
    pub time: u64,
    pub signed: &'a [u8],
}

pub struct Records {
    connection: Connection,
    /// The file held records of another schema, which were dropped.
    dropped: bool,
}

impl Records {
    /// Opens the records, and makes them if they are not there or of another
    /// version.
    pub fn open(path: &Path) -> Result<Records, RecordsError> {
        // For its owner alone, as SQLite's own files beside it then are
        // (Q86).
        crate::private::own_file(path).map_err(RecordsError::File)?;
        for beside in ["-wal", "-shm"] {
            let mut name = path.as_os_str().to_owned();
            name.push(beside);
            crate::private::own_file_if_there(Path::new(&name)).map_err(RecordsError::File)?;
        }
        let connection = Connection::open(path)?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        connection.pragma_update(None, "synchronous", "NORMAL")?;
        let mut records = Records {
            connection,
            dropped: false,
        };
        let version: u32 = records
            .connection
            .pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version != SCHEMA_VERSION {
            // Version 0 is a new file.
            records.dropped = version != 0;
            let change = records.connection.transaction()?;
            for table in TABLES {
                change.execute_batch(&format!("DROP TABLE IF EXISTS {table}"))?;
            }
            change.execute_batch(include_str!("records.sql"))?;
            change.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            change.commit()?;
        }
        records.connection.execute_batch(KEPT)?;
        Ok(records)
    }

    /// Whether the file held records of another schema, which were dropped
    /// when it was opened: labels, contacts and notes with them (Q83).
    pub fn were_dropped(&self) -> bool {
        self.dropped
    }

    // ---- Addresses ----

    pub fn addresses(&self) -> Result<Vec<OwnAddress>, RecordsError> {
        let mut query = self
            .connection
            .prepare_cached("SELECT number, address, label FROM addresses ORDER BY number")?;
        let found = query.query_map([], |row| {
            Ok(OwnAddress {
                number: row.get(0)?,
                address: row.get(1)?,
                label: row.get(2)?,
            })
        })?;
        Ok(found.collect::<Result<_, _>>()?)
    }

    /// How many addresses there are. They are numbered from 0 without gaps.
    pub fn address_count(&self) -> Result<u32, RecordsError> {
        Ok(self
            .connection
            .query_row("SELECT COUNT(*) FROM addresses", [], |row| row.get(0))?)
    }

    /// Adds the addresses that follow the last one. If they may have been used
    /// already, the chain is searched again from its beginning.
    pub fn add_addresses(
        &mut self,
        addresses: &[String],
        maybe_used: bool,
    ) -> Result<(), RecordsError> {
        if addresses.is_empty() {
            return Ok(());
        }
        let change = self.connection.transaction()?;
        for address in addresses {
            change.execute(
                "INSERT INTO addresses (number, address)
                 SELECT COUNT(*), ?1 FROM addresses",
                [address],
            )?;
        }
        if maybe_used {
            forget_from(&change, 0)?;
        }
        change.commit()?;
        Ok(())
    }

    /// Forgets everything, for another wallet.
    pub fn clear(&mut self) -> Result<(), RecordsError> {
        let change = self.connection.transaction()?;
        for table in TABLES {
            change.execute(&format!("DELETE FROM {table}"), [])?;
        }
        change.commit()?;
        Ok(())
    }

    /// The address to give out: the newest that was asked for.
    pub fn current_address(&self) -> Result<Option<OwnAddress>, RecordsError> {
        Ok(self.addresses_given_out()?.pop())
    }

    /// The addresses up to the current one. A restored wallet has more, which
    /// it looks after in case they were used.
    pub fn addresses_given_out(&self) -> Result<Vec<OwnAddress>, RecordsError> {
        let current: u32 = self
            .connection
            .query_row(
                "SELECT CAST(value AS INTEGER) FROM notes WHERE name = ?1",
                [CURRENT_ADDRESS],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0);
        let mut addresses = self.addresses()?;
        addresses.retain(|own| own.number <= current);
        Ok(addresses)
    }

    pub fn set_current_address(&self, number: u32) -> Result<(), RecordsError> {
        self.connection.execute(
            "INSERT OR REPLACE INTO notes (name, value) VALUES (?1, ?2)",
            params![CURRENT_ADDRESS, number.to_string()],
        )?;
        Ok(())
    }

    pub fn set_label(&self, number: u32, label: &str) -> Result<(), RecordsError> {
        self.connection.execute(
            "UPDATE addresses SET label = ?2 WHERE number = ?1",
            params![number, label],
        )?;
        Ok(())
    }

    /// Whether the addresses of a restored wallet are still to be found.
    pub fn must_find_addresses(&self) -> Result<bool, RecordsError> {
        Ok(self
            .connection
            .query_row(
                "SELECT 1 FROM notes WHERE name = ?1",
                [FIND_ADDRESSES],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    pub fn note_must_find_addresses(&self, must: bool) -> Result<(), RecordsError> {
        self.connection.execute(
            if must {
                "INSERT OR REPLACE INTO notes (name, value) VALUES (?1, 'yes')"
            } else {
                "DELETE FROM notes WHERE name = ?1"
            },
            [FIND_ADDRESSES],
        )?;
        Ok(())
    }

    // ---- The chain ----

    /// The newest block that was searched: its height, ID and time.
    pub fn last_block(&self) -> Result<Option<(u64, String, u64)>, RecordsError> {
        Ok(self
            .connection
            .query_row(
                "SELECT height, id, time FROM blocks ORDER BY height DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?)
    }

    fn block_id(&self, height: u64) -> Result<Option<String>, RecordsError> {
        Ok(self
            .connection
            .query_row("SELECT id FROM blocks WHERE height = ?1", [height], |row| {
                row.get(0)
            })
            .optional()?)
    }

    /// Forgets the blocks from `height` on.
    fn forget(&mut self, height: u64) -> Result<(), RecordsError> {
        let change = self.connection.transaction()?;
        forget_from(&change, height)?;
        change.commit()?;
        Ok(())
    }

    /// Adds blocks that follow the last one.
    fn add(&mut self, blocks: &[Block]) -> Result<(), RecordsError> {
        let ours: HashSet<String> = self
            .addresses()?
            .into_iter()
            .map(|own| own.address)
            .collect();
        let change = self.connection.transaction()?;
        for block in blocks {
            add_block(&change, block, &ours)?;
        }
        change.commit()?;
        Ok(())
    }

    // ---- Activity ----

    /// One page of the activity, newest first, and whether there is more. The
    /// transfers that wait come first, on the first page.
    ///
    /// `only` keeps one kind of entry. `offset` is the computer's distance
    /// from UTC in seconds, so that a day's payouts are those of its own day.
    pub fn activity(
        &self,
        page: u32,
        only: Option<Kind>,
        offset: i64,
    ) -> Result<(Vec<Entry>, bool), RecordsError> {
        let mut entries = Vec::new();
        let kind = only.map(|kind| match kind {
            Kind::Sent => "sent",
            Kind::Received => "received",
            Kind::Mined => "payout",
        });
        if page == 0 && matches!(only, None | Some(Kind::Sent)) {
            let mut query = self.connection.prepare_cached(
                "SELECT time, address, recipient, amount, fee, id, refused, note FROM sent
                 LEFT JOIN transfer_notes ON transaction_id = id
                 WHERE id NOT IN (SELECT transaction_id FROM activity
                                  WHERE transaction_id IS NOT NULL)
                 ORDER BY time DESC, id",
            )?;
            let waiting = query.query_map([], |row| {
                Ok(Entry {
                    kind: Kind::Sent,
                    time: row.get(0)?,
                    height: None,
                    address: row.get(1)?,
                    other: row.get(2)?,
                    amount: row.get(3)?,
                    fee: row.get(4)?,
                    transaction: row.get(5)?,
                    payouts: 0,
                    refused: row.get(6)?,
                    note: row.get(7)?,
                })
            })?;
            for entry in waiting {
                entries.push(entry?);
            }
        }
        // The payouts of a day are one entry. `place` puts it where its newest
        // payout is.
        let mut query = self.connection.prepare_cached(
            "SELECT kind, MAX(time), MAX(height), address, other, SUM(amount), SUM(fee),
                    activity.transaction_id, COUNT(*), MAX(height * 1000000 + position) AS place,
                    MAX(note)
             FROM (SELECT activity.*, blocks.time FROM activity JOIN blocks USING (height))
                  AS activity
             LEFT JOIN transfer_notes USING (transaction_id)
             WHERE ?3 IS NULL OR kind = ?3
             GROUP BY CASE kind WHEN 'payout' THEN 'day ' || ((time + ?4) / 86400)
                                ELSE height || ' ' || position END
             ORDER BY place DESC LIMIT ?1 OFFSET ?2",
        )?;
        let found = query.query_map(params![PAGE + 1, page * PAGE, kind, offset], |row| {
            let kind = match row.get_ref(0)?.as_str()? {
                "sent" => Kind::Sent,
                "received" => Kind::Received,
                _ => Kind::Mined,
            };
            let transfer = kind != Kind::Mined;
            Ok(Entry {
                kind,
                time: row.get(1)?,
                height: row.get(2)?,
                address: if transfer { row.get(3)? } else { None },
                other: row.get(4)?,
                amount: row.get(5)?,
                fee: row.get(6)?,
                transaction: row.get(7)?,
                payouts: if transfer { 0 } else { row.get(8)? },
                refused: None,
                note: row.get(10)?,
            })
        })?;
        let mut stored = found.collect::<Result<Vec<_>, _>>()?;
        let more = stored.len() > PAGE as usize;
        stored.truncate(PAGE as usize);
        entries.extend(stored);
        Ok((entries, more))
    }

    /// What mining paid in the blocks stamped `time` or later.
    /// What each block from `from` to `to` paid this wallet, by height.
    pub fn paid_in(&self, from: u64, to: u64) -> Result<HashMap<u64, u64>, RecordsError> {
        let mut statement = self.connection.prepare(
            "SELECT height, SUM(amount) FROM activity
             WHERE kind = 'payout' AND height BETWEEN ?1 AND ?2 GROUP BY height",
        )?;
        let paid = statement
            .query_map([from, to], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        Ok(paid)
    }

    pub fn paid_since(&self, time: u64) -> Result<u64, RecordsError> {
        Ok(self.connection.query_row(
            "SELECT COALESCE(SUM(amount), 0) FROM activity JOIN blocks USING (height)
             WHERE kind = 'payout' AND time >= ?1",
            [time],
            |row| row.get(0),
        )?)
    }

    /// All the straw received by transfer, for telling when more comes.
    pub fn received_total(&self) -> Result<u64, RecordsError> {
        Ok(self.connection.query_row(
            "SELECT COALESCE(SUM(amount), 0) FROM activity WHERE kind = 'received'",
            [],
            |row| row.get(0),
        )?)
    }

    /// Whether a transfer from this wallet went to `address` before.
    pub fn has_sent_to(&self, address: &str) -> Result<bool, RecordsError> {
        Ok(self.connection.query_row(
            "SELECT EXISTS (SELECT 1 FROM activity WHERE kind = 'sent' AND other = ?1)
                 OR EXISTS (SELECT 1 FROM sent WHERE recipient = ?1 AND refused IS NULL)",
            [address],
            |row| row.get(0),
        )?)
    }

    /// What every address received, less what it sent and its fees, whether
    /// locked or not. For checking against the node.
    pub fn sums(&self) -> Result<HashMap<String, i64>, RecordsError> {
        let mut query = self.connection.prepare_cached(
            "SELECT address, SUM(CASE kind WHEN 'sent' THEN -amount - fee ELSE amount END)
             FROM activity GROUP BY address",
        )?;
        let found = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(found.collect::<Result<_, _>>()?)
    }

    // ---- Contacts and notes ----

    /// The contacts, by name.
    pub fn contacts(&self) -> Result<Vec<Contact>, RecordsError> {
        let mut query = self.connection.prepare_cached(
            "SELECT name, address FROM contacts ORDER BY name COLLATE NOCASE, address",
        )?;
        let found = query.query_map([], |row| {
            Ok(Contact {
                name: row.get(0)?,
                address: row.get(1)?,
            })
        })?;
        Ok(found.collect::<Result<_, _>>()?)
    }

    /// Keeps a contact, or gives a known address a new name. The name is
    /// checked by the caller.
    pub fn keep_contact(&self, contact: &Contact) -> Result<(), RecordsError> {
        self.connection.execute(
            "INSERT OR REPLACE INTO contacts (address, name) VALUES (?1, ?2)",
            params![contact.address, contact.name],
        )?;
        Ok(())
    }

    pub fn forget_contact(&self, address: &str) -> Result<(), RecordsError> {
        self.connection
            .execute("DELETE FROM contacts WHERE address = ?1", [address])?;
        Ok(())
    }

    /// Keeps a note on a transfer, or forgets it if it is empty.
    pub fn set_note(&self, transaction: &str, note: &str) -> Result<(), RecordsError> {
        if note.is_empty() {
            self.connection.execute(
                "DELETE FROM transfer_notes WHERE transaction_id = ?1",
                [transaction],
            )?;
        } else {
            self.connection.execute(
                "INSERT OR REPLACE INTO transfer_notes (transaction_id, note) VALUES (?1, ?2)",
                params![transaction, note],
            )?;
        }
        Ok(())
    }

    /// Every note, for the backup.
    pub fn notes(&self) -> Result<Vec<(String, String)>, RecordsError> {
        let mut query = self.connection.prepare_cached(
            "SELECT transaction_id, note FROM transfer_notes ORDER BY transaction_id",
        )?;
        let found = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(found.collect::<Result<_, _>>()?)
    }

    // ---- Transfers sent from here ----

    pub fn keep_sent(&self, outgoing: &Outgoing<'_>) -> Result<(), RecordsError> {
        self.connection.execute(
            "INSERT OR REPLACE INTO sent (id, address, recipient, amount, fee, time, signed)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                outgoing.id,
                outgoing.address,
                outgoing.recipient,
                outgoing.amount,
                outgoing.fee,
                outgoing.time,
                outgoing.signed
            ],
        )?;
        Ok(())
    }

    /// Forgets a transfer that the node did not take in the first place.
    pub fn forget_sent(&self, id: &str) -> Result<(), RecordsError> {
        self.connection
            .execute("DELETE FROM sent WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn set_refused(&self, id: &str, refused: Option<&str>) -> Result<(), RecordsError> {
        self.connection.execute(
            "UPDATE sent SET refused = ?2 WHERE id = ?1",
            params![id, refused],
        )?;
        Ok(())
    }

    /// The transfers sent from here that are in no block of the best chain.
    /// The oldest is first, since each builds on the one before.
    pub fn waiting(&self) -> Result<Vec<Waiting>, RecordsError> {
        let mut query = self.connection.prepare_cached(
            "SELECT id, address, amount, fee, signed, refused FROM sent
             WHERE id NOT IN (SELECT transaction_id FROM activity
                              WHERE transaction_id IS NOT NULL)
             ORDER BY rowid",
        )?;
        let found = query.query_map([], |row| {
            Ok(Waiting {
                id: row.get(0)?,
                address: row.get(1)?,
                amount: row.get(2)?,
                fee: row.get(3)?,
                signed: row.get(4)?,
                refused: row.get(5)?,
            })
        })?;
        Ok(found.collect::<Result<_, _>>()?)
    }
}

fn forget_from(change: &Transaction<'_>, height: u64) -> Result<(), rusqlite::Error> {
    change.execute("DELETE FROM blocks WHERE height >= ?1", [height])?;
    change.execute("DELETE FROM activity WHERE height >= ?1", [height])?;
    Ok(())
}

fn add_block(
    change: &Transaction<'_>,
    block: &Block,
    ours: &HashSet<String>,
) -> Result<(), rusqlite::Error> {
    change.execute(
        "INSERT INTO blocks (height, id, time) VALUES (?1, ?2, ?3)",
        params![block.height, block.id, block.timestamp],
    )?;
    let mut insert = change.prepare_cached(
        "INSERT INTO activity
            (height, position, kind, address, other, amount, fee, transaction_id,
             unlocks_at_height)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    let mut position = 0u32;
    for transfer in &block.transactions {
        let sides = [
            ("sent", &transfer.sender, &transfer.recipient, transfer.fee),
            ("received", &transfer.recipient, &transfer.sender, 0),
        ];
        for (kind, own, other, fee) in sides {
            if ours.contains(own) {
                insert.execute(params![
                    block.height,
                    position,
                    kind,
                    own,
                    other,
                    transfer.amount,
                    fee,
                    transfer.id,
                    None::<u64>
                ])?;
                position += 1;
            }
        }
    }
    if let Some(payouts) = &block.payouts {
        for payout in &payouts.miners {
            if ours.contains(&payout.address) {
                insert.execute(params![
                    block.height,
                    position,
                    "payout",
                    payout.address,
                    None::<String>,
                    payout.amount,
                    0,
                    None::<String>,
                    payouts.unlocks_at_height
                ])?;
                position += 1;
            }
        }
    }
    Ok(())
}

/// Brings the records closer to the node's best block, by one batch of blocks
/// at most. Blocks that a longer branch replaced are forgotten first.
/// `records` is held only while something is read or written, never while the
/// node is asked. Returns whether the node's best chain is searched to its
/// end. If not, the caller comes back.
pub async fn catch_up(
    records: &std::sync::Mutex<Records>,
    node: &NodeClient,
) -> Result<bool, RecordsError> {
    let hold = || {
        records
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    };
    let best = node.info().await?.best_block;

    // The last block both have.
    let top = hold().last_block()?.map(|(height, _, _)| height);
    let mut next = 0;
    let mut last = None;
    let mut height = top.map(|top| top.min(best.height));
    while let Some(at) = height {
        let ours = hold().block_id(at)?;
        let theirs = node.block_at(at).await?.map(|block| block.id);
        if ours.is_some() && ours == theirs {
            next = at + 1;
            last = ours;
            break;
        }
        height = at.checked_sub(1);
    }
    if top.is_some_and(|top| top >= next) {
        hold().forget(next)?;
    }

    let end = best.height.min(next.saturating_add(BLOCKS_AT_ONCE - 1));
    let mut blocks: Vec<Block> = Vec::new();
    for at in next..=end {
        let Some(block) = node.block_at(at).await? else {
            break;
        };
        // The chain changed while it was read: what fits is kept.
        let before = &block.share.candidate.prev_block;
        if last.as_ref().is_some_and(|last| last != before) {
            break;
        }
        last = Some(block.id.clone());
        blocks.push(block);
    }
    if let Some(first) = blocks.first() {
        let mut records = hold();
        // Addresses may have been added meanwhile, and the search begun again.
        let expected = first.height.checked_sub(1);
        if records.last_block()?.map(|(height, _, _)| height) != expected {
            return Ok(false);
        }
        records.add(&blocks)?;
    }
    Ok(last == Some(node.info().await?.best_block.id))
}
