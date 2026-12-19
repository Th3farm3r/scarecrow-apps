//! What the window's web content costs the processor, so that the field can
//! draw less when showing its pictures is dear. On Linux it is read from
//! `/proc`: the processor time of WebKit's processes under this one. Elsewhere
//! it is not known, and the field goes by what its own drawing takes.

use serde::Serialize;

/// The processor time of the web content so far.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct WebTime {
    /// Seconds of processor time, all of WebKit's processes together.
    pub seconds: f64,
    /// Changes when the processes counted change, so that the time of one that
    /// came or went is not taken for the cost of the last pictures.
    pub processes: u64,
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::HashMap;
    use std::fs;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use super::WebTime;

    /// Ticks a second, as the kernel gives them to programs on every common
    /// Linux machine.
    const TICKS: f64 = 100.0;
    /// The processes are looked for again this often. Between, only theirs
    /// are read, for a machine may run thousands.
    const LOOK_AGAIN: Duration = Duration::from_secs(30);

    static FOUND: Mutex<Option<(Vec<u32>, Instant)>> = Mutex::new(None);

    /// The name, parent and processor ticks of a process.
    fn stat(id: u32) -> Option<(String, u32, u64)> {
        let stat = fs::read_to_string(format!("/proc/{id}/stat")).ok()?;
        let (open, close) = (stat.find('(')?, stat.rfind(')')?);
        let fields: Vec<&str> = stat.get(close + 2..)?.split(' ').collect();
        let number = |at: usize| fields.get(at).and_then(|field| field.parse::<u64>().ok());
        let parent = u32::try_from(number(1)?).ok()?;
        Some((
            stat[open + 1..close].to_string(),
            parent,
            number(11)? + number(12)?,
        ))
    }

    /// WebKit's processes under this one.
    fn find() -> Vec<u32> {
        let me = std::process::id();
        let mut parents = HashMap::new();
        let mut webkit = Vec::new();
        let Ok(entries) = fs::read_dir("/proc") else {
            return webkit;
        };
        for entry in entries.flatten() {
            let Some(id) = entry
                .file_name()
                .to_str()
                .and_then(|name| name.parse().ok())
            else {
                continue;
            };
            if let Some((name, parent, _)) = stat(id) {
                parents.insert(id, parent);
                if name.starts_with("WebKit") {
                    webkit.push(id);
                }
            }
        }
        let under_me = |mut id: u32| {
            for _ in 0..16 {
                match parents.get(&id) {
                    Some(&parent) if parent == me => return true,
                    Some(&parent) if parent > 1 => id = parent,
                    _ => return false,
                }
            }
            false
        };
        webkit.retain(|id| under_me(*id));
        webkit.sort_unstable();
        webkit
    }

    pub fn web_time() -> Option<WebTime> {
        let mut found = FOUND
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let stale = found
            .as_ref()
            .is_none_or(|(_, when)| when.elapsed() > LOOK_AGAIN);
        if stale {
            *found = Some((find(), Instant::now()));
        }
        let (ids, _) = found.as_ref()?;
        let mut ticks = 0;
        for id in ids {
            match stat(*id) {
                Some((name, _, used)) if name.starts_with("WebKit") => ticks += used,
                // One has gone: look again next time.
                _ => {
                    *found = None;
                    return None;
                }
            }
        }
        if ids.is_empty() {
            return None;
        }
        let processes = ids.iter().fold(0xcbf2_9ce4_8422_2325_u64, |hash, id| {
            (hash ^ u64::from(*id)).wrapping_mul(0x0100_0000_01b3)
        });
        Some(WebTime {
            seconds: ticks as f64 / TICKS,
            processes,
        })
    }
}

/// The web content's processor time so far, where it can be known.
#[cfg(target_os = "linux")]
pub fn web_time() -> Option<WebTime> {
    linux::web_time()
}

/// The web content's processor time so far, where it can be known.
#[cfg(not(target_os = "linux"))]
pub fn web_time() -> Option<WebTime> {
    None
}
