//! A stand-in for `scarecrowd` in the wallet's tests. It is a real node with
//! the same options, token and RPC, but with a stand-in for RandomX: it joins
//! a local network, and its miner finds shares at once.
//!
//! Its clock is far ahead, so that it takes the local network's timestamps.
//! What it mines is stamped 10 seconds after the best share.
//!
//! The wallet program names no seeds. `LOCAL_NETWORK_SEED` does it here.
//!
//! `LOCAL_NETWORK_STARTS_IN` or `--starts-in`, in seconds, plays a network that has not
//! started yet: the miner waits as the real one does, until that long after
//! the stand-in started.
//!
//! `LOCAL_NETWORK_WAITS_FOR` or `--waits-for`, such as `peers:20` or `catching_up:20`, plays a
//! miner that waits that many seconds for the network after it is switched
//! on, as the real one does without a peer or while its node catches up.
//!
//! `--newer-blocks 60` plays a node that has gone on by that many blocks
//! under rules today's nodes do not know (node Q170).
//!
//! `LOCAL_NETWORK_HURRIES` or `--hurries`, with `yes`, lets ten minutes pass on its
//! clock every second, for what a node does only after half an hour.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use local_network::{FakePow, make_block, make_share, play_newer};
use sc_net::{Clock, Config, SystemClock, start};
use sc_node::mining_control::MiningControl;
use sc_node::mining_gate::Waits;
use sc_node::rpc::RpcContext;
use sc_node::rpc_server::{self, Cookie, Endpoint};
use sc_pow::ProofOfWork;

/// As on the network, where shares come every 10 seconds and blocks every two
/// minutes.
const SHARES_IN_A_BLOCK: u64 = 12;

struct FarAhead {
    /// When it began to hurry, if it does.
    hurries_since: Option<Instant>,
}

impl Clock for FarAhead {
    fn now(&self) -> u64 {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
        let hurried = self
            .hurries_since
            .map_or(0, |since| since.elapsed().as_millis() * 6 / 10);
        now.as_secs() + 1000 * 24 * 60 * 60 + u64::try_from(hurried).unwrap()
    }
}

/// Reads `peers:20` or `catching_up:20`.
fn waits_for_from(text: &str) -> Result<(Waits, Duration), String> {
    let (why, seconds) = text.split_once(':').ok_or("--waits-for: why:seconds")?;
    let why = match why {
        "peers" => Waits::Peers,
        "catching_up" => Waits::CatchingUp,
        "outdated" => Waits::Outdated,
        _ => return Err(format!("--waits-for: {why} is no reason")),
    };
    let seconds: u64 = seconds.parse().map_err(|_| "a bad number of seconds")?;
    Ok((why, Duration::from_secs(seconds)))
}

