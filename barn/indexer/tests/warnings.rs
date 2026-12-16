//! The hashrate warnings, on a local network where one miner's part and the
//! hashrate are pushed past every threshold and back.

mod common;

use std::collections::BTreeMap;
use std::path::Path;

use barn_indexer::database::Database;
use barn_indexer::warnings::Thresholds;
use common::{Folder, HASH_RATE, Indexer, Net, Person, assert_same_contents, read, steady_chain};

/// One share as the expected warnings are worked out from it.
struct Found {
    time: u64,
    /// The share's difficulty and those of its uncles, with their miners.
    work: Vec<(String, u128)>,
    includer: String,
}

/// Reads the shares, which other tests compare with the node's.
fn shares(path: &Path) -> Vec<Found> {
    let database = read(path);
    let mut query = database
        .prepare(
            "SELECT chain_height, uncle_index IS NULL, timestamp, miner, share_difficulty
             FROM shares ORDER BY chain_height, uncle_index",
        )
        .unwrap();
    let mut rows = query.query([]).unwrap();
    let mut found: Vec<Found> = Vec::new();
    while let Some(row) = rows.next().unwrap() {
        let miner: String = row.get(3).unwrap();
        let difficulty: String = row.get(4).unwrap();
        let work = (miner.clone(), difficulty.parse().unwrap());
        if row.get(1).unwrap() {
            let time = row.get::<_, u64>(2).unwrap();
            found.push(Found {
                time: found.last().map_or(time, |last| last.time.max(time)),
                // The genesis share has no proof of work.
                work: if found.is_empty() { vec![] } else { vec![work] },
                includer: miner,
            });
        } else {
            found.last_mut().unwrap().work.push(work);
        }
    }
    found
}

/// The largest part and the surge after one share, each as a fraction, worked
/// out anew from the shares alone.
type Fraction = Option<(u128, u128)>;

fn expected_at(shares: &[Found], height: usize) -> (Fraction, Fraction) {
    let part = (height >= 2_160).then(|| {
        let mut weights: BTreeMap<&str, u128> = BTreeMap::new();
        for share in &shares[height - 2_159..=height] {
            for (index, (miner, difficulty)) in share.work.iter().enumerate() {
                let own = if index == 0 {
                    *difficulty
                } else {
                    difficulty * 80 / 100
                };
                *weights.entry(miner).or_default() += own;
                *weights.entry(&share.includer).or_default() += difficulty - own;
            }
        }
        (*weights.values().max().unwrap(), weights.values().sum())
    });
    let now = shares[height].time;
    let old_enough = height > 0 && now >= shares[1].time + 90_000;
    let surge = old_enough.then(|| {
        let mut sums = [0, 0];
        for share in shares[..=height].iter().rev() {
            let age = now - share.time;
            if age >= 90_000 {
                break;
            }
            let place = usize::from(age >= 3_600);
            sums[place] += share.work.iter().map(|(_, work)| work).sum::<u128>();
        }
        (sums[0] * 24, sums[1])
    });
    (part, surge)
}

/// From when to when a condition stood, by the definition: it is raised at
/// the first share for which it is true, and cleared at the first share that
/// ends 30 minutes of shares for which it was false.
fn expected_warnings(shares: &[Found], is_true: &[bool]) -> Vec<(usize, Option<usize>)> {
    let mut warnings = Vec::new();
    let mut from = 0;
    while let Some(raised) = (from..shares.len()).find(|height| is_true[*height]) {
        let cleared = (raised..shares.len()).find(|height| {
            let last_true = (raised..=*height).rev().find(|h| is_true[*h]).unwrap();
            last_true < *height && shares[*height].time - shares[last_true + 1].time >= 30 * 60
        });
        warnings.push((raised, cleared));
        let Some(cleared) = cleared else { break };
        from = cleared + 1;
    }
    warnings
}

