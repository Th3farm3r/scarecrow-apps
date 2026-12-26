//! An indexer that follows the local network, and what its view is compared
//! with.

#![allow(dead_code, unused_imports)]

use std::collections::{BTreeMap, BTreeSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use barn_indexer::database::Database;
use barn_indexer::follow::{BLOCKS_AT_ONCE, catch_up};
use barn_indexer::node::NodeClient;
use barn_indexer::warnings::Thresholds;
use jsonrpsee_core::client::ClientT;
use jsonrpsee_core::rpc_params;
use jsonrpsee_ws_client::WsClientBuilder;
pub use local_network::*;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OpenFlags};
use sc_crypto::encode_address;
use sc_node::rpc::{BlockRef, block as block_view};
use sc_primitives::constants::PAYOUT_WINDOW_SHARES;
use sc_primitives::{Address, Network};

// ---- The indexer, one look at a time ----

/// An indexer whose looks at the node the test decides on.
pub struct Indexer {
    pub path: PathBuf,
    database: Database,
    client: NodeClient,
}

impl Indexer {
    pub fn new(net: &Net, address: SocketAddr, path: PathBuf) -> Indexer {
        Indexer {
            database: Database::open(&path, Thresholds::default()).unwrap(),
            client: net
                .runtime()
                .block_on(NodeClient::connect(address))
                .unwrap(),
            path,
        }
    }

    pub fn catch_up(&mut self, net: &Net) {
        net.runtime()
            .block_on(catch_up(&mut self.database, &self.client, BLOCKS_AT_ONCE))
            .unwrap();
    }
}

// ---- Comparing ----

