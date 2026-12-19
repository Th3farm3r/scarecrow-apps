//! The search for the fastest number of threads: the miner runs a while with
//! each of a few, and its hashrate is measured. Nothing is changed by it: the
//! engine mines with the number tried only while the search runs.

use std::sync::Weak;
use std::time::{Duration, Instant};

use super::{Engine, held};
use crate::status::Pause;

/// How often the search looks at the miner.
const LOOK: Duration = Duration::from_secs(2);
/// How long a miner may take to build its dataset and begin to hash.
const BEGIN: Duration = Duration::from_secs(300);
/// How long it hashes before it is measured, so that the rate has settled.
const SETTLE: Duration = Duration::from_secs(10);
/// How many readings of the rate are averaged, one each `LOOK`.
const READINGS: usize = 6;

/// The numbers of threads to try: a quarter, half, three quarters and all of
/// the cores, each once.
pub fn tries(cores: u64) -> Vec<u64> {
    let cores = cores.max(1);
    let mut tries: Vec<u64> = [
        cores.div_ceil(4),
        cores.div_ceil(2),
        (cores * 3).div_ceil(4),
        cores,
    ]
    .into_iter()
    .collect();
    tries.dedup();
    tries
}

/// Tries each number in turn, and puts each rate into the status. Ends early,
/// with the reason, if mining can't run or the wallet ends.
pub async fn run(engine: &Weak<Engine>, tries: &[u64]) -> Result<(), String> {
    for &threads in tries {
        let engine_now = engine.upgrade().ok_or("The wallet ended.")?;
        *held(&engine_now.trying) = Some(threads);
        engine_now.look_now.notify_one();
        drop(engine_now);
        let began = Instant::now();
        // Until the node mines with this many threads, and hashes.
        loop {
            tokio::time::sleep(LOOK).await;
            let engine = engine.upgrade().ok_or("The wallet ended.")?;
            let mining = engine.status.borrow().mining.clone();
            if mining.begins_at.is_some() {
                return Err("Nothing can be measured before the network starts.".into());
            }
            if let Some(pause) = mining.pause {
                return Err(why_not(pause).into());
            }
            if let Some(error) = mining.error {
                return Err(format!("The miner stopped: {error}"));
            }
            if mining.running && mining.threads == threads && mining.hash_rate > 0 {
                break;
            }
            if began.elapsed() > BEGIN {
                return Err("The miner did not begin to hash within 5 minutes.".into());
            }
        }
        tokio::time::sleep(SETTLE).await;
        let mut sum = 0;
        for _ in 0..READINGS {
            tokio::time::sleep(LOOK).await;
            let engine = engine.upgrade().ok_or("The wallet ended.")?;
            sum += engine.status.borrow().mining.hash_rate;
        }
        let engine = engine.upgrade().ok_or("The wallet ended.")?;
        engine.change(|status| {
            if let Some(trial) = &mut status.mining.trial {
                trial.rates.push(sum / READINGS as u64);
            }
        });
    }
    Ok(())
}

/// Why nothing can be measured now, in plain words.
fn why_not(pause: Pause) -> &'static str {
    match pause {
        Pause::NoWallet => "Nothing can be measured without a wallet to pay to.",
        Pause::NodeNotReady => "Nothing can be measured until the node runs.",
        Pause::NoPeers => "Nothing can be measured without a connection to the network.",
        Pause::Syncing => "Nothing can be measured while the node catches up.",
        Pause::OnBattery => "Nothing can be measured on battery while Pause on battery is on.",
        Pause::NotEnoughMemory => "This computer does not have the free memory that mining needs.",
        Pause::NotAway => "Nothing can be measured while mining waits for you to be away.",
    }
}

#[cfg(test)]
mod tests {
    use super::tries;

    #[test]
    fn a_few_numbers_of_threads_are_tried_once_each() {
        assert_eq!(tries(8), vec![2, 4, 6, 8]);
        assert_eq!(tries(4), vec![1, 2, 3, 4]);
        assert_eq!(tries(2), vec![1, 2]);
        assert_eq!(tries(1), vec![1]);
        assert_eq!(tries(0), vec![1]);
        assert_eq!(tries(6), vec![2, 3, 5, 6]);
    }
}