/// Compares the database's warnings with the expected ones, and returns how
/// many of each level there were.
fn assert_warnings(path: &Path, limits: &[(&str, &str, u128)]) -> Vec<usize> {
    let shares = shares(path);
    let measured: Vec<_> = (0..shares.len())
        .map(|height| expected_at(&shares, height))
        .collect();
    let database = read(path);
    let mut counts = Vec::new();
    for (cause, level, percent) in limits {
        let is_true: Vec<bool> = measured
            .iter()
            .map(|(part, surge)| {
                let fraction = if *cause == "part" { part } else { surge };
                fraction.is_some_and(|(value, whole)| value * 100 > whole * percent)
            })
            .collect();
        let expected: Vec<_> = expected_warnings(&shares, &is_true)
            .into_iter()
            .map(|(raised, cleared)| {
                let time = |height: usize| shares[height].time;
                (raised, time(raised), cleared, cleared.map(time))
            })
            .collect();
        let found: Vec<(usize, u64, Option<usize>, Option<u64>)> = database
            .prepare(
                "SELECT started_height, started_at, ended_height, ended_at FROM warnings
                 WHERE cause = ?1 AND level = ?2 ORDER BY started_height",
            )
            .unwrap()
            .query_map([cause, level], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(found, expected, "{cause} {level}");
        counts.push(found.len());
    }
    counts
}

const LIMITS: [(&str, &str, u128); 5] = [
    ("part", "notice", 25),
    ("part", "warning", 40),
    ("part", "alert", 50),
    ("surge", "notice", 300),
    ("surge", "warning", 500),
];

#[test]
fn each_level_is_raised_and_cleared_at_the_right_time() {
    let folder = Folder::new("warnings");
    // Eight miners with an eighth each, for a little over 25 hours.
    let miners: Vec<Person> = (11..19).map(Person::new).collect();
    let history = Folder::new("warnings-history");
    let now = steady_chain(&history, &miners, 9_100);
    let net = Net::going_on_from("warnings", &history, now);
    let address = net.serve(0);
    let path = folder.file("barn.db");
    let mut indexer = Indexer::new(&net, address, path.clone());
    indexer.catch_up(&net);
    assert_eq!(assert_warnings(&path, &LIMITS), [0, 0, 0, 0, 0]);
    indexer.assert_largest_part(&net);

    // What stands now: how many of each cause.
    let standing = |cause: &str| -> i64 {
        read(&path)
            .query_row(
                "SELECT COUNT(*) FROM warnings WHERE cause = ?1 AND ended_height IS NULL",
                [cause],
                |row| row.get(0),
            )
            .unwrap()
    };
    // Mines a few shares at a time until `done`, looking after each time.
    let mut turn = 0;
    let mut mine_until = |indexer: &mut Indexer, alone: bool, done: &dyn Fn() -> bool| {
        let begun = turn;
        while !done() {
            assert!(turn < begun + 4_000, "the hashrate did what it should");
            for _ in 0..7 {
                let miner = if alone { 0 } else { 1 + turn % 7 };
                if turn % 29 == 0 {
                    net.mine_beside(0, &miners[(miner + 1) % 8], &[]);
                }
                net.mine(0, &miners[miner], &[]);
                turn += 1;
            }
            indexer.catch_up(&net);
        }
    };

    // One miner alone, at the same hashrate as before.
    mine_until(&mut indexer, true, &|| standing("part") == 3);
    indexer.assert_largest_part(&net);
    assert_eq!(standing("surge"), 0);

    // The alert stands. The followed node mines a branch of its own, loses
    // it, and the warnings go back with it and come again.
    net.wait_agree();
    net.connect(0, false);
    net.mine_blocks(0, &miners[0], 5, &[0]);
    indexer.catch_up(&net);
    let lost = net.tip(0).0.to_string();
    net.mine_blocks(1, &miners[1], 7, &[1, 2]);
    net.connect(0, true);
    net.wait_connected(&[0, 1, 2]);
    net.mine(1, &miners[1], &[0, 1, 2]);
    net.wait_agree();
    indexer.catch_up(&net);
    let deep = || -> Vec<(i64, String, i64)> {
        read(&path)
            .prepare("SELECT depth, lost_block, time FROM reorganizations")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let recorded = deep();
    assert_eq!(recorded.len(), 1);
    assert_eq!((recorded[0].0, &recorded[0].1), (5, &lost));

    // The others take over, with much more hashrate than before.
    net.set_hash_rate(HASH_RATE * 8);
    mine_until(&mut indexer, false, &|| standing("surge") == 2);
    net.set_hash_rate(HASH_RATE);
    mine_until(&mut indexer, false, &|| {
        standing("surge") + standing("part") == 0
    });
    indexer.assert_largest_part(&net);
    let counts = assert_warnings(&path, &LIMITS);
    assert!(counts.iter().all(|count| *count >= 1), "{counts:?}");

    // The peaks and whose they were.
    let wrong: i64 = read(&path)
        .query_row(
            "SELECT COUNT(*) FROM warnings WHERE
                 (cause = 'part' AND (peak, peak_height, miner) IS NOT
                     (SELECT part, chain_height, miner FROM measures
                      WHERE chain_height BETWEEN started_height AND ended_height
                      ORDER BY part DESC, chain_height LIMIT 1))
                 OR (cause = 'surge' AND (peak, peak_height, miner) IS NOT
                     (SELECT surge, chain_height, NULL FROM measures
                      WHERE chain_height BETWEEN started_height AND ended_height
                      ORDER BY surge DESC, chain_height LIMIT 1))",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(wrong, 0);

    // A database made from nothing has the same warnings.
    let mut anew = Indexer::new(&net, address, folder.file("anew.db"));
    anew.catch_up(&net);
    assert_same_contents(&path, &anew.path);

    // Other thresholds judge the same shares anew, without the node.
    let other = r#"{"part_percent": {"notice": 20, "warning": 30, "alert": 45},
        "surge_percent": {"notice": 150, "warning": 200},
        "clear_after_minutes": 30, "deep_reorganization_blocks": 3}"#;
    drop(Database::open(&anew.path, Thresholds::parse(other).unwrap()).unwrap());
    let limits = [
        ("part", "notice", 20),
        ("part", "warning", 30),
        ("part", "alert", 45),
        ("surge", "notice", 150),
        ("surge", "warning", 200),
    ];
    let counts = assert_warnings(&anew.path, &limits);
    assert!(counts.iter().all(|count| *count >= 1), "{counts:?}");
    drop(Database::open(&anew.path, Thresholds::default()).unwrap());
    assert_same_contents(&path, &anew.path);

    // A rebuild keeps the record of the deep reorganization.
    drop(indexer);
    drop(Database::open_empty(&path, Thresholds::default()).unwrap());
    assert_eq!(deep(), recorded);
    let mut rebuilt = Indexer::new(&net, address, path.clone());
    rebuilt.catch_up(&net);
    assert_same_contents(&path, &anew.path);
    assert_eq!(deep(), recorded);
}
