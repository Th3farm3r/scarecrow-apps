//! Files and folders that only their owner may open (DECISIONS.md, Q86).
//!
//! On Linux the wallet's folder gets mode 0700 at every start, which also
//! closes a folder made by an earlier version, and `records.db` mode 0600.
//! New files beside the keys, backups and key copies, are made by
//! `sc_private_file`, which on Windows gives them an access list with their
//! owner alone. Folders the wallet makes for them get 0700 on Unix; a
//! folder that was there is left as it is.

use std::io;
use std::path::Path;

/// Makes `folder` if it is missing, and on Unix lets only its owner in,
/// also when it was there already. Its parents are made as usual.
pub fn own_folder(folder: &Path) -> io::Result<()> {
    if let Some(parent) = folder
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        std::fs::create_dir_all(parent)?;
    }
    match new_folders(folder) {
        Err(error) if error.kind() != io::ErrorKind::AlreadyExists => return Err(error),
        _ => {}
    }
    only_owner(folder, 0o700)
}

/// Makes the folders that are missing up to `folder`, for their owner alone
/// on Unix. Folders that are there stay as they are.
pub fn new_folders(folder: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(folder)
    }
}

/// Makes the file empty for its owner alone if it is missing, and on Unix
/// lets only its owner read or write it if it is there.
pub fn own_file(path: &Path) -> io::Result<()> {
    match sc_private_file::create(path) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => only_owner(path, 0o600),
        Err(error) => Err(error),
    }
}

/// On Unix, lets only the owner of the file read or write it, if it is
/// there.
pub fn own_file_if_there(path: &Path) -> io::Result<()> {
    match only_owner(path, 0o600) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

#[cfg(unix)]
fn only_owner(path: &Path, mode: u32) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn only_owner(_path: &Path, _mode: u32) -> io::Result<()> {
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn folders_and_files_are_closed_new_or_old() {
        let base = std::env::temp_dir().join(format!("scarecrow-private-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let folder = base.join("wallet");
        own_folder(&folder).unwrap();
        assert_eq!(mode(&folder), 0o700);
        std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
        own_folder(&folder).unwrap();
        assert_eq!(mode(&folder), 0o700);

        let file = folder.join("records.db");
        own_file(&file).unwrap();
        assert_eq!(mode(&file), 0o600);
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
        own_file(&file).unwrap();
        assert_eq!(mode(&file), 0o600);
        own_file_if_there(&folder.join("records.db-wal")).unwrap();

        let made = base.join("chosen").join("copies");
        new_folders(&made).unwrap();
        assert_eq!(mode(&made), 0o700);
        assert_eq!(mode(&base.join("chosen")), 0o700);
        std::fs::remove_dir_all(&base).unwrap();
    }
}
