//! Backups made before a restore: the wallet's own backups never push them
//! out until one is made by hand (DECISIONS.md, Q83).

mod common;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use common::{addresses_of, network_mined_by, secret, wallet};
use local_network::{Folder, Net, copy_files};
use scarecrow_wallet::engine::Engine;

const PHRASE: &str = "legal winner thank year wave sausage worth useful legal winner thank year \
                      wave sausage worth useful legal winner thank year wave sausage worth title";

/// The backup files in a folder, by name.
fn names(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| name.starts_with("scarecrow-backup-") && name.ends_with(".scbackup"))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

/// Five changes, a second apart, each backed up by itself: backup names go
/// by the second.
async fn five_changes(engine: &Engine, label: &str) {
    for number in 0..5 {
        engine
            .set_label(number, &format!("{label} {number}"))
            .unwrap();
        tokio::time::sleep(Duration::from_millis(1_100)).await;
    }
}

/// A wallet restored from the words in `folder`, with five backups made.
async fn wallet_with_five_backups(folder: &Folder, net: &Net) -> (Arc<Engine>, Vec<String>) {
    let engine = wallet(folder, net);
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    five_changes(&engine, "Old").await;
    let made = names(&folder.0.join("backups"));
    assert_eq!(made.len(), 5, "{made:?}");
    (engine, made)
}

fn all_there(folder: &Path, made: &[String]) -> bool {
    made.iter().all(|name| folder.join(name).exists())
}

fn elsewhere(folder: &Folder, old: &Path) -> PathBuf {
    let elsewhere = folder.0.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    copy_files(old, &elsewhere);
    elsewhere
}

/// The audit's case (wallet F1): the hold after a restore was decided once,
/// by the folder as it was then, which on a new computer is the empty one
/// in the documents. A folder chosen next, or files copied in after, were
/// not held: each change made a backup, and the fifth pushed out the last
/// of the ones from before, with the labels, contacts and notes in them.
#[tokio::test(flavor = "multi_thread")]
async fn backups_from_before_a_restore_stay_in_a_folder_chosen_after_it() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("backups-before", &[mine[0]]);
    let old = Folder::new("backups-old");
    let (first, made) = wallet_with_five_backups(&old, &net).await;
    first.end().await;

    // Another computer: restored from the words, then the folder where
    // the old backups are is chosen.
    let new = Folder::new("backups-new");
    let other = wallet(&new, &net);
    other
        .restore(secret(PHRASE), secret("another one"))
        .await
        .unwrap();
    let chosen = elsewhere(&new, &old.0.join("backups"));
    let mut settings = other.settings();
    settings.backup_folder = Some(chosen.clone());
    other.change_settings(settings).unwrap();
    five_changes(&other, "New").await;
    assert!(all_there(&chosen, &made), "{:?}", names(&chosen));
    assert!(other.backup_view().held);

    // Files copied into the usual folder after the restore stay too.
    let usual = new.0.join("backups");
    let mut settings = other.settings();
    settings.backup_folder = None;
    other.change_settings(settings).unwrap();
    std::fs::create_dir_all(&usual).unwrap();
    copy_files(&old.0.join("backups"), &usual);
    five_changes(&other, "Again").await;
    assert!(all_there(&usual, &made), "{:?}", names(&usual));

    // A backup by hand ends it: then the newest five are kept.
    other.back_up_by_hand().unwrap();
    assert!(!other.backup_view().held);
    tokio::time::sleep(Duration::from_millis(1_100)).await;
    five_changes(&other, "After").await;
    assert_eq!(names(&usual).len(), 5);
    assert!(!made.iter().any(|name| usual.join(name).exists()));
    other.end().await;
    drop(net);
}

/// The audit's case (wallet F1): settings that could not be read gave the
/// defaults, and records that were lost were made again on unlock, both
/// without any hold. Now either counts as a restore.
#[tokio::test(flavor = "multi_thread")]
async fn lost_settings_or_records_keep_the_backups_from_before() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("backups-lost", &[mine[0]]);
    let folder = Folder::new("backups-lost");
    let (engine, made) = wallet_with_five_backups(&folder, &net).await;
    engine.end().await;
    drop(engine);
    let backups = folder.0.join("backups");

    // Settings that cannot be read.
    std::fs::write(folder.0.join("settings.json"), "{ not json").unwrap();
    let engine = wallet(&folder, &net);
    engine.unlock(secret("a passphrase")).await.unwrap();
    five_changes(&engine, "Settings").await;
    assert!(all_there(&backups, &made), "{:?}", names(&backups));
    // A backup by hand ends that, so that what follows starts afresh.
    engine.back_up_by_hand().unwrap();
    assert!(!engine.backup_view().held);
    engine.end().await;
    // Windows deletes no file that is open: the records close with the
    // engine.
    drop(engine);

    // Records that are lost.
    for name in ["records.db", "records.db-wal", "records.db-shm"] {
        match std::fs::remove_file(folder.0.join(name)) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                panic!("{name} could not be removed: {error}")
            }
            _ => {}
        }
    }
    let engine = wallet(&folder, &net);
    engine.unlock(secret("a passphrase")).await.unwrap();
    five_changes(&engine, "Records").await;
    assert!(all_there(&backups, &made), "{:?}", names(&backups));
    engine.end().await;
    drop(net);
}
