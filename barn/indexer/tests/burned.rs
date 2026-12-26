//! Uncles across a lost block (node Q177): a fifth of each is burned, and
//! nobody's part of the payout window has it.

mod common;

use common::{
    DEEP_UNCLES, Folder, Indexer, Net, PEOPLE, assert_same_chain, assert_same_sums, assert_whole,
    chain_with_lost_blocks, read,
};

#[test]
fn what_is_burned_is_the_nodes_and_counts_for_nobody() {
    let chain = Folder::new("burned-chain");
    // Eleven shares are left on the chain each time. The window is full.
    let now = chain_with_lost_blocks(&chain, [&PEOPLE[0], &PEOPLE[1], &PEOPLE[2]], 200);
    let net = Net::going_on_under("burned", &chain, now, DEEP_UNCLES);
    let address = net.serve(0);
    let folder = Folder::new("burned");
    let mut indexer = Indexer::new(&net, address, folder.file("barn.db"));
    indexer.catch_up(&net);

    assert_same_chain(&net, &indexer.path, 0);
    assert_same_sums(&net, address, &indexer.path);
    assert_whole(&indexer.path);
    indexer.assert_largest_part(&net);

    let sum = |query: &str| -> i64 {
        let database = read(&indexer.path);
        database.query_row(query, [], |row| row.get(0)).unwrap()
    };
    let burned = sum("SELECT SUM(burned) FROM blocks");
    assert!(burned > 0);
    // All coins there are: what the blocks made, less what they burned.
    let there = net.call(0, |node| {
        let state = node.chain().best_state();
        i64::try_from(state.total_balances() + state.total_locked()).unwrap()
    });
    assert_eq!(sum("SELECT SUM(reward - burned) FROM blocks"), there);
}
