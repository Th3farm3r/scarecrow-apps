//! The calls the wallet makes to its node, and the parts of the answers it
//! uses. The node writes amounts as decimal strings of wisps.

use std::fmt;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

use http::{HeaderMap, HeaderValue};
use jsonrpsee_core::client::{ClientT, Error as RpcError, Subscription, SubscriptionClientT};
use jsonrpsee_core::params::ArrayParams;
use jsonrpsee_core::rpc_params;
use jsonrpsee_ws_client::{PingConfig, WsClient, WsClientBuilder};
use sc_primitives::Transaction;
use serde::de::{DeserializeOwned, Error as _};
use serde::{Deserialize, Deserializer, Serialize};

/// The file in the node's data folder that holds its token.
pub const TOKEN_FILE: &str = "rpc-cookie";
/// The node's code for something it does not hold.
const NOT_FOUND: i32 = 1;

/// Why a call failed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum NodeError {
    /// The address is not on this machine.
    NotLoopback,
    /// The token could not be read.
    NoToken(String),
    /// The node did not answer, or not as expected.
    Away(String),
    /// The node answered that it does not do this, and why.
    Refused(String),
}

impl fmt::Display for NodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NodeError::NotLoopback => {
                write!(f, "The node must run on this computer.")
            }
            NodeError::NoToken(error) => {
                write!(f, "The node's token could not be read: {error}.")
            }
            NodeError::Away(_) => write!(f, "The node is not answering."),
            NodeError::Refused(reason) => write!(f, "The node refused: {reason}."),
        }
    }
}

impl std::error::Error for NodeError {}

impl From<RpcError> for NodeError {
    fn from(error: RpcError) -> NodeError {
        match error {
            RpcError::Call(error) => NodeError::Refused(error.message().to_string()),
            other => NodeError::Away(other.to_string()),
        }
    }
}

fn wisps<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u64, D::Error> {
    let text = String::deserialize(deserializer)?;
    text.parse()
        .map_err(|_| D::Error::custom(format!("{text} is not an amount")))
}

/// A block or share, named by height and ID.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Tip {
    pub height: u64,
    pub id: String,
}

/// `get_info`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Info {
    pub version: String,
    pub best_block: Tip,
    /// Missing from a node of the person's own that is older.
    #[serde(default)]
    pub best_share: Option<Tip>,
    pub peers: u64,
    pub syncing: bool,
    pub clock_warning: bool,
    /// Whether the network has moved on to rules the node does not know.
    /// Missing from a node of the person's own that is older.
    #[serde(default)]
    pub outdated: bool,
    /// Whether most of the node's peers may run newer rules. Missing from a
    /// node of the person's own that is older.
    #[serde(default)]
    pub maybe_outdated: bool,
    pub enough_memory_to_mine: Option<bool>,
}

/// A locked amount.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Locked {
    #[serde(deserialize_with = "wisps")]
    pub amount: u64,
    pub unlocks_at_height: u64,
}

/// `get_account`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Account {
    #[serde(deserialize_with = "wisps")]
    pub balance: u64,
    pub nonce: u64,
    /// The nonce of the next transfer, counting those in the pool.
    pub next_nonce: u64,
    pub locked: Vec<Locked>,
}

impl Account {
    /// Whether anything ever happened on this address. What came in is in the
    /// balance or locked, or was sent on, which the nonce counts.
    pub fn is_used(&self) -> bool {
        self.balance > 0 || self.nonce > 0 || !self.locked.is_empty()
    }
}

/// A transfer in a block.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Transfer {
    pub id: String,
    pub sender: String,
    pub recipient: String,
    #[serde(deserialize_with = "wisps")]
    pub amount: u64,
    #[serde(deserialize_with = "wisps")]
    pub fee: u64,
}

/// What a block pays one miner.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Payout {
    pub address: String,
    #[serde(deserialize_with = "wisps")]
    pub amount: u64,
}

/// What a block pays.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Payouts {
    pub unlocks_at_height: u64,
    pub miners: Vec<Payout>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Candidate {
    pub prev_block: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Share {
    pub candidate: Candidate,
}

/// `get_block`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Block {
    pub id: String,
    pub height: u64,
    pub timestamp: u64,
    pub share: Share,
    pub transactions: Vec<Transfer>,
    pub payouts: Option<Payouts>,
}

