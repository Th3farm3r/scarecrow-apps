//! The node's peers, its bans and its traffic, for the Node screen.

use std::collections::VecDeque;

use serde::Serialize;

use super::{Engine, Trouble, held, now, trouble};
use crate::node::{Both, NodeClient, TrafficBytes};

/// The last hour, a point every 10 seconds.
const POINTS: usize = 360;
/// How often a point is taken.
const SAMPLE_EVERY: u64 = 10;

/// What the line carried, a point every 10 seconds, in memory only.
#[derive(Default)]
pub struct Line {
    points: VecDeque<LinePoint>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct LinePoint {
    /// Unix seconds.
    pub time: u64,
    /// Bytes a second.
    pub received: u64,
    pub sent: u64,
}

impl Line {
    pub fn note(&mut self, time: u64, now: Both) {
        // A clock that was set, or a computer that slept, leaves a gap.
        let oldest = time.saturating_sub(SAMPLE_EVERY * POINTS as u64);
        self.points
            .retain(|point| point.time > oldest && point.time < time);
        self.points.push_back(LinePoint {
            time,
            received: now.received,
            sent: now.sent,
        });
    }

    /// Whether a point is due: none for 10 seconds, or the clock was set.
    pub fn due(&self, time: u64) -> bool {
        self.points
            .back()
            .is_none_or(|last| time >= last.time + SAMPLE_EVERY || time < last.time)
    }

