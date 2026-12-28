//! The calls the indexer makes to the node's read-only RPC, and the parts of
//! the answers it uses.
//!
//! The node writes amounts as decimal strings of wisps, difficulties as
//! decimal strings, and IDs as lower-case hex.

use std::fmt;
use std::net::SocketAddr;

use jsonrpsee_core::client::{ClientT, Error as RpcError, Subscription, SubscriptionClientT};
use jsonrpsee_core::params::ArrayParams;
use jsonrpsee_core::rpc_params;
use jsonrpsee_ws_client::{PingConfig, WsClient, WsClientBuilder};
use serde::de::{DeserializeOwned, Error as _};
use serde::{Deserialize, Deserializer};

/// The node's code for a block or share it does not hold.
const NOT_FOUND: i32 = 1;

/// Why the node could not be asked.
#[derive(Debug)]
pub enum NodeError {
    /// The address is not on this machine.
    NotLoopback(SocketAddr),
    /// The node did not answer, or not as expected.
    Rpc(RpcError),
}

impl fmt::Display for NodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NodeError::NotLoopback(address) => write!(
                f,
                "{address} is not a loopback address: the indexer follows a node on its own \
                 machine, with --rpc-public bound to loopback"
            ),
            NodeError::Rpc(error) => write!(f, "the node did not answer: {error}"),
        }
    }
}

impl std::error::Error for NodeError {}

impl From<RpcError> for NodeError {
    fn from(error: RpcError) -> NodeError {
        NodeError::Rpc(error)
    }
}

/// An amount in wisps. SQLite's integers have 63 bits and a sign, which is
/// far more than all the straw there will ever be. An amount that does not
/// fit is refused.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Wisps(pub i64);

impl<'de> Deserialize<'de> for Wisps {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Wisps, D::Error> {
        let text = String::deserialize(deserializer)?;
        match text.parse() {
            Ok(amount) if amount >= 0 => Ok(Wisps(amount)),
            _ => Err(D::Error::custom(format!("{text} is not an amount"))),
        }
    }
}

/// A block or share, named by height and ID.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Tip {
    pub height: u64,
    pub id: String,
}

/// The part of `get_info` that says where the node is.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Info {
    pub best_block: Tip,
    pub best_share: Tip,
}

/// What a share commits to.
#[derive(Clone, Debug, Deserialize)]
pub struct Candidate {
    pub height: u64,
    pub prev_block: String,
    pub tx_root: String,
    pub state_root: String,
    pub block_difficulty: String,
}

/// A share.
#[derive(Clone, Debug, Deserialize)]
pub struct Share {
    pub id: String,
    pub share_height: u64,
    pub prev_share: String,
    pub uncles: Vec<String>,
    pub miner: String,
    pub share_difficulty: String,
    pub timestamp: u64,
    pub block_commitment: String,
    pub nonce: String,
    pub candidate: Candidate,
}

/// A transaction in a block.
#[derive(Clone, Debug, Deserialize)]
pub struct Transaction {
    pub id: String,
    pub sender: String,
    pub recipient: String,
    pub amount: Wisps,
    pub fee: Wisps,
    pub nonce: u64,
    pub size: u64,
    pub carries_key: bool,
}

/// What a block pays one miner.
#[derive(Clone, Debug, Deserialize)]
pub struct Payout {
    pub address: String,
    pub amount: Wisps,
}

/// What a block pays.
#[derive(Clone, Debug, Deserialize)]
pub struct Payouts {
    pub reward: Wisps,
    pub fees: Wisps,
    pub treasury: Wisps,
    /// What nobody receives (node Q177). The reward and the fees hold it. A
    /// node from before that rule doesn't send it.
    #[serde(default)]
    pub burned: Wisps,
    pub unlocks_at_height: u64,
    pub miners: Vec<Payout>,
}

/// A block.
#[derive(Clone, Debug, Deserialize)]
pub struct Block {
    pub id: String,
    pub height: u64,
    pub timestamp: u64,
    pub on_best_chain: bool,
    pub share: Share,
    pub transactions: Vec<Transaction>,
    /// Absent only off the best chain, when the node no longer holds the
    /// shares it would be computed from.
    pub payouts: Option<Payouts>,
}

/// One connection to the node, a WebSocket.
pub struct NodeClient {
    client: WsClient,
}

impl NodeClient {
    /// Connects to the address the node serves with `--rpc-public`.
    pub async fn connect(address: SocketAddr) -> Result<NodeClient, NodeError> {
        if !address.ip().is_loopback() {
            return Err(NodeError::NotLoopback(address));
        }
        let client = WsClientBuilder::default()
            // Notices a node that is gone without having closed the socket.
            .enable_ws_ping(PingConfig::new())
            .build(format!("ws://{address}"))
            .await?;
        Ok(NodeClient { client })
    }

    /// The node's events. Only that there was one matters: the indexer then
    /// asks the node where it is.
    pub async fn events(&self) -> Result<Subscription<serde::de::IgnoredAny>, NodeError> {
        Ok(self
            .client
            .subscribe("subscribe", rpc_params![], "unsubscribe")
            .await?)
    }

    pub async fn info(&self) -> Result<Info, NodeError> {
        Ok(self.client.request("get_info", rpc_params![]).await?)
    }

    /// The block at this height on the best chain, if it is that long.
    pub async fn block_at(&self, height: u64) -> Result<Option<Block>, NodeError> {
        self.find("get_block", rpc_params![height]).await
    }

    /// The block with this ID, on the best chain or not.
    pub async fn block(&self, id: &str) -> Result<Option<Block>, NodeError> {
        self.find("get_block", rpc_params![id]).await
    }

    /// The share with this ID, on the best share chain or not.
    pub async fn share(&self, id: &str) -> Result<Option<Share>, NodeError> {
        self.find("get_share", rpc_params![id]).await
    }

    async fn find<T: DeserializeOwned>(
        &self,
        method: &str,
        params: ArrayParams,
    ) -> Result<Option<T>, NodeError> {
        match self.client.request(method, params).await {
            Ok(found) => Ok(Some(found)),
            Err(RpcError::Call(error)) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(error.into()),
        }
    }
}
