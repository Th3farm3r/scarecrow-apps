//! One wallet at a time. A second start shows the window of the first: two
//! wallets on one folder would each end the other's node. It is also the way
//! back to a window that is hidden where the desktop shows no tray.

use std::fs::{File, TryLockError};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::Path;

/// Held by the wallet that runs. The system lets go of it however that ends.
const LOCK_FILE: &str = "wallet.lock";
/// The local port at which the running wallet hears of another start. All that
/// a connection does is to show the window.
const PORT_FILE: &str = "wallet.port";

pub struct Instance {
    lock: File,
    starts: TcpListener,
}

impl Instance {
    /// Takes the folder for this wallet. `None` if another wallet has it: that
    /// one was told to show its window.
    pub fn take(folder: &Path) -> std::io::Result<Option<Instance>> {
        std::fs::create_dir_all(folder)?;
        let lock = File::create(folder.join(LOCK_FILE))?;
        match lock.try_lock() {
            Ok(()) => {}
            Err(TryLockError::WouldBlock) => {
                if let Some(port) = std::fs::read_to_string(folder.join(PORT_FILE))
                    .ok()
                    .and_then(|text| text.parse::<u16>().ok())
                {
                    let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, port));
                }
                return Ok(None);
            }
            Err(TryLockError::Error(error)) => return Err(error),
        }
        let starts = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let port = starts.local_addr()?.port();
        std::fs::write(folder.join(PORT_FILE), port.to_string())?;
        Ok(Some(Instance { lock, starts }))
    }

    /// Calls `show` whenever the wallet is started again, from now on.
    pub fn on_other_start(self, show: impl Fn() + Send + 'static) {
        let Instance { lock, starts } = self;
        std::thread::spawn(move || {
            for start in starts.incoming() {
                if start.is_ok() {
                    show();
                }
            }
            // Never reached. It keeps the lock in this thread, and so as long
            // as the wallet runs.
            drop(lock);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn a_second_wallet_shows_the_first_and_does_not_start() {
        let folder = std::env::temp_dir().join(format!("instance-{}", std::process::id()));
        let first = Instance::take(&folder).unwrap().expect("nobody has it");
        let (shown, shows) = mpsc::channel();
        first.on_other_start(move || shown.send(()).unwrap());
        for _ in 0..2 {
            assert!(Instance::take(&folder).unwrap().is_none());
            shows.recv_timeout(Duration::from_secs(10)).unwrap();
        }
        std::fs::remove_dir_all(folder).unwrap();
    }
}
