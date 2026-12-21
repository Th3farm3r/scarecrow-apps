//! The wallet's keys: the encrypted key file, and what is decrypted while the
//! wallet is unlocked. The decrypted entropy is in this module's memory only,
//! and is wiped when the wallet locks.

use std::fmt;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use sc_crypto::encode_address;
use sc_primitives::Network;
use sc_wallet::keyfile::{self, KeyFileError, WalletContents};
use sc_wallet::keys::{WalletKey, wallet_key};
use sc_wallet::phrase::{Entropy, PHRASE_WORDS, PhraseError, from_phrase, to_phrase};
use zeroize::Zeroizing;

/// How many words of a new phrase the person is asked for.
pub const WORDS_ASKED: usize = 3;
/// How many addresses a wallet restored from its phrase starts with.
pub const RESTORED_ADDRESSES: u32 = 20;

/// Why something with the keys failed.
#[derive(Debug, PartialEq, Eq)]
pub enum VaultError {
    /// There is a wallet, and it is never replaced.
    Exists,
    /// There is no wallet yet.
    Missing,
    /// This needs the wallet unlocked.
    Locked,
    /// The phrase of a new wallet is not shown, or its words are not checked.
    NotConfirmed,
    /// The passphrase is empty.
    EmptyPassphrase,
    /// A new passphrase is shorter than [`MIN_PASSPHRASE_CHARS`].
    ShortPassphrase,
    /// A copy of the key file needs a passphrase of
    /// [`MIN_PASSPHRASE_CHARS`] or more, and this wallet's is shorter.
    ShortForACopy,
    /// The passphrase is wrong.
    WrongPassphrase,
    /// The phrase cannot be one.
    Phrase(PhraseError),
    /// The key file could not be read or written.
    File(String),
}

/// The fewest characters of a new passphrase (DECISIONS.md, Q86). A wallet
/// whose passphrase is shorter, from before, still unlocks with it.
pub const MIN_PASSPHRASE_CHARS: usize = 8;

