//! A network of three real nodes on this machine, with a stand-in for RandomX,
//! for the tests of the Barn's site and for looking at it.
//!
//! ```text
//! cargo run -p local-network -- <transfers|steady>
//! ```
//!
//! - `transfers`: three miners who have coins to send.
//! - `steady`: eight miners with an eighth of the work each, for 25 hours.
//!
//! It prints `node <ip:port>`, the read-only RPC of its first node, and
//! `peer <address>`, where that node takes other nodes. Then it does what each
//! line it reads says, and prints `done` after each:
//!
//! - `mine <miner> <shares>`: that miner finds shares. `all` takes turns.
//! - `uncle <miner>`: that miner finds a share a moment too late.
//! - `blocks <miner> <count>`: that miner finds blocks.
//! - `later <seconds>`: the network's clock moves on.
//! - `rate <times>`: the hashrate, against what it was at the start.
//! - `send <from> <to> <wisps>`: a transfer enters the pool.
//! - `pay <from> <address> <wisps>`: the same, to anybody.
//! - `split` and `heal`: the first node is alone, and mines its own branch
//!   while `lose <blocks>` has the others mine theirs.
//!
//! It ends when its input does.

use std::io::BufRead;

use local_network::{Folder, HASH_RATE, Net, PEOPLE, Person, steady_chain};
use sc_crypto::decode_address;
use sc_primitives::Network;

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
    println!("peer {}", net.listen_address(0));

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
            ["later", seconds] => net.tick(number(seconds)),
            ["rate", times] => net.set_hash_rate(HASH_RATE * number(times)),
            ["send", from, to, wisps] => net.send(0, index(from), index(to), number(wisps)),
            ["pay", from, to, wisps] => {
                let to = decode_address(Network::Testnet, to).expect("an address");
                net.pay(0, index(from), to, number(wisps));
            }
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
}
