//! The whole list of what the interface may ask of the native side. Each
//! command passes on to the engine. Secrets come in as [`Secret`], which is
//! wiped once it is used, and the recovery phrase is the only one that goes
//! out: when it is made, and when the passphrase is given for it.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::Zeroizing;

use crate::about::{Checksum, Update, VERSION};
use crate::backup::Summary;
use crate::engine::{
    BackupView, Engine, KeyCopy, PaperAnswer, Review, Sent, Trouble, TroubleKind, folder_of,
};
use crate::export;
use crate::pages::{self, Page};
use crate::rates::Rate;
use crate::records::{Contact, Entry, Kind, OwnAddress};
use crate::settings::{Settings, cores};
use crate::status::Status;
use crate::window::{self, Answer, Tray};

type App<'a> = State<'a, Arc<Engine>>;

/// A passphrase or a recovery phrase on its way in.
#[derive(Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl From<Secret> for Zeroizing<String> {
    fn from(secret: Secret) -> Zeroizing<String> {
        Zeroizing::new(secret.0)
    }
}

/// A new recovery phrase, to be shown once.
#[derive(Serialize)]
pub struct NewWords {
    words: Vec<String>,
    /// The places, from 1, of the words to ask for.
    asked: Vec<usize>,
}

#[derive(Serialize)]
pub struct ActivityPage {
    entries: Vec<Entry>,
    more: bool,
}

#[derive(Serialize)]
pub struct SettingsView {
    settings: Settings,
    cores: u32,
    /// Whether the desktop can keep the wallet in its tray.
    tray: bool,
    /// Whether the system tells how long nobody has used the computer.
    away: bool,
}

#[derive(Serialize)]
pub struct About {
    version: &'static str,
    checksums: Vec<Checksum>,
}

/// A QR code as a drawing: the side in squares, and the path of the dark ones.
#[derive(Serialize)]
pub struct QrCode {
    side: i32,
    path: String,
}

fn trouble(message: &str) -> Trouble {
    Trouble {
        kind: TroubleKind::Other,
        message: message.into(),
    }
}

#[tauri::command]
pub fn status(app: App<'_>) -> Status {
    app.status().borrow().clone()
}

#[tauri::command]
pub fn begin_new_wallet(app: App<'_>) -> Result<NewWords, Trouble> {
    let new = app.begin_new()?;
    Ok(NewWords {
        words: new.words.split(' ').map(String::from).collect(),
        asked: new.asked.to_vec(),
    })
}

#[tauri::command]
pub fn confirm_words(app: App<'_>, words: Vec<Secret>) -> Result<bool, Trouble> {
    let words: Vec<_> = words.into_iter().map(Zeroizing::from).collect();
    app.confirm_words(&words)
}

#[tauri::command]
pub fn cancel_new_wallet(app: App<'_>) {
    app.cancel_new();
}

#[tauri::command]
pub async fn create_wallet(app: App<'_>, passphrase: Secret) -> Result<(), Trouble> {
    app.create(passphrase.into()).await
}

#[tauri::command]
pub async fn restore_wallet(
    app: App<'_>,
    phrase: Secret,
    passphrase: Secret,
) -> Result<(), Trouble> {
    app.restore(phrase.into(), passphrase.into()).await
}

#[tauri::command]
pub async fn unlock(app: App<'_>, passphrase: Secret) -> Result<(), Trouble> {
    app.unlock(passphrase.into()).await
}

#[tauri::command]
pub fn lock(app: App<'_>) {
    app.lock();
}

/// The person moved the mouse or typed, so the wallet does not lock for now.
#[tauri::command]
pub fn in_use(app: App<'_>) {
    app.use_now();
}

#[tauri::command]
pub async fn change_passphrase(app: App<'_>, old: Secret, new: Secret) -> Result<(), Trouble> {
    app.change_passphrase(old.into(), new.into()).await
}

#[tauri::command]
pub async fn recovery_phrase(app: App<'_>, passphrase: Secret) -> Result<Vec<String>, Trouble> {
    let phrase = app.phrase(passphrase.into()).await?;
    Ok(phrase.split(' ').map(String::from).collect())
}

#[tauri::command]
pub fn addresses(app: App<'_>) -> Result<Vec<OwnAddress>, Trouble> {
    app.addresses()
}

#[tauri::command]
pub async fn new_address(app: App<'_>) -> Result<OwnAddress, Trouble> {
    app.new_address().await
}

#[tauri::command]
pub fn set_label(app: App<'_>, number: u32, label: String) -> Result<(), Trouble> {
    app.set_label(number, &label)
}

#[tauri::command]
pub fn activity(
    app: App<'_>,
    page: u32,
    only: Option<Kind>,
    offset: i64,
) -> Result<ActivityPage, Trouble> {
    let (entries, more) = app.activity(page, only, offset)?;
    Ok(ActivityPage { entries, more })
}

#[tauri::command]
pub fn contacts(app: App<'_>) -> Result<Vec<Contact>, Trouble> {
    app.contacts()
}

