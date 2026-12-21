//! The backup file: what the 24 words cannot bring back. Labels, contacts,
//! notes, settings and the number of addresses, and no keys.
//!
//! It is sealed with XChaCha20-Poly1305 under a key that HKDF-SHA3-256 derives
//! from the wallet's entropy with a salt of its own, `scarecrow/backup/v1`, so
//! only the 24 words open it, and the key is never written anywhere. The
//! header (magic, format and nonce) is authenticated as associated data.
//!
//! A file is written beside the old ones, read again and compared before it
//! counts. The newest [`KEPT`] files of this kind are kept, and no other file
//! in the folder is touched. A file to restore from is untrusted: it is read
//! only up to [`MOST_BYTES`], strictly, and every value is checked.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::SimpleHkdf;
use serde::{Deserialize, Serialize};
use sha3::Sha3_256;
use zeroize::Zeroizing;

use crate::records::{Contact, MOST_NAME, MOST_NOTE};
use crate::settings::Settings;

/// The first bytes of every backup file.
pub const MAGIC: [u8; 8] = *b"SCBACKUP";
/// The format this code writes and reads.
pub const FORMAT: u8 = 1;
/// The HKDF salt of the backup key, apart from the keys of addresses.
pub const SALT: &[u8] = b"scarecrow/backup/v1";
/// How many of its own files the wallet keeps in the folder.
pub const KEPT: usize = 5;
/// The most a backup file may weigh, written or read: about 4,000 notes of
/// the longest kind.
pub const MOST_BYTES: u64 = 1024 * 1024;
/// The most of each kind of thing a backup may hold.
pub const MOST_ITEMS: usize = 20_000;
/// The most addresses a backup may bring back.
pub const MOST_ADDRESSES: u32 = 100_000;
/// The most characters of an address's label.
pub const MOST_LABEL: usize = 60;
/// How the wallet names its backup files; no other file is ever removed.
const PREFIX: &str = "scarecrow-backup-";
const SUFFIX: &str = ".scbackup";
/// How a full copy of the key file is named. It is never removed.
const COPY_PREFIX: &str = "scarecrow-wallet-copy-";
const COPY_SUFFIX: &str = ".scwallet";

const HEADER: usize = MAGIC.len() + 1 + 24;

/// What a backup holds.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Contents {
    /// When it was made, in seconds since 1970.
    pub made: u64,
    pub addresses: u32,
    pub labels: Vec<Label>,
    pub contacts: Vec<Contact>,
    pub notes: Vec<Note>,
    pub settings: Settings,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Label {
    pub number: u32,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Note {
    /// The transfer's ID, 64 hex digits.
    pub transaction: String,
    pub note: String,
}

/// What a backup would bring back, shown before it does.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Summary {
    pub made: u64,
    pub addresses: u32,
    pub labels: usize,
    pub contacts: usize,
    pub notes: usize,
}

/// One of the wallet's backup files in the folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Made {
    pub name: String,
    pub path: String,
    /// From its name, in seconds since 1970.
    pub made: u64,
    /// Which of the files of that second, from 1.
    #[serde(skip)]
    count: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum BackupError {
    /// Not a backup file, or one of a newer format.
    NotOne,
    /// It does not open with this wallet's words.
    OtherWords,
    /// It opens, but something in it is not right.
    Bad(String),
    TooBig,
    /// What it would hold has grown past [`MOST_BYTES`].
    WouldBeTooBig,
    /// Read back, it was not what was written.
    NotTheSame,
    File(String),
}

impl std::fmt::Display for BackupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BackupError::NotOne => write!(f, "This is not a Scarecrow backup file."),
            BackupError::OtherWords => write!(
                f,
                "This backup is from another wallet, or damaged. Only the 24 words it was made with open it."
            ),
            BackupError::Bad(what) => write!(f, "This backup cannot be used: {what}."),
            BackupError::TooBig => write!(f, "This file is too big to be a backup."),
            BackupError::WouldBeTooBig => write!(
                f,
                "Your labels, contacts and notes have grown past 1 MB, the most a backup holds. No new backup was made, and the older ones are as they were. Fewer or shorter notes make room."
            ),
            BackupError::NotTheSame => write!(
                f,
                "The backup was written, but reading it back gave something else. It does not count. Check the folder and the disk."
            ),
            BackupError::File(error) => write!(f, "The backup file: {error}."),
        }
    }
}

