//! A network of real nodes on this machine, for the tests of the apps.
//!
//! Each node listens on a loopback address of its own, 127.A.B.1, on a port
//! the system picks, and dials from it: each stands for a machine in a /24
//! of its own, as the node's limits on connections expect. They mine with
//! a stand-in for RandomX and share a clock that moves on with the work
//! mined, so thousands of blocks take seconds.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use sc_chain::chain::OLD_AFTER_SECS;
use sc_chain::template::{candidate_on, share_header_on};
use sc_chain::{Chain, NativeRuntime, Storage};
use sc_crypto::ml_dsa_87::SigningKey;
use sc_crypto::{address_from_public_key, block_candidate_id, encode_address, share_id, tx_root};
use sc_net::{Clock, Config, Node, NodeHandle, start};
/// What an outdated node says in its log.
pub use sc_net::{MAYBE_OUTDATED, OUTDATED};
use sc_node::mining_control::MiningControl;
use sc_node::rpc::RpcContext;
use sc_node::rpc_server::{self, Endpoint};
use sc_pow::ProofOfWork;
use sc_pow::difficulty::{WindowEntry, next_block_difficulty};
use sc_pow::randomx::RandomxError;
use sc_primitives::constants::{
    BLOCK_DIFFICULTY_WINDOW, CHAIN_ID_TESTNET, GENESIS_TIMESTAMP, MAX_BLOCK_SIZE,
    SCHEME_ID_ML_DSA_87, TRANSACTION_SIGNATURE_CONTEXT, TRANSACTION_VERSION,
};
use sc_primitives::{
    Address, Block, BlockCandidate, Hash256, Network, RuleHeights, Share, ShareHeader, Transaction,
    TransactionBody, Wisps,
};
use tokio::runtime::Runtime;

// ---- The stand-in for RandomX ----

/// A header's hash depends on its nonce alone, and meets every difficulty up
/// to the nonce.
pub struct FakePow;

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
        let address = address_from_public_key(SCHEME_ID_ML_DSA_87, &key.public_key());
        Person { key, address }
    }

    pub fn text(&self) -> String {
        encode_address(Network::Testnet, &self.address)
    }
}

/// Three miners, and a fourth who only receives.
pub static PEOPLE: LazyLock<[Person; 4]> = LazyLock::new(|| [1, 2, 3, 4].map(Person::new));

// ---- Small tools ----

/// Where this process keeps its folders.
pub fn place() -> PathBuf {
    std::env::temp_dir().join(format!("scarecrow-test-{}", std::process::id()))
}

/// A folder of its own for a test, removed at the end.
pub struct Folder(pub PathBuf);

impl Folder {
    pub fn new(name: &str) -> Folder {
        let path = place().join(name);
        let _ = std::fs::remove_dir_all(&path);
        // Another test that ends may take the empty place away in this moment.
        // Windows then refuses for a while to make anything in it.
        let deadline = Instant::now() + Duration::from_secs(10);
        while let Err(error) = std::fs::create_dir_all(&path) {
            assert!(Instant::now() < deadline, "{}: {error}", path.display());
            std::thread::sleep(Duration::from_millis(20));
        }
        Folder(path)
    }

    pub fn file(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
        // The last one takes the place with it: it goes only if it is empty.
        let _ = std::fs::remove_dir(place());
    }
}