#[tauri::command]
pub fn keep_contact(app: App<'_>, contact: Contact) -> Result<(), Trouble> {
    app.keep_contact(contact)
}

/// Saves the whole activity as a table in the downloads folder, and says
/// where. `offset` is the computer's distance from UTC in seconds.
#[tauri::command]
pub fn save_activity(
    window: tauri::AppHandle,
    app: App<'_>,
    offset: i64,
) -> Result<String, Trouble> {
    use tauri::Manager;
    let mut entries = Vec::new();
    for page in 0.. {
        let (mut more_entries, more) = app.activity(page, None, offset)?;
        entries.append(&mut more_entries);
        if !more {
            break;
        }
    }
    let table = export::table(&entries, &app.contacts()?, offset);
    let folder = window
        .path()
        .download_dir()
        .or_else(|_| window.path().home_dir())
        .map_err(|_| trouble("There is no downloads folder to save to."))?;
    let day = export::local_time(crate::engine::now(), offset);
    let name = format!("scarecrow-activity-{}", &day[..10]);
    let path = export::save(&folder, &name, &table)
        .map_err(|error| trouble(&format!("The table could not be saved: {error}.")))?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub fn forget_contact(app: App<'_>, address: String) -> Result<(), Trouble> {
    app.forget_contact(&address)
}

#[tauri::command]
pub fn check_address(app: App<'_>, address: String) -> Result<(), Trouble> {
    app.check_address(&address)
}

#[tauri::command]
pub async fn review_transfer(
    app: App<'_>,
    recipient: String,
    amount: String,
) -> Result<Review, Trouble> {
    app.review(&recipient, &amount).await
}

/// Sends what was reviewed last. It takes nothing, so that what is sent is
/// what was shown.
#[tauri::command]
pub async fn send_transfer(app: App<'_>, note: String) -> Result<Sent, Trouble> {
    app.send(&note).await
}

#[tauri::command]
pub fn set_mining(app: App<'_>, on: bool) -> Result<(), Trouble> {
    app.set_mining(on)
}

/// Whether the desktop takes notifications. It may ask the desktop over
/// the session bus, so it runs off the window's thread.
#[tauri::command]
pub async fn notifications_work(app: tauri::AppHandle) -> bool {
    tauri::async_runtime::spawn_blocking(move || crate::notify::works(&app))
        .await
        .unwrap_or(false)
}

/// Whether the system starts the wallet with the computer, in the
/// background.
#[tauri::command]
pub fn start_with_computer() -> Result<bool, Trouble> {
    crate::autostart::is_on().map_err(|error| {
        trouble(&format!(
            "Whether the wallet starts with the computer can't be read: {error}."
        ))
    })
}

/// Asks the system to start the wallet with the computer, or not to.
/// Returns what the system now says.
#[tauri::command]
pub fn set_start_with_computer(on: bool) -> Result<bool, Trouble> {
    crate::autostart::set(on).map_err(|error| trouble(&format!("The system refused: {error}.")))
}

/// Searches for the fastest number of threads. The result comes in the
/// status; no setting is changed.
/// It is async so that it runs where the engine's tasks run.
#[tauri::command]
pub async fn find_fastest(app: App<'_>) -> Result<(), Trouble> {
    app.find_fastest(u64::from(cores()))
}

#[tauri::command]
pub fn settings(app: App<'_>, tray: State<'_, Tray>) -> SettingsView {
    SettingsView {
        settings: app.settings(),
        cores: cores(),
        tray: tray.0,
        away: scarecrow_away::idle().is_some(),
    }
}

#[tauri::command]
pub async fn change_settings(app: App<'_>, settings: Settings) -> Result<(), Trouble> {
    app.change_settings(settings)
}

#[tauri::command]
pub async fn restart_node(app: App<'_>) -> Result<(), Trouble> {
    app.restart_node()
}

#[tauri::command]
pub fn node_log(app: App<'_>) -> Vec<String> {
    app.node_log()
}

#[tauri::command]
pub fn hash_rates(app: App<'_>) -> Vec<Rate> {
    app.hash_rates()
}

#[tauri::command]
pub async fn about(app: App<'_>) -> Result<About, Trouble> {
    Ok(About {
        version: VERSION,
        checksums: app.checksums().await,
    })
}

/// Asks GitHub. Nothing but the button on the About screen calls this.
#[tauri::command]
pub async fn check_for_updates(app: App<'_>) -> Result<Update, Trouble> {
    app.check_for_updates().await
}

/// Opens one of the known pages in the person's browser.
#[tauri::command]
pub fn open_page(page: Page) -> Result<(), Trouble> {
    let url = page
        .url()
        .ok_or_else(|| trouble("There is no page for that."))?;
    pages::open(&url)
        .map_err(|_| trouble(&format!("No browser could be opened. The page is {url}")))
}

#[tauri::command]
pub fn qr_code(app: App<'_>, address: String) -> Result<QrCode, Trouble> {
    app.check_address(&address)?;
    let code = qrcodegen::QrCode::encode_text(&address, qrcodegen::QrCodeEcc::Medium)
        .map_err(|_| trouble("The address is too long for a QR code."))?;
    let side = code.size();
    let path = (0..side)
        .flat_map(|y| (0..side).map(move |x| (x, y)))
        .filter(|&(x, y)| code.get_module(x, y))
        .map(|(x, y)| format!("M{x} {y}h1v1h-1z"))
        .collect();
    Ok(QrCode { side, path })
}

/// What to do about the window that the person wanted to close.
#[tauri::command]
pub fn answer_closing(
    window: tauri::AppHandle,
    app: App<'_>,
    answer: Answer,
    remember: bool,
) -> Result<(), Trouble> {
    if let Some(on_close) = answer.as_setting().filter(|_| remember) {
        app.change_settings(Settings {
            on_close,
            ..app.settings()
        })?;
    }
    window::answer(&window, answer);
    Ok(())
}

// ---- Backup ----

#[tauri::command]
pub fn backup_view(app: App<'_>) -> BackupView {
    app.backup_view()
}

/// Makes a backup now, and says where; None while locked, when it waits.
#[tauri::command]
pub fn back_up_now(app: App<'_>) -> Result<Option<String>, Trouble> {
    app.back_up_by_hand()
}

/// Takes a typed folder for backups; an empty one is the usual folder.
#[tauri::command]
pub fn set_backup_folder(app: App<'_>, folder: String) -> Result<(), Trouble> {
    let mut settings = app.settings();
    settings.backup_folder = folder_of(&folder)?;
    app.change_settings(settings)
}

/// What a file would bring back, before it does.
#[tauri::command]
pub fn peek_backup(app: App<'_>, path: String) -> Result<Summary, Trouble> {
    app.peek_backup(std::path::Path::new(path.trim()))
}

#[tauri::command]
pub fn restore_backup(app: App<'_>, path: String) -> Result<Summary, Trouble> {
    app.inner()
        .restore_backup(std::path::Path::new(path.trim()))
}

/// The key file as it is, into a folder chosen for it.
#[tauri::command]
pub fn copy_key_file(app: App<'_>, folder: String, anyway: bool) -> Result<KeyCopy, Trouble> {
    app.copy_key_file(&folder, anyway)
}

/// The places of three words to check on the paper. The words never go out.
#[tauri::command]
pub fn paper_places(app: App<'_>) -> Result<Vec<usize>, Trouble> {
    Ok(app.paper_places()?.to_vec())
}

#[tauri::command]
pub async fn check_paper(app: App<'_>, words: Vec<Secret>) -> Result<PaperAnswer, Trouble> {
    let words = words.into_iter().map(Zeroizing::from).collect();
    app.inner().clone().check_paper(words).await
}

// ---- The console ----

/// One typed line. The native side knows each command and refuses the rest.
#[tauri::command]
pub async fn console(app: App<'_>, line: String, offset: i64) -> Result<String, Trouble> {
    app.inner().clone().console(&line, offset).await
}

// ---- Peers and traffic ----

#[tauri::command]
pub async fn peers(app: App<'_>) -> Result<Vec<crate::engine::PeerView>, Trouble> {
    app.peers().await
}

#[tauri::command]
pub async fn bans(app: App<'_>) -> Result<Vec<crate::engine::BanView>, Trouble> {
    app.bans().await
}

#[tauri::command]
pub async fn disconnect_peer(app: App<'_>, id: String) -> Result<(), Trouble> {
    app.disconnect_peer(&id).await
}

#[tauri::command]
pub async fn ban_peer(app: App<'_>, id: String) -> Result<(), Trouble> {
    app.ban_peer(&id).await
}

#[tauri::command]
pub async fn lift_ban(app: App<'_>, target: String) -> Result<(), Trouble> {
    app.lift_ban(&target).await
}

#[tauri::command]
pub async fn traffic(app: App<'_>, offset: i64) -> Result<crate::engine::TrafficView, Trouble> {
    app.traffic(offset).await
}

#[tauri::command]
pub async fn set_upload_limit(app: App<'_>, limit: Option<u64>) -> Result<(), Trouble> {
    app.set_upload_limit(limit).await
}

// ---- The field ----

#[tauri::command]
pub async fn field_tip(app: App<'_>) -> Result<crate::engine::FieldTip, Trouble> {
    app.field_tip().await
}

#[tauri::command]
pub async fn field_windows(
    app: App<'_>,
    heights: Vec<u64>,
) -> Result<Vec<crate::engine::WindowView>, Trouble> {
    app.field_windows(heights).await
}

#[tauri::command]
pub async fn field_blocks(
    app: App<'_>,
    from: u64,
    to: u64,
) -> Result<Vec<crate::engine::BaleView>, Trouble> {
    app.field_blocks(from, to).await
}

/// The processor time the window's web content has used, where known.
#[tauri::command]
pub fn web_seconds() -> Option<crate::webcost::WebTime> {
    crate::webcost::web_time()
}
