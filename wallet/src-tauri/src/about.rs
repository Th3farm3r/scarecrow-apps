//! What the About screen shows: versions and checksums, and whether there is a
//! newer release. That is asked of GitHub when the person presses the button,
//! and never otherwise.

use std::cmp::Ordering;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// The newest releases, pre-releases with them: `/releases/latest` never
/// gives a pre-release (DECISIONS.md, Q82).
pub const RELEASES: &str =
    "https://api.github.com/repos/Th3farm3r/scarecrow-apps/releases?per_page=30";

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

/// One part of a pre-release, such as `rc` or `4` in `rc.4`.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Identifier {
    /// Compared as a number, and below any text.
    Number(u64),
    Text(String),
}

/// A version as SemVer orders them: by its numbers, then a release above
/// its own pre-releases, which compare part by part.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Version {
    numbers: Vec<u64>,
    pre_release: Vec<Identifier>,
}

impl Version {
    /// `v1.2.3`, `1.2.3-rc.4` or `1.2.3+build`: what follows a `+` does not
    /// count. None for anything else.
    fn parse(text: &str) -> Option<Version> {
        let text = text.trim_start_matches('v');
        let text = text.split('+').next().unwrap_or_default();
        let (numbers, pre_release) = match text.split_once('-') {
            Some((numbers, pre_release)) => (numbers, Some(pre_release)),
            None => (text, None),
        };
        let numbers = numbers
            .split('.')
            .map(|part| part.parse().ok())
            .collect::<Option<Vec<u64>>>()?;
        let pre_release = match pre_release {
            None => Vec::new(),
            Some(parts) => parts
                .split('.')
                .map(|part| {
                    if part.is_empty() {
                        None
                    } else if part.bytes().all(|byte| byte.is_ascii_digit()) {
                        part.parse().ok().map(Identifier::Number)
                    } else {
                        Some(Identifier::Text(part.to_string()))
                    }
                })
                .collect::<Option<Vec<_>>>()?,
        };
        Some(Version {
            numbers,
            pre_release,
        })
    }

    fn is_pre_release(&self) -> bool {
        !self.pre_release.is_empty()
    }
}

impl Ord for Version {
    fn cmp(&self, other: &Version) -> Ordering {
        self.numbers.cmp(&other.numbers).then_with(|| {
            match (self.is_pre_release(), other.is_pre_release()) {
                (false, false) => Ordering::Equal,
                (false, true) => Ordering::Greater,
                (true, false) => Ordering::Less,
                (true, true) => self.pre_release.cmp(&other.pre_release),
            }
        })
    }
}

impl PartialOrd for Version {
    fn partial_cmp(&self, other: &Version) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// Whether the release tagged `tag` is newer than the version `own`. A tag
/// that is no version counts as newer, to be looked at.
fn is_newer(tag: &str, own: &str) -> bool {
    Version::parse(tag)
        .zip(Version::parse(own))
        .is_none_or(|(tag, own)| tag > own)
}

/// The newest release for a wallet of version `own`, among those of an
/// answer, newest first: the highest version, pre-releases counting only
/// for a wallet that is one itself, as a tester's is. A list of tags that
/// are no versions gives its first, as something to look at.
fn newest_of(tags: &[String], own: &str) -> Option<String> {
    let tester = Version::parse(own).is_none_or(|own| own.is_pre_release());
    let highest = tags
        .iter()
        .filter_map(|tag| Version::parse(tag).map(|version| (version, tag)))
        .filter(|(version, _)| tester || !version.is_pre_release())
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, tag)| tag.clone());
    let any_version = tags.iter().any(|tag| Version::parse(tag).is_some());
    highest.or_else(|| (!any_version).then(|| tags.first().cloned()).flatten())
}

/// Asks `url` for the newest releases. It is told nothing but that a
/// wallet asks.
pub fn newest_release(url: &str) -> Result<Update, String> {
    newest_release_for(url, VERSION)
}

