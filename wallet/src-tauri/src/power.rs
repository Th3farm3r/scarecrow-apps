//! Whether the computer runs on its battery.

use starship_battery::{Manager, State};

/// False on a computer without a battery, and where the system does not say.
pub fn on_battery() -> bool {
    let Ok(batteries) = Manager::new().and_then(|manager| manager.batteries()) else {
        return false;
    };
    batteries
        .flatten()
        .any(|battery| battery.state() == State::Discharging)
}
