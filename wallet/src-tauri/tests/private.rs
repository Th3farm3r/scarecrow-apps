//! The wallet's files are its owner's alone, and a passphrase is long
//! enough to hold against a copy of the key file (DECISIONS.md, Q86).

mod common;

use common::{addresses_of, network_mined_by, secret, wallet};
use local_network::Folder;
use sc_wallet::keyfile::{self, WalletContents};
use sc_wallet::phrase::from_phrase;

const PHRASE: &str = "legal winner thank year wave sausage worth useful legal winner thank year \
                      wave sausage worth useful legal winner thank year wave sausage worth title";

/// The audit's case (wallet F8): the wallet's folder was 0755 and
/// `records.db` 0644, so where home folders are open to others, as on older
/// Debian, other accounts could read every address, label, contact and
/// note. A key copy (F3), the backups and the folder the wallet made for
/// them took the system's defaults too.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn the_wallet_s_files_are_for_its_owner_alone() {
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    use scarecrow_wallet::engine::KeyCopy;

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("private", &[mine[0]]);
    // As an earlier version left it.
    let folder = Folder::new("private-wallet");
    std::fs::create_dir_all(&folder.0).unwrap();
    std::fs::set_permissions(&folder.0, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(folder.0.join("records.db"), "").unwrap();
    std::fs::set_permissions(
        folder.0.join("records.db"),
        std::fs::Permissions::from_mode(0o644),
    )
    .unwrap();

    let engine = wallet(&folder, &net);
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    engine.set_label(1, "From the well").unwrap();
    // A folder of the person's own, as it is.
    let chosen = folder.0.join("chosen");
    std::fs::create_dir_all(&chosen).unwrap();
    let copy = match engine
        .copy_key_file(chosen.to_str().unwrap(), true)
        .unwrap()
    {
        KeyCopy::Saved { path } => path,
        KeyCopy::InCloud { cloud } => panic!("in {cloud}"),
    };
    let backup = engine.backup_view().files[0].path.clone();

    let modes = [
        ("the wallet's folder", mode(&folder.0), 0o700),
        ("records.db", mode(&folder.0.join("records.db")), 0o600),
        ("the key file", mode(&folder.0.join("wallet.dat")), 0o600),
        ("a key copy", mode(Path::new(&copy)), 0o600),
        ("a backup", mode(Path::new(&backup)), 0o600),
        (
            "the backup folder it made",
            mode(&folder.0.join("backups")),
            0o700,
        ),
    ];
    let wrong: Vec<String> = modes
        .iter()
        .filter(|(_, found, wanted)| found != wanted)
        .map(|(what, found, wanted)| format!("{what}: {found:o}, not {wanted:o}"))
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
    engine.end().await;
    drop(net);
}

/// The audit's case (wallet F3): any passphrase of one character or more
/// was taken, and a key copy can be tried offline, where Argon2id does not
/// save one like `straw1`. A new passphrase needs 8 characters; a wallet
/// from before still unlocks with its own, but makes no copy until it has a
/// longer one.
#[tokio::test(flavor = "multi_thread")]
async fn a_passphrase_needs_8_characters_and_a_copy_waits_for_one() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("short", &[mine[0]]);
    let folder = Folder::new("short-wallet");
    let engine = wallet(&folder, &net);
    let refused = engine
        .restore(secret(PHRASE), secret("straw1"))
        .await
        .unwrap_err();
    assert!(
        refused.message.contains("at least 8 characters"),
        "{}",
        refused.message
    );
    engine.end().await;

    // A wallet from before, with a passphrase of one character.
    let contents = WalletContents {
        entropy: from_phrase(PHRASE).unwrap(),
        addresses: 1,
    };
    let key_file = folder.0.join("wallet.dat");
    keyfile::save(&key_file, &keyfile::seal(&contents, "a").unwrap(), false).unwrap();
    let engine = wallet(&folder, &net);
    engine.unlock(secret("a")).await.unwrap();
    let chosen = folder.0.join("copies");
    std::fs::create_dir_all(&chosen).unwrap();
    let refused = engine
        .copy_key_file(chosen.to_str().unwrap(), true)
        .unwrap_err();
    assert!(
        refused.message.contains("Change the passphrase first"),
        "{}",
        refused.message
    );
    assert_eq!(std::fs::read_dir(&chosen).unwrap().count(), 0);
    engine
        .change_passphrase(secret("a"), secret("a longer one"))
        .await
        .unwrap();
    assert!(engine.copy_key_file(chosen.to_str().unwrap(), true).is_ok());
    engine.end().await;
    drop(net);
}
