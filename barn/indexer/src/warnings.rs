//! Hashrate warnings: one miner with a large part of the payout window's
//! work, and sudden surges of hashrate.
//!
//! [`Field`] measures after every share of the best share chain, and
//! [`judge`] raises and clears the warnings from what was measured. Both
//! depend on the shares alone and never read a clock, so a database that is
//! rebuilt has the same warnings.
//!
//! The time of a share is the latest timestamp on the chain up to it. A
//! timestamp may be a little earlier than the one before, and this time never
//! runs backwards.
//!
//! Parts and surges are in millionths, rounded up. A rounded value is above a
//! whole percentage exactly when the true one is.

use std::collections::{BTreeMap, VecDeque};

use sc_primitives::constants::{PAYOUT_WINDOW_SHARES, UNCLE_WEIGHT_PERCENT};
use serde::{Deserialize, Serialize};

const MILLION: u128 = 1_000_000;
const HOUR: u64 = 60 * 60;
const DAY: u64 = 24 * HOUR;

/// The thresholds in `warnings.json`, which is the one place they are in.
const DEFAULT_THRESHOLDS: &str = include_str!("../warnings.json");

/// When warnings are raised and cleared.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Thresholds {
    /// One miner's part of the payout window's work.
    pub part_percent: PartLevels,
    /// The last hour's hashrate, as a percentage of the average over the 24
    /// hours before it.
    pub surge_percent: SurgeLevels,
    /// How long a condition must be false before its level clears.
    pub clear_after_minutes: u32,
    /// A reorganization that undoes more blocks than this is recorded.
    pub deep_reorganization_blocks: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartLevels {
    pub notice: u32,
    pub warning: u32,
    pub alert: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SurgeLevels {
    pub notice: u32,
    pub warning: u32,
}

impl Default for Thresholds {
    fn default() -> Thresholds {
        Thresholds::parse(DEFAULT_THRESHOLDS).expect("a test reads this file")
    }
}

impl Thresholds {
    /// Reads thresholds in the form of `warnings.json`.
    pub fn parse(text: &str) -> Result<Thresholds, String> {
        let read: Thresholds = serde_json::from_str(text).map_err(|error| error.to_string())?;
        let (part, surge) = (&read.part_percent, &read.surge_percent);
        if part.notice >= part.warning || part.warning >= part.alert {
            return Err("part_percent must rise from notice to warning to alert".into());
        }
        if surge.notice >= surge.warning {
            return Err("surge_percent must rise from notice to warning".into());
        }
        Ok(read)
    }

    /// What raises each level, one rule for each.
    pub fn rules(&self) -> [Rule; 5] {
        let rule = |cause, level, percent| Rule {
            cause,
            level,
            above: i64::from(percent) * 10_000,
        };
        [
            rule(Cause::Part, "notice", self.part_percent.notice),
            rule(Cause::Part, "warning", self.part_percent.warning),
            rule(Cause::Part, "alert", self.part_percent.alert),
            rule(Cause::Surge, "notice", self.surge_percent.notice),
            rule(Cause::Surge, "warning", self.surge_percent.warning),
        ]
    }

    /// How long a condition must be false, in seconds.
    pub fn clear_after(&self) -> u64 {
        u64::from(self.clear_after_minutes) * 60
    }
}

/// What a warning is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cause {
    /// The largest miner's part of the payout window.
    Part,
    /// The last hour's hashrate against the day before.
    Surge,
}

impl Cause {
    /// Its name in the database, which is also the column it is measured in.
    pub fn name(self) -> &'static str {
        match self {
            Cause::Part => "part",
            Cause::Surge => "surge",
        }
    }
}

/// A level is raised when its cause measures above this many millionths.
#[derive(Clone, Copy, Debug)]
pub struct Rule {
    pub cause: Cause,
    pub level: &'static str,
    pub above: i64,
}

/// What was measured after one share of the best share chain.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Measure {
    pub chain_height: u64,
    pub time: u64,
    /// The miner with the most work in the payout window that ends with this
    /// share, and their part. Nothing until a window is full.
    pub miner: Option<String>,
    pub part: Option<i64>,
    /// The last hour's hashrate in millionths of the average over the 24
    /// hours before it. Nothing until the chain has 25 hours of shares, or
    /// if those 24 hours have none.
    pub surge: Option<i64>,
}

impl Measure {
    fn of(&self, cause: Cause) -> Option<i64> {
        match cause {
            Cause::Part => self.part,
            Cause::Surge => self.surge,
        }
    }
}

/// A share or uncle as [`Field`] needs it.
pub struct Work {
    pub miner: String,
    pub difficulty: u128,
    /// For an uncle: whether its parent is on the best share chain, 1 to 3
    /// below the share that includes it. That share's miner is paid for such
    /// an uncle only. For every other one that part is burned (node Q177).
    pub is_beside: bool,
}

