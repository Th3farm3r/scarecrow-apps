//! The node that comes with the wallet: a program of its own, which the wallet
//! starts, watches and stops.

use std::collections::VecDeque;
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;

use crate::node::NodeClient;

/// Lines of the node's log that are kept in memory.
const LOG_LINES: usize = 500;
/// How long to wait before the node is started again, after each failure in a
/// row.
const WAITS: [u64; 5] = [1, 2, 5, 10, 30];
/// A node that ran this long did not fail at once.
const RAN_WELL: Duration = Duration::from_secs(60);
/// The file that names the node that runs, in case the wallet ends without
/// stopping it.
const RUNNING_FILE: &str = "running-node.json";

/// Why the node ended, as far as its last words tell.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// Another program listens on the port, often another node.
    PortInUse,
    /// Another node uses the same data folder.
    FolderInUse,
    /// RandomX gives wrong results on this computer.
    SelfTest,
    DiskFull,
    /// The program is not where it should be, or cannot be run.
    Program,
    Other,
}

/// What the node does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Stopped,
    Starting,
    /// It runs, with its full RPC at this address.
    Running(SocketAddr),
    /// It ended by itself, and is started again in a while.
    Failed {
        problem: Problem,
        /// Its last words.
        detail: String,
    },
}

/// How to run the node.
#[derive(Clone, Debug)]
pub struct Plan {
    pub program: PathBuf,
    /// The node's data folder.
    pub data_dir: PathBuf,
    /// Where the wallet keeps its own files.
    pub wallet_dir: PathBuf,
    /// Options beside the data folder and the RPC's address.
    pub options: Vec<String>,
}

/// The node that a wallet started, by its process and its RPC.
#[derive(Debug, Deserialize, Serialize)]
struct RunningNode {
    process: u32,
    rpc: SocketAddr,
}

struct Shared {
    plan: Plan,
    state: watch::Sender<State>,
    log: Mutex<VecDeque<String>>,
}

/// The bundled node, kept running until it is stopped.
pub struct Sidecar {
    shared: Arc<Shared>,
    /// Whether it should run. The number changes to start it anew.
    wanted: watch::Sender<Option<u64>>,
    task: tokio::task::JoinHandle<()>,
}

/// Windows' CREATE_NO_WINDOW: no console window beside the wallet's own.
#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

/// What the node's last words say about why it ended.
pub fn problem_in(words: &str) -> Problem {
    let words = words.to_lowercase();
    let says = |parts: &[&str]| parts.iter().any(|part| words.contains(part));
    if says(&["self-test failed"]) {
        Problem::SelfTest
    } else if says(&[
        "no space left",
        "os error 28)",
        "os error 112)",
        "disk is full",
    ]) {
        Problem::DiskFull
    } else if says(&["already open", "cannot acquire lock", "another process"]) {
        Problem::FolderInUse
    } else if says(&[
        "address already in use",
        "address in use",
        "os error 98)",
        "os error 10048)",
    ]) || (says(&["cannot listen on"]) && says(&["os error 10013)"]))
    {
        // Windows gives 10013 when another program keeps the port to itself.
        Problem::PortInUse
    } else {
        Problem::Other
    }
}

fn free_port() -> std::io::Result<SocketAddr> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?.local_addr()
}

impl Sidecar {
    /// Watches over the node. It starts with [`Sidecar::start`].
    pub fn new(plan: Plan) -> Sidecar {
        let shared = Arc::new(Shared {
            plan,
            state: watch::Sender::new(State::Stopped),
            log: Mutex::default(),
        });
        let wanted = watch::Sender::new(None);
        let task = tokio::spawn(keep(shared.clone(), wanted.subscribe()));
        Sidecar {
            shared,
            wanted,
            task,
        }
    }

    pub fn start(&self) {
        self.wanted.send_if_modified(|wanted| {
            let off = wanted.is_none();
            wanted.get_or_insert(0);
            off
        });
    }

    /// Stops the node and starts it again.
    pub fn restart(&self) {
        self.wanted
            .send_modify(|wanted| *wanted = Some(wanted.map_or(0, |run| run + 1)));
    }

