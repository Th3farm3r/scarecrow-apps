//! What the desktop is told: the wallet compares what it sees with what it
//! saw before. The first look only sets where it starts, so nothing old is
//! told at a start or after catching up. The words are the wallet's own
//! sentences and numbers, since some desktops read markup in them.

/// Something worth telling while the window may be closed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum News {
    /// Straw came in, in wisps.
    Arrived(u64),
    /// This computer found a block, at this height.
    FoundBlock(u64),
    /// A day's batch of payouts can be spent now, in wisps.
    Unlocked(u64),
    /// The miner ended by itself.
    MiningStopped,
    /// One miner has more than half of the payout window's work: this
    /// wallet, or somebody else.
    Majority { own: bool },
}

/// Which news the person wants. The defaults are the prototype's.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Tell {
    pub straw_arrives: bool,
    pub block_found: bool,
    pub batch_unlocks: bool,
    pub mining_stops: bool,
    pub majority: bool,
}

impl Default for Tell {
    fn default() -> Tell {
        Tell {
            straw_arrives: true,
            block_found: true,
            batch_unlocks: false,
            mining_stops: true,
            majority: true,
        }
    }
}

impl News {
    /// Whether the person asked to be told this.
    pub fn wanted(&self, tell: &Tell) -> bool {
        match self {
            News::Arrived(_) => tell.straw_arrives,
            News::FoundBlock(_) => tell.block_found,
            News::Unlocked(_) => tell.batch_unlocks,
            News::MiningStopped => tell.mining_stops,
            News::Majority { .. } => tell.majority,
        }
    }

    /// The title and the text. With amounts hidden, no amount is in them.
    pub fn words(&self, hidden: bool) -> (String, String) {
        let (title, text) = match self {
            News::Arrived(_) if hidden => ("Straw arrived", "Straw came to this wallet.".into()),
            News::Arrived(wisps) => (
                "Straw arrived",
                format!("{} straw came to this wallet.", amount(*wisps)),
            ),
            News::FoundBlock(height) => (
                "A block found",
                format!("This computer found block {}.", thousands(*height)),
            ),
            News::Unlocked(_) if hidden => (
                "A day's batch unlocked",
                "A day's mining payouts can be spent now.".into(),
            ),
            News::Unlocked(wisps) => (
                "A day's batch unlocked",
                format!(
                    "{} straw of mining payouts can be spent now.",
                    amount(*wisps)
                ),
            ),
            News::MiningStopped => (
                "Mining stopped",
                "The miner stopped by itself. The Mining screen says why.".into(),
            ),
            News::Majority { own: true } => (
                "More than half of the mining",
                "This wallet has more than half of the payout window's work. \
                 The Barn calls this an alert."
                    .into(),
            ),
            News::Majority { own: false } => (
                "More than half of the mining",
                "One miner has more than half of the payout window's work. \
                 The Barn calls this an alert."
                    .into(),
            ),
        };
        (title.to_string(), text)
    }
}

/// Straw from wisps, without the places that are zero: `12.5`.
fn amount(wisps: u64) -> String {
    let whole = thousands(wisps / 100_000_000);
    let places = format!("{:08}", wisps % 100_000_000);
    let places = places.trim_end_matches('0');
    if places.is_empty() {
        whole
    } else {
        format!("{whole}.{places}")
    }
}

