//! The indexer as a program: killed and started again, without its node, and
//! with someone reading the database all the while.

mod common;

use std::io::Read;
use std::net::SocketAddr;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use common::{
    Dice, Folder, Indexer, Net, PEOPLE, assert_same_chain, assert_same_contents, assert_whole,
    read, wait_until,
};

fn command(node: SocketAddr, database: &Path, rebuild: bool) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_barn-indexer"));
    command.arg("--node").arg(node.to_string());
    command.arg("--database").arg(database);
    if rebuild {
        command.arg("--rebuild");
    }
    command.stdout(Stdio::null());
    command
}

/// The program, killed without warning when it is dropped.
struct Program(Child);

impl Program {
    fn start(node: SocketAddr, database: &Path, rebuild: bool) -> Program {
        Program(command(node, database, rebuild).spawn().unwrap())
    }
}

/// Tells the reader to stop, also when the test fails.
struct Ended<'a>(&'a AtomicBool);

impl Drop for Ended<'_> {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// Runs the program until it gives up by itself.
fn fails(node: SocketAddr, database: &Path) -> String {
    let mut command = command(node, database, false);
    let mut program = Program(command.stdout(Stdio::piped()).spawn().unwrap());
    wait_until(30, "the indexer gives up", || {
        program.0.try_wait().unwrap().is_some()
    });
    assert!(!program.0.wait().unwrap().success());
    let mut said = String::new();
    let mut stdout = program.0.stdout.take().unwrap();
    stdout.read_to_string(&mut said).unwrap();
    said
}

/// The last block's height, or -1 before there is one.
fn height(database: &Path) -> i64 {
    if !database.exists() {
        return -1;
    }
    read(database)
        .query_row("SELECT COALESCE(MAX(height), -1) FROM blocks", [], |row| {
            row.get(0)
        })
        .unwrap_or(-1)
}

/// Waits until the database ends where the first node does.
fn wait_at_tip(net: &Net, database: &Path) {
    wait_until(120, "the indexer reaches the node's tip", || {
        let (block, share) = net.tip(0);
        let database = read(database);
        let last = |query: &str| -> String {
            database
                .query_row(query, [], |row| row.get(0))
                .unwrap_or_default()
        };
        last("SELECT id FROM blocks ORDER BY height DESC LIMIT 1") == block.to_string()
            && last(
                "SELECT id FROM shares WHERE uncle_index IS NULL
                 ORDER BY chain_height DESC LIMIT 1",
            ) == share.to_string()
    });
}

#[test]
fn it_survives_being_killed_and_losing_its_node() {
    let net = Net::prepared("program");
    let mut address = net.serve(0);
    let folder = Folder::new("program");
    let path = folder.file("barn.db");
    let (ended, rebuilding) = (AtomicBool::new(false), AtomicBool::new(false));

    std::thread::scope(|scope| {
        let end = Ended(&ended);
        // Someone reads the whole time, and never sees anything half done.
        // Every branch that wins here is longer than the one it replaces, so
        // the chain never looks shorter than it was.
        let reader = scope.spawn(|| {
            let (mut reads, mut highest) = (0, -1);
            while !ended.load(Ordering::Relaxed) {
                let now = height(&path);
                assert!(now >= highest || rebuilding.load(Ordering::Relaxed));
                highest = now;
                if now >= 0 {
                    assert_whole(&path);
                    reads += 1;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            reads
        });

        // Killed again and again on the way to the tip, it goes on from
        // where it was.
        for part in 1..=4 {
            let before = height(&path);
            let program = Program::start(address, &path, false);
            wait_until(60, "the indexer moves on", || height(&path) > before);
            std::thread::sleep(Duration::from_millis(37 * part));
            drop(program);
        }
        let mut program = Program::start(address, &path, false);
        wait_at_tip(&net, &path);

        let mut dice = Dice::new(3);
        for round in 0..6 {
            // The followed node loses a branch of its own.
            net.connect(0, false);
            net.send(0, dice.roll(3), 3, 3_000_000);
            net.mine_blocks(0, &PEOPLE[dice.roll(3)], 2, &[0]);
            net.mine_blocks(1, &PEOPLE[dice.roll(3)], 4, &[1, 2]);
            wait_at_tip(&net, &path);
            match round {
                // The indexer is down while the chain changes.
                1 | 4 => drop(std::mem::replace(
                    &mut program,
                    Program(Command::new("true").spawn().unwrap()),
                )),
                // The node is.
                2 | 5 => net.stop_serving(),
                _ => {}
            }
            net.connect(0, true);
            net.wait_connected(&[0, 1, 2]);
            net.mine(1, &PEOPLE[dice.roll(3)], &[0, 1, 2]);
            net.wait_agree();
            match round {
                1 | 4 => program = Program::start(address, &path, false),
                2 | 5 => address = net.serve(address.port()),
                _ => {}
            }
            wait_at_tip(&net, &path);
            assert_same_chain(&net, &path, 0);
        }

        // Emptied and filled again, while the reader goes on.
        let before = folder.file("before.db");
        drop(program);
        read(&path)
            .execute("VACUUM INTO ?1", [before.to_str().unwrap()])
            .unwrap();
        rebuilding.store(true, Ordering::Relaxed);
        let program = Program::start(address, &path, true);
        wait_until(60, "the database is emptied", || height(&path) < 6_000);
        wait_at_tip(&net, &path);
        drop(program);
        assert_same_contents(&before, &path);

        drop(end);
        let reads = reader.join().unwrap();
        assert!(reads > 50, "only {reads} reads");
    });
}

#[test]
fn it_refuses_a_database_it_cannot_go_on_with() {
    let net = Net::at_genesis();
    let address = net.serve(0);
    let folder = Folder::new("refuses");
    let path = folder.file("barn.db");
    net.mine_blocks(0, &PEOPLE[0], 3, &[0]);
    let mut indexer = Indexer::new(&net, address, path.clone());
    indexer.catch_up(&net);
    drop(indexer);

    // Another chain from its first block on, as after a reset of the
    // network.
    let database = rusqlite::Connection::open(&path).unwrap();
    database
        .execute("UPDATE blocks SET id = printf('%064x', height)", [])
        .unwrap();
    let said = fails(address, &path);
    assert!(said.contains("another chain"), "{said}");

    // Another version of the tables.
    database.pragma_update(None, "user_version", 99).unwrap();
    drop(database);
    let said = fails(address, &path);
    assert!(said.contains("version 99"), "{said}");

    // What both messages advise works.
    let program = Program::start(address, &path, true);
    wait_at_tip(&net, &path);
    drop(program);
    assert_same_chain(&net, &path, 0);
}

#[test]
fn it_follows_a_node_on_its_own_machine_only() {
    let net = Net::at_genesis();
    let wrong = "192.0.2.1:9000".parse().unwrap();
    let answer = net
        .runtime()
        .block_on(barn_indexer::node::NodeClient::connect(wrong));
    let Err(error) = answer else {
        panic!("it connected to another machine")
    };
    assert!(error.to_string().contains("not a loopback address"));
}
