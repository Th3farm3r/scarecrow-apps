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
    /// When the wallet was last restored from its words on this computer, or
    /// lost its records or its settings, in seconds since 1970. Backups
    /// made before then that the wallet can read are never pushed out by
    /// its own backups, until one is made by hand (DECISIONS.md, Q83). Only
    /// the wallet sets it: what the interface sends is not taken. Written
    /// only when set, so that backups, which carry the settings, stay as
    /// they were.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restored_at: Option<u64>,
    /// Read from the settings of earlier versions, and not used (Q83).
    #[serde(skip_serializing)]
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
            restored_at: None,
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
    /// Reads the settings. A file that is missing gives the defaults. One
    /// that is there and cannot be read gives them too, and counts as a
    /// restore, so that the backups from before are kept (Q83).
    pub fn load(path: &Path) -> Settings {
        let Ok(bytes) = std::fs::read(path) else {
            return Settings::default();
        };
        match serde_json::from_slice::<Settings>(&bytes) {
            Ok(settings) => settings.within_limits(),
            Err(_) => Settings {
                restored_at: Some(
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map_or(0, |since| since.as_secs()),
                ),
                ..Settings::default()
            },
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    /// Settings that are there and cannot be read count as a restore, and
    /// missing ones do not (DECISIONS.md, Q83).
    #[test]
    fn unreadable_settings_count_as_a_restore() {
        let folder =
            std::env::temp_dir().join(format!("scarecrow-settings-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let path = folder.join("settings.json");
        let _ = std::fs::remove_file(&path);
        assert_eq!(Settings::load(&path), Settings::default());
        std::fs::write(&path, "{ not json").unwrap();
        let loaded = Settings::load(&path);
        assert!(loaded.restored_at.is_some());
        assert_eq!(
            Settings {
                restored_at: None,
                ..loaded
            },
            Settings::default()
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Backups carry the settings: the time is written only when set, and
    /// the hold of earlier versions is read and never written, so a backup
    /// made now opens in a wallet of rc.4.
    #[test]
    fn the_restore_time_is_written_only_when_set() {
        let written = serde_json::to_value(Settings::default()).unwrap();
        assert!(written.get("restored_at").is_none());
        assert!(written.get("hold_backups").is_none());
        let set = Settings {
            restored_at: Some(7),
            ..Settings::default()
        };
        let written = serde_json::to_value(&set).unwrap();
        assert_eq!(written["restored_at"], 7);
        let back: Settings = serde_json::from_value(written).unwrap();
        assert_eq!(back, set);
        let old: Settings = serde_json::from_str(r#"{"hold_backups":true}"#).unwrap();
        assert!(old.hold_backups);
    }
}