fn run() -> Result<(), String> {
    let mut data_dir = None;
    let mut rpc: Option<SocketAddr> = None;
    let mut listen: SocketAddr = ([127, 0, 0, 1], 0).into();
    let mut seeds = Vec::new();
    let mut starts_in: u64 = match std::env::var("LOCAL_NETWORK_STARTS_IN") {
        Ok(seconds) => seconds.parse().map_err(|_| "a bad number of seconds")?,
        Err(_) => 0,
    };
    let mut waits_for = match std::env::var("LOCAL_NETWORK_WAITS_FOR") {
        Ok(text) => Some(waits_for_from(&text)?),
        Err(_) => None,
    };
    let mut newer_blocks: usize = 0;
    let mut hurries = std::env::var("LOCAL_NETWORK_HURRIES").is_ok_and(|text| text == "yes");
    if let Ok(seed) = std::env::var("LOCAL_NETWORK_SEED") {
        seeds.push(seed.parse().map_err(|_| "a bad seed")?);
    }
    let mut args = std::env::args().skip(1);
    while let Some(name) = args.next() {
        let value = args.next().ok_or(format!("{name} needs a value"))?;
        match name.as_str() {
            "--data-dir" => data_dir = Some(PathBuf::from(value)),
            "--rpc-bind" => rpc = Some(value.parse().map_err(|_| "a bad address")?),
            "--listen" => listen = value.parse().map_err(|_| "a bad address")?,
            "--seed" => seeds.push(value.parse().map_err(|_| "a bad seed")?),
            "--starts-in" => starts_in = value.parse().map_err(|_| "a bad number of seconds")?,
            "--hurries" => hurries = value == "yes",
            "--newer-blocks" => {
                newer_blocks = value.parse().map_err(|_| "a bad number of blocks")?;
            }
            "--waits-for" => waits_for = Some(waits_for_from(&value)?),
            _ => return Err(format!("unknown option {name}")),
        }
    }
    let data_dir = data_dir.ok_or("--data-dir is missing")?;
    let rpc = rpc.ok_or("--rpc-bind is missing")?;

    let mut config = Config::testnet(Some(data_dir.clone()), seeds);
    config.listen = vec![
        format!("/ip4/{}/tcp/{}", listen.ip(), listen.port())
            .parse()
            .expect("a valid address"),
    ];
    config.tick = Duration::from_millis(100);
    let pow = Arc::new(|| Box::new(FakePow) as Box<dyn ProofOfWork>);
    let clock = FarAhead {
        hurries_since: hurries.then(Instant::now),
    };
    let handle = start(config, pow, Arc::new(clock))
        .map_err(|error| format!("the node did not start: {error}"))?;
    if newer_blocks > 0 {
        handle.call(move |node| play_newer(node, newer_blocks));
    }
    eprintln!("a stand-in node listens on {}", handle.listen_address());

    let node = handle.client();
    let begins = SystemClock.now() + starts_in;
    let mining = MiningControl::with_miner(move |address, threads, stop, stats| {
        if !sc_node::mining::wait_for_start(&SystemClock, begins, stop, stats, |_| Ok(()))? {
            return Ok(());
        }
        if let Some((why, span)) = waits_for {
            stats.set_waits(Some(why));
            let until = std::time::Instant::now() + span;
            while std::time::Instant::now() < until {
                if stop.load(Ordering::Relaxed) {
                    stats.set_waits(None);
                    return Ok(());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            stats.set_waits(None);
        }
        let mut found = 0u64;
        while !stop.load(Ordering::Relaxed) {
            found += 1;
            let is_block = found.is_multiple_of(SHARES_IN_A_BLOCK);
            let sent = node.call(move |node| {
                let chain = node.chain();
                let now = chain.best_share().header().timestamp + 10;
                if !is_block {
                    let share = make_share(chain, address, now, false);
                    return node.submit_share(share).is_ok();
                }
                let transactions = node.pool().select(
                    chain.best_state(),
                    chain.runtime(),
                    node.network(),
                    100_000,
                );
                let block = make_block(chain, address, now, transactions);
                node.submit_block(block).is_ok()
            });
            if sent != Some(true) {
                eprintln!("the node did not take what the miner found");
                break;
            }
            // As a real miner counts them, so that the hashrate is not zero.
            stats.add_hashes(threads as u64 * 100);
            let kind = if is_block {
                &stats.blocks
            } else {
                &stats.shares
            };
            kind.fetch_add(1, Ordering::Relaxed);
            std::thread::sleep(Duration::from_millis(50));
        }
        Ok(())
    });
    let cookie = Cookie::create(&data_dir).map_err(|error| error.to_string())?;
    let context = RpcContext {
        node: handle.client(),
        mining,
    };
    let runtime = tokio::runtime::Runtime::new().map_err(|error| error.to_string())?;
    let _served = runtime
        .block_on(rpc_server::serve(rpc, context, Endpoint::Local(cookie)))
        .map_err(|error| format!("RPC on {rpc}: {error}"))?;
    handle.wait().map_err(|error| error.to_string())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
