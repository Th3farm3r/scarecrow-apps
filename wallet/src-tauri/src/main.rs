//! The native side of the Scarecrow wallet. It will do everything that touches
//! keys, the node or the network. The interface only displays and asks.
//! Milestone A4 builds it.

// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(error) = tauri::Builder::default().run(tauri::generate_context!()) {
        eprintln!("scarecrow-wallet: {error}");
        std::process::exit(1);
    }
}
