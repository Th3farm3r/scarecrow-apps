//! The web pages the wallet can open, in the person's own browser. The
//! interface names one of them, and can open no other.

use std::process::{Command, Stdio};

use sc_crypto::decode_address;
use sc_primitives::Network;
use serde::Deserialize;

const BARN: &str = "https://barn.donotbuystraw.com";

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case", tag = "page", content = "of")]
pub enum Page {
    Barn,
    Transaction(String),
    Address(String),
    Block(u64),
    Documentation,
    Source,
    Releases,
}

impl Page {
    /// Its address. `None` if the interface asks for something that is no
    /// transaction or address.
    pub fn url(&self) -> Option<String> {
        Some(match self {
            Page::Barn => BARN.into(),
            Page::Transaction(id) => {
                if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                    return None;
                }
                format!("{BARN}/transaction/{id}")
            }
            Page::Address(address) => {
                decode_address(Network::Testnet, address).ok()?;
                format!("{BARN}/address/{address}")
            }
            Page::Block(height) => format!("{BARN}/block/{height}"),
            Page::Documentation => "https://donotbuystraw.com/docs".into(),
            Page::Source => "https://github.com/Th3farm3r/scarecrow-apps".into(),
            Page::Releases => "https://github.com/Th3farm3r/scarecrow-apps/releases".into(),
        })
    }
}

/// Opens a page in the browser the system has for it.
pub fn open(url: &str) -> std::io::Result<()> {
    let mut command = if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    } else {
        let mut command = Command::new("xdg-open");
        command.arg(url);
        // An AppImage brings its own libraries, which the browser must not get.
        command.env_remove("LD_LIBRARY_PATH");
        command
    };
    let mut opener = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    // It is waited for, so that it does not stay behind once it has ended.
    std::thread::spawn(move || opener.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_whole_ids_and_addresses_get_a_page() {
        let id = "ab".repeat(32);
        assert_eq!(
            Page::Transaction(id.clone()).url().unwrap(),
            format!("https://barn.donotbuystraw.com/transaction/{id}")
        );
        for wrong in ["", "../address", &id[1..], &format!("{}/x", &id[2..])] {
            assert_eq!(Page::Transaction(wrong.into()).url(), None, "{wrong}");
            assert_eq!(Page::Address(wrong.into()).url(), None, "{wrong}");
        }
        let address = sc_crypto::encode_address(Network::Testnet, &sc_crypto::treasury_address());
        assert!(
            Page::Address(address.clone())
                .url()
                .unwrap()
                .ends_with(&address)
        );
    }
}