/// `get_mining_status`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
pub struct Mining {
    pub mining: bool,
    pub address: Option<String>,
    pub threads: u64,
    pub hash_rate: u64,
    pub shares_found: u64,
    pub blocks_found: u64,
    /// Why the miner ended, if it did so by itself.
    pub error: Option<String>,
    /// While the miner waits for the network to start: when it begins.
    #[serde(default)]
    pub begins_at: Option<u64>,
    /// While the miner waits for the network after the start, why: `peers`
    /// `catching_up` or `outdated`.
    #[serde(default)]
    pub waits_for: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct WindowMiner {
    pub address: String,
    pub weight: String,
    #[serde(deserialize_with = "wisps")]
    pub next_block_payout: u64,
}

/// `get_share_window`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Window {
    pub total_weight: String,
    pub miners: Vec<WindowMiner>,
}

/// Where a transfer is.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Place {
    Pool,
    Block,
    Unknown,
}

#[derive(Deserialize)]
struct TransactionStatus {
    status: Place,
}

/// One connection to the node: a WebSocket with the node's token.
pub struct NodeClient {
    client: WsClient,
}

impl NodeClient {
    /// Connects to the node at `address` whose data folder is `data_dir`.
    pub async fn connect(address: SocketAddr, data_dir: &Path) -> Result<NodeClient, NodeError> {
        if !address.ip().is_loopback() {
            return Err(NodeError::NotLoopback);
        }
        let no_token = |error: String| NodeError::NoToken(error);
        let token = std::fs::read_to_string(data_dir.join(TOKEN_FILE))
            .map_err(|error| no_token(error.to_string()))?;
        let mut value = HeaderValue::from_str(&format!("Bearer {}", token.trim()))
            .map_err(|error| no_token(error.to_string()))?;
        value.set_sensitive(true);
        let client = WsClientBuilder::default()
            .set_headers(HeaderMap::from_iter([(http::header::AUTHORIZATION, value)]))
            .connection_timeout(Duration::from_secs(5))
            .request_timeout(Duration::from_secs(30))
            // Notices a node that is gone without having closed the socket.
            .enable_ws_ping(PingConfig::new())
            .build(format!("ws://{address}"))
            .await?;
        Ok(NodeClient { client })
    }

    /// Whether the connection still stands.
    pub fn is_connected(&self) -> bool {
        self.client.is_connected()
    }

    /// The node's events. Only that there was one matters.
    pub async fn events(&self) -> Result<Subscription<serde::de::IgnoredAny>, NodeError> {
        Ok(self
            .client
            .subscribe("subscribe", rpc_params![], "unsubscribe")
            .await?)
    }

