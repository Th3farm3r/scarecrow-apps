/// Every command of `src/commands.rs`. Each gets a permission of its own, and
/// `capabilities/default.json` names those the window has.
const COMMANDS: &[&str] = &[
    "about",
    "activity",
    "addresses",
    "answer_closing",
    "back_up_now",
    "backup_view",
    "begin_new_wallet",
    "cancel_new_wallet",
    "change_passphrase",
    "change_settings",
    "check_address",
    "check_for_updates",
    "check_paper",
    "confirm_words",
    "contacts",
    "copy_key_file",
    "create_wallet",
    "forget_contact",
    "hash_rates",
    "in_use",
    "keep_contact",
    "lock",
    "new_address",
    "node_log",
    "open_page",
    "paper_places",
    "peek_backup",
    "qr_code",
    "recovery_phrase",
    "restart_node",
    "restore_backup",
    "restore_wallet",
    "review_transfer",
    "save_activity",
    "send_transfer",
    "set_backup_folder",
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