impl Indexer {
    /// The node's part of each miner in the payout window that ends with the
    /// best share: the largest one, in millionths rounded up.
    pub fn assert_largest_part(&self, net: &Net) {
        let weights = net.call(0, |node| {
            let shares = node.chain().shares();
            let best = *node.chain().best_share().id();
            sc_sharechain::miner_weights(shares, &best, PAYOUT_WINDOW_SHARES).unwrap()
        });
        let total = weights.total().unwrap();
        let largest = *weights.miners.values().max().unwrap();
        let expected = i64::try_from((largest * 1_000_000).div_ceil(total)).unwrap();
        let (miner, part): (String, i64) = read(&self.path)
            .query_row(
                "SELECT miner, part FROM measures ORDER BY chain_height DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(part, expected);
        let holds_it = weights.miners.iter().any(|(address, weight)| {
            encode_address(Network::Testnet, address) == miner && *weight == largest
        });
        assert!(holds_it, "{miner} has the largest part");
    }
}

/// Opens the database as the web site does: to read only.
pub fn read(path: &Path) -> Connection {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap()
}

fn column<T: rusqlite::types::FromSql>(database: &Connection, query: &str, from: u64) -> Vec<T> {
    database
        .prepare(query)
        .unwrap()
        .query_map([from], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Panics unless the database holds what the first node has from block
/// `from` on: its best chain with transactions and payouts, its best share
/// chain with uncles, and nothing more.
pub fn assert_same_chain(net: &Net, path: &Path, from: u64) {
    // The node's side, read from the node itself and not over the RPC.
    let (blocks, shares, first_share) = net.call(0, move |node| {
        let chain = node.chain();
        let mut blocks = Vec::new();
        for height in from..=chain.best_block().height() {
            blocks.push(block_view(node, BlockRef::Height(height)).unwrap());
        }
        let first_share = blocks[0].share.share_height;
        let mut shares = Vec::new();
        for share in chain.shares().chain_from(chain.best_share().id()) {
            if share.height() < first_share {
                break;
            }
            shares.push(share.id().to_string());
            shares.extend(share.header().uncles.ids().iter().map(ToString::to_string));
        }
        (blocks, shares, first_share)
    });

    let database = read(path);
    let ids: Vec<String> = column(
        &database,
        "SELECT id FROM blocks WHERE height >= ?1 ORDER BY height",
        from,
    );
    let expected: Vec<String> = blocks.iter().map(|block| block.id.clone()).collect();
    assert_eq!(ids, expected, "the blocks");

    let mut on_chain: Vec<String> = column(
        &database,
        "SELECT id FROM shares WHERE chain_height >= ?1",
        first_share,
    );
    let mut expected = shares;
    on_chain.sort();
    expected.sort();
    assert_eq!(on_chain, expected, "the shares and uncles");

    let transactions: Vec<String> = column(
        &database,
        "SELECT id || sender || recipient || amount || ' ' || fee || ' ' || nonce || ' ' || size
         FROM transactions WHERE block_height >= ?1 ORDER BY block_height, block_index",
        from,
    );
    let expected: Vec<String> = blocks
        .iter()
        .flat_map(|block| &block.transactions)
        .map(|t| {
            format!(
                "{}{}{}{} {} {} {}",
                t.id, t.sender, t.recipient, t.amount.0, t.fee.0, t.nonce, t.size
            )
        })
        .collect();
    assert_eq!(transactions, expected, "the transactions");

    let burned: Vec<i64> = column(
        &database,
        "SELECT burned FROM blocks WHERE height >= ?1 ORDER BY height",
        from,
    );
    let expected: Vec<i64> = blocks
        .iter()
        .map(|block| i64::try_from(block.payouts.as_ref().unwrap().burned.0).unwrap())
        .collect();
    assert_eq!(burned, expected, "what is burned");

    let payouts: Vec<String> = column(
        &database,
        "SELECT block_height || miner || amount FROM payouts
         WHERE block_height >= ?1 ORDER BY block_height, miner",
        from,
    );
    let mut expected = Vec::new();
    for block in &blocks {
        let miners = &block.payouts.as_ref().unwrap().miners;
        let sorted: BTreeMap<_, _> = miners.iter().map(|p| (&p.address, p.amount.0)).collect();
        for (miner, amount) in sorted {
            expected.push(format!("{}{miner}{amount}", block.height));
        }
    }
    assert_eq!(payouts, expected, "the payouts");
}

/// Every address the database or the node's state knows.
fn addresses(net: &Net, database: &Connection) -> BTreeSet<String> {
    let mut all: BTreeSet<String> = column(
        database,
        "SELECT DISTINCT address FROM activity WHERE block_height >= ?1",
        0,
    )
    .into_iter()
    .collect();
    all.extend(PEOPLE.iter().map(Person::text));
    all.extend(net.call(0, |node| {
        let state = node.chain().best_state();
        let locked: BTreeSet<Address> = state.lock_ledger().map(|(_, owner, _)| *owner).collect();
        locked
            .iter()
            .map(|address| encode_address(Network::Testnet, address))
            .collect::<Vec<_>>()
    }));
    all
}

/// Panics unless, for every address, what the database adds up to is what the
/// node's `get_account` says. Returns how many addresses there are.
pub fn assert_same_sums(net: &Net, address: SocketAddr, path: &Path) -> usize {
    let database = read(path);
    let all = addresses(net, &database);
    let client = net.runtime().block_on(async {
        let url = format!("ws://{address}");
        WsClientBuilder::default().build(url).await.unwrap()
    });
    for person in &all {
        let account: serde_json::Value = net
            .runtime()
            .block_on(client.request("get_account", rpc_params![person]))
            .unwrap();
        let (balance, sent): (i64, i64) = database
            .query_row(
                "SELECT COALESCE(SUM(CASE kind
                        WHEN 'sent' THEN -amount - fee
                        WHEN 'payout' THEN 0
                        ELSE amount END), 0),
                    COUNT(*) FILTER (WHERE kind = 'sent')
                 FROM activity WHERE address = ?1",
                [person],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(account["balance"], balance.to_string(), "{person}");
        assert_eq!(account["nonce"], sent, "{person}");
        let locked: Vec<(i64, i64)> = database
            .prepare(
                "SELECT unlocks_at_height, SUM(amount)
                 FROM payouts JOIN blocks ON blocks.height = payouts.block_height
                 WHERE miner = ?1 AND unlocks_at_height > (SELECT MAX(height) FROM blocks)
                 GROUP BY unlocks_at_height HAVING SUM(amount) > 0 ORDER BY unlocks_at_height",
            )
            .unwrap()
            .query_map([person], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let expected: Vec<(i64, i64)> = account["locked"]
            .as_array()
            .unwrap()
            .iter()
            .map(|bucket| {
                (
                    bucket["unlocks_at_height"].as_i64().unwrap(),
                    bucket["amount"].as_str().unwrap().parse().unwrap(),
                )
            })
            .collect();
        assert_eq!(locked, expected, "{person}");
    }
    all.len()
}

/// What must hold whenever anyone reads: the blocks and the shares each form
/// one chain with no gap, every block's share is on the share chain, and
/// every block pays out what it issues and takes in fees.
pub fn assert_whole(database: &Path) {
    let mut database = read(database);
    let view = database.transaction().unwrap();
    for (what, wrong) in [
        (
            "a gap in the blocks",
            "SELECT COUNT(*) <> COALESCE(MAX(height) + 1, 0) FROM blocks",
        ),
        (
            "a gap in the shares",
            "SELECT COUNT(*) <> COALESCE(MAX(chain_height) + 1, 0)
             FROM shares WHERE uncle_index IS NULL",
        ),
        (
            "a block that does not follow on the one before",
            "SELECT COUNT(*) FROM blocks JOIN shares USING (id)
             JOIN blocks AS parent ON parent.height = blocks.height - 1
             WHERE shares.prev_block <> parent.id OR shares.uncle_index IS NOT NULL",
        ),
        (
            "a share that does not follow on the one before",
            "SELECT COUNT(*) FROM shares JOIN shares AS parent
                 ON parent.chain_height = shares.chain_height - 1 AND parent.uncle_index IS NULL
             WHERE shares.uncle_index IS NULL AND shares.prev_share <> parent.id",
        ),
        (
            "a share without its measure",
            "SELECT COUNT(*) <> (SELECT COUNT(*) FROM measures)
             FROM shares WHERE uncle_index IS NULL",
        ),
        (
            "a block without its share",
            "SELECT COUNT(*) FROM blocks WHERE id NOT IN (SELECT id FROM shares)",
        ),
        (
            "a block that pays more or less than it has",
            "SELECT COUNT(*) FROM blocks WHERE height > 0 AND reward + fees <> treasury + burned +
                 (SELECT SUM(amount) FROM payouts WHERE block_height = height)",
        ),
        (
            "a transaction or payout without its block",
            "SELECT (SELECT COUNT(*) FROM transactions
                     WHERE block_height NOT IN (SELECT height FROM blocks)) +
                    (SELECT COUNT(*) FROM payouts
                     WHERE block_height NOT IN (SELECT height FROM blocks))",
        ),
    ] {
        let wrong: i64 = view.query_row(wrong, [], |row| row.get(0)).unwrap();
        assert_eq!(wrong, 0, "{what}");
    }
}

/// Everything in the database, table by table, in a fixed order. Without the
/// record of deep reorganizations: the chain keeps no trace of them.
pub fn contents(path: &Path) -> BTreeMap<String, Vec<String>> {
    let database = read(path);
    let tables: Vec<String> = column(
        &database,
        "SELECT name FROM sqlite_schema WHERE type = 'table'
         AND name <> 'reorganizations' AND ?1 = 0",
        0,
    );
    let mut all = BTreeMap::new();
    for table in tables {
        let mut query = database.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let columns = query.column_count();
        let mut rows: Vec<String> = query
            .query_map([], |row| {
                let values: Vec<SqlValue> =
                    (0..columns).map(|i| row.get(i)).collect::<Result<_, _>>()?;
                Ok(format!("{values:?}"))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        rows.sort();
        all.insert(table, rows);
    }
    all
}

/// Panics unless the two databases have the same measures and warnings.
pub fn assert_same_warnings(one: &Path, other: &Path) {
    let (one, other) = (contents(one), contents(other));
    for table in ["measures", "warnings"] {
        let differ = one[table]
            .iter()
            .zip(&other[table])
            .find(|(one, other)| one != other);
        assert_eq!(differ, None, "{table}");
        assert_eq!(one[table].len(), other[table].len(), "{table}");
    }
}

/// Panics, naming the table, unless the two databases hold the same.
pub fn assert_same_contents(one: &Path, other: &Path) {
    let (one, other) = (contents(one), contents(other));
    assert_eq!(
        one.keys().collect::<Vec<_>>(),
        other.keys().collect::<Vec<_>>()
    );
    for (table, rows) in &one {
        assert!(rows == &other[table], "{table} differs");
    }
    assert!(one["blocks"].len() > 1);
}
