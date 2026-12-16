//! The whole list of what the interface may ask of the native side. Each
//! command passes on to the engine. Secrets come in as [`Secret`], which is
//! wiped once it is used, and the recovery phrase is the only one that goes
//! out: when it is made, and when the passphrase is given for it.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::Zeroizing;

use crate::engine::{Engine, Review, Sent, Trouble};
use crate::records::{Entry, OwnAddress};
use crate::settings::{Settings, cores};
use crate::status::Status;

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
pub fn activity(app: App<'_>, page: u32) -> Result<ActivityPage, Trouble> {
    let (entries, more) = app.activity(page)?;
    Ok(ActivityPage { entries, more })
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
pub async fn send_transfer(app: App<'_>) -> Result<Sent, Trouble> {
    app.send().await
}

#[tauri::command]
pub fn set_mining(app: App<'_>, on: bool) -> Result<(), Trouble> {
    app.set_mining(on)
}

#[tauri::command]
pub fn settings(app: App<'_>) -> SettingsView {
    SettingsView {
        settings: app.settings(),
        cores: cores(),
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