/// `12,345`.
fn thousands(number: u64) -> String {
    let digits = number.to_string();
    let mut out = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

/// How long a miner must stay at or below half before it can be told again,
/// as the Barn clears its alert.
const MAJORITY_CLEARS_AFTER: u64 = 30 * 60;

/// What was seen last, each part on its own, since they are read in
/// different places.
#[derive(Default)]
pub struct Watch {
    received: Option<u64>,
    found: Option<u64>,
    /// The batches still locked, by the height that unlocks them.
    locked: Option<Vec<(u64, u64)>>,
    /// Whether the alert was told, and since when it has been false.
    majority: bool,
    below_since: Option<u64>,
}

impl Watch {
    /// The sum of all straw received so far, or none while the wallet has
    /// not read the chain to its end.
    pub fn received(&mut self, total: Option<u64>) -> Option<News> {
        let before = std::mem::replace(&mut self.received, total);
        match (before, total) {
            (Some(before), Some(now)) if now > before => Some(News::Arrived(now - before)),
            _ => None,
        }
    }

    /// The blocks this computer's miner found since it started, and the
    /// node's height. A new miner counts from zero again.
    pub fn found(&mut self, found: Option<u64>, height: u64) -> Option<News> {
        let before = std::mem::replace(&mut self.found, found);
        match (before, found) {
            (Some(before), Some(now)) if now > before => Some(News::FoundBlock(height)),
            _ => None,
        }
    }

    /// The batches still locked, as (unlocks at height, wisps), and the
    /// height the wallet has read to. Each batch that the height reached is
    /// told once; none while the wallet has not read the chain to its end.
    pub fn locked(&mut self, locked: Option<Vec<(u64, u64)>>, height: u64) -> Vec<News> {
        let before = std::mem::replace(&mut self.locked, locked.clone());
        let (Some(before), Some(now)) = (before, locked) else {
            return Vec::new();
        };
        before
            .into_iter()
            .filter(|(at, _)| *at <= height && !now.iter().any(|(still, _)| still == at))
            .map(|(_, wisps)| News::Unlocked(wisps))
            .collect()
    }

    /// Whether one miner has more than half of the window's work, and if so
    /// whether it is this wallet, at `time`.
    pub fn majority(&mut self, over_half: Option<bool>, time: u64) -> Option<News> {
        match over_half {
            Some(own) => {
                self.below_since = None;
                (!std::mem::replace(&mut self.majority, true)).then_some(News::Majority { own })
            }
            None => {
                let since = *self.below_since.get_or_insert(time);
                if time.saturating_sub(since) >= MAJORITY_CLEARS_AFTER {
                    self.majority = false;
                }
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{News, Tell, Watch};

    const STRAW: u64 = 100_000_000;

    #[test]
    fn the_first_look_tells_nothing_and_each_new_thing_is_told_once() {
        let mut watch = Watch::default();
        assert_eq!(watch.received(Some(5 * STRAW)), None);
        assert_eq!(watch.received(Some(5 * STRAW)), None);
        assert_eq!(
            watch.received(Some(17 * STRAW / 2)),
            Some(News::Arrived(7 * STRAW / 2))
        );
        // While the wallet catches up, nothing; after it, a new start.
        assert_eq!(watch.received(None), None);
        assert_eq!(watch.received(Some(20 * STRAW)), None);

        assert_eq!(watch.found(Some(0), 10), None);
        assert_eq!(watch.found(Some(1), 11), Some(News::FoundBlock(11)));
        // A new miner counts from zero.
        assert_eq!(watch.found(Some(0), 12), None);
        assert_eq!(watch.found(None, 12), None);
        assert_eq!(watch.found(Some(3), 13), None);
    }

    #[test]
    fn a_batch_is_told_when_the_chain_reaches_it() {
        let mut watch = Watch::default();
        let batches = vec![(100, 3 * STRAW), (200, 4 * STRAW)];
        assert!(watch.locked(Some(batches.clone()), 90).is_empty());
        assert!(watch.locked(Some(batches), 99).is_empty());
        assert_eq!(
            watch.locked(Some(vec![(200, 4 * STRAW), (300, STRAW)]), 100),
            vec![News::Unlocked(3 * STRAW)]
        );
        assert!(
            watch
                .locked(Some(vec![(200, 4 * STRAW), (300, STRAW)]), 101)
                .is_empty()
        );
    }

    #[test]
    fn the_alert_is_told_once_and_again_only_after_half_an_hour_below() {
        let mut watch = Watch::default();
        assert_eq!(
            watch.majority(Some(false), 0),
            Some(News::Majority { own: false })
        );
        assert_eq!(watch.majority(Some(false), 60), None);
        assert_eq!(watch.majority(None, 120), None);
        assert_eq!(watch.majority(Some(false), 600), None);
        assert_eq!(watch.majority(None, 700), None);
        assert_eq!(watch.majority(None, 700 + 1800), None);
        assert_eq!(
            watch.majority(Some(true), 2600),
            Some(News::Majority { own: true })
        );
    }

    #[test]
    fn hidden_amounts_stay_hidden_and_the_switches_choose() {
        let (_, text) = News::Arrived(1_234 * STRAW + STRAW / 2).words(false);
        assert_eq!(text, "1,234.5 straw came to this wallet.");
        for news in [News::Arrived(STRAW), News::Unlocked(25 * STRAW)] {
            let (title, text) = news.words(true);
            assert!(
                !format!("{title}{text}").chars().any(|c| c.is_ascii_digit()),
                "{text}"
            );
        }
        assert_eq!(
            News::FoundBlock(12_345).words(true).1,
            "This computer found block 12,345."
        );
        let tell = Tell::default();
        assert!(News::Arrived(1).wanted(&tell));
        assert!(!News::Unlocked(1).wanted(&tell));
    }
}
