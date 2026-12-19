//! How long nobody has used the computer: no key and no mouse. Only Windows
//! says so plainly; elsewhere it is not known, and the wallet doesn't offer
//! "only when I'm away" there. See Q80.

use std::time::Duration;

/// The time since the last key or mouse, or none where it can't be told.
pub fn idle() -> Option<Duration> {
    system::idle()
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod system {
    use std::time::Duration;

    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    pub fn idle() -> Option<Duration> {
        let mut last = LASTINPUTINFO {
            cbSize: u32::try_from(size_of::<LASTINPUTINFO>()).ok()?,
            dwTime: 0,
        };
        // SAFETY: `last` is a valid LASTINPUTINFO with its size set, as the
        // call asks, and it lives through the call. GetTickCount has no
        // arguments. Neither keeps a pointer.
        let (read, now) = unsafe { (GetLastInputInfo(&mut last), GetTickCount()) };
        if read == 0 {
            return None;
        }
        // Both count milliseconds since the start and wrap after 49 days.
        Some(Duration::from_millis(u64::from(
            now.wrapping_sub(last.dwTime),
        )))
    }
}

#[cfg(not(windows))]
mod system {
    use std::time::Duration;

    pub fn idle() -> Option<Duration> {
        None
    }
}