/// The work of one share of the best share chain and its uncles.
struct Entry {
    time: u64,
    work: u128,
    /// What is burned is in `work` and in none of these.
    weights: Vec<(String, u128)>,
}

/// The recent end of the best share chain: the payout window, the last hour
/// and the 24 hours before it.
pub struct Field {
    /// Entries by share height, from `first` on.
    entries: VecDeque<Entry>,
    first: u64,
    /// When the share after the genesis share was found.
    began: Option<u64>,
    /// Where the payout window, the last hour and the day before it begin.
    window_from: u64,
    hour_from: u64,
    day_from: u64,
    /// Each miner's weight in the payout window, as the node divides a block's
    /// reward, and the sum with what is burned.
    weights: BTreeMap<String, u128>,
    weight: u128,
    hour_work: u128,
    day_work: u128,
}

impl Field {
    /// A field whose first share will be the one at `first`.
    pub fn starting_at(first: u64, began: Option<u64>) -> Field {
        Field {
            entries: VecDeque::new(),
            first,
            began,
            window_from: first,
            hour_from: first,
            day_from: first,
            weights: BTreeMap::new(),
            weight: 0,
            hour_work: 0,
            day_work: 0,
        }
    }

    /// The oldest time that a measurement at `time` looks at.
    pub fn looks_back_to(time: u64) -> u64 {
        time.saturating_sub(HOUR + DAY)
    }

    /// Adds the next share with its uncles, and measures. Nothing if a sum
    /// passes 128 bits.
    pub fn add(&mut self, timestamp: u64, share: Work, uncles: Vec<Work>) -> Option<Measure> {
        let chain_height = self.first + self.entries.len() as u64;
        let time = self
            .entries
            .back()
            .map_or(timestamp, |last| last.time.max(timestamp));
        if chain_height == 1 {
            self.began = Some(time);
        }
        self.enter(time, share, uncles)?;
        self.leave_window(chain_height);
        self.move_hour_to(time)?;
        self.leave_day(time);
        self.forget();

        let largest = if chain_height >= PAYOUT_WINDOW_SHARES {
            self.largest()?
        } else {
            None
        };
        let (miner, part) = largest.unzip();
        Some(Measure {
            chain_height,
            time,
            miner,
            part,
            surge: self.surge(time)?,
        })
    }

    fn enter(&mut self, time: u64, share: Work, uncles: Vec<Work>) -> Option<()> {
        let mut entry = Entry {
            time,
            work: 0,
            weights: Vec::new(),
        };
        // The genesis share has no proof of work.
        if self.first + self.entries.len() as u64 > 0 {
            entry.work = share.difficulty;
            let mut own = share.difficulty;
            for uncle in uncles {
                // An uncle's miner gets 80% of its weight, rounded down, and
                // the miner who included it the rest, if anybody does.
                let part = uncle.difficulty.checked_mul(UNCLE_WEIGHT_PERCENT)? / 100;
                if uncle.is_beside {
                    own = own.checked_add(uncle.difficulty - part)?;
                }
                entry.work = entry.work.checked_add(uncle.difficulty)?;
                entry.weights.push((uncle.miner, part));
            }
            entry.weights.push((share.miner, own));
        }
        for (miner, weight) in &entry.weights {
            let sum = self.weights.entry(miner.clone()).or_default();
            *sum = sum.checked_add(*weight)?;
        }
        self.weight = self.weight.checked_add(entry.work)?;
        self.hour_work = self.hour_work.checked_add(entry.work)?;
        self.entries.push_back(entry);
        Some(())
    }

    fn entry(&self, height: u64) -> &Entry {
        &self.entries[usize::try_from(height - self.first).expect("a place in memory")]
    }

    /// Takes the shares out that the payout window has moved past.
    fn leave_window(&mut self, last: u64) {
        while self.window_from + PAYOUT_WINDOW_SHARES <= last {
            let height = self.window_from;
            let place = usize::try_from(height - self.first).expect("a place in memory");
            let entry = &self.entries[place];
            for (miner, weight) in &entry.weights {
                if let Some(sum) = self.weights.get_mut(miner) {
                    *sum -= weight;
                    if *sum == 0 {
                        self.weights.remove(miner);
                    }
                }
            }
            self.weight -= entry.work;
            self.window_from += 1;
        }
    }

    /// The last hour is what was found less than an hour before `time`. What
    /// is older goes over to the day before it.
    fn move_hour_to(&mut self, time: u64) -> Option<()> {
        while self.entry(self.hour_from).time + HOUR <= time {
            let work = self.entry(self.hour_from).work;
            self.hour_work -= work;
            self.day_work = self.day_work.checked_add(work)?;
            self.hour_from += 1;
        }
        Some(())
    }