    /// Stops the node, without waiting for its end.
    pub fn stop_soon(&self) {
        self.wanted.send_replace(None);
    }

    /// Stops the node, and returns once it has ended.
    pub async fn stop(&self) {
        self.wanted.send_replace(None);
        let mut state = self.state();
        // The task ends only with this value.
        let _ = state.wait_for(|state| *state == State::Stopped).await;
    }

    pub fn state(&self) -> watch::Receiver<State> {
        self.shared.state.subscribe()
    }

    /// The end of the node's log.
    pub fn log(&self) -> Vec<String> {
        self.shared.log().iter().cloned().collect()
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        // The node ends with the task: see `kill_on_drop`.
        self.task.abort();
    }
}

impl Shared {
    fn log(&self) -> MutexGuard<'_, VecDeque<String>> {
        self.log.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn running_file(&self) -> PathBuf {
        self.plan.wallet_dir.join(RUNNING_FILE)
    }
}

/// Keeps the node as it is wanted.
async fn keep(shared: Arc<Shared>, mut wanted: watch::Receiver<Option<u64>>) {
    let mut failures = 0;
    loop {
        let Some(run) = *wanted.borrow_and_update() else {
            shared.state.send_replace(State::Stopped);
            failures = 0;
            if wanted.changed().await.is_err() {
                return;
            }
            continue;
        };
        shared.state.send_replace(State::Starting);
        let began = tokio::time::Instant::now();
        let unwanted = async {
            // An error is the wallet's end, which is unwanted too.
            let _ = wanted.wait_for(|wanted| *wanted != Some(run)).await;
        };
        let Some((problem, detail)) = run_once(&shared, unwanted).await else {
            continue;
        };
        if began.elapsed() >= RAN_WELL {
            failures = 0;
        }
        tracing::warn!("the node ended: {detail}");
        shared.state.send_replace(State::Failed { problem, detail });
        let wait = Duration::from_secs(WAITS[failures.min(WAITS.len() - 1)]);
        failures += 1;
        tokio::select! {
            () = tokio::time::sleep(wait) => {}
            _ = wanted.wait_for(|wanted| *wanted != Some(run)) => {}
        }
    }
}

/// Runs the node until it ends by itself, and says why it did. Once it is
/// `unwanted`, it is stopped, and there is nothing to say.
async fn run_once(
    shared: &Arc<Shared>,
    unwanted: impl Future<Output = ()>,
) -> Option<(Problem, String)> {
    let plan = &shared.plan;
    end_leftover(shared).await;
    let rpc = match free_port() {
        Ok(rpc) => rpc,
        Err(error) => return Some((Problem::Other, error.to_string())),
    };
    let mut command = Command::new(&plan.program);
    command
        .arg("--data-dir")
        .arg(&plan.data_dir)
        .arg("--rpc-bind")
        .arg(rpc.to_string())
        .args(&plan.options)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(NO_WINDOW);
    // A wallet that is killed or crashes leaves no node mining (Q84).
    scarecrow_tied::tie(command.as_std_mut());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return Some((Problem::Program, error.to_string())),
    };
    #[cfg(windows)]
    if let Some(process) = child.raw_handle()
        && let Err(error) = scarecrow_tied::tied(process)
    {
        // The node runs untied: a wallet that ends without stopping it
        // still ends it at its next start, by the running file.
        tracing::warn!("the node could not be tied to the wallet: {error}");
    }
    if let Some(process) = child.id() {
        let running = RunningNode { process, rpc };
        if let Ok(text) = serde_json::to_string(&running) {
            // Without the file, a node that outlives the wallet is found by
            // its folder being in use.
            let _ = std::fs::write(shared.running_file(), text);
        }
    }
    let words = child.stderr.take().expect("the pipe was asked for");
    let reading = async {
        let mut lines = BufReader::new(words).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut log = shared.log();
            if log.len() == LOG_LINES {
                log.pop_front();
            }
            log.push_back(line);
        }
    };
    let answering = async {
        // The token is written just before the RPC answers.
        while NodeClient::connect(rpc, &plan.data_dir).await.is_err() {
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        shared.state.send_replace(State::Running(rpc));
        std::future::pending::<()>().await;
    };
    shared.log().clear();
    tokio::select! {
        () = reading => {}
        () = answering => {}
        () = unwanted => {
            // The node's database is whole after every commit, so it may end
            // at any time.
            let _ = child.kill().await;
            let _ = std::fs::remove_file(shared.running_file());
            return None;
        }
    }
    // Its output is closed, so it has ended or is about to.
    let status = child.wait().await;
    let _ = std::fs::remove_file(shared.running_file());
    let words = shared
        .log()
        .iter()
        .rev()
        .take(5)
        .rev()
        .cloned()
        .collect::<Vec<_>>()
        .join("\n");
    let detail = match (words.is_empty(), status) {
        (false, _) => words.clone(),
        (true, Ok(status)) => status.to_string(),
        (true, Err(error)) => error.to_string(),
    };
    Some((problem_in(&words), detail))
}

