//! Starts the wallet and its window. The work is in the library.

// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use scarecrow_wallet::commands;
use scarecrow_wallet::engine::{Engine, Setup};
use scarecrow_wallet::{power, sidecar};
use tauri::{Emitter, Manager, RunEvent};

fn begin(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let setup = Setup {
        folder: app.path().app_local_data_dir()?.join("testnet"),
        program: sidecar::bundled_program()?,
        node_options: Vec::new(),
        on_battery: power::on_battery,
    };
    let engine = tauri::async_runtime::block_on(async { Engine::start(setup) })?;
    let mut status = engine.status();
    app.manage(engine);
    let window = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        while status.changed().await.is_ok() {
            let now = status.borrow_and_update().clone();
            let _ = window.emit("status", now);
        }
    });
    Ok(())
}

fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_target(false)
        .init();
    let app = tauri::Builder::default()
        .setup(begin)
        .invoke_handler(tauri::generate_handler![
            commands::activity,
            commands::addresses,
            commands::begin_new_wallet,
            commands::cancel_new_wallet,
            commands::change_passphrase,
            commands::change_settings,
            commands::check_address,
            commands::confirm_words,
            commands::create_wallet,
            commands::in_use,
            commands::lock,
            commands::new_address,
            commands::node_log,
            commands::recovery_phrase,
            commands::restart_node,
            commands::restore_wallet,
            commands::review_transfer,
            commands::send_transfer,
            commands::set_label,
            commands::set_mining,
            commands::settings,
            commands::status,
            commands::unlock,
        ])
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("scarecrow-wallet: {error}");
            std::process::exit(1);
        }
    };
    app.run(|app, event| {
        if let RunEvent::Exit = event
            && let Some(engine) = app.try_state::<Arc<Engine>>()
        {
            tauri::async_runtime::block_on(engine.end());
        }
    });
}