    fn leave_day(&mut self, time: u64) {
        while self.entry(self.day_from).time + HOUR + DAY <= time {
            self.day_work -= self.entry(self.day_from).work;
            self.day_from += 1;
        }
    }

    /// Lets go of the entries nothing looks at any more.
    fn forget(&mut self) {
        while self.first < self.window_from.min(self.day_from) {
            self.entries.pop_front();
            self.first += 1;
        }
    }

    /// The miner with the most weight, and their part. Of two with the same,
    /// the one whose address comes first.
    fn largest(&self) -> Option<Option<(String, i64)>> {
        let mut largest: Option<(&String, u128)> = None;
        for (miner, weight) in &self.weights {
            if largest.is_none_or(|(_, most)| *weight > most) {
                largest = Some((miner, *weight));
            }
        }
        let Some((miner, weight)) = largest else {
            return Some(None);
        };
        Some(Some((miner.clone(), millionths(weight, self.weight)?)))
    }

    fn surge(&self, time: u64) -> Option<Option<i64>> {
        let enough = self.began.is_some_and(|began| began + HOUR + DAY <= time);
        if !enough || self.day_work == 0 {
            return Some(None);
        }
        // An hour's work against a 24th of a day's.
        Some(Some(millionths(
            self.hour_work.checked_mul(24)?,
            self.day_work,
        )?))
    }
}

/// `part` in millionths of `whole`, rounded up.
fn millionths(part: u128, whole: u128) -> Option<i64> {
    let value = part.checked_mul(MILLION)?.div_ceil(whole);
    Some(i64::try_from(value).unwrap_or(i64::MAX))
}

/// A warning that was raised and has not cleared, or just did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Warning {
    pub started_height: u64,
    pub started_at: u64,
    /// The share and time at which it cleared.
    pub ended: Option<(u64, u64)>,
    /// The highest value so far, where it was first reached, and whose it
    /// was if this is about one miner's part.
    pub peak: i64,
    pub peak_height: u64,
    pub miner: Option<String>,
    /// Since when the condition is false, if it is.
    pub false_since: Option<u64>,
}

