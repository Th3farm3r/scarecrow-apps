//! What the About screen shows: versions and checksums, and whether there is a
//! newer release. That is asked of GitHub when the person presses the button,
//! and never otherwise.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const LATEST_RELEASE: &str =
    "https://api.github.com/repos/Th3farm3r/scarecrow-apps/releases/latest";

/// A program's file and its SHA-256, to compare with a release's signed list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Checksum {
    pub file: String,
    pub sha256: Option<String>,
}

/// The files this wallet runs from: the AppImage if it is one, or its program
/// and the node's.
pub fn program_files(node: &Path) -> Vec<PathBuf> {
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return vec![image.into()];
    }
    let own = std::env::current_exe().ok();
    own.into_iter().chain([node.to_path_buf()]).collect()
}

fn sha256(path: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    let mut file = File::open(path)?;
    let mut part = vec![0; 1 << 16];
    loop {
        match file.read(&mut part)? {
            0 => return Ok(hex::encode(hash.finalize())),
            length => hash.update(&part[..length]),
        }
    }
}

pub fn checksums(files: &[PathBuf]) -> Vec<Checksum> {
    files
        .iter()
        .map(|path| Checksum {
            file: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            sha256: sha256(path).ok(),
        })
        .collect()
}

/// The answer to "Check for updates".
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Update {
    /// The newest release. None if nothing has been released.
    pub newest: Option<String>,
    pub is_newer: bool,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
}

/// `v1.2.3` as numbers. What follows a hyphen does not count.
fn numbers(version: &str) -> Option<Vec<u64>> {
    let version = version.trim_start_matches('v');
    let version = version.split('-').next().unwrap_or_default();
    version.split('.').map(|part| part.parse().ok()).collect()
}

/// Asks `url` for the newest release. It is told nothing but that a wallet
/// asks.
pub fn newest_release(url: &str) -> Result<Update, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .http_status_as_error(false)
        .user_agent("scarecrow-wallet")
        .build()
        .into();
    let mut answer = agent.get(url).call().map_err(|error| error.to_string())?;
    match answer.status().as_u16() {
        200 => {}
        404 => {
            return Ok(Update {
                newest: None,
                is_newer: false,
            });
        }
        status => return Err(format!("the answer was {status}")),
    }
    let text = answer
        .body_mut()
        .read_to_string()
        .map_err(|error| error.to_string())?;
    let release: Release = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    // A name that is no version is shown as it is, as something to look at.
    let is_newer = numbers(&release.tag_name)
        .zip(numbers(VERSION))
        .is_none_or(|(newest, own)| newest > own);
    Ok(Update {
        newest: Some(release.tag_name),
        is_newer,
    })
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    /// Answers one request, and gives back what was asked.
    fn server(answer: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/latest", listener.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let length = stream.read(&mut request).unwrap();
            stream.write_all(answer.as_bytes()).unwrap();
            String::from_utf8_lossy(&request[..length]).into_owned()
        });
        (url, asked)
    }

    #[test]
    fn it_tells_of_a_newer_release_and_says_nothing_of_the_computer() {
        let (url, asked) = server(
            "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 48\r\n\r\n\
             {\"tag_name\": \"v9.10.0\", \"name\": \"another field\"}",
        );
        let update = newest_release(&url).unwrap();
        assert_eq!(update.newest.as_deref(), Some("v9.10.0"));
        assert!(update.is_newer);
        let request = asked.join().unwrap().to_lowercase();
        let names: Vec<&str> = request
            .lines()
            .skip(1)
            .filter_map(|line| line.split_once(':'))
            .map(|(name, _)| name)
            .collect();
        for name in &names {
            assert!(
                ["host", "user-agent", "accept", "accept-encoding"].contains(name),
                "{request}"
            );
        }
        assert!(request.contains("user-agent: scarecrow-wallet\r\n"));
    }

    #[test]
    fn nothing_released_yet_and_an_error_are_told_apart() {
        let (url, _asked) =
            server("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        assert_eq!(newest_release(&url).unwrap().newest, None);
        let (url, _asked) =
            server("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        assert!(newest_release(&url).unwrap_err().contains("403"));
    }

    #[test]
    fn versions_are_compared_as_numbers() {
        assert!(numbers("v0.10.0") > numbers("0.9.9"));
        assert_eq!(numbers("v1.2.3-test"), numbers("1.2.3"));
        assert_eq!(numbers("latest"), None);
    }

    #[test]
    fn a_checksum_is_the_file_s_sha_256() {
        let file = std::env::temp_dir().join(format!("scarecrow-checksum-{}", std::process::id()));
        std::fs::write(&file, "abc").unwrap();
        let sums = checksums(&[file.clone(), "/no/such/file".into()]);
        std::fs::remove_file(file).unwrap();
        assert_eq!(
            sums[0].sha256.as_deref(),
            Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        );
        assert_eq!(sums[1].sha256, None);
    }
}