fn long_enough(passphrase: &str) -> Result<(), VaultError> {
    if passphrase.is_empty() {
        return Err(VaultError::EmptyPassphrase);
    }
    if passphrase.chars().count() < MIN_PASSPHRASE_CHARS {
        return Err(VaultError::ShortPassphrase);
    }
    Ok(())
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            VaultError::Exists => write!(f, "There is a wallet already. It is not replaced."),
            VaultError::Missing => write!(f, "There is no wallet yet."),
            VaultError::Locked => write!(f, "The wallet is locked."),
            VaultError::NotConfirmed => {
                write!(f, "Confirm the words of the recovery phrase first.")
            }
            VaultError::EmptyPassphrase => write!(f, "Type a passphrase."),
            VaultError::ShortPassphrase => write!(
                f,
                "A passphrase needs at least {MIN_PASSPHRASE_CHARS} characters: anyone with a \
                 copy of the key file can try short ones until one fits."
            ),
            VaultError::ShortForACopy => write!(
                f,
                "Change the passphrase first, in Settings: a copy needs one of at least \
                 {MIN_PASSPHRASE_CHARS} characters, as anyone with the copy can try short ones \
                 until one fits."
            ),
            VaultError::WrongPassphrase => write!(f, "That passphrase is not right."),
            VaultError::Phrase(PhraseError::WrongLength(words)) => write!(
                f,
                "A recovery phrase has {PHRASE_WORDS} words, and this has {words}."
            ),
            VaultError::Phrase(PhraseError::UnknownWord(_)) => write!(
                f,
                "One of the words is not in the list that recovery phrases use. Check the spelling."
            ),
            VaultError::Phrase(PhraseError::BadChecksum) => write!(
                f,
                "These words do not belong together. One is mistyped or out of order."
            ),
            VaultError::Phrase(PhraseError::NoRandomness) => {
                write!(f, "The computer gave no random numbers. Try again.")
            }
            VaultError::File(error) => write!(f, "The wallet's key file: {error}."),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<PhraseError> for VaultError {
    fn from(error: PhraseError) -> VaultError {
        VaultError::Phrase(error)
    }
}

impl From<KeyFileError> for VaultError {
    fn from(error: KeyFileError) -> VaultError {
        match error {
            KeyFileError::WrongPassphrase => VaultError::WrongPassphrase,
            KeyFileError::AlreadyExists => VaultError::Exists,
            other => VaultError::File(other.to_string()),
        }
    }
}

/// A new wallet whose phrase is shown and not yet confirmed.
struct NewWallet {
    entropy: Entropy,
    asked: [usize; WORDS_ASKED],
    confirmed: bool,
}

#[derive(Default)]
struct Keys {
    open: Option<Entropy>,
    new: Option<NewWallet>,
    /// The wallet was unlocked with a passphrase shorter than
    /// [`MIN_PASSPHRASE_CHARS`], from before they were refused.
    short: bool,
}

/// The words of a new wallet, and the places of those to ask for, from 1.
pub struct NewPhrase {
    pub words: Zeroizing<String>,
    pub asked: [usize; WORDS_ASKED],
}

/// The keys of one wallet.
pub struct Vault {
    path: PathBuf,
    keys: Mutex<Keys>,
}

/// An address in its text form.
pub fn address_text(entropy: &Entropy, number: u32) -> String {
    encode_address(Network::Testnet, &wallet_key(entropy, number).address)
}

/// Places of the phrase to ask for: different ones, in order.
pub(crate) fn places() -> Result<[usize; WORDS_ASKED], VaultError> {
    let mut places = [0; WORDS_ASKED];
    let mut found = 0;
    while found < WORDS_ASKED {
        let mut byte = [0u8; 1];
        getrandom::fill(&mut byte).map_err(|_| PhraseError::NoRandomness)?;
        // 240 is ten times 24: from there on, some places would come more often.
        let place = usize::from(byte[0]) % PHRASE_WORDS + 1;
        if byte[0] < 240 && !places.contains(&place) {
            places[found] = place;
            found += 1;
        }
    }
    places.sort_unstable();
    Ok(places)
}

impl Vault {
    pub fn new(path: PathBuf) -> Vault {
        Vault {
            path,
            keys: Mutex::default(),
        }
    }

    fn keys(&self) -> MutexGuard<'_, Keys> {
        // A panic elsewhere leaves the keys as they were.
        self.keys.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether there is a wallet.
    pub fn exists(&self) -> bool {
        self.path.exists()
    }

    pub fn is_unlocked(&self) -> bool {
        self.keys().open.is_some()
    }

    /// Makes a new phrase, to be shown once. Asked again, it makes another.
    pub fn begin_new(&self) -> Result<NewPhrase, VaultError> {
        if self.exists() {
            return Err(VaultError::Exists);
        }
        let entropy = Entropy::generate()?;
        let words = to_phrase(&entropy);
        let asked = places()?;
        self.keys().new = Some(NewWallet {
            entropy,
            asked,
            confirmed: false,
        });
        Ok(NewPhrase { words, asked })
    }

    /// Whether these are the words that were asked for, in their order.
    pub fn confirm_words(&self, words: &[Zeroizing<String>]) -> Result<bool, VaultError> {
        let mut keys = self.keys();
        let new = keys.new.as_mut().ok_or(VaultError::NotConfirmed)?;
        let phrase = to_phrase(&new.entropy);
        let phrase: Vec<&str> = phrase.split(' ').collect();
        new.confirmed = words.len() == WORDS_ASKED
            && new
                .asked
                .iter()
                .zip(words)
                .all(|(place, word)| word.trim().eq_ignore_ascii_case(phrase[place - 1]));
        Ok(new.confirmed)
    }

    /// Drops a new phrase that did not become a wallet.
    pub fn cancel_new(&self) {
        self.keys().new = None;
    }

    /// Makes the confirmed phrase the wallet, unlocked.
    pub fn create(&self, passphrase: &str) -> Result<(), VaultError> {
        let entropy = match &self.keys().new {
            Some(new) if new.confirmed => new.entropy.clone(),
            _ => return Err(VaultError::NotConfirmed),
        };
        self.write_new(entropy, 1, passphrase)
    }

    /// Makes a wallet from a phrase someone has, unlocked.
    pub fn restore(&self, phrase: &str, passphrase: &str) -> Result<(), VaultError> {
        let entropy = from_phrase(phrase)?;
        self.write_new(entropy, RESTORED_ADDRESSES, passphrase)
    }

    fn write_new(
        &self,
        entropy: Entropy,
        addresses: u32,
        passphrase: &str,
    ) -> Result<(), VaultError> {
        long_enough(passphrase)?;
        self.write(&entropy, addresses, passphrase, false)?;
        *self.keys() = Keys {
            open: Some(entropy),
            new: None,
            short: false,
        };
        Ok(())
    }

    fn write(
        &self,
        entropy: &Entropy,
        addresses: u32,
        passphrase: &str,
        replace: bool,
    ) -> Result<(), VaultError> {
        if passphrase.is_empty() {
            return Err(VaultError::EmptyPassphrase);
        }
        if !replace && self.exists() {
            return Err(VaultError::Exists);
        }
        let contents = WalletContents {
            entropy: entropy.clone(),
            addresses,
        };
        keyfile::save(&self.path, &keyfile::seal(&contents, passphrase)?, replace)?;
        Ok(())
    }

    fn read(&self, passphrase: &str) -> Result<WalletContents, VaultError> {
        if !self.exists() {
            return Err(VaultError::Missing);
        }
        Ok(keyfile::load(&self.path, passphrase)?)
    }

    /// Unlocks, and returns how many addresses the key file counts. `known` is
    /// how many the wallet's records have. If that is more, the file is
    /// brought up to it: the passphrase is at hand only now.
    pub fn unlock(&self, passphrase: &str, known: u32) -> Result<u32, VaultError> {
        let contents = self.read(passphrase)?;
        let addresses = contents.addresses.max(known).max(1);
        if addresses > contents.addresses {
            self.write(&contents.entropy, addresses, passphrase, true)?;
        }
        let mut keys = self.keys();
        keys.open = Some(contents.entropy);
        keys.short = long_enough(passphrase).is_err();
        Ok(addresses)
    }

    /// Whether a copy of the key file may be made: the wallet is unlocked,
    /// and its passphrase is long enough (Q86).
    pub fn may_copy(&self) -> Result<(), VaultError> {
        let keys = self.keys();
        if keys.open.is_none() {
            return Err(VaultError::Locked);
        }
        if keys.short {
            return Err(VaultError::ShortForACopy);
        }
        Ok(())
    }

    /// Wipes everything decrypted from memory.
    pub fn lock(&self) {
        *self.keys() = Keys::default();
    }

    /// Whether this is the wallet's passphrase.
    pub fn check(&self, passphrase: &str) -> Result<(), VaultError> {
        self.read(passphrase).map(|_| ())
    }

    pub fn change_passphrase(&self, old: &str, new: &str) -> Result<(), VaultError> {
        long_enough(new)?;
        let contents = self.read(old)?;
        self.write(&contents.entropy, contents.addresses, new, true)?;
        self.keys().short = false;
        Ok(())
    }

    /// The recovery phrase, for whoever knows the passphrase.
    pub fn phrase(&self, passphrase: &str) -> Result<Zeroizing<String>, VaultError> {
        Ok(to_phrase(&self.read(passphrase)?.entropy))
    }

    /// The addresses with these numbers.
    pub fn addresses(&self, numbers: std::ops::Range<u32>) -> Result<Vec<String>, VaultError> {
        let keys = self.keys();
        let entropy = keys.open.as_ref().ok_or(VaultError::Locked)?;
        Ok(numbers
            .map(|number| address_text(entropy, number))
            .collect())
    }

    /// The key file.
    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    /// The key that seals backup files, from the entropy.
    pub fn backup_key(&self) -> Result<Zeroizing<[u8; 32]>, VaultError> {
        let keys = self.keys();
        let entropy = keys.open.as_ref().ok_or(VaultError::Locked)?;
        Ok(crate::backup::key(entropy.as_bytes()))
    }

    /// Whether these are the words at these places of the phrase, from 1.
    /// Only yes or no comes out of here.
    pub fn words_are(
        &self,
        places: &[usize],
        words: &[Zeroizing<String>],
    ) -> Result<bool, VaultError> {
        let keys = self.keys();
        let entropy = keys.open.as_ref().ok_or(VaultError::Locked)?;
        let phrase = to_phrase(entropy);
        let all: Vec<&str> = phrase.split_whitespace().collect();
        let mut right = places.len() == words.len();
        for (place, word) in places.iter().zip(words) {
            let typed = word.trim().to_lowercase();
            let wanted = place.checked_sub(1).and_then(|at| all.get(at));
            // Every word is compared, so the time taken says nothing.
            right &= wanted.is_some_and(|wanted| *wanted == typed);
        }
        Ok(right)
    }

    /// The key of one address.
    pub fn key(&self, number: u32) -> Result<WalletKey, VaultError> {
        let keys = self.keys();
        let entropy = keys.open.as_ref().ok_or(VaultError::Locked)?;
        Ok(wallet_key(entropy, number))
    }
}
