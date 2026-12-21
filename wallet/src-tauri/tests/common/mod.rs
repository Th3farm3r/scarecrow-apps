//! What the wallet's tests share.

#![allow(dead_code)]

use std::path::PathBuf;

/// The stand-in for `scarecrowd`, which `ci/check.sh` builds before the tests.
pub fn stand_in() -> PathBuf {
    let name = format!("stand-in-scarecrowd{}", std::env::consts::EXE_SUFFIX);
    std::env::current_exe()
        .unwrap()
        .ancestors()
        .map(|folder| folder.join(&name))
        .find(|program| program.is_file())
        .expect("run `cargo build -p local-network` first")
}

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use local_network::{Folder, Net, chain_of_blocks};
use sc_crypto::decode_address;
use sc_primitives::{Address, Network};
use scarecrow_wallet::engine::{Engine, Setup};
use scarecrow_wallet::status::{NodeState, Status};
use scarecrow_wallet::vault::Vault;
use zeroize::Zeroizing;

pub fn secret(text: &str) -> Zeroizing<String> {
    Zeroizing::new(text.to_string())
}

/// A wallet in `folder` whose node knows the first node of `net`.
pub fn wallet(folder: &Folder, net: &Net) -> Arc<Engine> {
    wallet_with(folder, net, || false)
}

pub fn wallet_with(folder: &Folder, net: &Net, on_battery: fn() -> bool) -> Arc<Engine> {
    Engine::start(Setup {
        folder: folder.0.clone(),
        program: stand_in(),
        node_options: vec!["--seed".into(), net.listen_address(0)],
        on_battery,
        idle: || None,
        backups: folder.0.join("backups"),
    })
    .unwrap()
}

/// Waits until the wallet's status is as it should be, and returns it. The time
/// is for a slow machine where several wallets sync at once. GitHub's Windows
/// runners differ by three times from one run to the next, so they get twice
/// as long (Q89).
pub async fn wait(engine: &Engine, what: &str, is: impl FnMut(&Status) -> bool) -> Status {
    let seconds = if cfg!(windows) { 600 } else { 300 };
    let mut status = engine.status();
    let waiting = tokio::time::timeout(Duration::from_secs(seconds), status.wait_for(is));
    let found = waiting.await.map(|found| found.unwrap().clone());
    found.unwrap_or_else(|_| panic!("{what}: {:#?}", *engine.status().borrow()))
}

/// The addresses of the wallet with this phrase.
pub fn addresses_of(phrase: &str, count: u32) -> Vec<Address> {
    static MADE: AtomicU32 = AtomicU32::new(0);
    let made = MADE.fetch_add(1, Ordering::Relaxed);
    let folder = Folder::new(&format!("addresses-of-{made}"));
    let vault = Vault::new(folder.file("wallet.dat"));
    vault.restore(phrase, "a passphrase").unwrap();
    vault
        .addresses(0..count)
        .unwrap()
        .iter()
        .map(|address| decode_address(Network::Testnet, address).unwrap())
        .collect()
}

/// A network on whose chain these miners found every block in turn, enough of
/// them that the first rewards are unlocked.
pub fn network_mined_by(name: &str, miners: &[Address]) -> Net {
    let history = Folder::new(&format!("{name}-history"));
    let now = chain_of_blocks(&history, miners, local_network::PREPARED_BLOCKS);
    Net::going_on_from(name, &history, now)
}

/// The process of the node that the wallet in `folder` started.
pub fn node_process(folder: &Folder) -> Option<u64> {
    let text = std::fs::read_to_string(folder.file("running-node.json")).ok()?;
    let running: serde_json::Value = serde_json::from_str(&text).ok()?;
    running["process"].as_u64()
}

/// Restarts the wallet's node, and returns once another process runs.
pub async fn restart(engine: &Engine, folder: &Folder) {
    let before = node_process(folder).expect("a node runs");
    engine.restart_node().unwrap();
    assert_eq!(engine.status().borrow().node.state, NodeState::Starting);
    let start = std::time::Instant::now();
    while node_process(folder).is_none_or(|process| process == before) {
        assert!(start.elapsed() < Duration::from_secs(30), "no new node");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// A node that the wallet did not start. It ends with the test.
pub struct OtherNode(pub std::process::Child);

impl OtherNode {
    pub fn start(folder: &std::path::Path, rpc: std::net::SocketAddr, seed: &str) -> OtherNode {
        let node = std::process::Command::new(stand_in())
            .arg("--data-dir")
            .arg(folder)
            .args(["--rpc-bind", &rpc.to_string(), "--seed", seed])
            .stderr(std::process::Stdio::null())
            .spawn();
        OtherNode(node.unwrap())
    }
}

impl Drop for OtherNode {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// A port nobody uses now.
pub fn free_port() -> std::net::SocketAddr {
    let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    free.local_addr().unwrap()
}
