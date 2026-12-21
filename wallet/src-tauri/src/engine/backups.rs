//! Backups and the paper: what the engine keeps beside the 24 words.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use zeroize::Zeroizing;

use super::{Engine, Trouble, aside, held, now, trouble};
use crate::backup::{self, BackupError, Contents, Label, Note, Summary};
use crate::vault::{VaultError, WORDS_ASKED};

/// How many wrong tries before other places are asked.
const TRIES: u8 = 3;
/// After how long Home asks to look at the paper again: about six months.
pub const PAPER_AGAIN: u64 = 182 * 86_400;

/// What the engine remembers of backups while it runs.
#[derive(Default)]
pub struct Keeping {
    /// A change was made while the wallet was locked.
    waiting: bool,
    /// Why the last backup failed.
    trouble: Option<String>,
    /// The places of the paper being checked, and the wrong tries.
    paper: Option<([usize; WORDS_ASKED], u8)>,
}

impl From<BackupError> for Trouble {
    fn from(error: BackupError) -> Trouble {
        trouble(error.to_string())
    }
}

/// One backup file, for the screen.
#[derive(Clone, Debug, Serialize)]
pub struct FileView {
    pub name: String,
    pub path: String,
    pub made: u64,
    /// Whether it opens with this wallet's words; None while locked.
    pub opens: Option<bool>,
}

/// The backup tab.
#[derive(Clone, Debug, Serialize)]
pub struct BackupView {
    pub folder: String,
    /// Backups wait until one from before is brought back, or one is made
    /// by hand.
    pub held: bool,
    pub files: Vec<FileView>,
    /// A change waits for the next unlock.
    pub waiting: bool,
    pub trouble: Option<String>,
    pub paper_checked: Option<u64>,
    /// Home asks to look at the paper.
    pub paper_due: bool,
}

/// The answer to three words.
#[derive(Clone, Debug, Serialize)]
pub struct PaperAnswer {
    pub right: bool,
    /// After too many wrong tries, the places to ask now.
    pub places: [usize; WORDS_ASKED],
}