impl From<std::io::Error> for BackupError {
    fn from(error: std::io::Error) -> BackupError {
        BackupError::File(error.to_string())
    }
}

/// The key that seals backups, from the wallet's entropy.
pub fn key(entropy: &[u8]) -> Zeroizing<[u8; 32]> {
    let hkdf = SimpleHkdf::<Sha3_256>::new(Some(SALT), entropy);
    let mut key = Zeroizing::new([0u8; 32]);
    hkdf.expand(b"", key.as_mut())
        .expect("32 bytes is within HKDF's output limit");
    key
}

fn cipher(key: &[u8; 32]) -> XChaCha20Poly1305 {
    XChaCha20Poly1305::new(key.into())
}

/// The contents, sealed.
pub fn seal(contents: &Contents, key: &[u8; 32]) -> Result<Vec<u8>, BackupError> {
    let plain = Zeroizing::new(
        serde_json::to_vec(contents).map_err(|error| BackupError::Bad(error.to_string()))?,
    );
    let mut nonce = [0u8; 24];
    getrandom::fill(&mut nonce)
        .map_err(|_| BackupError::File("the computer gave no random numbers".into()))?;
    let mut bytes = Vec::with_capacity(HEADER + plain.len() + 16);
    bytes.extend_from_slice(&MAGIC);
    bytes.push(FORMAT);
    bytes.extend_from_slice(&nonce);
    let sealed = cipher(key)
        .encrypt(
            &XNonce::from(nonce),
            Payload {
                msg: &plain,
                aad: &bytes[..HEADER],
            },
        )
        .map_err(|_| BackupError::Bad("it could not be sealed".into()))?;
    bytes.extend_from_slice(&sealed);
    Ok(bytes)
}

/// Opens a backup, and checks everything in it.
pub fn open(bytes: &[u8], key: &[u8; 32]) -> Result<Contents, BackupError> {
    if bytes.len() as u64 > MOST_BYTES {
        return Err(BackupError::TooBig);
    }
    if bytes.len() < HEADER + 16 || bytes[..MAGIC.len()] != MAGIC || bytes[MAGIC.len()] != FORMAT {
        return Err(BackupError::NotOne);
    }
    let nonce: [u8; 24] = bytes[MAGIC.len() + 1..HEADER]
        .try_into()
        .expect("the header has 24 bytes of nonce");
    let plain = Zeroizing::new(
        cipher(key)
            .decrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: &bytes[HEADER..],
                    aad: &bytes[..HEADER],
                },
            )
            .map_err(|_| BackupError::OtherWords)?,
    );
    let contents: Contents =
        serde_json::from_slice(&plain).map_err(|error| BackupError::Bad(error.to_string()))?;
    check(&contents)?;
    Ok(contents)
}

fn bad(what: &str) -> BackupError {
    BackupError::Bad(what.into())
}

/// Every value in range, as the wallet itself would have kept it.
fn check(contents: &Contents) -> Result<(), BackupError> {
    if contents.addresses == 0 || contents.addresses > MOST_ADDRESSES {
        return Err(bad("the number of addresses is out of range"));
    }
    if contents.labels.len() > MOST_ITEMS
        || contents.contacts.len() > MOST_ITEMS
        || contents.notes.len() > MOST_ITEMS
    {
        return Err(bad("it holds too many things"));
    }
    let plain = |text: &str| !text.chars().any(char::is_control);
    for label in &contents.labels {
        if label.number >= contents.addresses
            || label.label.chars().count() > MOST_LABEL
            || !plain(&label.label)
        {
            return Err(bad("a label is out of range"));
        }
    }
    for contact in &contents.contacts {
        let name = contact.name.trim();
        if name.is_empty() || name.chars().count() > MOST_NAME || !plain(name) {
            return Err(bad("a contact's name is out of range"));
        }
        if sc_crypto::decode_address(sc_primitives::Network::Testnet, &contact.address).is_err() {
            return Err(bad("a contact's address is not one"));
        }
    }
    for note in &contents.notes {
        let hex = note.transaction.len() == 64
            && note
                .transaction
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        if !hex || note.note.chars().count() > MOST_NOTE || !plain(&note.note) {
            return Err(bad("a note is out of range"));
        }
    }
    Ok(())
}