    pub fn points(&self) -> Vec<LinePoint> {
        self.points.iter().copied().collect()
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct PeerView {
    pub id: String,
    pub address: String,
    pub outbound: bool,
    pub seed: bool,
    pub agent: Option<String>,
    /// Blocks behind this node's best, or none while it hasn't said.
    pub behind: Option<u64>,
    pub ahead: Option<u64>,
    pub answer_ms: Option<u64>,
    pub received_per_second: u64,
    pub sent_per_second: u64,
    /// Seconds.
    pub connected_for: u64,
    pub offences: u32,
}

#[derive(Clone, Debug, Serialize)]
pub struct BanView {
    pub target: String,
    pub kind: String,
    pub by_hand: bool,
    /// Seconds.
    pub ends_in: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct TrafficView {
    pub now: Both,
    pub hour: Vec<LinePoint>,
    /// Since this computer's midnight, or since the node started if later.
    pub today: TrafficBytes,
    /// Bytes a second, or none.
    pub upload_limit: Option<u64>,
}

fn add(sum: &mut Both, more: Both) {
    sum.received = sum.received.saturating_add(more.received);
    sum.sent = sum.sent.saturating_add(more.sent);
}

/// The quarter hours since local midnight, summed.
pub fn since_midnight<'a>(
    slices: impl IntoIterator<Item = &'a crate::node::TrafficSlice>,
    time: u64,
    offset: i64,
) -> TrafficBytes {
    let local = i64::try_from(time)
        .unwrap_or(i64::MAX)
        .saturating_add(offset);
    let midnight = local - local.rem_euclid(86_400) - offset;
    let mut today = TrafficBytes::default();
    for slice in slices {
        if i64::try_from(slice.begins).unwrap_or(i64::MAX) >= midnight {
            add(&mut today.wire, slice.bytes.wire);
            add(&mut today.shares, slice.bytes.shares);
            add(&mut today.blocks, slice.bytes.blocks);
            add(&mut today.transfers, slice.bytes.transfers);
            add(&mut today.catch_up, slice.bytes.catch_up);
        }
    }
    today
}

impl Engine {
    pub async fn peers(&self) -> Result<Vec<PeerView>, Trouble> {
        let node = self.connected()?;
        let peers = node.peers().await?;
        let best = self.status.borrow().node.height;
        let time = now();
        Ok(peers
            .into_iter()
            .map(|peer| PeerView {
                behind: peer.block_height.map(|height| best.saturating_sub(height)),
                ahead: peer.block_height.map(|height| height.saturating_sub(best)),
                connected_for: time.saturating_sub(peer.connected_since),
                id: peer.id,
                address: peer.address,
                outbound: peer.outbound,
                seed: peer.seed,
                agent: peer.agent,
                answer_ms: peer.answer_ms,
                received_per_second: peer.received_per_second,
                sent_per_second: peer.sent_per_second,
                offences: peer.offences,
            })
            .collect())
    }

    pub async fn bans(&self) -> Result<Vec<BanView>, Trouble> {
        let node = self.connected()?;
        let time = now();
        Ok(node
            .bans()
            .await?
            .into_iter()
            .map(|ban| BanView {
                target: ban.target,
                kind: ban.kind,
                by_hand: ban.by_hand,
                ends_in: ban.until.saturating_sub(time),
            })
            .collect())
    }

    /// Only a peer the node has now can be disconnected or refused.
    async fn known_peer(&self, node: &NodeClient, id: &str) -> Result<(), Trouble> {
        if node.peers().await?.iter().any(|peer| peer.id == id) {
            Ok(())
        } else {
            Err(trouble("That peer is no longer connected."))
        }
    }

    pub async fn disconnect_peer(&self, id: &str) -> Result<(), Trouble> {
        self.use_now();
        let node = self.connected()?;
        self.known_peer(&node, id).await?;
        node.disconnect_peer(id).await?;
        Ok(())
    }

    pub async fn ban_peer(&self, id: &str) -> Result<(), Trouble> {
        self.use_now();
        let node = self.connected()?;
        self.known_peer(&node, id).await?;
        node.ban_peer(id).await?;
        Ok(())
    }

    pub async fn lift_ban(&self, target: &str) -> Result<(), Trouble> {
        self.use_now();
        let node = self.connected()?;
        if !node.bans().await?.iter().any(|ban| ban.target == target) {
            return Err(trouble("That refusal is over already."));
        }
        node.lift_ban(target).await?;
        Ok(())
    }

    pub async fn traffic(&self, offset: i64) -> Result<TrafficView, Trouble> {
        let node = self.connected()?;
        let traffic = node.traffic().await?;
        Ok(TrafficView {
            now: traffic.per_second,
            hour: held(&self.line).points(),
            today: since_midnight(&traffic.slices, now(), offset),
            upload_limit: traffic.upload_limit,
        })
    }

    /// Keeps the limit, and gives it to the node now.
    pub async fn set_upload_limit(&self, limit: Option<u64>) -> Result<(), Trouble> {
        self.use_now();
        let limit = limit.filter(|&limit| limit > 0);
        let mut settings = self.settings();
        settings.upload_limit = limit;
        self.save_settings_quietly(settings)?;
        let node = self.connected()?;
        node.set_upload_limit(limit.unwrap_or(0)).await?;
        Ok(())
    }

    /// Takes a point for the last hour's line when one is due. A node that
    /// doesn't know `get_traffic`, an older one of the person's own, gives
    /// none.
    pub(super) async fn note_traffic(&self, node: &NodeClient) {
        if !held(&self.line).due(now()) {
            return;
        }
        if let Ok(traffic) = node.traffic().await {
            held(&self.line).note(now(), traffic.per_second);
        }
    }

    /// The node forgets the limit at a restart: it is given at each
    /// connection.
    pub(super) async fn give_upload_limit(&self, node: &NodeClient) {
        if let Some(limit) = self.settings().upload_limit
            && let Err(error) = node.set_upload_limit(limit).await
        {
            tracing::debug!("the node took no upload limit: {error:?}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::TrafficSlice;

    #[test]
    fn today_begins_at_this_computers_midnight() {
        let slice = |begins, sent| TrafficSlice {
            begins,
            bytes: TrafficBytes {
                wire: Both { received: 1, sent },
                ..TrafficBytes::default()
            },
        };
        // 2026-12-18 00:00 UTC is 1_797_552_000.
        let midnight = 1_797_552_000;
        let slices = [
            slice(midnight - 900, 1),
            slice(midnight, 10),
            slice(midnight + 900, 100),
        ];
        let noon = midnight + 12 * 3600;
        assert_eq!(since_midnight(&slices, noon, 0).wire.sent, 110);
        // Five hours behind UTC: its midnight is 05:00 UTC.
        assert_eq!(since_midnight(&slices, noon, -5 * 3600).wire.sent, 0);
        // An hour ahead: its midnight was 23:00 UTC the day before.
        assert_eq!(since_midnight(&slices, noon, 3600).wire.sent, 111);
        assert_eq!(since_midnight(&slices, noon, 3600).wire.received, 3);
    }

    #[test]
    fn the_line_keeps_an_hour() {
        let mut line = Line::default();
        for step in 0..1000 {
            line.note(
                10_000 + step * SAMPLE_EVERY,
                Both {
                    received: step,
                    sent: 0,
                },
            );
        }
        let points = line.points();
        assert_eq!(points.len(), POINTS);
        assert_eq!(points.last().unwrap().received, 999);
        assert!(!line.due(10_000 + 999 * SAMPLE_EVERY + 9));
        assert!(line.due(10_000 + 1000 * SAMPLE_EVERY));
        // A clock set back leaves only what is before it.
        line.note(10_000, Both::default());
        assert_eq!(line.points().len(), 1);
    }
}
