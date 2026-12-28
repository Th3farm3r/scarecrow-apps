//! The wallet itself: the keys, the records and the node together. The Tauri
//! commands only pass what the person does on to this.

use std::fmt;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use sc_crypto::{AddressError, decode_address};
use sc_primitives::{Address, Network};
use sc_wallet::transfer::{AmountError, can_receive, minimum_fee, parse_straw, signed_transfer};
use serde::Serialize;
use tokio::sync::{Notify, watch};
use zeroize::Zeroizing;

use crate::about::{self, Checksum};
use crate::node::{Account, Mining, NodeClient, NodeError, Place};
use crate::rates::{Rate, Rates};
use crate::records::{
    self, Contact, Entry, Kind, MOST_NAME, MOST_NOTE, Outgoing, OwnAddress, Records, RecordsError,
    as_text,
};
use crate::settings::Settings;
use crate::sidecar::{Plan, Problem, Sidecar, State};
use crate::status::{Balance, NodeState, Pause, Status, Trial, Unlock, WalletState};
use crate::vault::{NewPhrase, RESTORED_ADDRESSES, Vault, VaultError};

mod backups;
mod console;
mod field;
mod network;
mod news;
mod time_left;
mod trial;
pub use backups::{BackupView, FileView, KeyCopy, PAPER_AGAIN, PaperAnswer, folder_of};
pub use field::{BaleView, FieldTip, WindowView};
pub use network::{BanView, PeerView, TrafficView};
pub use news::Tell;

/// What the desktop is told: a title and a sentence.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub title: String,
    pub text: String,
}

/// How often the node is asked how it is.
const LOOK_EVERY: Duration = Duration::from_secs(2);
/// "Only when I'm away" mines after this long without key or mouse.
pub const AWAY_AFTER: Duration = Duration::from_secs(5 * 60);
/// How often the chain is read if no event comes.
const READ_EVERY: Duration = Duration::from_secs(10);
/// How often the wallet checks whether to lock.
const LOCK_CHECK_EVERY: Duration = Duration::from_secs(5);
/// The clock moved on this much between two checks: the computer slept.
const SLEPT: Duration = Duration::from_secs(30);
/// A node that was synced is taken for syncing again after this long. With
/// every block a peer finds first, it is behind for a moment.
const BEHIND_FOR: Duration = Duration::from_secs(60);
/// How often the size of the node's folder is added up.
const MEASURE_EVERY: Duration = Duration::from_secs(60);

/// A day in seconds. The wallet's days begin at midnight UTC, as the chain's do.
const DAY: u64 = 24 * 60 * 60;

/// Something that did not work, as the interface shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Trouble {
    /// What kind it is, where the interface acts on it.
    pub kind: TroubleKind,
    /// What happened and what to do, in plain words.
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TroubleKind {
    /// The passphrase is needed first.
    Locked,
    WrongPassphrase,
    /// The node does not answer.
    Node,
    Other,
}

impl fmt::Display for Trouble {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Trouble {}

fn trouble(message: impl Into<String>) -> Trouble {
    Trouble {
        kind: TroubleKind::Other,
        message: message.into(),
    }
}

impl From<VaultError> for Trouble {
    fn from(error: VaultError) -> Trouble {
        Trouble {
            kind: match error {
                VaultError::Locked => TroubleKind::Locked,
                VaultError::WrongPassphrase => TroubleKind::WrongPassphrase,
                _ => TroubleKind::Other,
            },
            message: error.to_string(),
        }
    }
}

impl From<NodeError> for Trouble {
    fn from(error: NodeError) -> Trouble {
        Trouble {
            kind: match error {
                NodeError::Refused(_) => TroubleKind::Other,
                _ => TroubleKind::Node,
            },
            message: error.to_string(),
        }
    }
}

impl From<RecordsError> for Trouble {
    fn from(error: RecordsError) -> Trouble {
        match error {
            RecordsError::Node(error) => error.into(),
            RecordsError::Database(_) | RecordsError::File(_) => trouble(error.to_string()),
        }
    }
}

/// A transfer as it would be sent, for the person to look at.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Review {
    pub recipient: String,
    /// Whether the recipient is an address of this wallet.
    pub to_self: bool,
    /// Whether this wallet sent something there before.
    pub sent_before: bool,
    pub from: String,
    #[serde(serialize_with = "as_text")]
    pub amount: u64,
    #[serde(serialize_with = "as_text")]
    pub fee: u64,
    #[serde(serialize_with = "as_text")]
    pub total: u64,
    /// What the wallet can send afterwards.
    #[serde(serialize_with = "as_text")]
    pub left: u64,
    #[serde(skip)]
    to: Address,
    #[serde(skip)]
    number: u32,
}

/// What became of a transfer that was sent.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Sent {
    pub transaction: String,
    /// Whether the node has it. If not, the wallet hands it over as soon as
    /// the node answers.
    pub handed_over: bool,
}

/// An address with what it holds now.
struct Held {
    own: OwnAddress,
    account: Account,
    /// The balance less what waits.
    spendable: u64,
}

/// What the engine needs from outside.
pub struct Setup {
    /// The folder of everything the wallet keeps.
    pub folder: PathBuf,
    /// The bundled node's program.
    pub program: PathBuf,
    /// Options for the bundled node beside its data folder and RPC address.
    pub node_options: Vec<String>,
    /// Whether the computer runs on its battery.
    pub on_battery: fn() -> bool,
    /// How long nobody has used the computer, where the system tells.
    pub idle: fn() -> Option<Duration>,
    /// Where backups go unless the settings say otherwise.
    pub backups: PathBuf,
}

