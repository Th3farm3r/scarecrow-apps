//! Whether the wallet starts with the computer, in the background, as the
//! system itself records it: an autostart entry on Linux, a `Run` value of
//! the user's registry on Windows. Nothing is kept beside it, so the switch
//! shows what the system will do, also after a change made elsewhere.

use std::io;
use std::path::PathBuf;

/// What the wallet is given when the system starts it.
pub const BACKGROUND: &str = "--background";

/// The program to start: on Linux an AppImage is started by its own file,
/// since the program inside it runs from a folder that goes away.
fn program() -> io::Result<PathBuf> {
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return Ok(PathBuf::from(image));
    }
    std::env::current_exe()
}

/// Whether the system starts this wallet with the computer.
pub fn is_on() -> io::Result<bool> {
    system::is_on(&program()?)
}

/// Asks the system to start this wallet with the computer, or not to.
/// Returns what the system now says.
pub fn set(on: bool) -> io::Result<bool> {
    let program = program()?;
    system::set(&program, on)?;
    system::is_on(&program)
}

#[cfg(target_os = "linux")]
mod system {
    use std::io;
    use std::path::{Path, PathBuf};

    use super::BACKGROUND;

    const FILE: &str = "scarecrow-wallet.desktop";

    /// The autostart folder of the freedesktop.org specification.
    fn folder() -> io::Result<PathBuf> {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
            .ok_or_else(|| io::Error::other("this account has no home folder"))?;
        Ok(config.join("autostart"))
    }

    pub fn is_on(program: &Path) -> io::Result<bool> {
        is_on_in(&folder()?, program)
    }

    pub fn set(program: &Path, on: bool) -> io::Result<()> {
        set_in(&folder()?, program, on)
    }

    pub(super) fn is_on_in(folder: &Path, program: &Path) -> io::Result<bool> {
        let text = match std::fs::read_to_string(folder.join(FILE)) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error),
        };
        let Some(exec) = exec(program) else {
            return Ok(false);
        };
        // An entry for another copy of the wallet, or one that the desktop's
        // own settings switched off, does not start this one.
        let mut ours = false;
        for line in text.lines() {
            match line
                .split_once('=')
                .map(|(key, value)| (key.trim(), value.trim()))
            {
                Some(("Exec", value)) => ours = value == exec,
                Some(("Hidden", "true")) | Some(("X-GNOME-Autostart-enabled", "false")) => {
                    return Ok(false);
                }
                _ => {}
            }
        }
        Ok(ours)
    }

    pub(super) fn set_in(folder: &Path, program: &Path, on: bool) -> io::Result<()> {
        let path = folder.join(FILE);
        if !on {
            return match std::fs::remove_file(&path) {
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                done => done,
            };
        }
        let exec = exec(program).ok_or_else(|| {
            io::Error::other("the wallet's folder has a character that the desktop can't start")
        })?;
        std::fs::create_dir_all(folder)?;
        let new = path.with_extension("new");
        std::fs::write(
            &new,
            format!(
                "[Desktop Entry]\nType=Application\nName=Scarecrow\n\
                 Comment=The Scarecrow wallet, in the background\n\
                 Exec={exec}\nIcon=scarecrow-wallet\nTerminal=false\n"
            ),
        )?;
        std::fs::rename(new, path)
    }

    /// The entry's command, or none for a path it can't hold plainly.
    fn exec(program: &Path) -> Option<String> {
        let path = program.to_str()?;
        let plain = !path.contains(['"', '`', '$', '\\', '%', '\n', '\r']);
        plain.then(|| format!("\"{path}\" {BACKGROUND}"))
    }
}

#[cfg(windows)]
mod system {
    use std::io;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::{Command, Output};
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::BACKGROUND;

    const RUN: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    /// Where the Startup apps of Task Manager and Settings switch entries off.
    const APPROVED: &str =
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const NAME: &str = "Scarecrow";
    /// No console window flashes up for `reg.exe`.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    /// `reg.exe` by its whole path, from the system folder, so that no other
    /// program of that name in the current folder or the PATH is started.
    /// Windows sets both for every program; nothing is guessed if neither
    /// is a whole path.
    fn reg_exe() -> io::Result<std::path::PathBuf> {
        let root = |name| std::env::var_os(name).and_then(|root| root.into_string().ok());
        super::reg_file::system_folder(root("SystemRoot").as_deref())
            .or_else(|| super::reg_file::system_folder(root("windir").as_deref()))
            .map(|folder| std::path::PathBuf::from(folder).join("reg.exe"))
            .ok_or_else(|| io::Error::other("Windows does not say where its system folder is"))
    }