impl Contents {
    pub fn summary(&self) -> Summary {
        Summary {
            made: self.made,
            addresses: self.addresses,
            labels: self.labels.len(),
            contacts: self.contacts.len(),
            notes: self.notes.len(),
        }
    }
}

/// Reads a file to restore from, no more than [`MOST_BYTES`] of it.
pub fn read(path: &Path, key: &[u8; 32]) -> Result<Contents, BackupError> {
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(BackupError::NotOne);
    }
    let mut bytes = Vec::new();
    file.take(MOST_BYTES + 1).read_to_end(&mut bytes)?;
    open(&bytes, key)
}

/// A file's name from the time it was made: `scarecrow-backup-20261218-210405`.
fn stamp(time: u64) -> String {
    let local = crate::export::local_time(time, 0);
    // "2026-12-18 21:04" plus the seconds.
    format!(
        "{}{}{}-{}{}{:02}",
        &local[0..4],
        &local[5..7],
        &local[8..10],
        &local[11..13],
        &local[14..16],
        time % 60
    )
}

/// The time in a name the wallet gave and which file of that second it is,
/// or None for any other file.
fn time_of(name: &str, prefix: &str, suffix: &str) -> Option<(u64, u32)> {
    let stamp = name.strip_prefix(prefix)?.strip_suffix(suffix)?;
    let (stamp, count) = match stamp.split_once('.') {
        None => (stamp, 1),
        Some((stamp, text)) => {
            // Only as the wallet writes it: 2 to 99, without a leading zero.
            let count: u32 = text.parse().ok()?;
            if !(2..100).contains(&count) || text != count.to_string() {
                return None;
            }
            (stamp, count)
        }
    };
    let bytes = stamp.as_bytes();
    if bytes.len() != 15 || bytes[8] != b'-' {
        return None;
    }
    let digits = |from: usize, to: usize| -> Option<u64> {
        let part = &stamp[from..to];
        part.bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| part.parse().ok())?
    };
    let (year, month, day) = (digits(0, 4)?, digits(4, 6)?, digits(6, 8)?);
    let (hour, minute, second) = (digits(9, 11)?, digits(11, 13)?, digits(13, 15)?);
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 59
    {
        return None;
    }
    let days = crate::export::days_from_civil(i64::try_from(year).ok()?, month, day)?;
    Some((
        u64::try_from(days).ok()? * 86_400 + hour * 3600 + minute * 60 + second,
        count,
    ))
}

/// Writes `bytes` to a new file in the folder, never over another one.
fn write_new(
    folder: &Path,
    prefix: &str,
    suffix: &str,
    time: u64,
    bytes: &[u8],
) -> Result<PathBuf, BackupError> {
    write_new_with(folder, prefix, suffix, time, |file| {
        file.write_all(bytes)?;
        file.sync_all()
    })
}