/// Applies one rule to the next measurement. `open` is the rule's warning
/// that has not cleared. If it clears now, it is returned.
pub fn judge(
    rule: &Rule,
    clear_after: u64,
    open: &mut Option<Warning>,
    measure: &Measure,
) -> Option<Warning> {
    let value = measure.of(rule.cause).filter(|value| *value > rule.above);
    let miner = || match rule.cause {
        Cause::Part => measure.miner.clone(),
        Cause::Surge => None,
    };
    match (open.as_mut(), value) {
        (None, None) => None,
        (None, Some(value)) => {
            *open = Some(Warning {
                started_height: measure.chain_height,
                started_at: measure.time,
                ended: None,
                peak: value,
                peak_height: measure.chain_height,
                miner: miner(),
                false_since: None,
            });
            None
        }
        (Some(warning), Some(value)) => {
            warning.false_since = None;
            if value > warning.peak {
                warning.peak = value;
                warning.peak_height = measure.chain_height;
                warning.miner = miner();
            }
            None
        }
        (Some(warning), None) => {
            let since = *warning.false_since.get_or_insert(measure.time);
            if measure.time - since < clear_after {
                return None;
            }
            warning.ended = Some((measure.chain_height, measure.time));
            open.take()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(miner: &str, difficulty: u128) -> Work {
        Work {
            miner: miner.into(),
            difficulty,
            is_beside: true,
        }
    }

    /// A field with its genesis share, at time 0.
    fn field() -> Field {
        let mut field = Field::starting_at(0, None);
        field.add(0, work("treasury", 1), Vec::new()).unwrap();
        field
    }

    #[test]
    fn the_thresholds_are_those_of_the_specification() {
        let thresholds = Thresholds::default();
        let above = thresholds.rules().map(|rule| (rule.level, rule.above));
        assert_eq!(
            above,
            [
                ("notice", 250_000),
                ("warning", 400_000),
                ("alert", 500_000),
                ("notice", 3_000_000),
                ("warning", 5_000_000),
            ]
        );
        assert_eq!(thresholds.clear_after(), 1_800);
        assert_eq!(thresholds.deep_reorganization_blocks, 3);
    }

    #[test]
    fn wrong_thresholds_are_refused() {
        for (from, to) in [
            ("25", "40"),
            ("50", "30"),
            ("300", "500"),
            ("30,", "-1,"),
            ("clear_after_minutes", "clear_after"),
        ] {
            let wrong = DEFAULT_THRESHOLDS.replacen(from, to, 1);
            assert!(Thresholds::parse(&wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn the_first_full_window_is_the_first_measured() {
        let mut field = field();
        for height in 1..=PAYOUT_WINDOW_SHARES + 1 {
            // One share of b's, and it is the first to leave the window.
            let miner = if height == 1 { "b" } else { "a" };
            let measure = field.add(height, work(miner, 10), Vec::new()).unwrap();
            let expected = match height.cmp(&PAYOUT_WINDOW_SHARES) {
                std::cmp::Ordering::Less => None,
                // 2,159 of 2,160, rounded up.
                std::cmp::Ordering::Equal => Some(999_538),
                std::cmp::Ordering::Greater => Some(1_000_000),
            };
            assert_eq!(measure.part, expected, "{height}");
            assert_eq!(measure.miner.is_some(), expected.is_some());
        }
    }

    #[test]
    fn exactly_a_quarter_is_not_more_than_a_quarter() {
        assert_eq!(millionths(25, 100), Some(250_000));
        assert_eq!(
            millionths(250_000_000_001, 1_000_000_000_000),
            Some(250_001)
        );
        assert_eq!(millionths(u128::MAX, 1), None);
        assert_eq!(millionths(u128::from(u64::MAX), 1), Some(i64::MAX));
    }

    /// Shares of 10 every 10 seconds, then five times as many.
    #[test]
    fn a_surge_compares_the_last_hour_with_the_day_before() {
        let mut field = field();
        let mut time = 1_000_000;
        let began = time;
        loop {
            let measure = field.add(time, work("a", 10), Vec::new()).unwrap();
            if time < began + 25 * HOUR {
                assert_eq!(measure.surge, None);
            } else {
                assert_eq!(measure.surge, Some(1_000_000));
                break;
            }
            time += 10;
        }
        let steady = time;
        while time < steady + HOUR {
            time += 2;
            let surge = field.add(time, work("a", 10), Vec::new()).unwrap().surge;
            // The new rate fills the hour, second by second.
            let seconds = i64::try_from(time - steady).unwrap();
            let expected = 1_000_000 + 4_000_000 * seconds / 3_600;
            assert!(
                (surge.unwrap() - expected).abs() < 15_000,
                "{time} {surge:?}"
            );
        }
    }

    #[test]
    fn after_a_day_without_shares_there_is_no_average() {
        let mut field = field();
        field.add(10, work("a", 10), Vec::new()).unwrap();
        let after = |field: &mut Field, time| field.add(time, work("a", 10), Vec::new());
        assert_eq!(after(&mut field, 30 * HOUR).unwrap().surge, None);
        // Half an hour later the average still has nothing in it.
        let later = 30 * HOUR + HOUR / 2;
        assert_eq!(after(&mut field, later).unwrap().surge, None);
    }

    #[test]
    fn time_never_runs_backwards() {
        let mut field = field();
        assert_eq!(field.add(100, work("a", 1), Vec::new()).unwrap().time, 100);
        assert_eq!(field.add(90, work("a", 1), Vec::new()).unwrap().time, 100);
    }

    fn measure(chain_height: u64, time: u64, part: i64) -> Measure {
        Measure {
            chain_height,
            time,
            miner: Some(format!("miner {part}")),
            part: Some(part),
            surge: None,
        }
    }

    #[test]
    fn a_level_clears_after_30_minutes_without_a_break() {
        let rule = Thresholds::default().rules()[0];
        let mut open = None;
        let mut next = |height, time, part| {
            let cleared = judge(&rule, 1_800, &mut open, &measure(height, time, part));
            (open.is_some(), cleared)
        };
        assert_eq!(next(1, 0, 250_000), (false, None));
        assert_eq!(next(2, 10, 250_001), (true, None));
        assert_eq!(next(3, 20, 300_000), (true, None));
        assert_eq!(next(4, 30, 299_999), (true, None));
        // False from 100 on, but true again at 1,890.
        assert_eq!(next(5, 100, 1), (true, None));
        assert_eq!(next(6, 1_890, 260_000), (true, None));
        assert_eq!(next(7, 2_000, 1), (true, None));
        assert_eq!(next(8, 3_799, 1), (true, None));
        let (stands, cleared) = next(9, 3_800, 1);
        assert!(!stands);
        assert_eq!(
            cleared.unwrap(),
            Warning {
                started_height: 2,
                started_at: 10,
                ended: Some((9, 3_800)),
                peak: 300_000,
                peak_height: 3,
                miner: Some("miner 300000".into()),
                false_since: Some(2_000),
            }
        );
        // It can be raised again.
        assert_eq!(next(10, 3_801, 400_000), (true, None));
    }
}