pub struct Engine {
    folder: PathBuf,
    on_battery: fn() -> bool,
    idle: fn() -> Option<Duration>,
    vault: Vault,
    records: Mutex<Records>,
    settings: Mutex<Settings>,
    sidecar: Sidecar,
    node: Mutex<Option<Arc<NodeClient>>>,
    /// The bundled node's program.
    program: PathBuf,
    rates: Mutex<Rates>,
    /// The line's last hour, for the Traffic tab.
    line: Mutex<network::Line>,
    /// The windows of the field that can no longer change.
    windows: Mutex<field::Windows>,
    /// While the fastest setting is searched for: the threads to mine with
    /// now, whatever the settings say.
    trying: Mutex<Option<u64>>,
    /// The newest block's time while the node catches up.
    catching_up: Mutex<time_left::Watch>,
    /// What was seen last, to tell what is new.
    news: Mutex<news::Watch>,
    /// Where what the desktop is told goes.
    notices: tokio::sync::mpsc::UnboundedSender<Notice>,
    notices_out: Mutex<Option<tokio::sync::mpsc::UnboundedReceiver<Notice>>>,
    status: watch::Sender<Status>,
    review: Mutex<Option<Review>>,
    used_at: Mutex<SystemTime>,
    /// Wakes the loop that reads the chain.
    read_now: Notify,
    /// Wakes the loop that looks after the node and the miner.
    look_now: Notify,
    tasks: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    backups: PathBuf,
    keeping: Mutex<backups::Keeping>,
}

fn held<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // Nothing held here is left half changed by a panic.
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// What to do about a node that ended, in plain words.
fn advice(problem: Problem) -> &'static str {
    match problem {
        Problem::PortInUse => {
            "Another program uses the port the node listens on, 28280. It is often another \
             Scarecrow node. Close it, or use that node under Settings."
        }
        Problem::FolderInUse => {
            "Another Scarecrow node uses the same data folder. Close the other one."
        }
        Problem::SelfTest => {
            "RandomX gives wrong results on this computer, so the node cannot check blocks. This \
             is a fault of the processor or the memory."
        }
        Problem::DiskFull => "The disk is full. Free some space, and the node goes on by itself.",
        Problem::Program => "The node's program cannot be run. Install the wallet again.",
        Problem::Other => "The node stopped. It is started again by itself.",
    }
}

fn address_trouble(error: &AddressError) -> &'static str {
    match error {
        AddressError::WrongPrefix => {
            "That address is not for the test network. Those begin with tscrw1."
        }
        _ => "That is not a whole address. Check it for missing or mistyped letters.",
    }
}

/// The address in a text, if straw can be sent to it. If not, why.
fn recipient(text: &str) -> Result<Address, Trouble> {
    let address = decode_address(Network::Testnet, text.trim())
        .map_err(|error| trouble(address_trouble(&error)))?;
    if !can_receive(&address) {
        return Err(trouble(
            "The network does not use addresses of that kind. Ask for a newer one.",
        ));
    }
    Ok(address)
}

fn amount_trouble(error: &AmountError) -> &'static str {
    match error {
        AmountError::NotAnAmount(_) => "Type an amount of straw, such as 1.5.",
        AmountError::TooPrecise(_) => "Straw has 8 decimal places at most.",
        AmountError::TooLarge(_) => "That is more straw than there will ever be.",
        AmountError::Zero => "The amount is zero.",
    }
}

fn folder_size(folder: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.metadata() {
            Ok(found) if found.is_dir() => folder_size(&entry.path()),
            Ok(found) => found.len(),
            Err(_) => 0,
        })
        .sum()
}

/// A hard problem in a background thread is passed on.
async fn aside<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    match tokio::task::spawn_blocking(work).await {
        Ok(done) => done,
        Err(error) => std::panic::resume_unwind(error.into_panic()),
    }
}

impl Engine {
    /// Opens the wallet in its folder and starts the node.
    pub fn start(setup: Setup) -> Result<Arc<Engine>, Trouble> {
        // Only its owner may open it (Q86).
        crate::private::own_folder(&setup.folder)
            .map_err(|error| trouble(format!("The wallet's folder cannot be made: {error}.")))?;
        let settings = Settings::load(&setup.folder.join("settings.json"));
        let sidecar = Sidecar::new(Plan {
            program: setup.program.clone(),
            data_dir: setup.folder.join("node"),
            wallet_dir: setup.folder.clone(),
            options: setup.node_options,
        });
        let (notices, notices_out) = tokio::sync::mpsc::unbounded_channel();
        let engine = Arc::new(Engine {
            vault: Vault::new(setup.folder.join("wallet.dat")),
            records: Mutex::new(Records::open(&setup.folder.join("records.db"))?),
            on_battery: setup.on_battery,
            idle: setup.idle,
            folder: setup.folder,
            sidecar,
            node: Mutex::default(),
            program: setup.program,
            rates: Mutex::default(),
            line: Mutex::default(),
            windows: Mutex::default(),
            trying: Mutex::default(),
            catching_up: Mutex::default(),
            news: Mutex::default(),
            notices,
            notices_out: Mutex::new(Some(notices_out)),
            status: watch::Sender::default(),
            review: Mutex::default(),
            used_at: Mutex::new(SystemTime::now()),
            read_now: Notify::new(),
            look_now: Notify::new(),
            tasks: Mutex::default(),
            settings: Mutex::new(settings),
            backups: setup.backups,
            keeping: Mutex::default(),
        });
        if engine.vault.exists() {
            engine.paper_checked_now_if_never(false);
            // Records of another version were dropped, with their labels,
            // contacts and notes (Q83).
            if engine.records().were_dropped() {
                engine.restored_now();
            }
            // Mining goes on as it was left.
            if engine.folder.join("mining-on").exists() {
                engine.change(|status| status.mining.on = true);
            }
        }
        engine.show_wallet()?;
        engine.choose_node();
        // The loops hold the engine only while they work, so it can end.
        let tasks = vec![
            tokio::spawn(look_after(Arc::downgrade(&engine))),
            tokio::spawn(read_chain(Arc::downgrade(&engine))),
            tokio::spawn(lock_in_time(Arc::downgrade(&engine))),
        ];
        *held(&engine.tasks) = tasks;
        Ok(engine)
    }

