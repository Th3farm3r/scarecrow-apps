//! The warnings after many short reorganizations are those of the shares
//! that are left. The shares are made up, and no node is asked.

mod common;

use barn_indexer::database::Database;
use barn_indexer::node::{Candidate, Share};
use barn_indexer::warnings::Thresholds;
use common::{Dice, Folder, assert_same_warnings, read};

/// Thresholds that random shares pass often, up and down.
const THRESHOLDS: &str = r#"{
    "part_percent": {"notice": 33, "warning": 34, "alert": 35},
    "surge_percent": {"notice": 110, "warning": 140},
    "clear_after_minutes": 30,
    "deep_reorganization_blocks": 3
}"#;

fn share(height: u64, time: u64, dice: &mut Dice) -> Share {
    let zeros = "0".repeat(64);
    Share {
        id: format!("{height:032x}{:032x}", dice.roll(usize::MAX >> 33)),
        share_height: height,
        prev_share: zeros.clone(),
        uncles: Vec::new(),
        miner: format!("miner {}", dice.roll(3)),
        share_difficulty: (1 + dice.roll(1_000)).to_string(),
        timestamp: time,
        block_commitment: zeros.clone(),
        nonce: "0".into(),
        candidate: Candidate {
            height: 1,
            prev_block: zeros.clone(),
            tx_root: zeros.clone(),
            state_root: zeros,
            block_difficulty: "1".into(),
        },
    }
}

#[test]
fn warnings_go_back_with_the_shares() {
    let folder = Folder::new("rewinding");
    let path = folder.file("barn.db");
    let thresholds = || Thresholds::parse(THRESHOLDS).unwrap();
    let mut database = Database::open(&path, thresholds()).unwrap();
    let mut dice = Dice::new(3);
    let mut chain = vec![share(0, 0, &mut dice)];
    // Minutes pass between two shares, so that a few of them clear a level.
    let add = |chain: &mut Vec<Share>, dice: &mut Dice| {
        let last = chain.last().unwrap();
        let time = last.timestamp + 60 * u64::try_from(dice.roll(12)).unwrap();
        // Some clocks are late.
        let late = 30 * u64::try_from(dice.roll(3)).unwrap();
        chain.push(share(
            last.share_height + 1,
            time.saturating_sub(late),
            dice,
        ));
    };
    while chain.len() < 2_300 {
        add(&mut chain, &mut dice);
    }
    let writer = database.write().unwrap();
    for share in &chain {
        writer.add_share(share, &[]).unwrap();
    }
    writer.commit().unwrap();

    for round in 1..=3_000 {
        let undone = dice.roll(6);
        chain.truncate(chain.len() - undone);
        let kept = chain.len();
        for _ in 0..=undone {
            add(&mut chain, &mut dice);
        }
        let writer = database.write().unwrap();
        writer
            .remove_shares_above(chain[kept - 1].share_height)
            .unwrap();
        for share in &chain[kept..] {
            writer.add_share(share, &[]).unwrap();
        }
        writer.commit().unwrap();

        if round % 100 == 0 {
            let anew = folder.file(&format!("anew-{round}.db"));
            let mut other = Database::open(&anew, thresholds()).unwrap();
            let writer = other.write().unwrap();
            for share in &chain {
                writer.add_share(share, &[]).unwrap();
            }
            writer.commit().unwrap();
            assert_same_warnings(&path, &anew);
        }
    }
    for rule in thresholds().rules() {
        let raised: i64 = read(&path)
            .query_row(
                "SELECT COUNT(*) FROM warnings WHERE cause = ?1 AND level = ?2",
                [rule.cause.name(), rule.level],
                |row| row.get(0),
            )
            .unwrap();
        assert!(raised > 0, "{} {}: {raised}", rule.cause.name(), rule.level);
    }
}