    fn reg(arguments: &[&str]) -> io::Result<Output> {
        Command::new(reg_exe()?)
            .args(arguments)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
    }

    /// The value's data, or none if there is none. `reg query` prints in
    /// the console's code page, which loses letters outside ASCII, such as
    /// those of a user name in the path; `reg export` writes UTF-16.
    fn query(key: &str) -> io::Result<Option<String>> {
        static FILES: AtomicU32 = AtomicU32::new(0);
        let file = std::env::temp_dir().join(format!(
            "scarecrow-autostart-{}-{}.reg",
            std::process::id(),
            FILES.fetch_add(1, Ordering::Relaxed)
        ));
        let output = reg(&["export", key, &file.display().to_string(), "/y"])?;
        if !output.status.success() {
            // No such key: nothing in it.
            let _ = std::fs::remove_file(&file);
            return Ok(None);
        }
        let bytes = std::fs::read(&file);
        let _ = std::fs::remove_file(&file);
        Ok(super::reg_file::value(
            &super::reg_file::text(&bytes?),
            NAME,
        ))
    }

    fn command(program: &Path) -> String {
        format!("\"{}\" {BACKGROUND}", program.display())
    }

    pub fn is_on(program: &Path) -> io::Result<bool> {
        let Some(data) = query(RUN)? else {
            return Ok(false);
        };
        if !data.eq_ignore_ascii_case(&command(program)) {
            return Ok(false);
        }
        // Switched off in Startup apps: the first byte is odd.
        let off = query(APPROVED)?.is_some_and(|bytes| {
            let first = bytes.strip_prefix("hex:").and_then(|hex| hex.get(..2));
            first.is_some_and(|first| u8::from_str_radix(first, 16).is_ok_and(|byte| byte & 1 == 1))
        });
        Ok(!off)
    }

    pub fn set(program: &Path, on: bool) -> io::Result<()> {
        // A switch in Startup apps would otherwise outlast this one.
        let _ = reg(&["delete", APPROVED, "/v", NAME, "/f"])?;
        let output = if on {
            reg(&[
                "add",
                RUN,
                "/v",
                NAME,
                "/t",
                "REG_SZ",
                "/d",
                &command(program),
                "/f",
            ])?
        } else {
            if query(RUN)?.is_none() {
                return Ok(());
            }
            reg(&["delete", RUN, "/v", NAME, "/f"])?
        };
        if output.status.success() {
            Ok(())
        } else {
            Err(io::Error::other("Windows refused the change"))
        }
    }
}

