//! Starts the wallet and its window. The work is in the library.

// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use scarecrow_wallet::commands;
use scarecrow_wallet::engine::{Engine, Setup};
use scarecrow_wallet::instance::Instance;
use scarecrow_wallet::{power, sidecar, window};
use tauri::{Emitter, Manager, RunEvent};

fn begin(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let folder = app.path().app_local_data_dir()?.join("testnet");
    let Some(instance) = Instance::take(&folder)? else {
        // The wallet runs already, and shows its window now.
        std::process::exit(0);
    };
    let other_start = app.handle().clone();
    instance.on_other_start(move || window::show(&other_start));

    let setup = Setup {
        folder,
        program: sidecar::bundled_program()?,
        node_options: Vec::new(),
        on_battery: power::on_battery,
        // Beside the person's documents, so that it leaves with them.
        backups: app
            .path()
            .document_dir()
            .or_else(|_| app.path().home_dir())?
            .join("Scarecrow"),
    };
    let engine = tauri::async_runtime::block_on(async { Engine::start(setup) })?;
    let mut status = engine.status();
    app.manage(engine);
    app.manage(window::Asked::default());
    let tray = window::make_tray(app.handle());
    app.manage(tray);
    let shown = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        while status.changed().await.is_ok() {
            let now = status.borrow_and_update().clone();
            let _ = shown.emit("status", now);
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
        .on_window_event(window::on_event)
        .invoke_handler(tauri::generate_handler![
            commands::about,
            commands::activity,
            commands::addresses,
            commands::answer_closing,
            commands::back_up_now,
            commands::backup_view,
            commands::ban_peer,
            commands::bans,
            commands::begin_new_wallet,
            commands::cancel_new_wallet,
            commands::change_passphrase,
            commands::change_settings,
            commands::check_address,
            commands::check_for_updates,
            commands::check_paper,
            commands::confirm_words,
            commands::console,
            commands::contacts,
            commands::copy_key_file,
            commands::create_wallet,
            commands::disconnect_peer,
            commands::field_blocks,
            commands::field_tip,
            commands::field_windows,
            commands::forget_contact,
            commands::hash_rates,
            commands::in_use,
            commands::keep_contact,
            commands::lift_ban,
            commands::lock,
            commands::new_address,
            commands::node_log,
            commands::open_page,
            commands::paper_places,
            commands::peek_backup,
            commands::peers,
            commands::qr_code,
            commands::recovery_phrase,
            commands::restart_node,
            commands::restore_backup,
            commands::restore_wallet,
            commands::review_transfer,
            commands::save_activity,
            commands::send_transfer,
            commands::set_backup_folder,
            commands::set_label,
            commands::set_mining,
            commands::set_upload_limit,
            commands::settings,
            commands::status,
            commands::traffic,
            commands::unlock,
            commands::web_seconds,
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
