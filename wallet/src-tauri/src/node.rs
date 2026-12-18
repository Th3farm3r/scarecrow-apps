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
use serde::{Deserialize, Deserializer};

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
    pub peers: u64,
    pub syncing: bool,
    pub clock_warning: bool,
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
    /// or `catching_up`.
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
}
