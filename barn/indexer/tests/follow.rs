//! The indexer's view against the node's, on a network of three nodes that
//! splits and heals.

mod common;

use common::{
    Dice, Folder, Indexer, Net, PEOPLE, PREPARED_BLOCKS, assert_same_chain, assert_same_contents,
    assert_same_sums, read,
};

/// Splits and heals a network at random, with transfers, uncles and an
/// unlock, and compares the indexer's view with the node's after every event.
#[test]
fn the_view_matches_the_node_after_every_event() {
    let net = Net::prepared("events");
    let address = net.serve(0);
    let folder = Folder::new("events");
    let mut indexer = Indexer::new(&net, address, folder.file("barn.db"));
    let from = PREPARED_BLOCKS - 20;

    indexer.catch_up(&net);
    assert_same_chain(&net, &indexer.path, 0);
    assert_same_sums(&net, address, &indexer.path);

    let mut dice = Dice::new(1);
    let mut undone = 0;
    for round in 0..12 {
        // While the network is whole: transfers, uncles and blocks.
        for _ in 0..12 {
            let (node, miner) = (dice.roll(3), &PEOPLE[dice.roll(3)]);
            match dice.roll(5) {
                0 => net.send(0, dice.roll(3), dice.roll(4), 5_000_000),
                1 => net.mine_beside(node, miner, &[0, 1, 2]),
                _ => net.mine(node, miner, &[0, 1, 2]),
            }
            indexer.catch_up(&net);
            assert_same_chain(&net, &indexer.path, from);
        }

        // The first node alone, or with another. The larger part mines more,
        // so its branch wins.
        let alone = dice.roll(2);
        let others: Vec<usize> = (0..3).filter(|node| *node != alone).collect();
        let before = net.tip(0).0;
        net.connect(alone, false);
        net.send(0, dice.roll(3), dice.roll(4), 7_000_000);
        let blocks = 1 + u64::try_from(dice.roll(3)).unwrap();
        for _ in 0..blocks {
            net.mine_blocks(alone, &PEOPLE[dice.roll(3)], 1, &[alone]);
            indexer.catch_up(&net);
            assert_same_chain(&net, &indexer.path, from);
        }
        for _ in 0..blocks + 2 {
            net.mine_blocks(others[0], &PEOPLE[dice.roll(3)], 1, &others);
            indexer.catch_up(&net);
            assert_same_chain(&net, &indexer.path, from);
        }
        assert_ne!(net.tip(0).0, before);
        let lonely = net.tip(0).0;
        net.connect(alone, true);
        net.wait_connected(&[0, 1, 2]);
        net.mine(others[0], &PEOPLE[dice.roll(3)], &[0, 1, 2]);
        net.wait_agree();
        if alone == 0 {
            let on_chain = net.call(0, move |node| {
                let chain = node.chain();
                let block = chain.blocks().get(&lonely).unwrap().height();
                let best = chain.best_block().id();
                *chain.blocks().ancestor_at_height(best, block).unwrap().id() == lonely
            });
            assert!(!on_chain, "round {round}: the branch of one node lost");
            undone += 1;
        }
        indexer.catch_up(&net);
        assert_same_chain(&net, &indexer.path, from);
        assert_same_sums(&net, address, &indexer.path);
    }
    assert!(undone >= 3, "the followed node reorganized {undone} times");
    assert!(net.height(0) > 6_480, "the network crossed an unlock");
    assert_same_chain(&net, &indexer.path, 0);

    // The scenario had some of everything.
    let count = |query: &str| -> i64 {
        read(&indexer.path)
            .query_row(query, [], |row| row.get(0))
            .unwrap()
    };
    assert!(count("SELECT COUNT(*) FROM shares WHERE uncle_index IS NOT NULL") > 10);
    assert!(count("SELECT COUNT(*) FROM transactions") > 20);
    assert_eq!(
        count("SELECT COUNT(DISTINCT block_height) FROM releases"),
        2
    );

    // A database made from nothing holds the same.
    let mut anew = Indexer::new(&net, address, folder.file("anew.db"));
    anew.catch_up(&net);
    assert_same_contents(&indexer.path, &anew.path);
}

/// From the genesis block, with three miners: after 200 blocks every sum is
/// what the node says.
#[test]
fn after_200_blocks_every_sum_equals_get_account() {
    let net = Net::at_genesis();
    let address = net.serve(0);
    let folder = Folder::new("sums");
    let mut indexer = Indexer::new(&net, address, folder.file("barn.db"));
    let mut dice = Dice::new(2);
    while net.height(0) < 200 {
        let (node, miner) = (dice.roll(3), &PEOPLE[dice.roll(3)]);
        if dice.roll(6) == 0 {
            net.mine_beside(node, miner, &[0, 1, 2]);
        } else {
            net.mine(node, miner, &[0, 1, 2]);
        }
        if dice.roll(20) == 0 {
            indexer.catch_up(&net);
        }
    }
    net.wait_agree();
    indexer.catch_up(&net);
    assert_same_chain(&net, &indexer.path, 0);
    // The three miners, the one who only receives, and the treasury.
    assert_eq!(assert_same_sums(&net, address, &indexer.path), 5);

    let mut anew = Indexer::new(&net, address, folder.file("anew.db"));
    anew.catch_up(&net);
    assert_same_contents(&indexer.path, &anew.path);
}

