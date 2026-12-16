//! Brings the database to the node's best chain.
//!
//! The node's events say only that something changed. The indexer then asks
//! where the node is, finds the last block both have, and in one database
//! transaction takes back what is above it and adds the node's blocks and
//! shares. So a missed event costs nothing: the next one, or the next
//! regular look, catches up.
//!
//! The node can change its best chain while the indexer reads it. Every
//! block and share is therefore checked to follow on the one before. If one
//! does not, nothing of that transaction is kept and the step starts over.

use std::fmt;

use crate::database::{Database, DatabaseError, Writer};
use crate::node::{Info, NodeClient, NodeError, Share, Tip};

/// The most blocks one database transaction adds when the indexer is far
/// behind. After a reorganization the whole new branch is one transaction,
/// however long.
pub const BLOCKS_AT_ONCE: u64 = 500;

/// Why the database could not be brought to the node's best chain.
#[derive(Debug)]
pub enum FollowError {
    /// The node has another genesis block than the database.
    OtherChain,
    /// The node could not be asked.
    Node(NodeError),
    /// The database could not be used.
    Database(DatabaseError),
}

impl fmt::Display for FollowError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FollowError::OtherChain => write!(
                f,
                "the database holds another chain than the node, from its first block on: start \
                 the indexer once with --rebuild"
            ),
            FollowError::Node(error) => write!(f, "{error}"),
            FollowError::Database(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for FollowError {}

impl From<NodeError> for FollowError {
    fn from(error: NodeError) -> FollowError {
        FollowError::Node(error)
    }
}

impl From<DatabaseError> for FollowError {
    fn from(error: DatabaseError) -> FollowError {
        FollowError::Database(error)
    }
}

impl From<rusqlite::Error> for FollowError {
    fn from(error: rusqlite::Error) -> FollowError {
        FollowError::Database(error.into())
    }
}

/// How one step ended.
enum Step {
    /// The database is where the node was when the step began.
    Done,
    /// The database is on the node's best chain, with more blocks to fetch.
    More,
    /// The node's best chain changed meanwhile. Nothing was kept.
    Moved,
}

/// Brings the database to the node's best block and best share, at most
/// `blocks_at_once` blocks in a database transaction.
pub async fn catch_up(
    database: &mut Database,
    node: &NodeClient,
    blocks_at_once: u64,
) -> Result<Info, FollowError> {
    loop {
        let info = node.info().await?;
        match step(database, node, &info, blocks_at_once).await? {
            Step::Done => return Ok(info),
            Step::More => {
                if let Some(best) = database.best_block()? {
                    tracing::info!("at block {} of {}", best.height, info.best_block.height);
                }
            }
            Step::Moved => tracing::debug!("the node's best chain changed while it was read"),
        }
    }
}

async fn step(
    database: &mut Database,
    node: &NodeClient,
    info: &Info,
    blocks_at_once: u64,
) -> Result<Step, FollowError> {
    let before = database.best_block()?;
    if before.as_ref() == Some(&info.best_block)
        && database.best_share()?.as_ref() == Some(&info.best_share)
    {
        return Ok(Step::Done);
    }
    let (fork, node_knows_lost) = last_common_block(database, node, before.as_ref()).await?;

    let reorganizes = before.is_some() && before != fork;
    let next = fork.as_ref().map_or(0, |block| block.height + 1);
    let last = if reorganizes {
        info.best_block.height
    } else {
        info.best_block.height.min(next + blocks_at_once - 1)
    };

    let writer = database.write()?;
    if let (true, Some(fork)) = (reorganizes, &fork) {
        writer.remove_blocks_above(fork.height)?;
    }
    for height in next..=last {
        if !add_block_at(&writer, node, height).await? {
            return Ok(Step::Moved);
        }
    }
    if last < info.best_block.height {
        writer.commit()?;
        return Ok(Step::More);
    }
    if writer.best_block()?.as_ref() != Some(&info.best_block)
        || !extend_shares_to(&writer, node, &info.best_share.id).await?
    {
        return Ok(Step::Moved);
    }
    // A node that started again from nothing does not know the lost blocks.
    // It is syncing, and nothing was reorganized.
    if let (true, true, Some(before), Some(fork)) = (reorganizes, node_knows_lost, &before, &fork) {
        writer.record_reorganization(before, fork)?;
    }
    writer.commit()?;

    if let (true, Some(before), Some(fork)) = (reorganizes, before, fork) {
        tracing::info!(
            "a reorganization undid blocks {} to {}",
            fork.height + 1,
            before.height
        );
    }
    Ok(Step::Done)
}

/// The last block of the database that is on the node's best chain, or
/// nothing if the database is empty. Then whether the node knows the
/// database's last block, on the best chain or off it.
async fn last_common_block(
    database: &Database,
    node: &NodeClient,
    best: Option<&Tip>,
) -> Result<(Option<Tip>, bool), FollowError> {
    let Some(best) = best else {
        return Ok((None, false));
    };
    let mut knows_best = false;
    for height in (0..=best.height).rev() {
        let Some(id) = database.block_id(height)? else {
            break;
        };
        let block = node.block(&id).await?;
        if height == best.height {
            knows_best = block.is_some();
        }
        if block.is_some_and(|block| block.on_best_chain) {
            return Ok((Some(Tip { height, id }), knows_best));
        }
    }
    Err(FollowError::OtherChain)
}

/// Adds the node's block at `height`, and the shares that lead to it. False
/// if it is not there, or does not follow on the database's last block: the
/// node's best chain has changed.
async fn add_block_at(
    writer: &Writer<'_>,
    node: &NodeClient,
    height: u64,
) -> Result<bool, FollowError> {
    let Some(block) = node.block_at(height).await? else {
        return Ok(false);
    };
    let follows = match writer.best_block()? {
        Some(parent) => parent.id == block.share.candidate.prev_block,
        None => height == 0,
    };
    // Only a block off the best chain has no payouts.
    let (true, Some(payouts)) = (follows, &block.payouts) else {
        return Ok(false);
    };
    writer.add_block(&block, payouts)?;
    extend_shares_to(writer, node, &block.id).await
}

/// Makes the share `last` the end of the database's share chain. It walks
/// back from it to a share the database has, takes back what is above that,
/// and adds what it passed. False if a share is not there any more.
async fn extend_shares_to(
    writer: &Writer<'_>,
    node: &NodeClient,
    last: &str,
) -> Result<bool, FollowError> {
    let mut passed: Vec<(Share, Vec<Share>)> = Vec::new();
    let mut id = last.to_string();
    let known = loop {
        if let Some(height) = writer.chain_height_of(&id)? {
            break Some(height);
        }
        let Some(share) = node.share(&id).await? else {
            return Ok(false);
        };
        let mut uncles = Vec::with_capacity(share.uncles.len());
        for uncle in &share.uncles {
            let Some(uncle) = node.share(uncle).await? else {
                return Ok(false);
            };
            uncles.push(uncle);
        }
        id.clone_from(&share.prev_share);
        let first = share.share_height == 0;
        passed.push((share, uncles));
        if first {
            break None;
        }
    };
    if let Some(height) = known {
        writer.remove_shares_above(height)?;
    }
    for (share, uncles) in passed.iter().rev() {
        writer.add_share(share, uncles)?;
    }
    Ok(true)
}
