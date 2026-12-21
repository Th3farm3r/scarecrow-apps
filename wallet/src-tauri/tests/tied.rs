//! A wallet that is killed or crashes leaves no node behind (DECISIONS.md,
//! Q84): the audit's case was a node that went on mining with nobody to see
//! it, until the wallet's next start.

mod common;

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use common::stand_in;
use local_network::Folder;
use scarecrow_wallet::sidecar::{Plan, Sidecar, State};

const TEST: &str = "a_node_ends_with_a_wallet_that_is_killed";
/// Set in the copy of this test that plays the wallet: its folder.
const WALLET: &str = "SCARECROW_TEST_WALLET_FOLDER";

/// The wallet: starts its node, says so, and waits to be killed.
fn be_the_wallet(folder: &Path) {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let sidecar = Sidecar::new(Plan {
            program: stand_in(),
            data_dir: folder.join("node"),
            wallet_dir: folder.to_path_buf(),
            options: Vec::new(),
        });
        sidecar.start();
        let mut state = sidecar.state();
        state
            .wait_for(|state| matches!(state, State::Running(_)))
            .await
            .unwrap();
        std::fs::write(folder.join("ready"), "").unwrap();
        std::future::pending::<()>().await;
    });
}

fn node_process(folder: &Path) -> u32 {
    let text = std::fs::read_to_string(folder.join("running-node.json")).unwrap();
    let found: serde_json::Value = serde_json::from_str(&text).unwrap();
    u32::try_from(found["process"].as_u64().unwrap()).unwrap()
}

/// Whether the process runs. One that has ended but was not yet taken away
/// by its new parent does not.
fn runs(process: u32) -> bool {
    if cfg!(windows) {
        let listed = Command::new("tasklist")
            .args(["/FI", &format!("PID eq {process}"), "/NH", "/FO", "CSV"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&listed.stdout).contains(&format!("\"{process}\""))
    } else {
        std::fs::read_to_string(format!("/proc/{process}/stat"))
            .ok()
            .and_then(|stat| {
                let state = stat.rsplit_once(") ")?.1.chars().next()?;
                Some(state != 'Z' && state != 'X')
            })
            .unwrap_or(false)
    }
}

fn kill(process: u32) {
    let _ = if cfg!(windows) {
        Command::new("taskkill")
            .args(["/F", "/PID", &process.to_string()])
            .status()
    } else {
        Command::new("kill")
            .args(["-KILL", &process.to_string()])
            .status()
    };
}

#[test]
fn a_node_ends_with_a_wallet_that_is_killed() {
    if let Some(folder) = std::env::var_os(WALLET) {
        be_the_wallet(&PathBuf::from(folder));
        return;
    }
    let folder = Folder::new("tied");
    let mut wallet = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", TEST, "--nocapture", "--test-threads=1"])
        .env(WALLET, &folder.0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let started = Instant::now();
    while !folder.0.join("ready").exists() {
        assert!(
            started.elapsed() < Duration::from_secs(60),
            "the wallet's node did not start"
        );
        assert!(wallet.try_wait().unwrap().is_none(), "the wallet ended");
        std::thread::sleep(Duration::from_millis(100));
    }
    let node = node_process(&folder.0);
    assert!(runs(node));

    // As a crash, or the task manager: no time to stop anything.
    wallet.kill().unwrap();
    wallet.wait().unwrap();
    let killed = Instant::now();
    while runs(node) && killed.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(100));
    }
    let left = runs(node);
    // Nothing is left behind by the test itself.
    kill(node);
    assert!(
        !left,
        "the node runs on {} s after its wallet was killed",
        killed.elapsed().as_secs()
    );
}
