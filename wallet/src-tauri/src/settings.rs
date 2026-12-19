//! What the person has chosen. It is kept in a file of its own.

use crate::engine::Tell;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Dark,
    Light,
}

/// What closing the window does to the node and the miner.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OnClose {
    #[default]
    Ask,
    Stop,
    Keep,
}

/// A node the person runs, used in place of the bundled one.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct OwnNode {
    pub data_dir: PathBuf,
    pub rpc: SocketAddr,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub theme: Theme,
    /// Minutes without use until the wallet locks.
    pub auto_lock_minutes: u32,
    pub on_close: OnClose,
    /// The miner's threads. None is half the cores.
    pub threads: Option<u32>,
    pub pause_on_battery: bool,
    pub own_node: Option<OwnNode>,
    /// Every amount is shown as dots: in the window, the tray and the
    /// notifications.
    pub hide_amounts: bool,
    /// A backup file after each change.
    pub back_up_after_changes: bool,
    /// Where backups go. None is the documents folder's `Scarecrow`.
    pub backup_folder: Option<PathBuf>,
    /// When the paper of 24 words was last checked, in seconds since 1970.
    /// Making or restoring the wallet counts.
    pub paper_checked: Option<u64>,
    /// After a restore from the words, with backups from before in the
    /// folder: no backup is made by itself until one is brought back or the
    /// person backs up by hand, so the older ones are not pushed out.
    pub hold_backups: bool,
    /// Bytes a second for the node's answers to nodes that catch up, or
    /// none. The node forgets it at a restart, so the wallet sets it at
    /// each connection.
    pub upload_limit: Option<u64>,
    /// What the desktop is told.
    pub tell: Tell,
    /// Mining only while nobody uses the computer, where the system can tell.
    pub only_when_away: bool,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            theme: Theme::Dark,
            auto_lock_minutes: 15,
            on_close: OnClose::Ask,
            threads: None,
            pause_on_battery: true,
            own_node: None,
            hide_amounts: false,
            back_up_after_changes: true,
            backup_folder: None,
            paper_checked: None,
            hold_backups: false,
            upload_limit: None,
            tell: Tell::default(),
            only_when_away: false,
        }
    }
}

/// How many threads can mine: one for each core the system shows.
pub fn cores() -> u32 {
    std::thread::available_parallelism().map_or(1, |cores| u32::try_from(cores.get()).unwrap_or(1))
}

impl Settings {
    /// Reads the settings. A file that is missing or cannot be read gives the
    /// defaults.
    pub fn load(path: &Path) -> Settings {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .map_or_else(Settings::default, Settings::within_limits)
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let new = path.with_extension("new");
        std::fs::write(&new, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(new, path)
    }

    /// The same settings, with every number in its range.
    pub fn within_limits(mut self) -> Settings {
        self.auto_lock_minutes = self.auto_lock_minutes.clamp(1, 24 * 60);
        self.threads = self.threads.map(|threads| threads.clamp(1, cores()));
        self
    }

    pub fn miner_threads(&self) -> u32 {
        self.threads.unwrap_or_else(|| (cores() / 2).max(1))
    }
}
