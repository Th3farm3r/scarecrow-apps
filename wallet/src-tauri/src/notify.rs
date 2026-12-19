//! Shows the engine's notices on the desktop. On Windows through Tauri's
//! notification plugin. On Linux through the desktop's notification service
//! on the session bus, with the `gio` that GTK brings: no other program is
//! started and no crate is added.

use tauri::AppHandle;

use crate::engine::Notice;

/// Whether the desktop takes notifications. Where it doesn't, the Settings
/// screen says so beside the switches.
pub fn works(app: &AppHandle) -> bool {
    system::works(app)
}

/// Shows a notice.
pub fn show(app: &AppHandle, notice: &Notice) -> Result<(), String> {
    system::show(app, notice)
}

#[cfg(target_os = "linux")]
mod system {
    use std::collections::HashMap;

    use gio::glib::{self, VariantTy};
    use gio::prelude::*;
    use tauri::AppHandle;

    use crate::engine::Notice;

    const NAME: &str = "org.freedesktop.Notifications";
    const PATH: &str = "/org/freedesktop/Notifications";
    /// How long an answer may take, in milliseconds.
    const WAIT: i32 = 3_000;

    fn call(
        method: &str,
        arguments: Option<&glib::Variant>,
        answer: &str,
    ) -> Result<glib::Variant, glib::Error> {
        let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)?;
        bus.call_sync(
            Some(NAME),
            PATH,
            NAME,
            method,
            arguments,
            Some(VariantTy::new(answer).expect("a type")),
            gio::DBusCallFlags::NONE,
            WAIT,
            gio::Cancellable::NONE,
        )
    }

    pub fn works(_: &AppHandle) -> bool {
        call("GetServerInformation", None, "(ssss)").is_ok()
    }

    pub fn show(_: &AppHandle, notice: &Notice) -> Result<(), String> {
        let hints: HashMap<String, glib::Variant> = HashMap::new();
        let arguments = (
            "Scarecrow",
            0u32,
            "scarecrow-wallet",
            notice.title.as_str(),
            notice.text.as_str(),
            Vec::<String>::new(),
            hints,
            -1i32,
        )
            .to_variant();
        call("Notify", Some(&arguments), "(u)")
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

#[cfg(windows)]
mod system {
    use tauri::AppHandle;
    use tauri_plugin_notification::{NotificationExt, PermissionState};

    use crate::engine::Notice;

    pub fn works(app: &AppHandle) -> bool {
        app.notification()
            .permission_state()
            .is_ok_and(|state| state == PermissionState::Granted)
    }

    pub fn show(app: &AppHandle, notice: &Notice) -> Result<(), String> {
        app.notification()
            .builder()
            .title(&notice.title)
            .body(&notice.text)
            .show()
            .map_err(|error| error.to_string())
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod system {
    use tauri::AppHandle;

    use crate::engine::Notice;

    pub fn works(_: &AppHandle) -> bool {
        false
    }

    pub fn show(_: &AppHandle, _: &Notice) -> Result<(), String> {
        Err("this system is not supported".into())
    }
}