impl Engine {
    fn keeping(&self) -> std::sync::MutexGuard<'_, Keeping> {
        held(&self.keeping)
    }

    /// Where backups go.
    pub fn backup_folder(&self) -> PathBuf {
        held(&self.settings)
            .backup_folder
            .clone()
            .unwrap_or_else(|| self.backups.clone())
    }

    /// Everything a backup holds, from the records and the settings.
    fn contents(&self) -> Result<Contents, Trouble> {
        let records = self.records();
        let labels: Vec<Label> = records
            .addresses()?
            .into_iter()
            .filter(|own| !own.label.is_empty())
            .map(|own| Label {
                number: own.number,
                label: own.label,
            })
            .collect();
        // The addresses given out, and any with a label.
        let given = records
            .addresses_given_out()?
            .last()
            .map_or(1, |own| own.number + 1);
        let addresses = labels
            .iter()
            .map(|label| label.number + 1)
            .fold(given, u32::max);
        let contacts = records.contacts()?;
        let notes = records
            .notes()?
            .into_iter()
            .map(|(transaction, note)| Note { transaction, note })
            .collect();
        drop(records);
        let mut settings = self.settings();
        // What belongs to this computer stays on it.
        settings.own_node = None;
        settings.backup_folder = None;
        settings.threads = None;
        settings.restored_at = None;
        settings.hold_backups = false;
        settings.upload_limit = None;
        Ok(Contents {
            made: now(),
            addresses: addresses.max(1),
            labels,
            contacts,
            notes,
            settings,
        })
    }

    /// The key of backups, while the wallet is unlocked.
    fn backup_key(&self) -> Result<Zeroizing<[u8; 32]>, Trouble> {
        Ok(self.vault.backup_key()?)
    }

    /// Makes a backup by hand. From then on the backups from before the
    /// last restore may be pushed out like any other (Q83).
    pub fn back_up_by_hand(&self) -> Result<Option<String>, Trouble> {
        let made = self.back_up()?;
        if made.is_some() {
            self.set_restored_at(None);
        }
        Ok(made)
    }

    fn set_restored_at(&self, at: Option<u64>) {
        let mut settings = self.settings();
        if settings.restored_at != at {
            settings.restored_at = at;
            let _ = self.save_settings_quietly(settings);
        }
    }

    /// The wallet was restored from its words, or lost its records: the
    /// backups made before now are kept from being pushed out by its own,
    /// until one is made by hand (Q83).
    pub(super) fn restored_now(&self) {
        self.set_restored_at(Some(now()));
    }

    /// Settings that a backup does not need to follow: no backup is made.
    pub(super) fn save_settings_quietly(
        &self,
        settings: crate::settings::Settings,
    ) -> Result<(), Trouble> {
        settings
            .save(&self.folder.join("settings.json"))
            .map_err(|error| trouble(format!("The settings could not be kept: {error}.")))?;
        *held(&self.settings) = settings;
        Ok(())
    }

    /// Makes a backup now. While locked, it waits for the unlock.
    pub fn back_up(&self) -> Result<Option<String>, Trouble> {
        let key = match self.backup_key() {
            Ok(key) => key,
            Err(_) if !self.vault.is_unlocked() => {
                self.keeping().waiting = true;
                return Ok(None);
            }
            Err(error) => return Err(error),
        };
        let contents = self.contents()?;
        let spare_before = held(&self.settings).restored_at;
        let made = backup::write(&self.backup_folder(), &contents, &key, spare_before);
        let mut keeping = self.keeping();
        match made {
            Ok(path) => {
                keeping.waiting = false;
                keeping.trouble = None;
                Ok(Some(path.display().to_string()))
            }
            Err(error) => {
                keeping.trouble = Some(error.to_string());
                Err(error.into())
            }
        }
    }

    /// Something a backup holds has changed.
    pub(super) fn kept_things_changed(&self) {
        let settings = held(&self.settings).clone();
        if settings.back_up_after_changes {
            // A failure shows on the backup tab.
            let _ = self.back_up();
        }
    }

    /// After an unlock: a change made while locked is backed up now.
    pub(super) fn back_up_if_waiting(&self) {
        if self.keeping().waiting {
            let _ = self.back_up();
        }
    }

    pub fn backup_view(&self) -> BackupView {
        let key = self.backup_key().ok();
        let files: Vec<FileView> = backup::made(&self.backup_folder())
            .into_iter()
            .map(|made| FileView {
                opens: key
                    .as_ref()
                    .map(|key| backup::read(Path::new(&made.path), key).is_ok()),
                name: made.name,
                path: made.path,
                made: made.made,
            })
            .collect();
        // Backups from before the last restore are in the folder, and kept.
        let restored_at = held(&self.settings).restored_at;
        let held_back = restored_at.is_some_and(|at| {
            files
                .iter()
                .any(|file| file.made < at && file.opens != Some(false))
        });
        let keeping = self.keeping();
        let paper_checked = held(&self.settings).paper_checked;
        BackupView {
            folder: self.backup_folder().display().to_string(),
            held: held_back,
            files,
            waiting: keeping.waiting,
            trouble: keeping.trouble.clone(),
            paper_checked,
            paper_due: paper_checked.is_some_and(|at| now().saturating_sub(at) > PAPER_AGAIN),
        }
    }

    /// What a file would bring back, before it does.
    pub fn peek_backup(&self, path: &Path) -> Result<Summary, Trouble> {
        let key = self.backup_key()?;
        Ok(backup::read(path, &key)?.summary())
    }

    /// Brings back what a backup holds. Labels and notes in it replace those
    /// here, contacts are added, and the settings that are not this
    /// computer's own are taken.
    pub fn restore_backup(self: &Arc<Self>, path: &Path) -> Result<Summary, Trouble> {
        let key = self.backup_key()?;
        let contents = backup::read(path, &key)?;
        let known = self.records().address_count()?;
        if contents.addresses > known {
            let more = self.vault.addresses(known..contents.addresses)?;
            let mut records = self.records();
            records.add_addresses(&more, true)?;
        }
        {
            let records = self.records();
            let given = records.addresses_given_out()?.len();
            if usize::try_from(contents.addresses).is_ok_and(|backed_up| backed_up > given) {
                records.set_current_address(contents.addresses - 1)?;
            }
            for label in &contents.labels {
                records.set_label(label.number, &label.label)?;
            }
            for contact in &contents.contacts {
                records.keep_contact(contact)?;
            }
            for note in &contents.notes {
                records.set_note(&note.transaction, &note.note)?;
            }
        }
        let mut settings = self.settings();
        let from = contents.settings.clone();
        settings.theme = from.theme;
        settings.auto_lock_minutes = from.auto_lock_minutes;
        settings.on_close = from.on_close;
        settings.pause_on_battery = from.pause_on_battery;
        settings.tell = from.tell;
        settings.only_when_away = from.only_when_away;
        settings.hide_amounts = from.hide_amounts;
        settings.back_up_after_changes = from.back_up_after_changes;
        self.change_settings(settings)?;
        self.show_wallet()?;
        self.activity_changed();
        self.read_now.notify_one();
        Ok(contents.summary())
    }

    /// A copy of the key file as it is, saved by hand into a folder chosen
    /// for it each time: never the backup folder by default, which may be in
    /// a cloud. A folder kept in a cloud is named, and asked about once more.
    pub fn copy_key_file(&self, folder: &str, anyway: bool) -> Result<KeyCopy, Trouble> {
        // A copy is for a passphrase that is long enough (Q86).
        self.vault.may_copy()?;
        let Some(folder) = folder_of(folder)? else {
            return Err(trouble(
                "Choose the folder for the copy, by its whole path.",
            ));
        };
        // On Windows a canonical path begins with \\?\, which "Saved as" would
        // show: dunce leaves it out wherever Windows allows (Q89).
        let folder = dunce::canonicalize(&folder).unwrap_or(folder);
        if !anyway && let Some(cloud) = backup::synced(&folder, &clouds()) {
            return Ok(KeyCopy::InCloud {
                cloud: cloud.to_string(),
            });
        }
        let path = backup::copy_keys(&folder, self.vault.path(), now())?;
        Ok(KeyCopy::Saved {
            path: path.display().to_string(),
        })
    }

    /// The places of three words to check on the paper.
    pub fn paper_places(&self) -> Result<[usize; WORDS_ASKED], Trouble> {
        if !self.vault.is_unlocked() {
            return Err(VaultError::Locked.into());
        }
        let mut keeping = self.keeping();
        if let Some((places, _)) = keeping.paper {
            return Ok(places);
        }
        let places = crate::vault::places()?;
        keeping.paper = Some((places, 0));
        Ok(places)
    }

    /// Whether the three words are those at the places asked. No word is
    /// ever shown.
    pub async fn check_paper(
        self: &Arc<Self>,
        words: Vec<Zeroizing<String>>,
    ) -> Result<PaperAnswer, Trouble> {
        let places = self.paper_places()?;
        if words.len() != WORDS_ASKED {
            return Err(trouble("Type all three words."));
        }
        let engine = self.clone();
        let right = aside(move || engine.vault.words_are(&places, &words)).await?;
        let mut keeping = self.keeping();
        if right {
            keeping.paper = None;
            drop(keeping);
            let mut settings = self.settings();
            settings.paper_checked = Some(now());
            self.save_settings_quietly(settings)?;
            return Ok(PaperAnswer { right, places });
        }
        let tries = keeping.paper.map_or(0, |(_, tries)| tries) + 1;
        keeping.paper = Some((places, tries));
        drop(keeping);
        if tries >= TRIES {
            self.keeping().paper = None;
            let places = self.paper_places()?;
            return Ok(PaperAnswer { right, places });
        }
        Ok(PaperAnswer { right, places })
    }

    /// Making or restoring a wallet checks every word, so the paper counts
    /// as checked; a wallet from before this setting starts counting now.
    pub(super) fn paper_checked_now_if_never(&self, always: bool) {
        let mut settings = self.settings();
        if always || settings.paper_checked.is_none() {
            settings.paper_checked = Some(now());
            let _ = self.save_settings_quietly(settings);
        }
    }
}

/// What became of a full copy of the keys.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case", tag = "kind")]
pub enum KeyCopy {
    Saved {
        path: String,
    },
    /// Not saved: the folder is kept in this cloud. Asked once more.
    InCloud {
        cloud: String,
    },
}

/// The folders the system reports for clouds: on Windows, OneDrive's.
fn clouds() -> Vec<PathBuf> {
    if !cfg!(windows) {
        return Vec::new();
    }
    ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]
        .iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.canonicalize().unwrap_or(path))
        .collect()
}

/// A folder the person typed, by its whole path: it must be there. Nothing
/// typed is `None`.
pub fn folder_of(text: &str) -> Result<Option<PathBuf>, Trouble> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    let path = PathBuf::from(text);
    if !path.is_absolute() || !path.is_dir() {
        return Err(trouble("Choose a folder that is there, by its whole path."));
    }
    Ok(Some(path))
}