/// As [`write_new`], with `fill` writing the file.
fn write_new_with(
    folder: &Path,
    prefix: &str,
    suffix: &str,
    time: u64,
    fill: impl FnOnce(&mut fs::File) -> std::io::Result<()>,
) -> Result<PathBuf, BackupError> {
    fs::create_dir_all(folder)?;
    let base = format!("{prefix}{}", stamp(time));
    for count in 1..100 {
        let name = if count == 1 {
            format!("{base}{suffix}")
        } else {
            format!("{base}.{count}{suffix}")
        };
        let path = folder.join(name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                // A half-written file, as on a full disk, is not left behind.
                if let Err(error) = fill(&mut file) {
                    drop(file);
                    let _ = fs::remove_file(&path);
                    return Err(error.into());
                }
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Err(BackupError::File(
        "there are too many files of this second".into(),
    ))
}

/// Writes a backup beside the old ones, reads it back and compares it, then
/// keeps the newest [`KEPT`], and every one made before `spare_before`: the
/// backups from before a restore (DECISIONS.md, Q83). A file that is not the
/// same is removed.
pub fn write(
    folder: &Path,
    contents: &Contents,
    key: &[u8; 32],
    spare_before: Option<u64>,
) -> Result<PathBuf, BackupError> {
    // Nothing is written that could not be restored.
    check(contents)?;
    let bytes = seal(contents, key)?;
    if bytes.len() as u64 > MOST_BYTES {
        return Err(BackupError::WouldBeTooBig);
    }
    let path = write_new(folder, PREFIX, SUFFIX, contents.made, &bytes)?;
    let again = fs::read(&path).map_err(BackupError::from).and_then(|read| {
        if read == bytes {
            open(&read, key)
        } else {
            Err(BackupError::NotTheSame)
        }
    });
    match again {
        Ok(opened) if opened == *contents => {}
        _ => {
            let _ = fs::remove_file(&path);
            return Err(BackupError::NotTheSame);
        }
    }
    // Only this wallet's own files are counted and removed: another
    // wallet's, under the same kind of name, stay as they are. The file just
    // written is never removed by its own run, even if a clock that was once
    // ahead gave older files later names.
    let own = made(folder)
        .into_iter()
        .filter(|made| Path::new(&made.path) != path)
        .filter(|made| spare_before.is_none_or(|before| made.made >= before))
        .filter(|made| read(Path::new(&made.path), key).is_ok());
    for old in own.skip(KEPT - 1) {
        let _ = fs::remove_file(&old.path);
    }
    Ok(path)
}

/// The wallet's own backup files in the folder, newest first.
pub fn made(folder: &Path) -> Vec<Made> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut found: Vec<Made> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let (made, count) = time_of(&name, PREFIX, SUFFIX)?;
            Some(Made {
                path: entry.path().display().to_string(),
                name,
                made,
                count,
            })
        })
        .collect();
    found.sort_by_key(|made| std::cmp::Reverse((made.made, made.count)));
    found
}

/// Names in a path that show a folder kept in a cloud, and the cloud's name.
const SYNCED: [(&str, &str); 7] = [
    ("onedrive", "OneDrive"),
    ("dropbox", "Dropbox"),
    ("google drive", "Google Drive"),
    ("googledrive", "Google Drive"),
    ("my drive", "Google Drive"),
    ("icloud", "iCloud"),
    ("mobile documents", "iCloud"),
];

/// The cloud that keeps a copy of what is put in this folder, if one does:
/// by the names in its path, or because it is in one of `clouds`, the folders
/// the system reports for them (on Windows, OneDrive's).
pub fn synced(folder: &Path, clouds: &[PathBuf]) -> Option<&'static str> {
    for part in folder.components() {
        let part = part.as_os_str().to_string_lossy().to_lowercase();
        if let Some((_, name)) = SYNCED.iter().find(|(word, _)| part.contains(word)) {
            return Some(name);
        }
    }
    clouds
        .iter()
        .any(|cloud| !cloud.as_os_str().is_empty() && folder.starts_with(cloud))
        .then_some("OneDrive")
}

