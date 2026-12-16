//! The keys on disk and in memory, against the node repository's vectors.

use std::path::PathBuf;

use local_network::Folder;
use sc_crypto::ml_dsa_44::SigningKey;
use sc_crypto::{address_from_public_key, encode_address};
use sc_primitives::Network;
use sc_primitives::constants::SCHEME_ID_ML_DSA_44;
use sc_wallet::phrase::PhraseError;
use scarecrow_wallet::vault::{RESTORED_ADDRESSES, Vault, VaultError, WORDS_ASKED};
use serde_json::Value;
use zeroize::Zeroizing;

fn vault(name: &str) -> (Folder, Vault, PathBuf) {
    let folder = Folder::new(name);
    let path = folder.file("wallet.dat");
    (folder, Vault::new(path.clone()), path)
}

fn words(list: &[&str]) -> Vec<Zeroizing<String>> {
    list.iter()
        .map(|word| Zeroizing::new(word.to_string()))
        .collect()
}

/// `vectors/recovery.json` is the node repository's own: phrases published
/// with BIP39, and key seeds that Python worked out.
#[test]
fn a_restored_wallet_has_the_addresses_of_the_node_repository_s_vectors() {
    let vectors: Value = serde_json::from_str(include_str!("vectors/recovery.json")).unwrap();
    for (number, vector) in vectors["vectors"].as_array().unwrap().iter().enumerate() {
        let (_folder, vault, _) = vault(&format!("vectors-{number}"));
        let phrase = vector["phrase"].as_str().unwrap();
        vault.restore(phrase, "pass").unwrap();
        assert_eq!(*vault.phrase("pass").unwrap(), phrase);
        for seed in vector["seeds"].as_array().unwrap() {
            let index = u32::try_from(seed["index"].as_u64().unwrap()).unwrap();
            let bytes = hex::decode(seed["seed"].as_str().unwrap()).unwrap();
            let key = SigningKey::from_seed(&bytes.try_into().unwrap()).unwrap();
            let address = address_from_public_key(SCHEME_ID_ML_DSA_44, &key.public_key());
            assert_eq!(vault.key(index).unwrap().address, address);
            if index < RESTORED_ADDRESSES {
                assert_eq!(
                    vault.addresses(index..index + 1).unwrap(),
                    [encode_address(Network::Testnet, &address)]
                );
            }
        }
    }
}

#[test]
fn a_new_wallet_is_made_only_after_its_words_were_confirmed() {
    let (_folder, vault, path) = vault("new");
    assert_eq!(vault.create("pass"), Err(VaultError::NotConfirmed));
    let new = vault.begin_new().unwrap();
    let phrase: Vec<&str> = new.words.split(' ').collect();
    assert_eq!(phrase.len(), 24);
    assert!(new.asked.windows(2).all(|pair| pair[0] < pair[1]));
    assert_eq!(vault.create("pass"), Err(VaultError::NotConfirmed));

    let right = new.asked.map(|place| phrase[place - 1]);
    let mut wrong = right;
    wrong[WORDS_ASKED - 1] = "scarecrow";
    assert!(!vault.confirm_words(&words(&wrong)).unwrap());
    assert!(!vault.confirm_words(&words(&right[1..])).unwrap());
    assert_eq!(vault.create("pass"), Err(VaultError::NotConfirmed));
    let typed = right.map(|word| format!(" {} ", word.to_uppercase()));
    let typed: Vec<&str> = typed.iter().map(String::as_str).collect();
    assert!(vault.confirm_words(&words(&typed)).unwrap());

    assert_eq!(vault.create(""), Err(VaultError::EmptyPassphrase));
    assert!(!path.exists());
    vault.create("pass").unwrap();
    assert!(vault.is_unlocked());
    assert_eq!(*vault.phrase("pass").unwrap(), *new.words);
    // There is one now, and nothing replaces it.
    assert!(matches!(vault.begin_new(), Err(VaultError::Exists)));
    assert_eq!(vault.restore(&new.words, "other"), Err(VaultError::Exists));
}

#[test]
fn the_wallet_locks_unlocks_and_changes_its_passphrase() {
    let (_folder, vault, path) = vault("locks");
    assert_eq!(vault.unlock("pass", 0), Err(VaultError::Missing));
    let phrase = format!("{}art", "abandon ".repeat(23));
    vault.restore(&phrase, "pass").unwrap();
    let first = vault.addresses(0..1).unwrap();

    vault.lock();
    assert!(!vault.is_unlocked());
    assert!(matches!(vault.key(0), Err(VaultError::Locked)));
    assert_eq!(vault.addresses(0..1), Err(VaultError::Locked));
    assert_eq!(vault.unlock("Pass", 0), Err(VaultError::WrongPassphrase));
    assert!(!vault.is_unlocked());
    assert_eq!(vault.unlock("pass", 0), Ok(RESTORED_ADDRESSES));
    assert_eq!(vault.addresses(0..1).unwrap(), first);

    // The file learns of addresses that were added while it was closed.
    assert_eq!(vault.unlock("pass", 33), Ok(33));
    assert_eq!(vault.unlock("pass", 0), Ok(33));

    assert_eq!(
        vault.change_passphrase("wrong", "new"),
        Err(VaultError::WrongPassphrase)
    );
    assert_eq!(
        vault.change_passphrase("pass", ""),
        Err(VaultError::EmptyPassphrase)
    );
    vault.change_passphrase("pass", "new").unwrap();
    vault.lock();
    assert_eq!(vault.unlock("pass", 0), Err(VaultError::WrongPassphrase));
    assert_eq!(vault.unlock("new", 0), Ok(33));

    std::fs::write(&path, b"not a key file").unwrap();
    assert!(matches!(vault.unlock("new", 0), Err(VaultError::File(_))));
}

#[test]
fn a_mistyped_phrase_is_refused_without_repeating_it() {
    let (_folder, vault, path) = vault("mistyped");
    let cases = [
        ("abandon art".to_string(), PhraseError::WrongLength(2)),
        (
            format!("{}scarecrow", "abandon ".repeat(23)),
            PhraseError::UnknownWord("scarecrow".into()),
        ),
        (
            "abandon ".repeat(24).trim_end().to_string(),
            PhraseError::BadChecksum,
        ),
    ];
    for (phrase, reason) in cases {
        let error = vault.restore(&phrase, "pass").unwrap_err();
        assert_eq!(error, VaultError::Phrase(reason));
        let shown = error.to_string();
        assert!(
            !shown.contains("abandon") && !shown.contains("scarecrow"),
            "{shown}"
        );
    }
    assert!(!path.exists());
}