/// The followed node crosses an unlock on a branch of its own, then goes over
/// to a branch that crossed it too. The rewards are released once.
#[test]
fn a_reorganization_across_an_unlock_releases_once() {
    let net = Net::prepared("unlock");
    let address = net.serve(0);
    let folder = Folder::new("unlock");
    let mut indexer = Indexer::new(&net, address, folder.file("barn.db"));
    net.mine_blocks(0, &PEOPLE[0], 6_478 - PREPARED_BLOCKS, &[0, 1, 2]);
    net.connect(0, false);
    net.send(0, 1, 3, 9_000_000);
    net.mine_blocks(0, &PEOPLE[0], 3, &[0]);
    let alone = net.tip(0).0.to_string();
    indexer.catch_up(&net);
    assert_same_sums(&net, address, &indexer.path);
    assert_eq!(release_heights(&indexer), [5_760, 6_480]);

    net.mine_blocks(1, &PEOPLE[2], 5, &[1, 2]);
    net.connect(0, true);
    net.wait_connected(&[0, 1, 2]);
    net.mine(1, &PEOPLE[2], &[0, 1, 2]);
    net.wait_agree();
    indexer.catch_up(&net);
    let left = read(&indexer.path)
        .query_row(
            "SELECT COUNT(*) FROM blocks WHERE id = ?1",
            [alone],
            |row| row.get::<_, i64>(0),
        )
        .unwrap();
    assert_eq!(left, 0, "the lost branch is gone");
    assert_same_chain(&net, &indexer.path, 0);
    assert_same_sums(&net, address, &indexer.path);
    assert_eq!(release_heights(&indexer), [5_760, 6_480]);
}

fn release_heights(indexer: &Indexer) -> Vec<i64> {
    read(&indexer.path)
        .prepare("SELECT DISTINCT block_height FROM releases ORDER BY block_height")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// A node that started again from nothing does not know the blocks the
/// database has. The database goes back with it, and no reorganization is
/// recorded.
#[test]
fn a_node_that_starts_anew_is_no_reorganization() {
    let folder = Folder::new("anew");
    let path = folder.file("barn.db");
    let before = Net::at_genesis();
    before.mine_blocks(0, &PEOPLE[0], 6, &[]);
    Indexer::new(&before, before.serve(0), path.clone()).catch_up(&before);

    let after = Net::at_genesis();
    after.mine_blocks(0, &PEOPLE[1], 2, &[]);
    Indexer::new(&after, after.serve(0), path.clone()).catch_up(&after);
    assert_same_chain(&after, &path, 0);
    let recorded: i64 = read(&path)
        .query_row("SELECT COUNT(*) FROM reorganizations", [], |row| row.get(0))
        .unwrap();
    assert_eq!(recorded, 0);
}

/// A node that loses power while it catches up forgets its newest blocks. The
/// database goes back with it, follows it again, and has nothing twice.
#[test]
fn a_node_that_lost_power_is_followed_back_and_on() {
    let mut net = Net::prepared("power");
    let address = net.serve(0);
    let folder = Folder::new("power");
    let path = folder.file("barn.db");
    let mut indexer = Indexer::new(&net, address, path.clone());
    net.mine_blocks(0, &PEOPLE[1], 2, &[0, 1, 2]);
    let left = net.copy_of(0, "power-left");
    let height = net.height(0);

    net.send(0, 1, 3, 9_000_000);
    for miner in [0, 1, 2] {
        net.mine_blocks(0, &PEOPLE[miner], 2, &[0, 1, 2]);
        indexer.catch_up(&net);
    }
    net.wait_agree();
    let tip = net.tip(0);
    assert_same_chain(&net, &path, 0);
    assert_same_sums(&net, address, &path);

    // It starts alone, and is behind the database.
    net.connect(1, false);
    net.connect(2, false);
    net.lose_power(0, &left);
    assert_eq!(net.height(0), height);
    let address = net.serve(0);
    let mut indexer = Indexer::new(&net, address, path.clone());
    indexer.catch_up(&net);
    assert_same_chain(&net, &path, 0);
    assert_same_sums(&net, address, &path);

    // Then it gets the same blocks again, and new ones.
    net.connect(1, true);
    net.connect(2, true);
    net.wait_agree();
    assert_eq!(net.tip(0), tip);
    indexer.catch_up(&net);
    assert_same_chain(&net, &path, 0);
    net.mine_blocks(1, &PEOPLE[2], 2, &[0, 1, 2]);
    indexer.catch_up(&net);
    assert_same_chain(&net, &path, 0);
    assert_same_sums(&net, address, &path);

    let mut anew = Indexer::new(&net, address, folder.file("anew.db"));
    anew.catch_up(&net);
    assert_same_contents(&path, &anew.path);
    let recorded: i64 = read(&path)
        .query_row("SELECT COUNT(*) FROM reorganizations", [], |row| row.get(0))
        .unwrap();
    assert_eq!(recorded, 0, "nothing was reorganized");
}