    async fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        params: ArrayParams,
    ) -> Result<T, NodeError> {
        Ok(self.client.request(method, params).await?)
    }

    /// One of the node's read-only answers as it comes, for the console.
    /// The method is a literal of the console's own, never a typed name.
    pub async fn ask_as_is(
        &self,
        method: &'static str,
        params: ArrayParams,
    ) -> Result<serde_json::Value, NodeError> {
        const READ_ONLY: &[&str] = &[
            "get_info",
            "get_block",
            "get_share",
            "get_transaction",
            "get_account",
            "get_share_window",
            "get_pool",
        ];
        assert!(READ_ONLY.contains(&method), "the console reads only");
        self.call(method, params).await
    }

    pub async fn info(&self) -> Result<Info, NodeError> {
        self.call("get_info", rpc_params![]).await
    }

    pub async fn account(&self, address: &str) -> Result<Account, NodeError> {
        self.call("get_account", rpc_params![address]).await
    }

    /// The block at this height on the best chain, if it is that long.
    pub async fn block_at(&self, height: u64) -> Result<Option<Block>, NodeError> {
        match self.client.request("get_block", rpc_params![height]).await {
            Ok(block) => Ok(Some(block)),
            Err(RpcError::Call(error)) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    pub async fn window(&self) -> Result<Window, NodeError> {
        self.call("get_share_window", rpc_params![]).await
    }

    pub async fn place_of(&self, transaction: &str) -> Result<Place, NodeError> {
        let found: TransactionStatus = self
            .call("get_transaction", rpc_params![transaction])
            .await?;
        Ok(found.status)
    }

    pub async fn submit(&self, transaction: &Transaction) -> Result<String, NodeError> {
        self.submit_encoded(&sc_primitives::encode(transaction))
            .await
    }

    /// Submits a transfer as [`sc_primitives::encode`] wrote it.
    pub async fn submit_encoded(&self, transaction: &[u8]) -> Result<String, NodeError> {
        self.call("submit_transaction", rpc_params![hex::encode(transaction)])
            .await
    }

    pub async fn mining(&self) -> Result<Mining, NodeError> {
        self.call("get_mining_status", rpc_params![]).await
    }

    pub async fn start_mining(&self, address: &str, threads: u64) -> Result<Mining, NodeError> {
        self.call("start_mining", rpc_params![address, threads])
            .await
    }

    pub async fn stop_mining(&self) -> Result<Mining, NodeError> {
        self.call("stop_mining", rpc_params![]).await
    }

    pub async fn peers(&self) -> Result<Vec<PeerInfo>, NodeError> {
        self.call("get_peers", rpc_params![]).await
    }

    pub async fn bans(&self) -> Result<Vec<BanInfo>, NodeError> {
        self.call("get_bans", rpc_params![]).await
    }

    /// Refuses a peer, and the address it came from, for a day.
    pub async fn ban_peer(&self, id: &str) -> Result<serde_json::Value, NodeError> {
        self.call("ban_peer", rpc_params![id]).await
    }

    /// Lifts a ban, named as `get_bans` names it.
    pub async fn lift_ban(&self, target: &str) -> Result<serde_json::Value, NodeError> {
        self.call("lift_ban", rpc_params![target]).await
    }

    pub async fn disconnect_peer(&self, id: &str) -> Result<serde_json::Value, NodeError> {
        self.call("disconnect_peer", rpc_params![id]).await
    }

    pub async fn traffic(&self) -> Result<TrafficInfo, NodeError> {
        self.call("get_traffic", rpc_params![]).await
    }

    /// Bytes a second for answers to nodes that catch up; 0 for no limit.
    pub async fn set_upload_limit(&self, limit: u64) -> Result<Option<u64>, NodeError> {
        self.call("set_upload_limit", rpc_params![limit]).await
    }

    /// The payout window as it was when it ended at this share height.
    pub async fn window_at(&self, share_height: u64) -> Result<WindowAt, NodeError> {
        self.call("get_window_at", rpc_params![share_height]).await
    }

    /// The blocks from `from` to `to`, at most 1,000.
    pub async fn block_list(&self, from: u64, to: u64) -> Result<Vec<BlockLine>, NodeError> {
        self.call("get_block_list", rpc_params![from, to]).await
    }
}

/// One miner's weight in a window, from `get_window_at`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct WindowPart {
    pub address: String,
    /// A decimal string.
    pub weight: String,
}

/// The answer to `get_window_at`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct WindowAt {
    pub ends_at: Tip,
    /// Unix seconds.
    pub timestamp: u64,
    /// A decimal string.
    pub total_weight: String,
    pub miners: Vec<WindowPart>,
}

/// One block of `get_block_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct BlockLine {
    pub height: u64,
    pub id: String,
    /// Unix seconds.
    pub timestamp: u64,
    pub share_height: u64,
    pub finder: String,
    pub transfers: u64,
}

/// A connected peer, from `get_peers`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct PeerInfo {
    pub id: String,
    pub address: String,
    pub outbound: bool,
    pub seed: bool,
    pub agent: Option<String>,
    pub block_height: Option<u64>,
    pub answer_ms: Option<u64>,
    pub received_per_second: u64,
    pub sent_per_second: u64,
    /// Unix seconds.
    pub connected_since: u64,
    pub offences: u32,
}

/// A ban in force, from `get_bans`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct BanInfo {
    /// What `lift_ban` takes.
    pub target: String,
    /// `address`, `network` or `peer`.
    pub kind: String,
    pub by_hand: bool,
    /// Unix seconds.
    pub until: u64,
}

/// Bytes each way.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct Both {
    pub received: u64,
    pub sent: u64,
}

/// What passed over some time, on the wire and by kind.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct TrafficBytes {
    pub wire: Both,
    pub shares: Both,
    pub blocks: Both,
    pub transfers: Both,
    pub catch_up: Both,
}

/// A quarter hour of traffic.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct TrafficSlice {
    /// Unix seconds.
    pub begins: u64,
    #[serde(flatten)]
    pub bytes: TrafficBytes,
}

/// The answer to `get_traffic`.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct TrafficInfo {
    pub per_second: Both,
    pub slices: Vec<TrafficSlice>,
    pub upload_limit: Option<u64>,
}