/// What `reg export` writes: UTF-16 text, one value a line.
#[cfg(any(windows, test))]
mod reg_file {
    /// The text of an exported file.
    pub fn text(bytes: &[u8]) -> String {
        let units: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u16::from_le_bytes(*pair))
            .collect();
        String::from_utf16_lossy(&units)
            .trim_start_matches('\u{feff}')
            .to_string()
    }

    /// Windows' system folder, from its own folder as `SystemRoot` or
    /// `windir` gives it, if that is a whole path on a drive. No path is
    /// guessed: the release check refuses Windows paths in the program.
    pub fn system_folder(root: Option<&str>) -> Option<String> {
        let whole = |root: &str| {
            let bytes = root.as_bytes();
            bytes.len() >= 3
                && bytes[0].is_ascii_alphabetic()
                && bytes[1] == b':'
                && bytes[2] == b'\\'
                && !root.contains(['"', '\n', '\r', ';', '%'])
        };
        let root = root?.trim_end_matches('\\');
        whole(&format!("{root}\\")).then(|| format!("{root}\\System32"))
    }

    /// A value's data: a string without its quotes and escapes, or the
    /// rest of the line for any other kind, such as `hex:03,00`.
    pub fn value(text: &str, name: &str) -> Option<String> {
        let start = format!("\"{name}\"=");
        let data = text.lines().find_map(|line| line.strip_prefix(&start))?;
        let Some(quoted) = data.strip_prefix('"') else {
            return Some(data.trim_end().to_string());
        };
        let mut value = String::new();
        let mut characters = quoted.chars();
        while let Some(character) = characters.next() {
            match character {
                '\\' => value.push(characters.next()?),
                '"' => return Some(value),
                other => value.push(other),
            }
        }
        None
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod system {
    use std::io;
    use std::path::Path;

    pub fn is_on(_: &Path) -> io::Result<bool> {
        Ok(false)
    }

    pub fn set(_: &Path, _: bool) -> io::Result<()> {
        Err(io::Error::other("this system is not supported"))
    }
}

#[cfg(test)]
mod reg_tests {
    use super::reg_file::{system_folder, text, value};

    #[test]
    fn reg_exe_is_taken_from_the_system_folder() {
        assert_eq!(
            system_folder(Some(r"C:\Windows")).as_deref(),
            Some(r"C:\Windows\System32")
        );
        assert_eq!(
            system_folder(Some(r"D:\WIN\")).as_deref(),
            Some(r"D:\WIN\System32")
        );
        for odd in [
            None,
            Some(""),
            Some("Windows"),
            Some(r"\\host\share"),
            Some(r"C:\a;b"),
        ] {
            assert_eq!(system_folder(odd), None, "{odd:?}");
        }
    }

    #[test]
    fn an_exported_value_is_read_with_its_letters() {
        let exported = "Windows Registry Editor Version 5.00\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run]\r\n\
            \"Other\"=\"x\"\r\n\
            \"Scarecrow\"=\"\\\"C:\\\\Programmes\\\\Épouvantail\\\\scarecrow-wallet.exe\\\" --background\"\r\n";
        let mut bytes = vec![0xff, 0xfe];
        bytes.extend(exported.encode_utf16().flat_map(u16::to_le_bytes));
        assert_eq!(
            value(&text(&bytes), "Scarecrow").as_deref(),
            Some(r#""C:\Programmes\Épouvantail\scarecrow-wallet.exe" --background"#)
        );
        assert_eq!(value(&text(&bytes), "Missing"), None);
        assert_eq!(
            value("\"Scarecrow\"=hex:03,00,00,00\r\n", "Scarecrow").as_deref(),
            Some("hex:03,00,00,00")
        );
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::path::{Path, PathBuf};

    use super::system::{is_on_in, set_in};

    /// A new, empty folder for one test.
    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("autostart-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn the_entry_is_made_read_and_removed() {
        let autostart = folder("made").join("autostart");
        let program = Path::new("/opt/Scarecrow wallet/scarecrow-wallet");
        assert!(!is_on_in(&autostart, program).unwrap());
        set_in(&autostart, program, true).unwrap();
        assert!(is_on_in(&autostart, program).unwrap());
        let text = std::fs::read_to_string(autostart.join("scarecrow-wallet.desktop")).unwrap();
        assert!(text.contains("Exec=\"/opt/Scarecrow wallet/scarecrow-wallet\" --background\n"));
        // Another copy of the wallet is not started by this entry.
        assert!(!is_on_in(&autostart, Path::new("/elsewhere/scarecrow-wallet")).unwrap());
        set_in(&autostart, program, false).unwrap();
        assert!(!is_on_in(&autostart, program).unwrap());
        set_in(&autostart, program, false).unwrap();
    }

    #[test]
    fn an_entry_the_desktop_switched_off_is_off() {
        let folder = folder("off");
        let program = Path::new("/usr/bin/scarecrow-wallet");
        set_in(folder.as_path(), program, true).unwrap();
        let path = folder.as_path().join("scarecrow-wallet.desktop");
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::write(&path, format!("{text}X-GNOME-Autostart-enabled=false\n")).unwrap();
        assert!(!is_on_in(folder.as_path(), program).unwrap());
        std::fs::write(&path, format!("{text}Hidden=true\n")).unwrap();
        assert!(!is_on_in(folder.as_path(), program).unwrap());
    }

    #[test]
    fn a_path_the_desktop_cannot_start_is_refused() {
        let folder = folder("refused");
        let program = Path::new("/opt/a$b/scarecrow-wallet");
        assert!(set_in(folder.as_path(), program, true).is_err());
        assert!(!is_on_in(folder.as_path(), program).unwrap());
    }
}
