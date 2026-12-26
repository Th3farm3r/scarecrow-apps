//! What the interface is told: everything a screen shows of the wallet's and
//! the node's state, in one piece. Nothing here is secret.

use serde::Serialize;

use crate::records::as_text;
use crate::sidecar::Problem;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WalletState {
    /// There is no wallet yet.
    #[default]
    None,
    Locked,
    Unlocked,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeState {
    Stopped,
    #[default]
    Starting,
    /// It has no peers yet.
    Alone,
    /// It is catching up with the network.
    Syncing,
    Synced,
    /// It ended by itself, and is started again in a while. For the person's
    /// own node: it does not answer.
    Failed,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct NodeStatus {
    pub state: NodeState,
    pub problem: Option<Problem>,
    /// What to do about it, in plain words.
    pub advice: Option<String>,
    pub version: Option<String>,
    pub height: u64,
    /// When the best block was found, in Unix seconds.
    pub block_time: Option<u64>,
    /// While the node catches up: about how long it still needs, once that
    /// can be told.
    pub seconds_left: Option<u64>,
    /// How far the wallet has read the chain.
    pub read_to: Option<u64>,
    pub peers: u64,
    pub clock_warning: bool,
    /// The network has moved on to rules this version does not know.
    pub outdated: bool,
    /// It may have: the node's peers offer blocks whose work it can't check.
    pub maybe_outdated: bool,
    pub enough_memory_to_mine: Option<bool>,
    /// Whether it is the person's own node.
    pub own: bool,
    pub data_dir: String,
    pub disk_use: u64,
}

/// A locked amount, and the first block that can spend it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Unlock {
    #[serde(serialize_with = "as_text")]
    pub amount: u64,
    pub unlocks_at_height: u64,
    pub spendable_from: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Balance {
    /// What can be sent now: the transfers that wait are taken off.
    #[serde(serialize_with = "as_text")]
    pub spendable: u64,
    #[serde(serialize_with = "as_text")]
    pub locked: u64,
    /// What transfers that wait take, with their fees.
    #[serde(serialize_with = "as_text")]
    pub waiting: u64,
    pub unlocks: Vec<Unlock>,
}

/// Why the miner does not run although it is switched on.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Pause {
    NoWallet,
    NodeNotReady,
    NoPeers,
    Syncing,
    OnBattery,
    NotEnoughMemory,
    /// "Only when I'm away" is on, and somebody uses the computer.
    NotAway,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct MiningStatus {
    /// Whether it is switched on.
    pub on: bool,
    /// Whether the node mines.
    pub running: bool,
    pub pause: Option<Pause>,
    /// Why the miner ended, if it did so by itself.
    pub error: Option<String>,
    pub address: Option<String>,
    pub threads: u64,
    pub hash_rate: u64,
    pub shares_found: u64,
    pub blocks_found: u64,
    /// The wallet's part of the payout window, in millionths.
    pub part: u64,
    #[serde(serialize_with = "as_text")]
    pub next_block_payout: u64,
    /// What mining paid since midnight UTC.
    #[serde(serialize_with = "as_text")]
    pub paid_today: u64,
    /// While the miner waits for the network to start: when it begins, as a
    /// Unix time. Shares count from then on.
    pub begins_at: Option<u64>,
    /// While the node's miner waits for the network after the start, why:
    /// `peers`, `catching_up` or `outdated`. It computes nothing meanwhile.
    pub waits_for: Option<String>,
    /// The last search for the fastest number of threads, while the wallet
    /// runs.
    pub trial: Option<Trial>,
}

/// A search for the fastest number of threads. It changes no setting.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Trial {
    /// The numbers of threads tried, in order.
    pub tries: Vec<u64>,
    /// The hashrate of each one tried so far.
    pub rates: Vec<u64>,
    /// Whether it still runs.
    pub busy: bool,
    /// Why it ended early, in plain words.
    pub trouble: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Status {
    pub wallet: WalletState,
    /// The address to give out.
    pub address: Option<String>,
    pub node: NodeStatus,
    /// None until the node has been asked.
    pub balance: Option<Balance>,
    pub mining: MiningStatus,
    /// Grows whenever the activity may have changed.
    pub activity: u64,
}
