//! The web pages the wallet can open, in the person's own browser. The
//! interface names one of them, and can open no other.

use std::ffi::OsString;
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
    Strawpaper,
    Source,
    Releases,
    // The other pages the documentation links to, for the help inside the
    // wallet. Its build stops on a link to anything else (help.mjs).
    NodeSource,
    NodeReleases,
    RunningANode,
    Discord,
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
            Page::Strawpaper => "https://donotbuystraw.com/strawpaper".into(),
            Page::Source => "https://github.com/Th3farm3r/scarecrow-apps".into(),
            Page::Releases => "https://github.com/Th3farm3r/scarecrow-apps/releases".into(),
            Page::NodeSource => "https://github.com/Th3farm3r/scarecrow".into(),
            Page::NodeReleases => "https://github.com/Th3farm3r/scarecrow/releases".into(),
            Page::RunningANode => {
                "https://github.com/Th3farm3r/scarecrow/blob/main/docs/running-a-node.md".into()
            }
            Page::Discord => "https://discord.gg/Jk2wDAEn89".into(),
        })
    }
}

/// An AppImage names its own folder `own` in many variables, so that the wallet
/// finds the libraries that came with it. The browser must not get them. This
/// is what to change: a variable without the parts inside `own`, or `None` if
/// nothing else was in it.
fn outside(
    own: &str,
    variables: impl Iterator<Item = (OsString, OsString)>,
) -> Vec<(String, Option<String>)> {
    let mut changed = vec![("GTK_THEME".to_owned(), None)];
    for (name, value) in variables {
        let (Ok(name), Ok(value)) = (name.into_string(), value.into_string()) else {
            continue;
        };
        if own.is_empty() || !value.contains(own) {
            continue;
        }
        let rest: Vec<&str> = value
            .split(':')
            .filter(|part| !part.is_empty() && !part.starts_with(own))
            .collect();
        changed.push((name, (!rest.is_empty()).then(|| rest.join(":"))));
    }
    changed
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
        if let Ok(own) = std::env::var("APPDIR") {
            for (name, value) in outside(&own, std::env::vars_os()) {
                match value {
                    Some(value) => command.env(name, value),
                    None => command.env_remove(name),
                };
            }
        }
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
    fn the_browser_gets_nothing_of_an_appimage() {
        let variables = [
            ("LD_LIBRARY_PATH", "/tmp/app/usr/lib:/tmp/app/usr/lib/x"),
            ("XDG_DATA_DIRS", "/tmp/app/usr/share:/usr/share:"),
            ("APPDIR", "/tmp/app"),
            ("LANG", "C.UTF-8"),
        ];
        let changed = outside(
            "/tmp/app",
            variables
                .iter()
                .map(|(name, value)| (name.into(), value.into())),
        );
        assert_eq!(
            changed,
            [
                ("GTK_THEME".into(), None),
                ("LD_LIBRARY_PATH".into(), None),
                ("XDG_DATA_DIRS".into(), Some("/usr/share".into())),
                ("APPDIR".into(), None),
            ]
        );
    }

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