/// Ends a node that an earlier run of the wallet left behind, when the wallet
/// was killed. Only a node that has this folder's token is taken for it.
async fn end_leftover(shared: &Shared) {
    let file = shared.running_file();
    let Ok(text) = std::fs::read_to_string(&file) else {
        return;
    };
    if let Ok(RunningNode { process, rpc }) = serde_json::from_str(&text)
        && let Ok(node) = NodeClient::connect(rpc, &shared.plan.data_dir).await
        && node.info().await.is_ok()
    {
        tracing::warn!("a node from before is still running; it is ended first");
        let _ = end_process(process).await;
        for _ in 0..100 {
            if !node.is_connected() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    let _ = std::fs::remove_file(file);
}

async fn end_process(process: u32) -> std::io::Result<()> {
    let process = process.to_string();
    let mut command = if cfg!(windows) {
        let mut command = Command::new("taskkill");
        command.args(["/F", "/PID", &process]);
        command
    } else {
        let mut command = Command::new("kill");
        command.args(["-KILL", &process]);
        command
    };
    #[cfg(windows)]
    command.creation_flags(NO_WINDOW);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map(|_| ())
}

/// Where the bundled node's program is: beside the wallet's own.
pub fn bundled_program() -> std::io::Result<PathBuf> {
    let own = std::env::current_exe()?;
    let folder = own.parent().unwrap_or(Path::new("."));
    Ok(folder.join(if cfg!(windows) {
        "scarecrowd.exe"
    } else {
        "scarecrowd"
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The node's and the systems' own words.
    #[test]
    fn the_node_s_last_words_tell_what_is_wrong() {
        for (words, problem) in [
            (
                "the node did not start: network: cannot listen on /ip4/0.0.0.0/tcp/28280: \
                 Address already in use (os error 98)",
                Problem::PortInUse,
            ),
            (
                "the node did not start: network: cannot listen on /ip4/0.0.0.0/tcp/28280: Only \
                 one usage of each socket address (protocol/network address/port) is normally \
                 permitted. (os error 10048)",
                Problem::PortInUse,
            ),
            (
                "the node did not start: network: cannot listen on /ip4/0.0.0.0/tcp/28280: An \
                 attempt was made to access a socket in a way forbidden by its access \
                 permissions. (os error 10013)",
                Problem::PortInUse,
            ),
            (
                "the node did not start: database error: Database already open. Cannot acquire \
                 lock.",
                Problem::FolderInUse,
            ),
            (
                "RandomX self-test failed: the hash is wrong",
                Problem::SelfTest,
            ),
            (
                "the node stopped: database error: I/O error: No space left on device (os error \
                 28)",
                Problem::DiskFull,
            ),
            (
                "database error: There is not enough space on the disk. (os error 112)",
                Problem::DiskFull,
            ),
            ("the node stopped: something else", Problem::Other),
            ("", Problem::Other),
        ] {
            assert_eq!(problem_in(words), problem, "{words}");
        }
    }
}
