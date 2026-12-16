//! A network of real nodes on this machine, and what the indexer's view is
//! compared with.
//!
//! The nodes listen on 127.0.0.1, on ports the system picks. They mine with
//! a stand-in for RandomX and share a clock that moves on with the work
//! mined, so thousands of blocks take seconds.

#![allow(dead_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use barn_indexer::database::Database;
use barn_indexer::follow::{BLOCKS_AT_ONCE, catch_up};
use barn_indexer::node::NodeClient;
use barn_indexer::warnings::Thresholds;
use jsonrpsee_core::client::ClientT;
use jsonrpsee_core::rpc_params;
use jsonrpsee_ws_client::WsClientBuilder;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, OpenFlags};
use sc_chain::template::{candidate_on, share_header_on};
use sc_chain::{Chain, NativeRuntime};
use sc_crypto::ml_dsa_44::SigningKey;
use sc_crypto::{address_from_public_key, block_candidate_id, encode_address, tx_root};
use sc_net::{Clock, Config, Node, NodeHandle, start};
use sc_node::mining_control::MiningControl;
use sc_node::rpc::{BlockRef, RpcContext, block as block_view};
use sc_node::rpc_server::{self, Endpoint};
use sc_pow::ProofOfWork;
use sc_pow::randomx::RandomxError;
use sc_primitives::constants::{
    CHAIN_ID_TESTNET, GENESIS_TIMESTAMP, MAX_BLOCK_SIZE, PAYOUT_WINDOW_SHARES, SCHEME_ID_ML_DSA_44,
    TRANSACTION_SIGNATURE_CONTEXT, TRANSACTION_VERSION,
};
use sc_primitives::{
    Address, Block, BlockCandidate, Hash256, Network, Share, ShareHeader, Transaction,
    TransactionBody, Wisps,
};
use tokio::runtime::Runtime;

// ---- The stand-in for RandomX ----

/// A header's hash depends on its nonce alone, and meets every difficulty up
/// to the nonce.
struct FakePow;

impl ProofOfWork for FakePow {
    fn pow_hash(&mut self, _: &Hash256, header: &ShareHeader) -> Result<Hash256, RandomxError> {
        // 2^256 - 1 divided by the nonce, by long division.
        let divisor = u128::from(header.nonce.max(1));
        let mut bytes = [0u8; 32];
        let mut remainder = 0u128;
        for digit in bytes.rchunks_exact_mut(8) {
            let current = (remainder << 64) | u128::from(u64::MAX);
            digit.copy_from_slice(&u64::try_from(current / divisor).unwrap().to_le_bytes());
            remainder = current % divisor;
        }
        Ok(Hash256(bytes))
    }
}

/// Simulated hashes a second, until a test changes it.
pub const HASH_RATE: u64 = 500;

struct TestClock(AtomicU64);

impl Clock for TestClock {
    fn now(&self) -> u64 {
        self.0.load(Ordering::SeqCst)
    }
}

// ---- People ----

/// Someone with a key.
pub struct Person {
    key: SigningKey,
    pub address: Address,
}

impl Person {
    pub fn new(seed: u8) -> Person {
        let key = SigningKey::from_seed(&[seed; 32]).unwrap();
        let address = address_from_public_key(SCHEME_ID_ML_DSA_44, &key.public_key());
        Person { key, address }
    }

    pub fn text(&self) -> String {
        encode_address(Network::Testnet, &self.address)
    }
}

/// Three miners, and a fourth who only receives.
pub static PEOPLE: LazyLock<[Person; 4]> = LazyLock::new(|| [1, 2, 3, 4].map(Person::new));

// ---- Small tools ----

/// Where the folders are. Cargo gives tests a place for this. The program
/// `local_network` is no test to Cargo, and has one of its own.
pub fn place() -> PathBuf {
    option_env!("CARGO_TARGET_TMPDIR").map_or_else(
        || std::env::temp_dir().join(format!("local-network-{}", std::process::id())),
        PathBuf::from,
    )
}

/// A folder of its own for a test, removed at the end.
pub struct Folder(pub PathBuf);

impl Folder {
    pub fn new(name: &str) -> Folder {
        let path = place().join(name);
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Folder(path)
    }