/// Copies the files of one folder into another, over those that are there.
pub fn copy_files(from: &Path, to: &Path) {
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        std::fs::copy(entry.path(), to.join(entry.file_name())).unwrap();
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

pub fn make_block(
    chain: &Chain,
    miner: Address,
    now: u64,
    transactions: Vec<Transaction>,
) -> Block {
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
pub fn make_share(chain: &Chain, miner: Address, now: u64, stale: bool) -> Share {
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

/// `count` headers of a higher share version on the best block, as after a
/// change of the rules (node Q170). Without `worked` they miss their
/// difficulty, as those after a change of the proof of work do to a node that
/// doesn't know it.
pub fn newer_headers(chain: &Chain, count: usize, worked: bool) -> Vec<Share> {
    let best = chain.best_block();
    let mut window = chain.blocks().difficulty_window(best);
    let mut header = best.block().share_header.clone();
    let mut parent = *best.id();
    let mut headers = Vec::new();
    for height in (best.height() + 1..).take(count) {
        let candidate = BlockCandidate {
            height,
            prev_block: parent,
            tx_root: tx_root(&[]),
            state_root: Hash256::ZERO,
            block_difficulty: next_block_difficulty(&window).unwrap(),
        };
        header.version = chain.rule_heights().newest_share_version() + 1;
        header.share_height += 1;
        header.prev_share = parent;
        header.timestamp += 120;
        header.block_commitment = block_candidate_id(&candidate);
        let work = candidate.block_difficulty / if worked { 1 } else { 2 };
        header.nonce = u64::try_from(work).unwrap();
        parent = share_id(&header);
        window.push(WindowEntry {
            timestamp: header.timestamp,
            difficulty: candidate.block_difficulty,
        });
        if window.len() > BLOCK_DIFFICULTY_WINDOW as usize + 1 {
            window.remove(0);
        }
        headers.push(Share {
            header: header.clone(),
            candidate,
        });
    }
    headers
}

/// Makes a node answer as one that has gone on by `count` blocks under rules
/// today's nodes do not know. Its own chain stays as it is.
pub fn play_newer(node: &mut Node, count: usize) {
    play(node, count, true);
}

/// The same with a proof of work that today's nodes can't confirm.
pub fn play_newer_unconfirmed(node: &mut Node, count: usize) {
    play(node, count, false);
}

fn play(node: &mut Node, count: usize, worked: bool) {
    let newer = newer_headers(node.chain(), count, worked);
    let last = newer.last().expect("at least one");
    let (block, share) = (last.candidate.height, last.header.share_height);
    // The chain it shares with the others, oldest first, then the new part.
    let mut chain: Vec<Share> = node
        .chain()
        .blocks()
        .chain_from(node.chain().best_block().id())
        .map(|stored| Share {
            header: stored.block().share_header.clone(),
            candidate: stored.block().candidate.clone(),
        })
        .collect();
    chain.reverse();
    chain.extend(newer);
    let places: HashMap<Hash256, usize> = chain
        .iter()
        .enumerate()
        .map(|(at, share)| (share_id(&share.header), at))
        .collect();
    node.claim_heights(block, share);
    node.answer_headers_with(Box::new(move |locator| {
        let from = locator
            .iter()
            .find_map(|id| places.get(id))
            .map_or(1, |at| at + 1);
        chain[from..].iter().take(64).cloned().collect()
    }));
}

/// The height of the prepared chain. Its first rewards unlocked at 5,760,
/// and the next ones do at 6,480.
pub const PREPARED_BLOCKS: u64 = 6_450;

/// A chain on which the miners have coins to spend, and the time of its last
/// block. Made once for all tests.
static PREPARED: LazyLock<(Folder, u64)> = LazyLock::new(|| {
    let folder = Folder::new("prepared");
    let miners = [1, 2, 0].map(|index: usize| PEOPLE[index].address);
    let now = chain_of_blocks(&folder, &miners, PREPARED_BLOCKS);
    (folder, now)
});

/// Makes a chain on which every share is a block, two minutes apart, which
/// keeps the difficulty where it is. The miners find them in turn. Returns the
/// time of the last one.
pub fn chain_of_blocks(folder: &Folder, miners: &[Address], blocks: u64) -> u64 {
    let mut chain = Chain::open(Box::new(NativeRuntime), &folder.0).unwrap();
    let mut now = GENESIS_TIMESTAMP;
    for miner in miners.iter().cycle().take(usize::try_from(blocks).unwrap()) {
        now += 120;
        let block = make_block(&chain, *miner, now, Vec::new());
        // To a clock that is ahead the block is old, and need not wait for the
        // disk: some disks take a tenth of a second for each.
        let later = now + 2 * OLD_AFTER_SECS;
        chain.add_block(&block, later, &mut FakePow).unwrap();
    }
    chain.storage().write_out().unwrap();
    now
}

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

/// The rules under which uncles across a lost block count from the first share
/// on (node Q177).
pub const DEEP_UNCLES: RuleHeights = RuleHeights {
    deep_uncles: Some(1),
};

/// Makes a chain under [`DEEP_UNCLES`]. Again and again the second miner's
/// block, with two shares on it, loses to two blocks of the first. The third
/// lists those shares, and finds the rest. Every other time they come late.
/// Returns the time of the last share.
pub fn chain_with_lost_blocks(folder: &Folder, miners: [&Person; 3], times: usize) -> u64 {
    let storage = Storage::open(&folder.0).unwrap();
    let mut chain =
        Chain::with_rule_heights(Box::new(NativeRuntime), storage, DEEP_UNCLES).unwrap();
    let mut now = GENESIS_TIMESTAMP;
    let [winner, loser, lister] = miners.map(|miner| miner.address);
    for time in 0..times {
        let best = *chain.best_share().id();
        let mut add = |on: Hash256, miner: Address, is_block: bool| {
            now += 10;
            let parent = chain.shares().get(&on).unwrap();
            let block = chain.blocks().get(parent.newest_block()).unwrap();
            let share_header = share_header_on(&chain, parent, miner, now).unwrap();
            let candidate = candidate_on(&chain, block, &share_header, &[]).unwrap();
            let mut block = Block {
                share_header,
                candidate,
                transactions: Vec::new(),
            };
            hash_goal(&mut block);
            if is_block {
                return chain.add_block(&block, now, &mut FakePow).unwrap();
            }
            let mut header = block.share_header;
            header.nonce = u64::try_from(header.share_difficulty).unwrap();
            let candidate = block.candidate;
            let share = Share { header, candidate };
            chain.add_share(&share, now, &mut FakePow).unwrap()
        };
        let fork = add(best, lister, false);
        let lose = |add: &mut dyn FnMut(Hash256, Address, bool) -> Hash256| {
            let lost = add(fork, loser, true);
            let lost = add(lost, loser, false);
            add(lost, loser, false);
        };
        let comes_late = time % 2 == 1;
        if !comes_late {
            lose(&mut add);
        }
        let won = add(fork, winner, true);
        let mut last = add(won, winner, true);
        for share in 0..8 {
            // By now its first share is too far below for the first rules too.
            if comes_late && share == 4 {
                lose(&mut add);
            }
            last = add(last, lister, false);
        }
    }
    chain.storage().write_out().unwrap();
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
    /// Taken when the network ends.
    runtime: Option<Runtime>,
    served: Mutex<Option<rpc_server_handle::Handle>>,
    /// The nodes' data directories, if they have any.
    data: Vec<Folder>,
}

mod rpc_server_handle {
    /// Stops the server when it is dropped.
    pub type Handle = Box<dyn std::any::Any + Send>;
}

impl Drop for Net {
    fn drop(&mut self) {
        // A test that is asynchronous itself may not wait for a runtime here.
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

/// A loopback address that no other node of this program has, each in a /24
/// of its own.
fn fresh_ip() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let next = NEXT.fetch_add(1, Ordering::SeqCst);
    format!("127.{}.{}.1", 1 + next / 256, next % 256)
}

fn start_node(mut config: Config, clock: &Arc<TestClock>) -> NodeHandle {
    config.tick = Duration::from_millis(100);
    config.pow_workers = 1;
    let pow = Arc::new(|| Box::new(FakePow) as Box<dyn ProofOfWork>);
    start(config, pow, clock.clone()).unwrap()
}

impl Net {
    /// A network at the genesis block.
    pub fn at_genesis() -> Net {
        Net::start(GENESIS_TIMESTAMP, Network::Testnet.rule_heights(), || None)
    }

    /// A network at the end of the prepared chain.
    pub fn prepared(name: &str) -> Net {
        let (from, now) = &*PREPARED;
        Net::going_on_from(name, from, *now)
    }

    /// A network whose nodes all start from a copy of the chain in `from`.
    pub fn going_on_from(name: &str, from: &Folder, now: u64) -> Net {
        Net::going_on_under(name, from, now, Network::Testnet.rule_heights())
    }

    /// The same under rules that change at other heights.
    pub fn going_on_under(name: &str, from: &Folder, now: u64, heights: RuleHeights) -> Net {
        let mut count = 0;
        Net::start(now, heights, move || {
            count += 1;
            let copy = Folder::new(&format!("{name}-node-{count}"));
            copy_files(&from.0, &copy.0);
            Some(copy)
        })
    }

    fn start(now: u64, heights: RuleHeights, mut data: impl FnMut() -> Option<Folder>) -> Net {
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
            config.rule_heights = heights;
            config.listen = vec![format!("/ip4/{}/tcp/0", fresh_ip()).parse().unwrap()];
            nodes.push(start_node(config, &clock));
            folders.extend(folder);
        }
        let net = Net {
            clock,
            hash_rate: AtomicU64::new(HASH_RATE),
            nodes,
            work: Mutex::new(0),
            runtime: Some(
                tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(2)
                    .enable_all()
                    .build()
                    .unwrap(),
            ),
            served: Mutex::new(None),
            data: folders,
        };
        net.wait_connected(&[0, 1, 2]);
        net
    }

    /// A copy of what a node has on its disk now.
    pub fn copy_of(&self, node: usize, name: &str) -> Folder {
        let (from, copy) = (self.data[node].0.clone(), Folder::new(name));
        let to = copy.0.clone();
        // The node writes nothing while it does this.
        self.call(node, move |node| {
            node.chain().storage().write_out().unwrap();
            copy_files(&from, &to);
        });
        copy
    }

    /// Cuts the power of a node whose disk has only what is in `left`, and
    /// starts it again. Its RPC is not served any more.
    pub fn lose_power(&mut self, node: usize, left: &Folder) {
        self.stop_serving();
        let before = self.nodes.remove(node);
        let mut config = Config::testnet(
            Some(self.data[node].0.clone()),
            self.nodes
                .iter()
                .map(|other| other.listen_address().clone())
                .collect(),
        );
        config.listen = vec![before.listen_address().clone()];
        before.shutdown().unwrap();
        copy_files(&left.0, &self.data[node].0);
        self.nodes.insert(node, start_node(config, &self.clock));
    }

    pub fn call<R: Send + 'static>(
        &self,
        node: usize,
        f: impl FnOnce(&mut Node) -> R + Send + 'static,
    ) -> R {
        self.nodes[node].call(f).expect("the node runs")
    }

    /// Where a node accepts connections, as `--seed` takes it.
    pub fn listen_address(&self, node: usize) -> String {
        self.nodes[node].listen_address().to_string()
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

    pub fn runtime(&self) -> &Runtime {
        self.runtime.as_ref().expect("the network runs")
    }

    /// Serves the first node's read-only RPC. Port 0 takes any.
    pub fn serve(&self, port: u16) -> SocketAddr {
        let context = RpcContext {
            node: self.nodes[0].client(),
            mining: MiningControl::with_miner(|_, _, _, _| Ok(())),
        };
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        let (address, handle) = self
            .runtime()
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
        self.pay(node, from, PEOPLE[to].address, amount);
    }

    /// Sends `amount` from a person to any address, through `node`'s pool.
    pub fn pay(&self, node: usize, from: usize, to: Address, amount: Wisps) {
        self.call(node, move |node| {
            let from = &PEOPLE[from];
            let state = node.chain().best_state();
            let nonce = node
                .pool()
                .next_nonce(&from.address, state.nonce(&from.address));
            let mut transaction = Transaction {
                body: TransactionBody {
                    version: TRANSACTION_VERSION,
                    chain_id: CHAIN_ID_TESTNET,
                    scheme_id: SCHEME_ID_ML_DSA_87,
                    sender: from.address,
                    nonce,
                    recipient: to,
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
