/// Every command of `src/commands.rs`. Each gets a permission of its own, and
/// `capabilities/default.json` names those the window has.
const COMMANDS: &[&str] = &[
    "activity",
    "addresses",
    "begin_new_wallet",
    "cancel_new_wallet",
    "change_passphrase",
    "change_settings",
    "check_address",
    "confirm_words",
    "create_wallet",
    "in_use",
    "lock",
    "new_address",
    "node_log",
    "recovery_phrase",
    "restart_node",
    "restore_wallet",
    "review_transfer",
    "send_transfer",
    "set_label",
    "set_mining",
    "settings",
    "status",
    "unlock",
];

fn main() {
    let attributes = tauri_build::Attributes::new()
        .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    if let Err(error) = tauri_build::try_build(attributes) {
        panic!("{error:#}");
    }
}