    pub fn file(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub fn wait_until(seconds: u64, what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting: {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// A plain generator, so that a scenario is the same on every run.
pub struct Dice(u64);

impl Dice {
    pub fn new(seed: u64) -> Dice {
        Dice(seed)
    }

    /// A number from 0 to `sides` - 1.
    pub fn roll(&mut self, sides: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(self.0 >> 33).unwrap() % sides
    }
}

// ---- Mining ----

fn hash_goal(block: &mut Block) {
    block.share_header.block_commitment = block_candidate_id(&block.candidate);
    let goal = block
        .candidate
        .block_difficulty
        .max(block.share_header.share_difficulty);
    block.share_header.nonce = u64::try_from(goal).unwrap();
}

fn make_block(chain: &Chain, miner: Address, now: u64, transactions: Vec<Transaction>) -> Block {
    let share_header = share_header_on(chain, chain.best_share(), miner, now).unwrap();
    let candidate = candidate_on(chain, chain.best_block(), &share_header, &transactions).unwrap();
    let mut block = Block {
        share_header,
        candidate,
        transactions,
    };
    hash_goal(&mut block);
    block
}

/// A share that is no block, on the best share or on the one before it.
fn make_share(chain: &Chain, miner: Address, now: u64, stale: bool) -> Share {
    let best = chain.best_share();
    let on = if stale {
        chain.shares().get(&best.header().prev_share).unwrap()
    } else {
        best
    };
    let mut header = share_header_on(chain, on, miner, now).unwrap();
    let parent = chain.best_block();
    let candidate = BlockCandidate {
        height: parent.height() + 1,
        prev_block: *parent.id(),
        tx_root: tx_root(&[]),
        state_root: Hash256::ZERO,
        block_difficulty: parent.next_block_difficulty().unwrap(),
    };
    header.block_commitment = block_candidate_id(&candidate);
    header.nonce = u64::try_from(header.share_difficulty).unwrap();
    Share { header, candidate }
}

/// The height of the prepared chain. Its first rewards unlocked at 5,760,
/// and the next ones do at 6,480.
pub const PREPARED_BLOCKS: u64 = 6_450;

/// A chain on which the miners have coins to spend, and the time of its last
/// block. Made once for all tests.
static PREPARED: LazyLock<(Folder, u64)> = LazyLock::new(|| {
    let folder = Folder::new("prepared");
    let mut chain = Chain::open(Box::new(NativeRuntime), &folder.0).unwrap();
    let mut now = GENESIS_TIMESTAMP;
    for height in 1..=PREPARED_BLOCKS {
        // One block every two minutes keeps the difficulty where it is.
        now += 120;
        let miner = &PEOPLE[usize::try_from(height % 3).unwrap()];
        let block = make_block(&chain, miner.address, now, Vec::new());
        chain.add_block(&block, now, &mut FakePow).unwrap();
    }
    (folder, now)
});

/// Makes a chain of `shares` shares, about 10 seconds apart, which these
/// miners find in turn. Every fifth share is from a clock that is 20 seconds
/// late, so its timestamp can be before the last one. Returns the time of the
/// last share.
pub fn steady_chain(folder: &Folder, miners: &[Person], shares: usize) -> u64 {
    let mut chain = Chain::open(Box::new(NativeRuntime), &folder.0).unwrap();
    let mut now = GENESIS_TIMESTAMP;
    let mut work = 0;
    for (index, miner) in miners.iter().cycle().take(shares).enumerate() {
        let header = share_header_on(&chain, chain.best_share(), miner.address, now).unwrap();
        now += u64::try_from(header.share_difficulty).unwrap() / HASH_RATE;
        let stamp = if index % 5 == 4 { now - 20 } else { now };
        work += header.share_difficulty;
        if work >= chain.best_block().next_block_difficulty().unwrap() {
            work = 0;
            let block = make_block(&chain, miner.address, stamp, Vec::new());
            chain.add_block(&block, now, &mut FakePow).unwrap();
        } else {
            let share = make_share(&chain, miner.address, stamp, false);
            chain.add_share(&share, now, &mut FakePow).unwrap();
        }
    }
    now
}

// ---- The network ----

/// Three nodes that know each other, and the RPC of the first, as
/// `--rpc-public` serves it. The indexer follows the first.
pub struct Net {
    clock: Arc<TestClock>,
    hash_rate: AtomicU64,
    nodes: Vec<NodeHandle>,
    /// Hashes since the last block.
    work: Mutex<u128>,
    pub runtime: Runtime,
    served: Mutex<Option<rpc_server_handle::Handle>>,
    _data: Vec<Folder>,
}

mod rpc_server_handle {
    /// Stops the server when it is dropped.
    pub type Handle = Box<dyn std::any::Any + Send>;
}

impl Net {
    /// A network at the genesis block.
    pub fn new() -> Net {
        Net::start(GENESIS_TIMESTAMP, || None)
    }

    /// A network at the end of the prepared chain.
    pub fn prepared(name: &str) -> Net {
        let (from, now) = &*PREPARED;
        Net::going_on_from(name, from, *now)
    }

    /// A network whose nodes all start from a copy of the chain in `from`.
    pub fn going_on_from(name: &str, from: &Folder, now: u64) -> Net {
        let mut count = 0;
        Net::start(now, move || {
            count += 1;
            let copy = Folder::new(&format!("{name}-node-{count}"));
            for entry in std::fs::read_dir(&from.0).unwrap() {
                let entry = entry.unwrap();
                std::fs::copy(entry.path(), copy.file(entry.file_name().to_str().unwrap()))
                    .unwrap();
            }
            Some(copy)
        })
    }

    fn start(now: u64, mut data: impl FnMut() -> Option<Folder>) -> Net {
        let clock = Arc::new(TestClock(AtomicU64::new(now)));
        let mut nodes: Vec<NodeHandle> = Vec::new();
        let mut folders = Vec::new();
        for _ in 0..3 {
            let folder = data();
            let seeds = nodes.iter().map(|node| node.listen_address().clone());
            let mut config = Config::testnet(
                folder.as_ref().map(|folder| folder.0.clone()),
                seeds.collect(),
            );
            config.listen = vec!["/ip4/127.0.0.1/tcp/0".parse().unwrap()];
            config.tick = Duration::from_millis(100);
            config.pow_workers = 1;
            let pow = Arc::new(|| Box::new(FakePow) as Box<dyn ProofOfWork>);
            nodes.push(start(config, pow, clock.clone()).unwrap());
            folders.extend(folder);
        }
        let net = Net {
            clock,
            hash_rate: AtomicU64::new(HASH_RATE),
            nodes,
            work: Mutex::new(0),
            runtime: tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .unwrap(),
            served: Mutex::new(None),
            _data: folders,
        };
        net.wait_connected(&[0, 1, 2]);
        net
    }

    pub fn call<R: Send + 'static>(
        &self,
        node: usize,
        f: impl FnOnce(&mut Node) -> R + Send + 'static,
    ) -> R {
        self.nodes[node].call(f).expect("the node runs")
    }

    pub fn wait_connected(&self, nodes: &[usize]) {
        for &node in nodes {
            wait_until(60, "the nodes connect", || {
                let peers = self.call(node, |node| node.connected_peers());
                nodes
                    .iter()
                    .all(|other| *other == node || peers.contains(&self.nodes[*other].peer_id()))
            });
        }
        // Let them learn what the others listen to.
        std::thread::sleep(Duration::from_millis(600));
    }

    /// Serves the first node's read-only RPC. Port 0 takes any.
    pub fn serve(&self, port: u16) -> SocketAddr {
        let context = RpcContext {
            node: self.nodes[0].client(),
            mining: MiningControl::with_miner(|_, _, _, _| Ok(())),
        };
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        let (address, handle) = self
            .runtime
            .block_on(rpc_server::serve(address, context, Endpoint::Public(None)))
            .unwrap();
        *self.served.lock().unwrap() = Some(Box::new(handle));
        address
    }

    /// Stops serving the RPC, as if the node had gone.
    pub fn stop_serving(&self) {
        self.served.lock().unwrap().take();
    }

    /// Takes a node off the network, or brings it back.
    pub fn connect(&self, node: usize, connected: bool) {
        self.call(node, move |node| {
            if connected {
                node.resume();
            } else {
                node.pause();
            }
        });
    }

    /// Mines one share on `node`, a block if it is time for one, and waits
    /// until the nodes in `reaches` have it.
    pub fn mine(&self, node: usize, miner: &Person, reaches: &[usize]) {
        let (share, block) = self.call(node, |node| {
            let chain = node.chain();
            let header = share_header_on(chain, chain.best_share(), PEOPLE[0].address, 0).unwrap();
            let next = chain.best_block().next_block_difficulty().unwrap();
            (header.share_difficulty, next)
        });
        let is_block = {
            let mut work = self.work.lock().unwrap();
            *work += share;
            let is_block = *work >= block;
            if is_block {
                *work = 0;
            }
            is_block
        };
        let rate = self.hash_rate.load(Ordering::SeqCst);
        self.tick((u64::try_from(share).unwrap() / rate).max(1));
        let (now, miner) = (self.clock.now(), miner.address);
        let id = self.call(node, move |node| {
            if is_block {
                let transactions = node.pool().select(
                    node.chain().best_state(),
                    node.chain().runtime(),
                    Network::Testnet,
                    MAX_BLOCK_SIZE / 2,
                );
                let block = make_block(node.chain(), miner, now, transactions);
                node.submit_block(block).unwrap()
            } else {
                let share = make_share(node.chain(), miner, now, false);
                node.submit_share(share).unwrap()
            }
        });
        self.wait_for(id, &[node]);
        self.wait_for(id, reaches);
    }

    /// Mines a share beside the best one, which a later share can include as
    /// an uncle. Nothing happens if the best share is a block.
    pub fn mine_beside(&self, node: usize, miner: &Person, reaches: &[usize]) {
        self.tick(1);
        let (now, miner) = (self.clock.now(), miner.address);
        let id = self.call(node, move |node| {
            let chain = node.chain();
            if chain.best_share().id() == chain.best_block().id() {
                return None;
            }
            let share = make_share(chain, miner, now, true);
            Some(node.submit_share(share).unwrap())
        });
        if let Some(id) = id {
            self.wait_for(id, &[node]);
            self.wait_for(id, reaches);
        }
    }

    /// Mines until `node` has `count` more blocks.
    pub fn mine_blocks(&self, node: usize, miner: &Person, count: u64, reaches: &[usize]) {
        let goal = self.height(node) + count;
        while self.height(node) < goal {
            self.mine(node, miner, reaches);
        }
    }

    /// Sends `amount` from one person to another, through `node`'s pool.
    pub fn send(&self, node: usize, from: usize, to: usize, amount: Wisps) {
        self.call(node, move |node| {
            let (from, to) = (&PEOPLE[from], &PEOPLE[to]);
            let state = node.chain().best_state();
            let nonce = node
                .pool()
                .next_nonce(&from.address, state.nonce(&from.address));
            let mut transaction = Transaction {
                body: TransactionBody {
                    version: TRANSACTION_VERSION,
                    chain_id: CHAIN_ID_TESTNET,
                    scheme_id: SCHEME_ID_ML_DSA_44,
                    sender: from.address,
                    nonce,
                    recipient: to.address,
                    amount,
                    fee: 1_000_000,
                    public_key: (nonce == 0).then(|| from.key.public_key()),
                },
                signature: Vec::new(),
            };
            transaction.signature = from
                .key
                .sign(&transaction.signing_bytes(), TRANSACTION_SIGNATURE_CONTEXT)
                .unwrap();
            node.submit_transaction(transaction).unwrap();
        });
    }

    /// Changes the simulated hashes a second of whoever mines.
    pub fn set_hash_rate(&self, rate: u64) {
        self.hash_rate.store(rate, Ordering::SeqCst);
    }

    pub fn tick(&self, seconds: u64) {
        self.clock.0.fetch_add(seconds, Ordering::SeqCst);
    }

    fn wait_for(&self, share: Hash256, nodes: &[usize]) {
        for &node in nodes {
            wait_until(60, "a share reaches the node", || {
                self.call(node, move |node| node.chain().shares().contains(&share))
            });
        }
    }

    pub fn height(&self, node: usize) -> u64 {
        self.call(node, |node| node.chain().best_block().height())
    }

    pub fn tip(&self, node: usize) -> (Hash256, Hash256) {
        self.call(node, |node| {
            (
                *node.chain().best_block().id(),
                *node.chain().best_share().id(),
            )
        })
    }

    /// Waits until the three nodes have the same best block and best share.
    pub fn wait_agree(&self) {
        wait_until(120, "the nodes agree", || {
            let tip = self.tip(0);
            self.tip(1) == tip && self.tip(2) == tip
        });
    }
}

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
            client: net.runtime.block_on(NodeClient::connect(address)).unwrap(),
            path,
        }
    }

    pub fn catch_up(&mut self, net: &Net) {
        net.runtime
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
        let total: u128 = weights.values().sum();
        let largest = *weights.values().max().unwrap();
        let expected = i64::try_from((largest * 1_000_000).div_ceil(total)).unwrap();
        let (miner, part): (String, i64) = read(&self.path)
            .query_row(
                "SELECT miner, part FROM measures ORDER BY chain_height DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(part, expected);
        let holds_it = weights.iter().any(|(address, weight)| {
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
    let client = net.runtime.block_on(async {
        let url = format!("ws://{address}");
        WsClientBuilder::default().build(url).await.unwrap()
    });
    for person in &all {
        let account: serde_json::Value = net
            .runtime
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
            "SELECT COUNT(*) FROM blocks WHERE height > 0 AND reward + fees <> treasury +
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
