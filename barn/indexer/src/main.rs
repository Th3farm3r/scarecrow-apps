//! `barn-indexer`: follows a Scarecrow node and fills the Barn's database.
//!
//! ```text
//! barn-indexer --node <ip:port> --database <file> [--warnings <file>] [--rebuild]
//! ```
//!
//! - `--node`: the loopback address the node serves with `--rpc-public`.
//! - `--database`: the SQLite file. It is made if it is not there.
//! - `--warnings`: when hashrate warnings are raised and cleared, in the form
//!   of `warnings.json`, which holds what applies without this option.
//! - `--rebuild`: empties the database first and fills it from the genesis
//!   block on.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use barn_indexer::database::Database;
use barn_indexer::follow::{BLOCKS_AT_ONCE, FollowError, catch_up};
use barn_indexer::node::NodeClient;
use barn_indexer::warnings::Thresholds;
use tokio::sync::Notify;
use tokio::time::{sleep, timeout};

const USAGE: &str =
    "usage: barn-indexer --node <ip:port> --database <file> [--warnings <file>] [--rebuild]";

/// How long to wait before connecting again to a node that is gone.
const RECONNECT_AFTER: Duration = Duration::from_secs(2);

/// How long without an event until the indexer looks for itself.
const LOOK_AFTER: Duration = Duration::from_secs(30);

#[derive(Debug, PartialEq, Eq)]
struct Options {
    node: SocketAddr,
    database: PathBuf,
    warnings: Option<PathBuf>,
    rebuild: bool,
}

fn parse(args: impl IntoIterator<Item = String>) -> Result<Options, String> {
    let (mut node, mut database, mut warnings, mut rebuild) = (None, None, None, false);
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value\n{USAGE}"));
        match arg.as_str() {
            "--node" => {
                let text = value()?;
                let address = text
                    .parse()
                    .map_err(|_| format!("--node: {text} is not an IP address and port"))?;
                node = Some(address);
            }
            "--database" => database = Some(PathBuf::from(value()?)),
            "--warnings" => warnings = Some(PathBuf::from(value()?)),
            "--rebuild" => rebuild = true,
            _ => return Err(format!("{arg} is not an option\n{USAGE}")),
        }
    }
    Ok(Options {
        node: node.ok_or(USAGE)?,
        database: database.ok_or(USAGE)?,
        warnings,
        rebuild,
    })
}

fn read_thresholds(path: Option<&Path>) -> Result<Thresholds, String> {
    let Some(path) = path else {
        return Ok(Thresholds::default());
    };
    std::fs::read_to_string(path)
        .map_err(|error| error.to_string())
        .and_then(|text| Thresholds::parse(&text))
        .map_err(|error| format!("{}: {error}", path.display()))
}

fn open(path: &Path, thresholds: Thresholds, rebuild: bool) -> Result<Database, String> {
    let database = if rebuild {
        Database::open_empty(path, thresholds)
    } else {
        Database::open(path, thresholds)
    };
    database.map_err(|error| format!("{}: {error}", path.display()))
}

/// Follows the node until the connection is lost, or something is wrong that
/// connecting again would not mend.
async fn follow(database: &mut Database, address: SocketAddr) -> Result<(), FollowError> {
    let node = NodeClient::connect(address).await?;
    // Subscribed before the first look, so nothing falls in between.
    let mut events = node.events().await?;
    let changed = Notify::new();
    // The events are read while the database is written, so they never pile
    // up. Many of them wake the indexer once.
    let read_events = async {
        while events.next().await.is_some() {
            changed.notify_one();
        }
    };
    let write = async {
        let mut at_tip = false;
        loop {
            let info = catch_up(database, &node, BLOCKS_AT_ONCE).await?;
            if !at_tip {
                at_tip = true;
                tracing::info!("at the node's best block, {}", info.best_block.height);
            }
            let _ = timeout(LOOK_AFTER, changed.notified()).await;
        }
    };
    tokio::select! {
        () = read_events => Ok(()),
        failed = write => failed,
    }
}

async fn run(options: Options) -> Result<(), String> {
    let thresholds = read_thresholds(options.warnings.as_deref())?;
    let mut database = open(&options.database, thresholds, options.rebuild)?;
    loop {
        match follow(&mut database, options.node).await {
            Ok(()) => tracing::warn!("the node closed the connection"),
            Err(FollowError::Node(error)) => tracing::warn!("{error}"),
            Err(error) => return Err(error.to_string()),
        }
        sleep(RECONNECT_AFTER).await;
    }
}

fn main() -> ExitCode {
    tracing_subscriber::fmt().with_ansi(false).init();
    let options = match parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::FAILURE;
        }
    };
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("the runtime did not start: {error}");
            return ExitCode::FAILURE;
        }
    };
    let ended = runtime.block_on(async {
        tokio::select! {
            ended = run(options) => ended,
            // A change that is not finished is undone, as after a crash.
            _ = stop_signal() => Ok(()),
        }
    });
    match ended {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!("{error}");
            ExitCode::FAILURE
        }
    }
}

/// Waits until the system or the keyboard asks the indexer to stop.
async fn stop_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = terminate.recv() => {}
                _ = tokio::signal::ctrl_c() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(text: &str) -> Vec<String> {
        text.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn options_are_read() {
        let options = parse(args(
            "--node 127.0.0.1:9000 --database barn.db --warnings w.json --rebuild",
        ))
        .unwrap();
        assert_eq!(
            options,
            Options {
                node: "127.0.0.1:9000".parse().unwrap(),
                database: "barn.db".into(),
                warnings: Some("w.json".into()),
                rebuild: true,
            }
        );
        assert!(!parse(args("--database a --node [::1]:1")).unwrap().rebuild);
    }

    #[test]
    fn wrong_options_are_refused() {
        for wrong in [
            "",
            "--node 127.0.0.1:9000",
            "--database barn.db",
            "--node here --database barn.db",
            "--node 127.0.0.1:9000 --database",
            "--node 127.0.0.1:9000 --database barn.db --fast",
        ] {
            assert!(parse(args(wrong)).is_err(), "{wrong}");
        }
    }
}
