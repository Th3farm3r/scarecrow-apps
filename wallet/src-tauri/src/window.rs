//! The window and the tray. Closing the window asks whether the node and the
//! miner go on: if so, the window is hidden and the tray brings it back.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

use crate::engine::Engine;
use crate::settings::OnClose;

/// Whether the desktop has a tray that the wallet could go to.
pub struct Tray(pub bool);

/// Whether the person was asked and has not answered. Closing again then ends
/// the wallet, so that an interface that hangs cannot keep it open.
#[derive(Default)]
pub struct Asked(AtomicBool);

/// What the person says when the window is closed.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Answer {
    /// End the wallet with its node and miner.
    Stop,
    /// Keep them running in the tray.
    Keep,
    /// The window stays open after all.
    Stay,
}

impl Answer {
    /// What to do the next time without asking.
    pub fn as_setting(self) -> Option<OnClose> {
        match self {
            Answer::Stop => Some(OnClose::Stop),
            Answer::Keep => Some(OnClose::Keep),
            Answer::Stay => None,
        }
    }
}

/// The question for the interface.
#[derive(Clone, Serialize)]
struct Closing {
    tray: bool,
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Puts the wallet in the tray. Returns whether there is one.
pub fn make_tray(app: &AppHandle) -> Tray {
    // On a Linux desktop without the tray's library, the library for it ends
    // in a panic. Such a wallet goes without a tray.
    let made = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| try_tray(app)));
    match made {
        Ok(Ok(())) => Tray(true),
        Ok(Err(error)) => {
            tracing::warn!("there is no tray: {error}");
            Tray(false)
        }
        Err(_) => Tray(false),
    }
}

fn try_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "show", "Show Scarecrow", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "Stop and close", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Scarecrow")
        .menu(&Menu::with_items(app, &[&open, &stop])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show(app),
            "stop" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app).map(|_| ())
}

/// Closing the window, as the settings say.
pub fn on_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let app = window.app_handle();
    let (Some(engine), Some(tray), Some(asked)) = (
        app.try_state::<Arc<Engine>>(),
        app.try_state::<Tray>(),
        app.try_state::<Asked>(),
    ) else {
        return;
    };
    match engine.settings().on_close {
        OnClose::Stop => {}
        OnClose::Keep if tray.0 => {
            api.prevent_close();
            let _ = window.hide();
        }
        // Without a tray, a hidden window would be lost.
        OnClose::Keep | OnClose::Ask => {
            if !asked.0.swap(true, Ordering::Relaxed)
                && app.emit("closing", Closing { tray: tray.0 }).is_ok()
            {
                api.prevent_close();
            }
        }
    }
}

pub fn answer(app: &AppHandle, answer: Answer) {
    if let Some(asked) = app.try_state::<Asked>() {
        asked.0.store(false, Ordering::Relaxed);
    }
    match answer {
        Answer::Stop => app.exit(0),
        Answer::Keep => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
            }
        }
        Answer::Stay => {}
    }
}