/// A full copy of the key file, as it is. It is never removed.
pub fn copy_keys(folder: &Path, key_file: &Path, time: u64) -> Result<PathBuf, BackupError> {
    let bytes = fs::read(key_file)?;
    let path = write_new(folder, COPY_PREFIX, COPY_SUFFIX, time, &bytes)?;
    if fs::read(&path)? != bytes {
        let _ = fs::remove_file(&path);
        return Err(BackupError::NotTheSame);
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contents(made: u64) -> Contents {
        Contents {
            made,
            addresses: 3,
            labels: vec![Label {
                number: 1,
                label: "From the well".into(),
            }],
            contacts: Vec::new(),
            notes: vec![Note {
                transaction: "ab".repeat(32),
                note: "For the fence".into(),
            }],
            settings: Settings::default(),
        }
    }

    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("backup-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn only_the_same_words_open_it() {
        let key = key(&[7; 32]);
        let sealed = seal(&contents(1_797_631_440), &key).unwrap();
        assert_eq!(open(&sealed, &key).unwrap(), contents(1_797_631_440));
        assert_eq!(
            open(&sealed, &super::key(&[8; 32])),
            Err(BackupError::OtherWords)
        );
        // The key of a backup is not the key of an address.
        assert_ne!(*key, *sc_wallet_seed(&[7; 32]));
        let mut changed = sealed.clone();
        changed[MAGIC.len() + 3] ^= 1;
        assert_eq!(open(&changed, &key), Err(BackupError::OtherWords));
        assert_eq!(open(b"SCWALLET", &key), Err(BackupError::NotOne));
        assert_eq!(
            open(&vec![0; MOST_BYTES as usize + 1], &key),
            Err(BackupError::TooBig)
        );
    }

    fn sc_wallet_seed(entropy: &[u8; 32]) -> Zeroizing<[u8; 32]> {
        let hkdf = SimpleHkdf::<Sha3_256>::new(Some(b"scarecrow/wallet/v2"), entropy);
        let mut seed = Zeroizing::new([0u8; 32]);
        hkdf.expand(&0u32.to_le_bytes(), seed.as_mut()).unwrap();
        seed
    }

    fn key_of_other() -> Zeroizing<[u8; 32]> {
        key(&[9; 32])
    }

    #[test]
    fn what_is_out_of_range_is_refused() {
        let key = key(&[7; 32]);
        let mut wrong = contents(1);
        wrong.labels[0].number = 3;
        assert!(matches!(
            open(&seal(&wrong, &key).unwrap(), &key),
            Err(BackupError::Bad(_))
        ));
        let mut wrong = contents(1);
        wrong.notes[0].note = "x".repeat(MOST_NOTE + 1);
        assert!(matches!(
            open(&seal(&wrong, &key).unwrap(), &key),
            Err(BackupError::Bad(_))
        ));
        let mut wrong = contents(1);
        wrong.notes[0].transaction = "AB".repeat(32);
        assert!(matches!(
            open(&seal(&wrong, &key).unwrap(), &key),
            Err(BackupError::Bad(_))
        ));
        let mut wrong = contents(1);
        wrong.contacts.push(Contact {
            name: "Somebody".into(),
            address: "tscrw1nothing".into(),
        });
        assert!(matches!(
            open(&seal(&wrong, &key).unwrap(), &key),
            Err(BackupError::Bad(_))
        ));
        let mut wrong = contents(1);
        wrong.addresses = 0;
        assert!(matches!(
            open(&seal(&wrong, &key).unwrap(), &key),
            Err(BackupError::Bad(_))
        ));
    }

    #[test]
    fn unknown_fields_are_refused() {
        let key = key(&[7; 32]);
        let mut json = serde_json::to_value(contents(1)).unwrap();
        json["keys"] = serde_json::json!("nothing");
        let plain = serde_json::to_vec(&json).unwrap();
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&MAGIC);
        bytes.push(FORMAT);
        bytes.extend_from_slice(&[0; 24]);
        let sealed = cipher(&key)
            .encrypt(
                &XNonce::from([0; 24]),
                Payload {
                    msg: &plain,
                    aad: &bytes[..HEADER],
                },
            )
            .unwrap();
        bytes.extend_from_slice(&sealed);
        assert!(matches!(open(&bytes, &key), Err(BackupError::Bad(_))));
    }

    #[test]
    fn the_file_just_written_is_kept_when_older_ones_have_later_names() {
        let folder = folder("clock");
        let key = key(&[7; 32]);
        // Five written while the clock was an hour ahead.
        let ahead = 1_797_631_440 + 3600;
        for step in 0..5 {
            write(&folder, &contents(ahead + step * 61), &key, None).unwrap();
        }
        let now = write(&folder, &contents(1_797_631_440), &key, None).unwrap();
        assert!(now.exists(), "the new backup stays");
        assert_eq!(made(&folder).len(), KEPT);
    }

    #[test]
    fn a_half_written_file_is_removed() {
        let folder = folder("half");
        // Half of it written, then the disk is full.
        let failed = write_new_with(&folder, PREFIX, SUFFIX, 1_797_631_440, |file| {
            file.write_all(&[1; 100])?;
            Err(std::io::Error::new(
                std::io::ErrorKind::StorageFull,
                "no space left",
            ))
        });
        assert!(failed.is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
    }

    #[test]
    fn folders_kept_in_a_cloud_are_known() {
        let none: Vec<PathBuf> = Vec::new();
        assert_eq!(
            synced(Path::new(r"D:\OneDrive\Documents\Scarecrow"), &none),
            Some("OneDrive")
        );
        assert_eq!(
            synced(Path::new(r"D:\OneDrive - Farm Ltd\Keys"), &none),
            Some("OneDrive")
        );
        assert_eq!(
            synced(Path::new("/opt/a/Dropbox/keys"), &none),
            Some("Dropbox")
        );
        assert_eq!(
            synced(Path::new(r"G:\My Drive\keys"), &none),
            Some("Google Drive")
        );
        assert_eq!(
            synced(
                Path::new("/opt/a/Library/Mobile Documents/com~apple~CloudDocs"),
                &none
            ),
            Some("iCloud")
        );
        assert_eq!(synced(Path::new("/media/stick/keys"), &none), None);
        // A folder Windows reports for OneDrive, whatever it is called.
        let clouds = vec![PathBuf::from("/opt/a/Sky")];
        assert_eq!(
            synced(Path::new("/opt/a/Sky/keys"), &clouds),
            Some("OneDrive")
        );
        assert_eq!(synced(Path::new("/opt/a/Skyline"), &clouds), None);
        assert_eq!(synced(Path::new("/opt/a"), &[PathBuf::new()]), None);
    }

    #[test]
    fn the_newest_five_are_kept_and_nothing_else_is_touched() {
        let folder = folder("five");
        let key = key(&[7; 32]);
        fs::write(folder.join("scarecrow-backup-notes.txt"), "mine").unwrap();
        fs::write(
            folder.join("scarecrow-backup-20261218-999999.scbackup"),
            "odd",
        )
        .unwrap();
        let start = 1_797_631_440;
        let mut written = Vec::new();
        for step in 0..7 {
            written.push(write(&folder, &contents(start + step * 61), &key, None).unwrap());
        }
        // Two in the same second do not overwrite each other, and the later
        // one is the newer.
        written.push(write(&folder, &contents(start + 6 * 61), &key, None).unwrap());
        let kept = made(&folder);
        assert_eq!(kept.len(), KEPT);
        assert_eq!(kept[0].made, start + 6 * 61);
        assert!(kept[0].name.ends_with(".2.scbackup"));
        assert!(kept.iter().all(|one| one.made >= start + 3 * 61));
        assert!(!written[0].exists());
        assert!(folder.join("scarecrow-backup-notes.txt").exists());
        assert!(
            folder
                .join("scarecrow-backup-20261218-999999.scbackup")
                .exists()
        );
        // Another wallet's backup with the same kind of name is not counted.
        let other = key_of_other();
        let stranger = write(&folder, &contents(start - 600), &other, None).unwrap();
        write(&folder, &contents(start + 7 * 61), &key, None).unwrap();
        assert!(stranger.exists());
        let back = read(Path::new(&kept[0].path), &key).unwrap();
        assert_eq!(back.summary().notes, 1);
        fs::remove_dir_all(&folder).unwrap();
    }

    /// Backups made before a restore are never pushed out by those made
    /// after it (DECISIONS.md, Q83).
    #[test]
    fn backups_from_before_a_restore_are_spared() {
        let folder = folder("spared");
        let key = key(&[7; 32]);
        let start = 1_797_631_440;
        let before: Vec<PathBuf> = (0..5)
            .map(|step| write(&folder, &contents(start + step * 61), &key, None).unwrap())
            .collect();
        let restored = start + 10 * 61;
        for step in 11..20 {
            write(&folder, &contents(start + step * 61), &key, Some(restored)).unwrap();
        }
        assert!(before.iter().all(|path| path.exists()));
        assert_eq!(made(&folder).len(), 5 + KEPT);
        // Without it, the newest five are kept.
        write(&folder, &contents(start + 20 * 61), &key, None).unwrap();
        assert!(!before.iter().any(|path| path.exists()));
        assert_eq!(made(&folder).len(), KEPT);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_backup_past_the_limit_is_not_written_and_says_so() {
        let folder = folder("big");
        let key = key(&[7; 32]);
        write(&folder, &contents(1_797_631_440), &key, None).unwrap();
        let mut big = contents(1_797_631_500);
        big.notes = (0..6_000)
            .map(|number| Note {
                transaction: format!("{number:064x}"),
                note: "n".repeat(MOST_NOTE),
            })
            .collect();
        assert_eq!(
            write(&folder, &big, &key, None),
            Err(BackupError::WouldBeTooBig)
        );
        assert_eq!(made(&folder).len(), 1, "the older one is as it was");
        assert!(BackupError::WouldBeTooBig.to_string().contains("1 MB"));
        fs::remove_dir_all(&folder).unwrap();
    }

    /// A file of format 1, made once and kept: every later build opens it.
    const FORMAT_1: &[u8] = include_bytes!("../tests/data/backup-format-1.scbackup");

    #[test]
    fn a_file_of_an_older_build_opens() {
        assert_eq!(
            open(FORMAT_1, &key(&[7; 32])).unwrap(),
            contents(1_797_631_440)
        );
    }

    #[test]
    #[ignore = "makes the file of format 1 once"]
    fn make_the_file_of_format_1() {
        let sealed = seal(&contents(1_797_631_440), &key(&[7; 32])).unwrap();
        fs::write("tests/data/backup-format-1.scbackup", sealed).unwrap();
    }

    #[test]
    fn names_tell_the_time() {
        assert_eq!(stamp(1_797_631_445), "20261218-220405");
        assert_eq!(
            time_of("scarecrow-backup-20261218-220405.scbackup", PREFIX, SUFFIX),
            Some((1_797_631_445, 1))
        );
        assert_eq!(
            time_of(
                "scarecrow-backup-20261218-220405.12.scbackup",
                PREFIX,
                SUFFIX
            ),
            Some((1_797_631_445, 12))
        );
        assert_eq!(
            time_of(
                "scarecrow-backup-20261218-220405.1.scbackup",
                PREFIX,
                SUFFIX
            ),
            None
        );
        assert_eq!(
            time_of(
                "scarecrow-backup-20261218-220405.x.scbackup",
                PREFIX,
                SUFFIX
            ),
            None
        );
        assert_eq!(
            time_of("scarecrow-backup-2026121-220405.scbackup", PREFIX, SUFFIX),
            None
        );
        assert_eq!(
            time_of("other-20261218-220405.scbackup", PREFIX, SUFFIX),
            None
        );
    }

    #[test]
    fn a_full_copy_is_the_key_file_as_it_is() {
        let folder = folder("copy");
        let key_file = folder.join("wallet.keys");
        fs::write(&key_file, b"SCWALLET sealed").unwrap();
        let first = copy_keys(&folder, &key_file, 1_797_631_440).unwrap();
        let second = copy_keys(&folder, &key_file, 1_797_631_440).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&second).unwrap(), b"SCWALLET sealed");
        assert!(made(&folder).is_empty());
        fs::remove_dir_all(&folder).unwrap();
    }
}
