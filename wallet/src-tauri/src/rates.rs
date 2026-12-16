//! The miner's hashrate over the last hours, for the chart on the Mining
//! screen. It is kept in memory only.

use std::collections::VecDeque;

use serde::Serialize;

/// Six hours, with a point for each minute.
const POINTS: usize = 360;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Rate {
    /// The minute's beginning, in Unix seconds.
    pub time: u64,
    /// The mean of what was measured in it.
    pub hash_rate: u64,
}

#[derive(Default)]
pub struct Rates {
    whole: VecDeque<Rate>,
    /// The minute that is not over: its beginning, the sum and the count.
    open: Option<(u64, u64, u64)>,
}

impl Rates {
    pub fn note(&mut self, now: u64, hash_rate: u64) {
        let minute = now - now % 60;
        if let Some((open, sum, count)) = &mut self.open
            && *open == minute
        {
            *sum = sum.saturating_add(hash_rate);
            *count += 1;
            return;
        }
        if let Some(rate) = self.open_rate() {
            self.whole.push_back(rate);
        }
        self.open = Some((minute, hash_rate, 1));
        // A clock that was set, or a computer that slept, leaves a gap.
        let oldest = minute.saturating_sub(60 * POINTS as u64);
        self.whole
            .retain(|rate| rate.time >= oldest && rate.time < minute);
    }

    fn open_rate(&self) -> Option<Rate> {
        self.open.map(|(time, sum, count)| Rate {
            time,
            hash_rate: sum / count,
        })
    }

    pub fn points(&self) -> Vec<Rate> {
        self.whole.iter().copied().chain(self.open_rate()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_point_is_the_mean_of_its_minute_and_old_ones_go() {
        let mut rates = Rates::default();
        for (now, rate) in [(600, 10), (610, 20), (659, 30), (660, 5)] {
            rates.note(now, rate);
        }
        let point = |time, hash_rate| Rate { time, hash_rate };
        assert_eq!(rates.points(), [point(600, 20), point(660, 5)]);

        for minute in 0..1000 {
            rates.note(6000 + minute * 60, 7);
        }
        let points = rates.points();
        assert_eq!(points.len(), POINTS + 1);
        assert_eq!(points[0].time, 6000 + 639 * 60);
    }
}