    /// Locks, stops what the wallet started, and returns once it has ended.
    pub async fn end(&self) {
        for task in held(&self.tasks).drain(..) {
            task.abort();
        }
        self.lock();
        if self.status.borrow().node.own && self.status.borrow().mining.running {
            // The person's own node goes on, without this wallet's miner.
            if let Some(node) = self.node() {
                let _ = node.stop_mining().await;
            }
        }
        self.sidecar.stop().await;
    }

    /// The status, and each change of it.
    pub fn status(&self) -> watch::Receiver<Status> {
        self.status.subscribe()
    }

    fn change(&self, change: impl FnOnce(&mut Status)) {
        self.status.send_if_modified(|status| {
            let before = status.clone();
            change(status);
            *status != before
        });
    }

    fn records(&self) -> MutexGuard<'_, Records> {
        held(&self.records)
    }

    fn node(&self) -> Option<Arc<NodeClient>> {
        held(&self.node).clone()
    }

    fn connected(&self) -> Result<Arc<NodeClient>, Trouble> {
        self.node()
            .ok_or_else(|| NodeError::Away(String::new()).into())
    }

    /// Shows whether there is a wallet, whether it is locked, and its address.
    fn show_wallet(&self) -> Result<(), Trouble> {
        let state = match (self.vault.exists(), self.vault.is_unlocked()) {
            (false, _) => WalletState::None,
            (true, false) => WalletState::Locked,
            (true, true) => WalletState::Unlocked,
        };
        let address = self.records().current_address()?.map(|own| own.address);
        self.change(|status| {
            status.wallet = state;
            status.address = address;
        });
        Ok(())
    }

    // ---- The first run ----

    /// Makes a new recovery phrase. This is the one time it is handed out
    /// without a passphrase.
    pub fn begin_new(&self) -> Result<NewPhrase, Trouble> {
        Ok(self.vault.begin_new()?)
    }

    pub fn confirm_words(&self, words: &[Zeroizing<String>]) -> Result<bool, Trouble> {
        Ok(self.vault.confirm_words(words)?)
    }

    pub fn cancel_new(&self) {
        self.vault.cancel_new();
    }

    pub async fn create(self: &Arc<Self>, passphrase: Zeroizing<String>) -> Result<(), Trouble> {
        let engine = self.clone();
        aside(move || engine.vault.create(&passphrase)).await?;
        self.begin_records(1, false)?;
        self.paper_checked_now_if_never(true);
        Ok(())
    }

    pub async fn restore(
        self: &Arc<Self>,
        phrase: Zeroizing<String>,
        passphrase: Zeroizing<String>,
    ) -> Result<(), Trouble> {
        let engine = self.clone();
        aside(move || engine.vault.restore(&phrase, &passphrase)).await?;
        self.begin_records(RESTORED_ADDRESSES, true)?;
        self.paper_checked_now_if_never(true);
        self.restored_now();
        Ok(())
    }

    fn begin_records(&self, addresses: u32, restored: bool) -> Result<(), Trouble> {
        let addresses = self.vault.addresses(0..addresses)?;
        {
            let mut records = self.records();
            // Records without a key file are of a wallet that is gone.
            records.clear()?;
            records.add_addresses(&addresses, restored)?;
            records.note_must_find_addresses(restored)?;
        }
        self.read_again();
        self.use_now();
        self.show_wallet()?;
        self.read_now.notify_one();
        Ok(())
    }

    /// The records forgot the chain, so nothing of it is read now.
    fn read_again(&self) {
        self.change(|status| {
            status.node.read_to = None;
            status.node.block_time = None;
            status.activity += 1;
        });
    }

    // ---- Locking ----

    pub async fn unlock(self: &Arc<Self>, passphrase: Zeroizing<String>) -> Result<(), Trouble> {
        let known = self.records().address_count()?;
        let engine = self.clone();
        let counted = aside(move || engine.vault.unlock(&passphrase, known)).await?;
        if counted > known {
            // The records were lost. The key file counts the addresses that
            // were known when it was written, and there may be more.
            let missing = self.vault.addresses(known..counted)?;
            let mut records = self.records();
            records.add_addresses(&missing, true)?;
            records.note_must_find_addresses(true)?;
            drop(records);
            self.read_again();
            // Labels, contacts and notes went with them (Q83).
            self.restored_now();
        }
        self.use_now();
        self.show_wallet()?;
        self.read_now.notify_one();
        self.back_up_if_waiting();
        Ok(())
    }

    pub fn lock(&self) {
        self.vault.lock();
        *held(&self.review) = None;
        // Its only failure is that of the records, which shows elsewhere.
        let _ = self.show_wallet();
    }

    /// The person does something, so the wallet does not lock for now.
    pub fn use_now(&self) {
        *held(&self.used_at) = SystemTime::now();
    }

    pub async fn change_passphrase(
        self: &Arc<Self>,
        old: Zeroizing<String>,
        new: Zeroizing<String>,
    ) -> Result<(), Trouble> {
        let engine = self.clone();
        Ok(aside(move || engine.vault.change_passphrase(&old, &new)).await?)
    }

    /// The recovery phrase, for Settings.
    pub async fn phrase(
        self: &Arc<Self>,
        passphrase: Zeroizing<String>,
    ) -> Result<Zeroizing<String>, Trouble> {
        let engine = self.clone();
        Ok(aside(move || engine.vault.phrase(&passphrase)).await?)
    }

    // ---- Addresses and activity ----

    pub fn addresses(&self) -> Result<Vec<OwnAddress>, Trouble> {
        Ok(self.records().addresses_given_out()?)
    }

    /// The next address, to give out from now on.
    pub async fn new_address(&self) -> Result<OwnAddress, Trouble> {
        let (next, count) = {
            let records = self.records();
            let current = records.current_address()?;
            (
                current.map_or(0, |own| own.number + 1),
                records.address_count()?,
            )
        };
        if next >= count {
            let new = self.vault.addresses(count..next + 1)?;
            // Another computer with the same phrase may have used it.
            let used = match self.node() {
                Some(node) => node.account(&new[0]).await.is_ok_and(|it| it.is_used()),
                None => false,
            };
            self.records().add_addresses(&new, used)?;
            if used {
                self.read_again();
            }
        }
        self.records().set_current_address(next)?;
        self.show_wallet()?;
        self.look_now.notify_one();
        self.read_now.notify_one();
        self.records()
            .current_address()?
            .ok_or_else(|| VaultError::Missing.into())
    }

    pub fn set_label(&self, number: u32, label: &str) -> Result<(), Trouble> {
        let label: String = label.trim().chars().take(60).collect();
        self.records().set_label(number, &label)?;
        self.kept_things_changed();
        Ok(())
    }

    pub fn activity(
        &self,
        page: u32,
        only: Option<Kind>,
        offset: i64,
    ) -> Result<(Vec<Entry>, bool), Trouble> {
        Ok(self.records().activity(page, only, offset)?)
    }

    // ---- Contacts ----

    pub fn contacts(&self) -> Result<Vec<Contact>, Trouble> {
        Ok(self.records().contacts()?)
    }

    /// Keeps a name for an address straw can be sent to.
    pub fn keep_contact(&self, contact: Contact) -> Result<(), Trouble> {
        let name = contact.name.trim();
        if name.is_empty() {
            return Err(trouble("Give the contact a name."));
        }
        if name.chars().count() > MOST_NAME || name.chars().any(char::is_control) {
            return Err(trouble(format!(
                "A name has at most {MOST_NAME} characters."
            )));
        }
        recipient(&contact.address)?;
        self.records().keep_contact(&Contact {
            name: name.to_owned(),
            address: contact.address.trim().to_owned(),
        })?;
        self.kept_things_changed();
        Ok(())
    }

    pub fn forget_contact(&self, address: &str) -> Result<(), Trouble> {
        self.records().forget_contact(address)?;
        self.kept_things_changed();
        Ok(())
    }

    // ---- Sending ----

    /// Whether this is an address straw can be sent to. If not, why.
    pub fn check_address(&self, text: &str) -> Result<(), Trouble> {
        recipient(text).map(|_| ())
    }

    /// Every address of the wallet with what it holds.
    async fn holdings(&self, node: &NodeClient) -> Result<Vec<Held>, Trouble> {
        let (addresses, waiting) = {
            let records = self.records();
            (records.addresses()?, records.waiting()?)
        };
        let mut holdings = Vec::with_capacity(addresses.len());
        for own in addresses {
            let account = node.account(&own.address).await?;
            let taken: u64 = waiting
                .iter()
                .filter(|sent| sent.address == own.address && sent.refused.is_none())
                .map(|sent| sent.amount.saturating_add(sent.fee))
                .fold(0, u64::saturating_add);
            holdings.push(Held {
                spendable: account.balance.saturating_sub(taken),
                own,
                account,
            });
        }
        Ok(holdings)
    }

    /// The transfer that `amount` straw to `recipient` would be. It is kept
    /// here, and [`Engine::send`] sends this one and no other.
    pub async fn review(&self, recipient: &str, amount: &str) -> Result<Review, Trouble> {
        *held(&self.review) = None;
        let to = self::recipient(recipient)?;
        let recipient = recipient.trim();
        let amount = parse_straw(amount.trim()).map_err(|error| trouble(amount_trouble(&error)))?;
        let node = self.connected()?;
        let holdings = self.holdings(&node).await?;

        // One transfer spends from one address: the first that holds enough.
        let fee = |held: &Held| minimum_fee(held.account.next_nonce == 0);
        let Some(from) = holdings
            .iter()
            .find(|held| held.spendable.checked_sub(fee(held)) >= Some(amount))
        else {
            let most = holdings
                .iter()
                .map(|held| held.spendable.saturating_sub(fee(held)))
                .max()
                .unwrap_or(0);
            let most_text = sc_wallet::transfer::format_straw(most);
            return Err(trouble(if most == 0 {
                "There is no straw to send yet. Mined straw can be sent once it unlocks.".into()
            } else if holdings.iter().filter(|held| held.spendable > 0).count() > 1 {
                let largest = holdings.iter().map(|held| held.spendable).max();
                format!(
                    "Your largest address holds {} straw, and the fee comes out of it too. \
                     Sending more needs straw moved to one address first.",
                    sc_wallet::transfer::format_straw(largest.unwrap_or(0))
                )
            } else {
                format!("The most you can send now is {most_text} straw, after the fee.")
            }));
        };
        let fee = fee(from);
        let total = amount + fee;
        let spendable: u64 = holdings.iter().map(|held| held.spendable).sum();
        let review = Review {
            recipient: recipient.to_string(),
            to_self: holdings.iter().any(|held| held.own.address == recipient),
            sent_before: self.records().has_sent_to(recipient)?,
            from: from.own.address.clone(),
            amount,
            fee,
            total,
            left: spendable - total,
            to,
            number: from.own.number,
        };
        *held(&self.review) = Some(review.clone());
        Ok(review)
    }

    /// Signs and sends the transfer that was reviewed last.
    pub async fn send(&self, note: &str) -> Result<Sent, Trouble> {
        let note = note.trim();
        if note.chars().count() > MOST_NOTE {
            return Err(trouble(format!(
                "A note has at most {MOST_NOTE} characters."
            )));
        }
        let review = held(&self.review)
            .clone()
            .ok_or_else(|| trouble("Review the transfer first."))?;
        let key = self.vault.key(review.number)?;
        let node = self.connected()?;
        let account = node.account(&review.from).await?;
        let key_stored = account.next_nonce > 0;
        if minimum_fee(!key_stored) != review.fee {
            return Err(trouble(
                "Something changed since you looked at this transfer. Review it again.",
            ));
        }
        // From here on this transfer cannot be sent a second time by mistake.
        if held(&self.review).take().as_ref() != Some(&review) {
            return Err(trouble("Review the transfer first."));
        }
        let signed = signed_transfer(
            &key,
            account.next_nonce,
            key_stored,
            review.to,
            review.amount,
        );
        drop(key);
        let transaction = sc_crypto::transaction_id(&signed).to_string();
        let bytes = sc_primitives::encode(&signed);
        // It is kept before the node has it, so that it is never lost.
        self.records().keep_sent(&Outgoing {
            id: &transaction,
            address: &review.from,
            recipient: &review.recipient,
            amount: review.amount,
            fee: review.fee,
            time: now(),
            signed: &bytes,
        })?;
        self.records().set_note(&transaction, note)?;
        if !note.is_empty() {
            self.kept_things_changed();
        }
        let handed_over = match node.submit_encoded(&bytes).await {
            Ok(_) => true,
            Err(error @ NodeError::Refused(_)) => {
                self.records().forget_sent(&transaction)?;
                return Err(error.into());
            }
            // Whether the node got it is not known, so it stays.
            Err(_) => false,
        };
        self.use_now();
        self.activity_changed();
        self.read_now.notify_one();
        Ok(Sent {
            transaction,
            handed_over,
        })
    }

    fn activity_changed(&self) {
        self.change(|status| status.activity += 1);
    }

    // ---- The node and the miner ----

    pub fn settings(&self) -> Settings {
        held(&self.settings).clone()
    }

    pub fn change_settings(&self, new: Settings) -> Result<(), Trouble> {
        let mut new = new.within_limits();
        // Only the wallet sets it (Q83).
        new.restored_at = held(&self.settings).restored_at;
        if let Some(own) = &new.own_node
            && !own.rpc.ip().is_loopback()
        {
            return Err(NodeError::NotLoopback.into());
        }
        new.save(&self.folder.join("settings.json"))
            .map_err(|error| trouble(format!("The settings could not be kept: {error}.")))?;
        let old = std::mem::replace(&mut *held(&self.settings), new.clone());
        if old.own_node != new.own_node {
            self.choose_node();
        }
        self.look_now.notify_one();
        if old != new {
            self.kept_things_changed();
        }
        Ok(())
    }

    /// Uses the node the settings name.
    fn choose_node(&self) {
        *held(&self.node) = None;
        let own = held(&self.settings).own_node.clone();
        match &own {
            Some(_) => self.sidecar.stop_soon(),
            None => self.sidecar.start(),
        }
        let data_dir = own.map(|own| own.data_dir);
        self.change(|status| {
            status.node = crate::status::NodeStatus {
                own: data_dir.is_some(),
                data_dir: data_dir
                    .unwrap_or_else(|| self.folder.join("node"))
                    .display()
                    .to_string(),
                ..Default::default()
            };
            status.mining.running = false;
        });
        self.look_now.notify_one();
    }

    /// Stops the bundled node and starts it again.
    pub fn restart_node(&self) -> Result<(), Trouble> {
        if held(&self.settings).own_node.is_some() {
            return Err(trouble(
                "This is your own node. Restart it where you started it.",
            ));
        }
        *held(&self.node) = None;
        self.sidecar.restart();
        self.change(|status| {
            status.node.state = NodeState::Starting;
            status.mining.running = false;
        });
        Ok(())
    }

    /// The miner's hashrate over the last hours.
    pub fn hash_rates(&self) -> Vec<Rate> {
        held(&self.rates).points()
    }

    /// The checksums of the programs that run.
    pub async fn checksums(&self) -> Vec<Checksum> {
        let files = about::program_files(&self.program);
        aside(move || about::checksums(&files)).await
    }

    /// Asks GitHub for the newest release. Only the person's press of a button
    /// leads here.
    pub async fn check_for_updates(&self) -> Result<about::Update, Trouble> {
        aside(|| about::newest_release(about::RELEASES))
            .await
            .map_err(|error| {
                trouble(format!(
                    "GitHub did not answer: {error}. Check your connection, and try again."
                ))
            })
    }

    /// The end of the bundled node's log.
    pub fn node_log(&self) -> Vec<String> {
        self.sidecar.log()
    }

    /// Switches mining on or off. It begins once the node is ready.
    pub fn set_mining(&self, on: bool) -> Result<(), Trouble> {
        if on && !self.vault.exists() {
            return Err(VaultError::Missing.into());
        }
        if on && self.status.borrow().node.enough_memory_to_mine == Some(false) {
            return Err(trouble(
                "Mining needs about 2.5 GB of free memory, and this computer does not have it.",
            ));
        }
        self.change(|status| {
            status.mining.on = on;
            status.mining.error = None;
        });
        self.keep_mining(on);
        self.look_now.notify_one();
        Ok(())
    }

    /// Remembers whether mining is switched on, so that it goes on as it was
    /// at the next start. It is not in the settings, so that no backup
    /// carries it: a wallet brought back does not start to mine by itself.
    fn keep_mining(&self, on: bool) {
        let file = self.folder.join("mining-on");
        let kept = if on {
            std::fs::write(&file, b"")
        } else {
            match std::fs::remove_file(&file) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                done => done,
            }
        };
        if let Err(error) = kept {
            tracing::warn!("whether mining is on could not be kept: {error}");
        }
    }

    /// What the desktop is to be told, as it comes. Only the first caller
    /// gets it.
    pub fn notices(&self) -> Option<tokio::sync::mpsc::UnboundedReceiver<Notice>> {
        held(&self.notices_out).take()
    }

    /// Passes news on to the desktop, if the person asked for it.
    fn tell(&self, news: news::News) {
        let settings = self.settings();
        if !news.wanted(&settings.tell) {
            return;
        }
        let (title, text) = news.words(settings.hide_amounts);
        let _ = self.notices.send(Notice { title, text });
    }

    /// Searches for the number of threads that hashes most: mines a while
    /// with each of a few, measures, and puts the miner back as it was. The
    /// result is in the status; nothing is changed by it.
    pub fn find_fastest(self: &Arc<Self>, cores: u64) -> Result<(), Trouble> {
        if !self.vault.exists() {
            return Err(VaultError::Missing.into());
        }
        let status = self.status.borrow().clone();
        if status.mining.trial.as_ref().is_some_and(|trial| trial.busy) {
            return Ok(());
        }
        if status.node.enough_memory_to_mine == Some(false) {
            return Err(trouble(
                "Mining needs about 2.5 GB of free memory, and this computer does not have it.",
            ));
        }
        let tries = trial::tries(cores);
        self.change(|status| {
            status.mining.trial = Some(Trial {
                tries: tries.clone(),
                busy: true,
                ..Trial::default()
            });
        });
        let engine = Arc::downgrade(self);
        let task = tokio::spawn(async move {
            let trouble = trial::run(&engine, &tries).await.err();
            if let Some(engine) = engine.upgrade() {
                *held(&engine.trying) = None;
                engine.look_now.notify_one();
                engine.change(|status| {
                    if let Some(trial) = &mut status.mining.trial {
                        trial.busy = false;
                        trial.trouble = trouble;
                    }
                });
            }
        });
        held(&self.tasks).push(task);
        Ok(())
    }

    /// Where the node is and its folder, if it runs.
    fn node_address(&self) -> Result<(SocketAddr, PathBuf), State> {
        if let Some(own) = &held(&self.settings).own_node {
            return Ok((own.rpc, own.data_dir.clone()));
        }
        match &*self.sidecar.state().borrow() {
            State::Running(rpc) => Ok((*rpc, self.folder.join("node"))),
            other => Err(other.clone()),
        }
    }

    /// Connects if there is no connection. Shows why there is none.
    async fn connect(&self) -> Option<Arc<NodeClient>> {
        if let Some(node) = self.node().filter(|node| node.is_connected()) {
            return Some(node);
        }
        *held(&self.node) = None;
        let (state, problem, words) = match self.node_address() {
            Ok((rpc, data_dir)) => match NodeClient::connect(rpc, &data_dir).await {
                Ok(node) => {
                    let node = Arc::new(node);
                    *held(&self.node) = Some(node.clone());
                    self.read_now.notify_one();
                    self.give_upload_limit(&node).await;
                    return Some(node);
                }
                Err(error) if held(&self.settings).own_node.is_some() => (
                    NodeState::Failed,
                    None,
                    Some(format!(
                        "{error} Check that your node runs, and its data folder and RPC address \
                         under Settings."
                    )),
                ),
                Err(_) => (NodeState::Starting, None, None),
            },
            Err(State::Stopped) => (NodeState::Stopped, None, None),
            Err(State::Failed { problem, .. }) => (
                NodeState::Failed,
                Some(problem),
                Some(advice(problem).to_string()),
            ),
            Err(State::Starting | State::Running(_)) => (NodeState::Starting, None, None),
        };
        held(&self.catching_up).clear();
        self.change(|status| {
            status.node.state = state;
            status.node.seconds_left = None;
            status.node.problem = problem;
            status.node.advice = words;
            status.node.peers = 0;
            status.mining.running = false;
            status.mining.hash_rate = 0;
            status.mining.pause = status.mining.on.then_some(Pause::NodeNotReady);
        });
        None
    }

    /// Looks at the node once, and makes the miner do as it should.
    async fn look(&self, behind_since: &mut Option<Instant>) -> Result<(), NodeError> {
        let Some(node) = self.connect().await else {
            *behind_since = None;
            return Ok(());
        };
        let info = node.info().await?;
        self.note_traffic(&node).await;
        let was_synced = self.status.borrow().node.state == NodeState::Synced;
        let state = if info.peers == 0 {
            NodeState::Alone
        } else if !info.syncing {
            *behind_since = None;
            NodeState::Synced
        } else if was_synced && behind_since.get_or_insert_with(Instant::now).elapsed() < BEHIND_FOR
        {
            NodeState::Synced
        } else {
            NodeState::Syncing
        };
        let seconds_left = self.time_left(&node, state, info.best_block.height).await;
        self.change(|status| {
            status.node.state = state;
            status.node.seconds_left = seconds_left;
            status.node.problem = None;
            status.node.advice = None;
            status.node.version = Some(info.version);
            status.node.height = info.best_block.height;
            status.node.peers = info.peers;
            status.node.clock_warning = info.clock_warning;
            status.node.outdated = info.outdated;
            status.node.maybe_outdated = info.maybe_outdated;
            status.node.enough_memory_to_mine = info.enough_memory_to_mine;
        });
        self.steer_miner(&node, state).await
    }

    /// While the node catches up, how long it still needs, once that can be
    /// told.
    async fn time_left(&self, node: &NodeClient, state: NodeState, height: u64) -> Option<u64> {
        if state != NodeState::Syncing {
            held(&self.catching_up).clear();
            return None;
        }
        // A node of the person's own that is older may not have the call.
        let newest = node.block_list(height, height).await.ok()?.pop()?;
        held(&self.catching_up).note(Instant::now(), newest.timestamp, now())
    }

    /// Starts or stops the miner, so that it runs when it should.
    async fn steer_miner(&self, node: &NodeClient, state: NodeState) -> Result<(), NodeError> {
        let settings = self.settings();
        let (on, was_running, address, memory) = {
            let status = self.status.borrow();
            (
                status.mining.on,
                status.mining.running,
                status.address.clone(),
                status.node.enough_memory_to_mine,
            )
        };
        let pause = match state {
            _ if address.is_none() => Some(Pause::NoWallet),
            NodeState::Alone => Some(Pause::NoPeers),
            NodeState::Syncing => Some(Pause::Syncing),
            NodeState::Synced if settings.pause_on_battery && (self.on_battery)() => {
                Some(Pause::OnBattery)
            }
            NodeState::Synced if memory == Some(false) => Some(Pause::NotEnoughMemory),
            // A search for the fastest setting is asked for by somebody at
            // the computer, so it doesn't wait for them to leave.
            NodeState::Synced
                if settings.only_when_away
                    && held(&self.trying).is_none()
                    && (self.idle)().is_some_and(|idle| idle < AWAY_AFTER) =>
            {
                Some(Pause::NotAway)
            }
            NodeState::Synced => None,
            _ => Some(Pause::NodeNotReady),
        };
        let address = address.unwrap_or_default();
        // A search for the fastest setting mines with its own number, even
        // with mining switched off, and changes no setting.
        let trying = *held(&self.trying);
        let threads = trying.unwrap_or_else(|| u64::from(settings.miner_threads()));
        let on = on || trying.is_some();

        let mut mining = node.mining().await?;
        let mut error = None;
        if on && was_running && !mining.mining && mining.error.is_some() {
            // The miner ended by itself. It is not started again until the
            // person says so, since it would most likely end again.
            error = mining.error.take();
            self.change(|status| status.mining.on = false);
            self.keep_mining(false);
            self.tell(news::News::MiningStopped);
        } else if on && pause.is_none() {
            let right = mining.address.as_deref() == Some(&address) && mining.threads == threads;
            if !(mining.mining && right) {
                mining = match node.start_mining(&address, threads).await {
                    Ok(started) => started,
                    Err(NodeError::Refused(reason)) => {
                        error = Some(reason);
                        self.change(|status| status.mining.on = false);
                        self.keep_mining(false);
                        Mining::default()
                    }
                    Err(away) => return Err(away),
                };
            }
        } else if mining.mining && was_running {
            // Only what this wallet started is stopped: the person's own node
            // may mine by itself.
            mining = node.stop_mining().await?;
        }
        self.change(|status| {
            let shown = &mut status.mining;
            let ours = mining.mining && mining.address.as_deref() == Some(&address);
            shown.running = ours;
            shown.pause = if on { pause } else { None };
            shown.error = error.or(shown.error.take());
            shown.address = mining.address;
            shown.threads = if ours { mining.threads } else { threads };
            shown.hash_rate = if ours { mining.hash_rate } else { 0 };
            shown.begins_at = if ours { mining.begins_at } else { None };
            shown.waits_for = if ours { mining.waits_for } else { None };
            if ours {
                shown.shares_found = mining.shares_found;
                shown.blocks_found = mining.blocks_found;
            }
        });
        let (found, height) = {
            let status = self.status.borrow();
            (
                status.mining.running.then_some(status.mining.blocks_found),
                status.node.height,
            )
        };
        let found = held(&self.news).found(found, height);
        if let Some(news) = found {
            self.tell(news);
        }
        Ok(())
    }

    /// Reads the chain to its end once, and shows what the wallet holds.
    async fn read(&self, node: &NodeClient) -> Result<(), Trouble> {
        if self.records().address_count()? == 0 {
            return Ok(());
        }
        // Addresses that a restored wallet used come first, so that the chain
        // is searched for all of them at once.
        self.find_addresses(node).await?;
        loop {
            let before = self.records().last_block()?;
            let whole = records::catch_up(&self.records, node).await?;
            let after = self.records().last_block()?;
            self.change(|status| {
                if let Some((height, _, time)) = &after {
                    status.node.read_to = Some(*height);
                    status.node.block_time = Some(*time);
                }
                if before != after {
                    status.activity += 1;
                }
            });
            // With more addresses, the chain is searched again from its
            // beginning.
            if whole && !self.find_addresses(node).await? {
                break;
            }
        }
        self.hand_over_waiting(node).await?;

        let holdings = self.holdings(node).await?;
        let mut balance = Balance::default();
        let mut whole_balance = 0u64;
        for held in &holdings {
            whole_balance = whole_balance.saturating_add(held.account.balance);
            balance.spendable = balance.spendable.saturating_add(held.spendable);
            for locked in &held.account.locked {
                balance.locked = balance.locked.saturating_add(locked.amount);
                let height = locked.unlocks_at_height;
                match balance
                    .unlocks
                    .iter_mut()
                    .find(|unlock| unlock.unlocks_at_height == height)
                {
                    Some(unlock) => unlock.amount = unlock.amount.saturating_add(locked.amount),
                    None => balance.unlocks.push(Unlock {
                        amount: locked.amount,
                        unlocks_at_height: height,
                        // The node's pool checks a transfer against the state
                        // after the best block, so the block that unlocks the
                        // coins comes first.
                        spendable_from: height.saturating_add(1),
                    }),
                }
            }
        }
        balance
            .unlocks
            .sort_by_key(|unlock| unlock.unlocks_at_height);
        balance.waiting = whole_balance - balance.spendable;

        let window = node.window().await?;
        let total = window.total_weight.parse::<u128>().unwrap_or(0);
        let (mut weight, mut next) = (0u128, 0u64);
        for miner in &window.miners {
            if holdings
                .iter()
                .any(|held| held.own.address == miner.address)
            {
                weight += miner.weight.parse::<u128>().unwrap_or(0);
                next = next.saturating_add(miner.next_block_payout);
            }
        }
        let part = (weight * 1_000_000).checked_div(total).unwrap_or(0);
        let over_half = window
            .miners
            .iter()
            .find(|miner| miner.weight.parse::<u128>().unwrap_or(0) * 2 > total)
            .map(|miner| {
                holdings
                    .iter()
                    .any(|held| held.own.address == miner.address)
            });
        self.look_for_news(&balance, over_half)?;
        let now = now();
        let paid_today = self.records().paid_since(now - now % DAY)?;
        self.change(|status| {
            status.balance = Some(balance);
            status.mining.part = u64::try_from(part).unwrap_or(0);
            status.mining.next_block_payout = next;
            status.mining.paid_today = paid_today;
        });
        Ok(())
    }

    /// Tells what is new since the last read: straw that came, batches that
    /// unlocked, one miner over half. Only once the wallet has read the chain
    /// to the node's end, so that catching up tells nothing old.
    fn look_for_news(&self, balance: &Balance, over_half: Option<bool>) -> Result<(), Trouble> {
        let (caught_up, read_to) = {
            let status = self.status.borrow();
            let read_to = status.node.read_to.unwrap_or(0);
            (
                status.node.state == NodeState::Synced && read_to >= status.node.height,
                read_to,
            )
        };
        let received = caught_up
            .then(|| self.records().received_total())
            .transpose()?;
        let locked = caught_up.then(|| {
            balance
                .unlocks
                .iter()
                .map(|unlock| (unlock.unlocks_at_height, unlock.amount))
                .collect()
        });
        let mut found = Vec::new();
        {
            let mut watch = held(&self.news);
            found.extend(watch.received(received));
            found.extend(watch.locked(locked, read_to));
            found.extend(watch.majority(over_half, now()));
        }
        for news in found {
            self.tell(news);
        }
        Ok(())
    }

    /// After a restore: while one of the newest addresses was used, there may
    /// be more. Returns whether some were added.
    async fn find_addresses(&self, node: &NodeClient) -> Result<bool, Trouble> {
        let (must, addresses) = {
            let records = self.records();
            (records.must_find_addresses()?, records.addresses()?)
        };
        let synced = self.status.borrow().node.state == NodeState::Synced;
        if !must || !synced || !self.vault.is_unlocked() {
            return Ok(false);
        }
        let mut last_used = None;
        for own in &addresses {
            if node.account(&own.address).await?.is_used() {
                last_used = Some(own.number);
            }
        }
        let count = u32::try_from(addresses.len()).unwrap_or(u32::MAX);
        let wanted = last_used.map_or(RESTORED_ADDRESSES, |last| last + 1 + RESTORED_ADDRESSES);
        if wanted > count {
            let more = match self.vault.addresses(count..wanted) {
                // It was locked meanwhile. The search goes on once it is not.
                Err(VaultError::Locked) => return Ok(false),
                other => other?,
            };
            self.records().add_addresses(&more, true)?;
            self.read_again();
            return Ok(true);
        }
        {
            let records = self.records();
            // The first address after the last used one is the one to give out.
            records.set_current_address(last_used.map_or(0, |last| last + 1))?;
            records.note_must_find_addresses(false)?;
        }
        self.show_wallet()?;
        self.look_now.notify_one();
        Ok(false)
    }

    /// Gives the node the transfers that it does not have: it may have been
    /// restarted, or a block that held one was replaced.
    async fn hand_over_waiting(&self, node: &NodeClient) -> Result<(), Trouble> {
        let waiting = self.records().waiting()?;
        for sent in waiting {
            let refused = match node.place_of(&sent.id).await? {
                Place::Pool | Place::Block => None,
                Place::Unknown => match node.submit_encoded(&sent.signed).await {
                    Ok(_) => None,
                    Err(NodeError::Refused(reason)) => Some(reason),
                    Err(error) => return Err(error.into()),
                },
            };
            if refused != sent.refused {
                self.records().set_refused(&sent.id, refused.as_deref())?;
                self.activity_changed();
            }
        }
        Ok(())
    }
}

