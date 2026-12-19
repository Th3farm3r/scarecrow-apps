//! How long the node still needs to catch up: worked out from how fast the
//! time of its newest block comes towards now, and only after a minute of
//! watching it.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// How long the node is watched before anything is said.
const WATCH: Duration = Duration::from_secs(60);
/// How far back the pace is taken from: long enough to even out the pauses
/// between batches of blocks, short enough to follow a change of pace.
const PACE_OVER: Duration = Duration::from_secs(300);
/// The chain must come forward at least this much faster than the clock.
/// Slower, any number would mostly be noise.
const LEAST_PACE: f64 = 1.5;

/// Times of the newest block, each with when it was seen.
#[derive(Default)]
pub struct Watch {
    seen: VecDeque<(Instant, u64)>,
}

impl Watch {
    /// Forgets what was seen: the node caught up, or stopped.
    pub fn clear(&mut self) {
        self.seen.clear();
    }

    /// Notes the newest block's time, seen at `at`, and returns the seconds
    /// left until it reaches `now`, if they can be told yet.
    pub fn note(&mut self, at: Instant, block_time: u64, now: u64) -> Option<u64> {
        // A chain that went back, a reorganisation or another node, starts
        // the watch anew.
        if self.seen.back().is_some_and(|&(_, time)| block_time < time) {
            self.seen.clear();
        }
        self.seen.push_back((at, block_time));
        while self.seen.len() > 2
            && self
                .seen
                .get(1)
                .is_some_and(|&(then, _)| at.duration_since(then) >= PACE_OVER)
        {
            self.seen.pop_front();
        }
        let &(first, first_time) = self.seen.front()?;
        let watched = at.duration_since(first);
        if watched < WATCH {
            return None;
        }
        let pace = (block_time - first_time) as f64 / watched.as_secs_f64();
        if pace < LEAST_PACE {
            return None;
        }
        let behind = now.saturating_sub(block_time) as f64;
        Some((behind / (pace - 1.0)).round() as u64)
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::Watch;

    #[test]
    fn nothing_is_said_in_the_first_minute() {
        let mut watch = Watch::default();
        let start = Instant::now();
        // Ten days behind, coming forward 100 seconds of chain a second.
        let behind = 10 * 86_400;
        let now = 1_000_000_000;
        for second in 0..60 {
            let at = start + Duration::from_secs(second);
            let time = now - behind + 100 * second;
            assert_eq!(watch.note(at, time, now + second), None);
        }
        let left = watch
            .note(
                start + Duration::from_secs(60),
                now - behind + 6_000,
                now + 60,
            )
            .unwrap();
        // 858,000 seconds behind, closed at 99 a second.
        assert_eq!(left, 8_667);
    }

    #[test]
    fn a_slow_pace_tells_nothing_and_a_chain_going_back_starts_anew() {
        let mut watch = Watch::default();
        let start = Instant::now();
        let now = 1_000_000_000;
        for second in 0..=120 {
            let at = start + Duration::from_secs(second);
            assert_eq!(watch.note(at, now - 3_600 + second, now + second), None);
        }
        // Fast now, but from a lower block: a minute again before a word.
        let back = start + Duration::from_secs(121);
        assert_eq!(watch.note(back, now - 7_200, now + 121), None);
        let later = back + Duration::from_secs(60);
        assert_eq!(watch.note(later, now - 7_200 + 600, now + 181), Some(753));
    }

    #[test]
    fn the_pace_is_taken_from_the_last_minutes() {
        let mut watch = Watch::default();
        let start = Instant::now();
        let now = 1_000_000_000;
        let mut time = now - 86_400;
        // Slow for ten minutes, then fast for five.
        for second in 0..600 {
            time += 2;
            watch.note(start + Duration::from_secs(second), time, now + second);
        }
        let mut left = None;
        for second in 600..=900 {
            time += 20;
            left = watch.note(start + Duration::from_secs(second), time, now + second);
        }
        let behind = (now + 900 - time) as f64;
        let left = left.unwrap() as f64;
        assert!(
            (left - behind / 19.0).abs() < behind / 19.0 * 0.05,
            "{left}"
        );
    }
}