/// [`newest_release`] for a wallet of version `own`.
pub fn newest_release_for(url: &str, own: &str) -> Result<Update, String> {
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
    let releases: Vec<Release> = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let tags: Vec<String> = releases
        .into_iter()
        .map(|release| release.tag_name)
        .collect();
    let newest = newest_of(&tags, own);
    let is_newer = newest.as_deref().is_some_and(|tag| is_newer(tag, own));
    Ok(Update { newest, is_newer })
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
            "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 50\r\n\r\n\
             [{\"tag_name\": \"v9.10.0\", \"name\": \"another field\"}]",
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
            server("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\n[]");
        assert_eq!(newest_release(&url).unwrap().newest, None);
        let (url, _asked) =
            server("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        assert!(newest_release(&url).unwrap_err().contains("403"));
    }

    #[test]
    fn the_newest_is_chosen_for_testers_and_for_others() {
        let tags = |tags: &[&str]| tags.iter().map(|tag| tag.to_string()).collect::<Vec<_>>();
        let list = tags(&["v0.2.0-rc.1", "v0.1.0", "v0.1.0-rc.5", "latest"]);
        // A tester is told of release candidates; others only of releases.
        assert_eq!(
            newest_of(&list, "0.1.0-rc.5").as_deref(),
            Some("v0.2.0-rc.1")
        );
        assert_eq!(newest_of(&list, "0.1.0").as_deref(), Some("v0.1.0"));
        assert_eq!(newest_of(&tags(&["v0.1.0-rc.5"]), "0.1.0"), None);
        assert_eq!(newest_of(&tags(&[]), "0.1.0"), None);
        assert_eq!(
            newest_of(&tags(&["latest"]), "0.1.0").as_deref(),
            Some("latest")
        );
        assert!(is_newer("latest", "0.1.0"));
        assert_eq!(Version::parse("1.2.3+build"), Version::parse("v1.2.3"));
        assert_eq!(Version::parse("1.2.3-"), None);
        assert_eq!(Version::parse("1.2.3-rc..4"), None);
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

    /// The audit's case (gaps F1): what followed a hyphen did not count, so
    /// `0.1.0-rc.4`, `0.1.0-rc.5` and `0.1.0` were one version, and a tester
    /// left on a release candidate was told it was the newest after the
    /// release. Now pre-releases compare as SemVer's do (DECISIONS.md, Q82).
    #[test]
    fn pre_releases_are_compared_as_semver_compares_them() {
        assert!(is_newer("v0.1.0", "0.1.0-rc.4"));
        assert!(is_newer("v0.1.0-rc.5", "0.1.0-rc.4"));
        assert!(is_newer("v0.1.0-rc.10", "0.1.0-rc.9"));
        assert!(is_newer("v0.10.0", "0.9.9"));
        assert!(!is_newer("v0.1.0-rc.4", "0.1.0-rc.4"));
        assert!(!is_newer("v0.1.0-rc.5", "0.1.0"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
    }

    /// The audit's case (gaps F1): `/releases/latest` never gives a release
    /// marked as a pre-release, so a tester on one was told that nothing had
    /// been released. Now the wallet reads the list of releases, and takes
    /// the highest version in it, whatever the list's order.
    #[test]
    fn a_tester_on_a_release_candidate_is_told_of_the_newer_ones() {
        let (url, _asked) = server(
            "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 108\r\n\r\n\
             [{\"tag_name\": \"v0.1.0-rc.10\", \"prerelease\": true}, \
             {\"tag_name\": \"v0.1.0-rc.4\"}, {\"tag_name\": \"v0.1.0-rc.9\"}]",
        );
        let update = newest_release_for(&url, "0.1.0-rc.4").unwrap();
        assert_eq!(update.newest.as_deref(), Some("v0.1.0-rc.10"));
        assert!(update.is_newer);
    }
}