/// Looks after the node and the miner until the engine is gone.
async fn look_after(engine: std::sync::Weak<Engine>) {
    let mut behind_since = None;
    let mut measured: Option<Instant> = None;
    loop {
        {
            let Some(engine) = engine.upgrade() else {
                return;
            };
            if let Err(error) = engine.look(&mut behind_since).await {
                tracing::debug!("the node did not answer: {error:?}");
                *held(&engine.node) = None;
            }
            {
                let rate = engine.status.borrow().mining.hash_rate;
                held(&engine.rates).note(now(), rate);
            }
            if measured.is_none_or(|at| at.elapsed() >= MEASURE_EVERY) {
                measured = Some(Instant::now());
                let folder = PathBuf::from(&engine.status.borrow().node.data_dir);
                let size = aside(move || folder_size(&folder)).await;
                engine.change(|status| status.node.disk_use = size);
            }
            let _ = tokio::time::timeout(LOOK_EVERY, engine.look_now.notified()).await;
        }
    }
}

/// Reads the chain whenever the node says that there is something new.
async fn read_chain(engine: std::sync::Weak<Engine>) {
    loop {
        let Some(engine) = engine.upgrade() else {
            return;
        };
        let Some(node) = engine.node() else {
            let _ = tokio::time::timeout(LOOK_EVERY, engine.read_now.notified()).await;
            continue;
        };
        let Ok(mut events) = node.events().await else {
            tokio::time::sleep(LOOK_EVERY).await;
            continue;
        };
        while node.is_connected() {
            if let Err(error) = engine.read(&node).await {
                tracing::debug!("the chain was not read to its end: {}", error.message);
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            let same = engine.node().is_some_and(|now| Arc::ptr_eq(&now, &node));
            if !same {
                break;
            }
            tokio::select! {
                event = events.next() => if event.is_none() { break },
                () = engine.read_now.notified() => {}
                () = tokio::time::sleep(READ_EVERY) => {}
            }
        }
    }
}

/// Locks the wallet when nobody used it for a while, and when the computer
/// slept.
async fn lock_in_time(engine: std::sync::Weak<Engine>) {
    let mut last = SystemTime::now();
    loop {
        tokio::time::sleep(LOCK_CHECK_EVERY).await;
        let Some(engine) = engine.upgrade() else {
            return;
        };
        let now = SystemTime::now();
        let passed = now.duration_since(last).unwrap_or_default();
        last = now;
        engine.lock_if_due(now, passed);
    }
}

impl Engine {
    /// Locks if it is time: `passed` is how far the clock moved since the last
    /// look.
    pub fn lock_if_due(&self, now: SystemTime, passed: Duration) {
        if !self.vault.is_unlocked() {
            return;
        }
        let allowed = Duration::from_secs(u64::from(self.settings().auto_lock_minutes) * 60);
        // A clock that was set back counts as use.
        let unused = now.duration_since(*held(&self.used_at)).unwrap_or_default();
        if unused >= allowed || passed >= LOCK_CHECK_EVERY + SLEPT {
            self.lock();
        }
    }
}
