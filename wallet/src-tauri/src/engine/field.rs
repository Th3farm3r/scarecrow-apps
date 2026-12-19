//! The field: each miner's part of the payout window, now and as it was,
//! and the newest blocks.

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

use serde::Serialize;

use super::{Engine, Trouble, held, trouble};
use crate::node::WindowAt;

/// Windows this many shares below the tip can no longer change, and are kept.
const SETTLED: u64 = 60;
/// The most windows kept, about 25 MB with a dozen miners.
const MOST_KEPT: usize = 50_000;
/// The most windows in one call.
const MOST_ASKED: usize = 200;
/// The most blocks in one call, as the node allows.
const MOST_BLOCKS: u64 = 1_000;

/// A window as the wallet keeps it.
#[derive(Debug)]
pub struct Kept {
    height: u64,
    time: u64,
    /// The expected hashes behind the window's shares.
    work: f64,
    /// Each miner's part, from 0 to 1, in address order.
    miners: Vec<(String, f64)>,
}

#[derive(Debug, Default)]
pub struct Windows(BTreeMap<u64, Arc<Kept>>);

#[derive(Clone, Debug, Serialize)]
pub struct Part {
    pub address: String,
    pub part: f64,
    pub yours: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct WindowView {
    pub height: u64,
    /// Unix seconds: the time of the share the window ends at.
    pub time: u64,
    pub work: f64,
    pub parts: Vec<Part>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FieldTip {
    pub share_height: u64,
    pub block_height: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct BaleView {
    pub height: u64,
    pub time: u64,
    pub share_height: u64,
    pub finder: String,
    pub yours: bool,
    pub transfers: u64,
    /// What it paid this wallet, in wisps, if anything.
    pub paid_you: Option<u64>,
}

fn kept(window: WindowAt) -> Result<Kept, Trouble> {
    let number = |text: &str| {
        text.parse::<u128>()
            .map_err(|_| trouble("The node gave a weight that is not a number."))
    };
    let total = number(&window.total_weight)?;
    let mut miners = Vec::with_capacity(window.miners.len());
    for miner in window.miners {
        let weight = number(&miner.weight)?;
        let part = if total == 0 {
            0.0
        } else {
            weight as f64 / total as f64
        };
        miners.push((miner.address, part));
    }
    Ok(Kept {
        height: window.ends_at.height,
        time: window.timestamp,
        work: total as f64,
        miners,
    })
}

impl Engine {
    fn own_addresses(&self) -> Result<HashSet<String>, Trouble> {
        Ok(self
            .records()
            .addresses()?
            .into_iter()
            .map(|own| own.address)
            .collect())
    }

    pub async fn field_tip(&self) -> Result<FieldTip, Trouble> {
        let node = self.connected()?;
        let info = node.info().await?;
        let share = info
            .best_share
            .ok_or_else(|| trouble("This node is too old for the field."))?;
        Ok(FieldTip {
            share_height: share.height,
            block_height: info.best_block.height,
        })
    }

    /// The windows that end at these share heights. Those well below the tip
    /// are kept, so that playing back reads each one once.
    pub async fn field_windows(&self, heights: Vec<u64>) -> Result<Vec<WindowView>, Trouble> {
        if heights.len() > MOST_ASKED {
            return Err(trouble(format!("At most {MOST_ASKED} windows at once.")));
        }
        let node = self.connected()?;
        let tip = node
            .info()
            .await?
            .best_share
            .ok_or_else(|| trouble("This node is too old for the field."))?
            .height;
        let own = self.own_addresses()?;
        let mut views = Vec::with_capacity(heights.len());
        for height in heights {
            let height = height.min(tip);
            let known = held(&self.windows).0.get(&height).cloned();
            let window = match known {
                Some(window) => window,
                None => {
                    let window = Arc::new(kept(node.window_at(height).await?)?);
                    if height + SETTLED <= tip {
                        let mut windows = held(&self.windows);
                        if windows.0.len() >= MOST_KEPT {
                            windows.0.clear();
                        }
                        windows.0.insert(height, window.clone());
                    }
                    window
                }
            };
            views.push(WindowView {
                height: window.height,
                time: window.time,
                work: window.work,
                parts: window
                    .miners
                    .iter()
                    .map(|(address, part)| Part {
                        yours: own.contains(address),
                        address: address.clone(),
                        part: *part,
                    })
                    .collect(),
            });
        }
        Ok(views)
    }

    /// The blocks from `from` to `to`, with what each paid this wallet.
    pub async fn field_blocks(&self, from: u64, to: u64) -> Result<Vec<BaleView>, Trouble> {
        if from > to || to - from >= MOST_BLOCKS {
            return Err(trouble(format!("At most {MOST_BLOCKS} blocks at once.")));
        }
        let node = self.connected()?;
        let blocks = node.block_list(from, to).await?;
        let own = self.own_addresses()?;
        let paid = self.records().paid_in(from, to)?;
        Ok(blocks
            .into_iter()
            .map(|block| BaleView {
                yours: own.contains(&block.finder),
                paid_you: paid.get(&block.height).copied(),
                height: block.height,
                time: block.timestamp,
                share_height: block.share_height,
                finder: block.finder,
                transfers: block.transfers,
            })
            .collect())
    }
}
