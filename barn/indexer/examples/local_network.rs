//! A network of three real nodes on this machine, with a stand-in for RandomX,
//! for the tests of the Barn's site and for looking at it.
//!
//! ```text
//! cargo run -p barn-indexer --example local_network -- <transfers|steady>
//! ```
//!
//! - `transfers`: three miners who have coins to send.
//! - `steady`: eight miners with an eighth of the work each, for 25 hours.
//!
//! It prints `node <ip:port>`, the read-only RPC of its first node, then does
//! what each line it reads says, and prints `done` after each:
//!
//! - `mine <miner> <shares>`: that miner finds shares. `all` takes turns.
//! - `uncle <miner>`: that miner finds a share a moment too late.
//! - `blocks <miner> <count>`: that miner finds blocks.
//! - `rate <times>`: the hashrate, against what it was at the start.
//! - `send <from> <to> <wisps>`: a transfer enters the pool.
//! - `split` and `heal`: the first node is alone, and mines its own branch
//!   while `lose <blocks>` has the others mine theirs.
//!
//! It ends when its input does.

#[path = "../tests/common/mod.rs"]
mod common;

use std::io::BufRead;

use common::{Folder, HASH_RATE, Net, PEOPLE, Person, place, steady_chain};

fn main() {
    let steady = match std::env::args().nth(1).as_deref() {
        Some("transfers") => false,
        Some("steady") => true,
        _ => {
            eprintln!("usage: local_network <transfers|steady>");
            std::process::exit(2);
        }
    };
    let eight: Vec<Person> = (11..19).map(Person::new).collect();
    let (net, miners) = if steady {
        let history = Folder::new("history");
        let now = steady_chain(&history, &eight, 9_100);
        (Net::going_on_from("steady", &history, now), &eight[..])
    } else {
        (Net::prepared("transfers"), &PEOPLE[..3])
    };
    println!("node {}", net.serve(0));

    let mut turn = 0;
    let mut whole = true;
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("a line of text");
        let words: Vec<&str> = line.split_whitespace().collect();
        let number = |text: &str| text.parse::<u64>().expect("a number");
        let index = |text: &str| usize::try_from(number(text)).expect("a small number");
        let reaches: &[usize] = if whole { &[0, 1, 2] } else { &[0] };
        match words[..] {
            ["mine", who, shares] => {
                for _ in 0..number(shares) {
                    let miner = if who == "all" {
                        turn += 1;
                        turn % miners.len()
                    } else {
                        index(who)
                    };
                    net.mine(0, &miners[miner], reaches);
                }
            }
            // The other nodes may not take it now: they drop what they did not
            // ask for if a peer sends much of it. They ask for it once a share
            // includes it.
            ["uncle", who] => net.mine_beside(0, &miners[index(who)], &[]),
            ["blocks", who, count] => {
                net.mine_blocks(0, &miners[index(who)], number(count), reaches);
            }
            ["rate", times] => net.set_hash_rate(HASH_RATE * number(times)),
            ["send", from, to, wisps] => net.send(0, index(from), index(to), number(wisps)),
            ["split"] => {
                net.wait_agree();
                net.connect(0, false);
                whole = false;
            }
            ["lose", blocks] => net.mine_blocks(1, &miners[1], number(blocks), &[1, 2]),
            ["heal"] => {
                net.connect(0, true);
                net.wait_connected(&[0, 1, 2]);
                net.mine(1, &miners[1], &[0, 1, 2]);
                net.wait_agree();
                whole = true;
            }
            _ => panic!("not a command: {line}"),
        }
        println!("done");
    }
    drop(net);
    let _ = std::fs::remove_dir_all(place());
}
