//! The whole native side against a local network: a wallet with its own node
//! process, which syncs, mines, receives and sends.

mod common;

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use common::{
    OtherNode, addresses_of, free_port, network_mined_by, restart, secret, wait, wallet,
    wallet_with,
};
use local_network::{Folder, Net, PEOPLE, copy_files, wait_until};
use sc_primitives::constants::{BLOCK_TIME_TARGET_SECS, GENESIS_TIMESTAMP};
use scarecrow_wallet::engine::{Engine, KeyCopy, Setup, TroubleKind};
use scarecrow_wallet::node::NodeClient;
use scarecrow_wallet::records::{Entry, Kind, Records};
use scarecrow_wallet::settings::{OwnNode, Settings};
use scarecrow_wallet::status::{NodeState, Pause, Status, WalletState};

const STRAW: u64 = 100_000_000;
const PHRASE: &str = "legal winner thank year wave sausage worth useful legal winner thank year \
                      wave sausage worth useful legal winner thank year wave sausage worth title";

fn synced(status: &Status) -> bool {
    status.node.state == NodeState::Synced && status.node.read_to == Some(status.node.height)
}

fn spendable(status: &Status) -> u64 {
    status
        .balance
        .as_ref()
        .map_or(0, |balance| balance.spendable)
}

async fn create(engine: &Arc<Engine>, passphrase: &str) -> String {
    let new = engine.begin_new().unwrap();
    let words: Vec<&str> = new.words.split(' ').collect();
    let asked: Vec<_> = new
        .asked
        .iter()
        .map(|place| secret(words[place - 1]))
        .collect();
    assert!(engine.confirm_words(&asked).unwrap());
    engine.create(secret(passphrase)).await.unwrap();
    new.words.to_string()
}

fn all_activity(engine: &Engine) -> Vec<Entry> {
    let mut all = Vec::new();
    for page in 0.. {
        let (entries, more) = engine.activity(page, None, 0).unwrap();
        all.extend(entries);
        if !more {
            break;
        }
    }
    all
}

/// What the wallet's records add up to must be what the node holds.
async fn assert_sums(folder: &Folder) {
    let running = std::fs::read_to_string(folder.file("running-node.json")).unwrap();
    let running: serde_json::Value = serde_json::from_str(&running).unwrap();
    let rpc = running["rpc"].as_str().unwrap().parse().unwrap();
    assert_sums_of(folder, rpc, &folder.file("node")).await;
}

/// The same with the node that serves its RPC at `rpc`. The two are compared
/// at the same block: a node may have one more that the wallet has yet to read.
async fn assert_sums_of(folder: &Folder, rpc: std::net::SocketAddr, data_dir: &Path) {
    let node = NodeClient::connect(rpc, data_dir).await.unwrap();
    let records = Records::open(&folder.file("records.db")).unwrap();
    let start = std::time::Instant::now();
    loop {
        let best = node.info().await.unwrap().best_block.id;
        let read_to = || records.last_block().unwrap().map(|(_, id, _)| id);
        let same_before = read_to().as_ref() == Some(&best);
        let sums: HashMap<String, i64> = records.sums().unwrap();
        let mut compared = Vec::new();
        for own in records.addresses().unwrap() {
            let account = node.account(&own.address).await.unwrap();
            let held = account.balance + account.locked.iter().map(|it| it.amount).sum::<u64>();
            let sum = sums.get(&own.address).copied().unwrap_or(0);
            compared.push((own.number, u64::try_from(sum).unwrap(), held));
        }
        let same_after = node.info().await.unwrap().best_block.id == best;
        if same_before && same_after && read_to().as_ref() == Some(&best) {
            for (number, sum, held) in compared {
                assert_eq!(sum, held, "address {number}");
            }
            return;
        }
        assert!(
            start.elapsed() < Duration::from_secs(60),
            "the wallet does not reach the node's best block"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn holds(bytes: &[u8], part: &[u8]) -> bool {
    bytes.windows(part.len()).any(|window| window == part)
}

/// All that is logged from the first test that asks, at the finest level.
#[derive(Clone)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl Log {
    fn begin() -> Log {
        let log = Log(Arc::default());
        let writer = log.clone();
        tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_writer(move || writer.clone())
            .init();
        log
    }
}

impl std::io::Write for Log {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Every file under `folder` that holds one of `secrets`.
fn files_with(folder: &Path, secrets: &[Vec<u8>], found: &mut Vec<String>) {
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files_with(&path, secrets, found);
        } else {
            let bytes = std::fs::read(&path).unwrap();
            for secret in secrets {
                if holds(&bytes, secret) {
                    found.push(path.display().to_string());
                }
            }
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_wallet_is_made_receives_sends_and_comes_back_from_its_phrase() {
    let log = Log::begin();
    // The wallet's own words, so that its chain can be mined beforehand.
    let mine = addresses_of(PHRASE, 3);
    let net = network_mined_by("whole-life", &[mine[0], mine[2], PEOPLE[0].address]);
    let folder = Folder::new("whole-life-wallet");
    let engine = wallet(&folder, &net);
    assert_eq!(engine.status().borrow().wallet, WalletState::None);
    assert!(engine.set_mining(true).is_err());

    engine
        .restore(secret(PHRASE), secret("the first one"))
        .await
        .unwrap();
    // Once the search for used addresses is over, nothing is read again.
    // Addresses 0 and 2 were used, so 3 is the one to give out.
    wait(&engine, "the address to give out", |status| {
        status.address == Some(engine_address(PHRASE, 3))
    })
    .await;
    let status = wait(&engine, "the wallet reads the chain", |status| {
        synced(status) && spendable(status) > 0
    })
    .await;
    assert_eq!(status.wallet, WalletState::Unlocked);
    assert_eq!(status.node.height, 6_450);
    let balance = status.balance.unwrap();
    assert_eq!(balance.unlocks.len(), 8);
    assert_eq!(balance.unlocks[0].unlocks_at_height, 6_480);
    assert_eq!(balance.unlocks[0].spendable_from, 6_481);
    assert_eq!(
        balance
            .unlocks
            .iter()
            .map(|unlock| unlock.amount)
            .sum::<u64>(),
        balance.locked
    );
    // The console shows the amounts, and with amounts hidden it doesn't.
    let shown = engine.console("balance", 0).await.unwrap();
    assert!(
        shown.contains(&scarecrow_wallet::export::straw(balance.locked, false)),
        "{shown}"
    );
    let paid = engine.console("history", 0).await.unwrap();
    engine
        .change_settings(Settings {
            hide_amounts: true,
            ..engine.settings()
        })
        .unwrap();
    for line in ["balance", "history"] {
        let hidden = engine.console(line, 0).await.unwrap();
        assert!(
            !hidden.contains(&scarecrow_wallet::export::straw(balance.locked, false)),
            "{hidden}"
        );
        assert!(hidden.contains("•••••"), "{hidden}");
        assert!(
            hidden.ends_with("The eye on Home shows them again."),
            "{hidden}"
        );
    }
    let history = engine.console("history", 0).await.unwrap();
    assert_eq!(
        history.lines().count(),
        paid.lines().count() + 1,
        "the same lines, without their amounts"
    );
    let own = engine_address(PHRASE, 0);
    let account = engine.console(&format!("account {own}"), 0).await.unwrap();
    assert!(
        account.starts_with("That is this wallet's own address."),
        "{account}"
    );
    engine
        .change_settings(Settings {
            hide_amounts: false,
            ..engine.settings()
        })
        .unwrap();
    assert!(
        engine
            .console(&format!("account {own}"), 0)
            .await
            .unwrap()
            .contains('{')
    );
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let today = now.unwrap().as_secs() / 86_400 * 86_400;
    wait(&engine, "what was paid today", |status| {
        let paid = all_activity(&engine)
            .iter()
            .filter(|entry| entry.kind == Kind::Mined && entry.time >= today)
            .map(|entry| entry.amount)
            .sum::<u64>();
        status.mining.paid_today == paid
    })
    .await;
    // One entry for each UTC day, whatever hour the network started at.
    let day_of = |height: u64| (GENESIS_TIMESTAMP + height * BLOCK_TIME_TARGET_SECS) / 86_400;
    let entries = all_activity(&engine);
    let mined = entries.iter().filter(|entry| entry.kind == Kind::Mined);
    let days: Vec<u64> = mined.map(|entry| entry.time / 86_400).collect();
    assert_eq!(days.first(), Some(&day_of(6_450)));
    assert_eq!(days.last(), Some(&day_of(1)));
    assert_eq!(days.len() as u64, day_of(6_450) - day_of(1) + 1);
    assert!(days.is_sorted_by(|newer, older| newer > older));
    assert_sums(&folder).await;
    assert_eq!(engine.addresses().unwrap().len(), 4);

    // A second wallet, made from nothing.
    let other_folder = Folder::new("whole-life-other");
    let other = wallet(&other_folder, &net);
    let other_phrase = create(&other, "the second one").await;
    let to = other.status().borrow().address.clone().unwrap();
    wait(&other, "the second wallet syncs", synced).await;

    // Sending: what is reviewed is what is sent.
    let before = wait(&engine, "synced", synced).await;
    let review = engine.review(&format!(" {to} "), "1.5").await.unwrap();
    assert_eq!(
        (review.amount, review.total),
        (150_000_000, 150_000_000 + review.fee)
    );
    assert_eq!(review.left, spendable(&before) - review.total);
    assert!(!review.to_self && !review.sent_before);
    let sent = engine.send("").await.unwrap();
    assert!(sent.handed_over);
    assert!(engine.send("").await.is_err(), "once is once");
    assert!(engine.review(&to, "1").await.unwrap().sent_before);
    let waiting = wait(&engine, "the transfer waits", |status| {
        status
            .balance
            .as_ref()
            .is_some_and(|balance| balance.waiting > 0)
    })
    .await;
    assert_eq!(spendable(&waiting), review.left);
    let first = &engine.activity(0, None, 0).unwrap().0[0];
    assert_eq!((first.kind, first.height), (Kind::Sent, None));
    assert_eq!(first.transaction.as_deref(), Some(&*sent.transaction));

    // It reaches the network's miner, who puts it into a block.
    net_mines(&net, 2).await;
    let after = wait(&other, "the straw arrives", |status| spendable(status) > 0).await;
    assert_eq!(spendable(&after), 150_000_000);
    let received = &other.activity(0, None, 0).unwrap().0[0];
    assert_eq!(
        (received.kind, received.amount),
        (Kind::Received, 150_000_000)
    );
    assert_eq!(received.other.as_deref(), Some(&*review.from));
    wait(&engine, "the transfer is in a block", |status| {
        status
            .balance
            .as_ref()
            .is_some_and(|balance| balance.waiting == 0)
    })
    .await;
    assert_sums(&folder).await;
    assert_sums(&other_folder).await;

    // The second transfer from an address is cheaper: the first carried the
    // public key.
    let second = engine.review(&to, "0.00000001").await.unwrap();
    assert!(second.fee < review.fee);

    // The second wallet mines, with its own node.
    net_moves_on(&net, 4 * 3600);
    other.set_mining(true).unwrap();
    let mining = wait(&other, "it mines", |status| {
        status.mining.running && status.mining.shares_found > 0 && status.mining.part > 0
    })
    .await;
    assert_eq!(mining.mining.address.as_deref(), Some(&*to));
    assert_eq!(mining.mining.pause, None);
    let paid = wait(&other, "a payout", |status| {
        status
            .balance
            .as_ref()
            .is_some_and(|balance| balance.locked > 0)
    })
    .await;
    assert!(paid.mining.next_block_payout > 0);
    other.set_mining(false).unwrap();
    wait(&other, "it stops", |status| {
        !status.mining.running && synced(status)
    })
    .await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    wait(&other, "it has read everything", synced).await;
    let history = all_activity(&other);
    assert!(
        history
            .iter()
            .any(|entry| entry.kind == Kind::Mined && entry.payouts > 0)
    );
    let balance = other.status().borrow().balance.clone();
    // Everything the interface can see, and what both nodes said.
    for wallet in [&engine, &other] {
        let seen = [
            serde_json::to_string(&*wallet.status().borrow()).unwrap(),
            serde_json::to_string(&all_activity(wallet)).unwrap(),
            serde_json::to_string(&wallet.addresses().unwrap()).unwrap(),
            serde_json::to_string(&wallet.settings()).unwrap(),
            wallet.node_log().join("\n"),
        ];
        log.0
            .lock()
            .unwrap()
            .extend_from_slice(seen.join("\n").as_bytes());
    }
    let files = (folder.0.clone(), other_folder.0.clone());
    engine.end().await;
    other.end().await;

    let log = log.0.lock().unwrap().clone();
    // The search does find what is there.
    let mut found = Vec::new();
    files_with(&files.0, &[to.clone().into_bytes()], &mut found);
    assert!(
        found.iter().any(|file| file.contains("records.db")),
        "{found:?}"
    );
    assert!(holds(&log, to.as_bytes()));
    // Nothing that was written or said holds a phrase, a key or a passphrase.
    for (phrase, passphrase) in [(PHRASE, "the first one"), (&other_phrase, "the second one")] {
        let words: Vec<&str> = phrase.split(' ').collect();
        let entropy = sc_wallet::phrase::from_phrase(phrase).unwrap();
        let secrets = vec![
            words[..3].join(" ").into_bytes(),
            words[10..13].join(" ").into_bytes(),
            words[..3].join("\",\"").into_bytes(),
            entropy.as_bytes().to_vec(),
            hex::encode(entropy.as_bytes()).into_bytes(),
            sc_wallet::keys::key_seed(&entropy, 0).to_vec(),
            format!("\"{passphrase}\"").into_bytes(),
        ];
        let mut found = Vec::new();
        files_with(&files.0, &secrets, &mut found);
        files_with(&files.1, &secrets, &mut found);
        assert_eq!(found, Vec::<String>::new());
        assert!(!secrets.iter().any(|secret| holds(&log, secret)));
    }

    // The second wallet from its phrase, on another computer.
    let again_folder = Folder::new("whole-life-again");
    let again = wallet(&again_folder, &net);
    again
        .restore(secret(&other_phrase), secret("the third one"))
        .await
        .unwrap();
    // The address after the last one used is found once the node has read
    // the chain, in a pass of its own: the balance may come first.
    let next = engine_address(&other_phrase, 1);
    let status = wait(&again, "the restored wallet catches up", |status| {
        synced(status) && status.balance == balance && status.address.as_ref() == Some(&next)
    })
    .await;
    assert_eq!(status.address, Some(next));
    assert_eq!(all_activity(&again), history);
    again.end().await;
}

fn engine_address(phrase: &str, number: u32) -> String {
    let address = addresses_of(phrase, number + 1)[number as usize];
    sc_crypto::encode_address(sc_primitives::Network::Testnet, &address)
}

async fn net_mines(net: &Net, blocks: u64) {
    tokio::task::block_in_place(|| net.mine_blocks(0, &PEOPLE[1], blocks, &[0, 1, 2]));
}

fn net_moves_on(net: &Net, seconds: u64) {
    net.tick(seconds);
}

/// After the start, a node's miner that waits for the network says why, and
/// the wallet shows it, with no hashrate. It begins by itself.
#[tokio::test(flavor = "multi_thread")]
async fn a_miner_that_waits_for_the_network_says_why() {
    let net = network_mined_by("waits-for", &[PEOPLE[0].address]);
    let folder = Folder::new("waits-for-wallet");
    let engine = Engine::start(scarecrow_wallet::engine::Setup {
        folder: folder.0.clone(),
        program: common::stand_in(),
        node_options: vec![
            "--seed".into(),
            net.listen_address(0),
            "--waits-for".into(),
            "catching_up:15".into(),
        ],
        on_battery: || false,
        idle: || None,
        backups: folder.0.join("backups"),
    })
    .unwrap();
    create(&engine, "a passphrase").await;
    wait(&engine, "synced", synced).await;
    engine.set_mining(true).unwrap();
    let waiting = wait(&engine, "it waits for the network", |status| {
        status.mining.waits_for.is_some()
    })
    .await;
    assert_eq!(waiting.mining.waits_for.as_deref(), Some("catching_up"));
    assert!(waiting.mining.on && waiting.mining.running);
    assert_eq!(waiting.mining.pause, None);
    assert_eq!(waiting.mining.hash_rate, 0);
    wait(&engine, "it begins", |status| {
        status.mining.waits_for.is_none() && status.mining.shares_found > 0
    })
    .await;
    engine.set_mining(false).unwrap();
    wait(&engine, "off", |status| !status.mining.running).await;
}

/// Once the network has moved on to rules its node does not know, the wallet
/// says so (node Q170).
#[tokio::test(flavor = "multi_thread")]
async fn a_node_that_is_outdated_is_shown_as_such() {
    let net = network_mined_by("outdated", &[PEOPLE[0].address]);
    let folder = Folder::new("outdated-wallet");
    let engine = Engine::start(scarecrow_wallet::engine::Setup {
        folder: folder.0.clone(),
        program: common::stand_in(),
        // It says so only after half an hour.
        node_options: vec![
            "--seed".into(),
            net.listen_address(0),
            "--hurries".into(),
            "yes".into(),
        ],
        on_battery: || false,
        idle: || None,
        backups: folder.0.join("backups"),
    })
    .unwrap();
    create(&engine, "a passphrase").await;
    let before = wait(&engine, "synced", synced).await;
    assert!(!before.node.outdated);
    for node in 0..3 {
        net.call(node, |node| local_network::play_newer(node, 60));
    }
    let after = wait(&engine, "outdated", |status| status.node.outdated).await;
    assert_eq!(after.node.height, before.node.height);
}

/// Peers whose newer blocks the node can't confirm are a hint, and the wallet
/// goes on (node Q170).
#[tokio::test(flavor = "multi_thread")]
async fn a_node_that_may_be_outdated_is_shown_as_such() {
    let net = network_mined_by("maybe-outdated", &[PEOPLE[0].address]);
    let folder = Folder::new("maybe-outdated-wallet");
    let engine = Engine::start(scarecrow_wallet::engine::Setup {
        folder: folder.0.clone(),
        program: common::stand_in(),
        node_options: (0..3)
            .flat_map(|node| ["--seed".into(), net.listen_address(node)])
            .collect(),
        on_battery: || false,
        idle: || None,
        backups: folder.0.join("backups"),
    })
    .unwrap();
    create(&engine, "a passphrase").await;
    let before = wait(&engine, "synced", synced).await;
    assert!(!before.node.maybe_outdated);
    for node in 0..3 {
        net.call(node, |node| local_network::play_newer_unconfirmed(node, 60));
    }
    let after = wait(&engine, "the hint", |status| status.node.maybe_outdated).await;
    assert!(!after.node.outdated);
    assert_eq!(after.node.height, before.node.height);
}

/// The wallet shows the node's own words.
#[test]
fn the_wallet_says_what_an_outdated_node_says() {
    let words = include_str!("../../src/words.ts");
    for notice in [local_network::OUTDATED, local_network::MAYBE_OUTDATED] {
        assert!(words.contains(&format!("\"{notice}\"")), "{notice}");
    }
}

/// Before the network starts, the miner that is switched on waits, and the
/// wallet shows until when. It begins by itself.
#[tokio::test(flavor = "multi_thread")]
async fn mining_switched_on_before_the_start_waits_for_it() {
    let net = network_mined_by("before-start", &[PEOPLE[0].address]);
    let folder = Folder::new("before-start-wallet");
    let now = || {
        SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
    };
    // The stand-in counts its seconds, which leave room for a slow sync, from its own start, which is
    // between these two moments. A slow Windows runner may sync for minutes (Q89).
    let starts_in: u64 = if cfg!(windows) { 240 } else { 90 };
    let started = now();
    let engine = Engine::start(scarecrow_wallet::engine::Setup {
        folder: folder.0.clone(),
        program: common::stand_in(),
        node_options: vec![
            "--seed".into(),
            net.listen_address(0),
            "--starts-in".into(),
            starts_in.to_string(),
        ],
        on_battery: || false,
        idle: || None,
        backups: folder.0.join("backups"),
    })
    .unwrap();
    create(&engine, "a passphrase").await;
    wait(&engine, "synced", synced).await;
    let switched = now();
    engine.set_mining(true).unwrap();
    let waiting = wait(&engine, "it waits", |status| {
        status.mining.begins_at.is_some()
    })
    .await;
    let begins = waiting.mining.begins_at.unwrap();
    assert!(
        (started + starts_in..=switched + starts_in + 1).contains(&begins),
        "{begins}, started {started}, switched {switched}"
    );
    assert!(waiting.mining.on && waiting.mining.running);
    assert_eq!(waiting.mining.pause, None);
    assert_eq!(
        (waiting.mining.hash_rate, waiting.mining.shares_found),
        (0, 0)
    );
    // Switched off and on again, it waits for the same moment.
    engine.set_mining(false).unwrap();
    wait(&engine, "off", |status| !status.mining.running).await;
    assert_eq!(engine.status().borrow().mining.begins_at, None);
    engine.set_mining(true).unwrap();
    let again = wait(&engine, "it waits again", |status| {
        status.mining.begins_at.is_some()
    })
    .await;
    assert_eq!(again.mining.begins_at, Some(begins));
    let began = wait(&engine, "it begins by itself", |status| {
        status.mining.shares_found > 0
    })
    .await;
    assert_eq!(began.mining.begins_at, None);
    let now = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    assert!(now >= begins);
    engine.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn it_refuses_what_cannot_be_sent_and_says_why() {
    let mine = addresses_of(PHRASE, 2);
    let net = network_mined_by("refuses", &[mine[0], mine[1]]);
    let folder = Folder::new("refuses-wallet");
    let engine = wallet(&folder, &net);
    let to = PEOPLE[3].text();

    let early = engine.review(&to, "1").await.unwrap_err();
    assert_eq!(early.kind, TroubleKind::Node);
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    let status = wait(&engine, "straw to send", |status| {
        synced(status) && spendable(status) > 0
    })
    .await;

    assert!(engine.check_address(&to).is_ok());
    let says = |error: scarecrow_wallet::engine::Trouble| error.message;
    // The last is whole, and from before the chain moved to ML-DSA-87.
    let old = "tscrw1q8y3e84zy7p8qctqprks4gm5rax39x7n8edzv6yz7d4swpyu9cqs54g33na";
    for wrong in ["", "tscrw1", &to[..to.len() - 1], "scrw1qqqq", "hello", old] {
        assert!(engine.check_address(wrong).is_err(), "{wrong}");
        assert!(engine.review(wrong, "1").await.is_err());
    }
    for amount in ["", "x", "0", "-1", "1.000000001", "1e3", "99999999999999"] {
        let error = engine.review(&to, amount).await.unwrap_err();
        assert!(!error.message.is_empty(), "{amount}");
    }
    // Each address holds about half. One transfer spends from one.
    let both = spendable(&status) - STRAW;
    let error = engine.review(&to, &format_straw(both)).await.unwrap_err();
    assert!(says(error).contains("moved to one address first"));

    // A locked wallet can look at a transfer, and cannot send it.
    let review = engine.review(&to, "1").await.unwrap();
    engine.lock();
    assert_eq!(engine.send("").await.unwrap_err().kind, TroubleKind::Other);
    engine.review(&to, "1").await.unwrap();
    assert_eq!(engine.send("").await.unwrap_err().kind, TroubleKind::Locked);
    let wrong = engine.unlock(secret("wrong")).await.unwrap_err();
    assert_eq!(wrong.kind, TroubleKind::WrongPassphrase);
    engine.unlock(secret("a passphrase")).await.unwrap();
    assert_eq!(engine.review(&to, "1").await.unwrap(), review);
    engine.send("").await.unwrap();

    // Everything an address holds can be sent, one transfer after the other,
    // while the ones before still wait.
    for _ in 0..3 {
        engine.review(&to, "1").await.unwrap();
        assert!(engine.send("").await.unwrap().handed_over);
    }
    net_mines(&net, 2).await;
    let status = wait(&engine, "all are in a block", |status| {
        synced(status) && status.balance.as_ref().is_some_and(|it| it.waiting == 0)
    })
    .await;
    assert!(spendable(&status) > 0);
    assert_sums(&folder).await;
    engine.end().await;
}

fn format_straw(wisps: u64) -> String {
    sc_wallet::transfer::format_straw(wisps)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_transfer_outlives_the_node_and_a_reorganization() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("outlives", &[mine[0], PEOPLE[0].address]);
    let folder = Folder::new("outlives-wallet");
    let engine = wallet(&folder, &net);
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    wait(&engine, "straw to send", |status| {
        synced(status) && spendable(status) > 0
    })
    .await;

    // The node is killed with the transfer in its pool. The new one gets it.
    engine.review(&PEOPLE[3].text(), "2").await.unwrap();
    let sent = engine.send("").await.unwrap();
    restart(&engine, &folder).await;
    wait(&engine, "it is synced", synced).await;
    // Give it time to reach the others.
    tokio::time::sleep(Duration::from_secs(6)).await;
    net_mines(&net, 2).await;
    wait(&engine, "the transfer is in a block", |status| {
        synced(status) && status.balance.as_ref().is_some_and(|it| it.waiting == 0)
    })
    .await;
    let entry = |engine: &Engine| {
        let activity = all_activity(engine);
        let found = activity
            .iter()
            .filter(|entry| entry.transaction.as_deref() == Some(&*sent.transaction))
            .cloned()
            .collect::<Vec<_>>();
        assert_eq!(found.len(), 1);
        found[0].clone()
    };
    assert!(entry(&engine).height.is_some());
    assert_sums(&folder).await;

    // A longer branch replaces blocks of this wallet's chain. What it shows
    // is the new branch, as the node has it. The height is the network
    // node's: the wallet's status may be a block behind when the branch
    // begins.
    tokio::task::block_in_place(|| {
        net.connect(1, false);
        net.connect(2, false);
        net.mine_blocks(0, &PEOPLE[1], 2, &[0]);
    });
    let short = net.height(0);
    wait(&engine, "the short branch", |status| {
        synced(status) && status.node.height == short
    })
    .await;
    tokio::task::block_in_place(|| {
        net.connect(0, false);
        net.connect(1, true);
        net.connect(2, true);
        net.wait_connected(&[1, 2]);
        net.mine_blocks(1, &PEOPLE[2], 4, &[1, 2]);
        net.connect(0, true);
        net.wait_connected(&[0, 1, 2]);
        net.mine(1, &PEOPLE[2], &[0, 1, 2]);
        net.wait_agree();
    });
    let height = net.height(0);
    wait(&engine, "the long branch", |status| {
        synced(status) && status.node.height == height
    })
    .await;
    assert_sums(&folder).await;
    engine.end().await;
}

static BATTERY: AtomicBool = AtomicBool::new(false);

/// Seconds since the last key or mouse, for the test of "only when I'm away".
static IDLE: AtomicU64 = AtomicU64::new(0);

#[tokio::test(flavor = "multi_thread")]
async fn only_when_away_it_mines_after_five_minutes_alone_and_mining_goes_on_after_a_start() {
    let net = Net::prepared("away");
    let folder = Folder::new("away-wallet");
    let setup = || Setup {
        folder: folder.0.clone(),
        program: common::stand_in(),
        node_options: vec!["--seed".into(), net.listen_address(0)],
        on_battery: || false,
        idle: || Some(Duration::from_secs(IDLE.load(Ordering::SeqCst))),
        backups: folder.0.join("backups"),
    };
    let engine = Engine::start(setup()).unwrap();
    create(&engine, "a passphrase").await;
    engine
        .change_settings(Settings {
            only_when_away: true,
            ..engine.settings()
        })
        .unwrap();
    engine.set_mining(true).unwrap();
    net_moves_on(&net, 24 * 3600);
    // Somebody is at the computer.
    IDLE.store(10, Ordering::SeqCst);
    let status = wait(&engine, "it waits for them to leave", |status| {
        status.mining.pause == Some(Pause::NotAway)
    })
    .await;
    assert_eq!(status.node.state, NodeState::Synced);
    assert!(!status.mining.running);
    // Five minutes without key or mouse.
    IDLE.store(300, Ordering::SeqCst);
    wait(&engine, "it mines while they are away", |status| {
        status.mining.running
    })
    .await;
    // They come back.
    IDLE.store(1, Ordering::SeqCst);
    wait(&engine, "it stops when they are back", |status| {
        !status.mining.running && status.mining.pause == Some(Pause::NotAway)
    })
    .await;
    // Started again, the wallet mines as it was left: switched on.
    engine.end().await;
    drop(engine);
    let engine = Engine::start(setup()).unwrap();
    let status = wait(&engine, "mining is on again", |status| status.mining.on).await;
    assert_eq!(status.wallet, WalletState::Locked);
    engine.set_mining(false).unwrap();
    engine.end().await;
    drop(engine);
    let engine = Engine::start(setup()).unwrap();
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(
        !engine.status().borrow().mining.on,
        "switched off, it stays off"
    );
    engine.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_miner_runs_only_when_it_should() {
    let net = Net::prepared("miner");
    let folder = Folder::new("miner-wallet");
    let engine = wallet_with(&folder, &net, || BATTERY.load(Ordering::SeqCst));
    create(&engine, "a passphrase").await;
    // Switched on before the node is ready: it waits, and says for what.
    engine.set_mining(true).unwrap();
    wait(&engine, "it waits for the node", |status| {
        status.mining.on && status.mining.pause.is_some() && !status.mining.running
    })
    .await;
    net_moves_on(&net, 24 * 3600);
    let status = wait(&engine, "it mines", |status| status.mining.running).await;
    assert_eq!(status.node.state, NodeState::Synced);
    // Locking does not stop it.
    engine.lock();
    BATTERY.store(true, Ordering::SeqCst);
    let status = wait(&engine, "it pauses on battery", |status| {
        !status.mining.running
    })
    .await;
    assert_eq!(
        (status.wallet, status.mining.pause),
        (WalletState::Locked, Some(Pause::OnBattery))
    );
    assert!(status.mining.on);
    engine
        .change_settings(Settings {
            pause_on_battery: false,
            threads: Some(1),
            ..engine.settings()
        })
        .unwrap();
    let status = wait(&engine, "it mines on battery", |status| {
        status.mining.running
    })
    .await;
    assert_eq!(status.mining.threads, 1);
    // A node that is restarted mines again, and one whose address changed
    // mines for the new one.
    restart(&engine, &folder).await;
    wait(&engine, "it mines again", |status| status.mining.running).await;
    engine.unlock(secret("a passphrase")).await.unwrap();
    let new = engine.new_address().await.unwrap();
    assert_eq!(new.number, 1);
    wait(&engine, "it mines for the new address", |status| {
        status.mining.running && status.mining.address.as_ref() == Some(&new.address)
    })
    .await;
    wait(&engine, "a payout", |status| {
        status.balance.as_ref().is_some_and(|it| it.locked > 0)
    })
    .await;
    engine.set_mining(false).unwrap();
    wait(&engine, "it stops", |status| !status.mining.running).await;

    // The wallet locks by itself, and after the computer slept.
    let later = |minutes: u64| SystemTime::now() + Duration::from_secs(minutes * 60);
    let locked = || engine.status().borrow().wallet == WalletState::Locked;
    let moment = Duration::from_secs(5);
    engine.use_now();
    engine.lock_if_due(later(14), moment);
    assert!(!locked());
    engine.lock_if_due(later(15), moment);
    assert!(locked());
    engine.unlock(secret("a passphrase")).await.unwrap();
    engine.lock_if_due(later(1), Duration::from_secs(60));
    assert!(locked());

    // Settings and labels are there after a restart of the wallet.
    engine.set_label(1, "  Mining  ").unwrap();
    engine.end().await;
    drop(engine);
    let engine = wallet(&folder, &net);
    assert!(!engine.settings().pause_on_battery);
    assert_eq!(engine.status().borrow().wallet, WalletState::Locked);
    assert_eq!(engine.addresses().unwrap()[1].label, "Mining");

    // Lost records are made again, as far as the chain knows them.
    engine.end().await;
    drop(engine);
    for file in ["records.db", "records.db-wal", "records.db-shm"] {
        let file = folder.file(file);
        // Windows deletes no file that is open, and a wallet that ends closes
        // it a moment later.
        tokio::task::block_in_place(|| {
            wait_until(10, "the records are deleted", || {
                let _ = std::fs::remove_file(&file);
                !file.exists()
            });
        });
    }
    let engine = wallet(&folder, &net);
    assert_eq!(engine.status().borrow().address, None);
    engine.unlock(secret("a passphrase")).await.unwrap();
    wait(&engine, "the payouts are back", |status| {
        synced(status) && status.balance.as_ref().is_some_and(|it| it.locked > 0)
    })
    .await;
    assert_sums(&folder).await;
    engine.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn it_can_use_a_node_that_runs_already() {
    let net = Net::prepared("own");
    let folder = Folder::new("own-wallet");
    let node_folder = Folder::new("own-node");
    let rpc = free_port();
    let own = OtherNode::start(&node_folder.0, rpc, &net.listen_address(0));
    let engine = wallet(&folder, &net);
    create(&engine, "a passphrase").await;
    let settings = |rpc: std::net::SocketAddr| Settings {
        own_node: Some(OwnNode {
            data_dir: node_folder.0.clone(),
            rpc,
        }),
        ..Settings::default()
    };
    let elsewhere = "192.0.2.1:28281".parse().unwrap();
    assert!(engine.change_settings(settings(elsewhere)).is_err());
    engine.change_settings(settings(rpc)).unwrap();
    let status = wait(&engine, "the own node", |status| {
        status.node.own && synced(status)
    })
    .await;
    assert_eq!(status.node.data_dir, node_folder.0.display().to_string());
    assert!(engine.restart_node().is_err());
    assert!(
        !folder.file("running-node.json").exists(),
        "the bundled one is off"
    );

    drop(own);
    let status = wait(&engine, "it is gone", |status| {
        status.node.state == NodeState::Failed
    })
    .await;
    assert!(
        status
            .node
            .advice
            .unwrap()
            .contains("Check that your node runs")
    );
    engine.change_settings(Settings::default()).unwrap();
    wait(&engine, "the bundled node again", |status| {
        !status.node.own && synced(status)
    })
    .await;
    engine.end().await;
}

/// A node that loses power while it catches up forgets its newest blocks. The
/// wallet goes back with it, follows it again, and has nothing twice.
#[tokio::test(flavor = "multi_thread")]
async fn a_node_that_lost_power_is_followed_back_and_on() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("power", &[mine[0], PEOPLE[0].address]);
    let folder = Folder::new("power-wallet");
    let node_folder = Folder::new("power-node");
    let rpc = free_port();
    let start = || OtherNode::start(&node_folder.0, rpc, &net.listen_address(0));
    let node = start();
    let engine = wallet(&folder, &net);
    engine
        .change_settings(Settings {
            own_node: Some(OwnNode {
                data_dir: node_folder.0.clone(),
                rpc,
            }),
            ..Settings::default()
        })
        .unwrap();
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    let is_at =
        |height: u64| move |status: &Status| synced(status) && status.node.read_to == Some(height);
    let gone = |status: &Status| status.node.state == NodeState::Failed;
    let before = net.height(0);
    wait(&engine, "the chain is read", is_at(before)).await;

    // What will be left on its disk. The stand-in's clock is far ahead, so
    // to it every block is old, and the newest may wait up to 5 s for the
    // disk (node Q136): a node that loses power may lose them.
    drop(node);
    wait(&engine, "the node is gone", gone).await;
    let left = Folder::new("power-left");
    copy_files(&node_folder.0, &left.0);
    let node = start();
    wait(&engine, "the node is back", is_at(before)).await;

    engine.review(&PEOPLE[3].text(), "2").await.unwrap();
    let sent = engine.send("").await.unwrap();
    // Give it time to reach the others.
    tokio::time::sleep(Duration::from_secs(6)).await;
    net_mines(&net, 4).await;
    let after = net.height(0);
    wait(&engine, "the transfer is in a block", is_at(after)).await;
    let transfer = |engine: &Engine| {
        let mut found = all_activity(engine);
        found.retain(|entry| entry.transaction.as_deref() == Some(&*sent.transaction));
        assert_eq!(found.len(), 1, "the transfer is there once");
        found.remove(0)
    };
    assert!(transfer(&engine).height.is_some());
    assert_sums_of(&folder, rpc, &node_folder.0).await;
    let activity = format!("{:?}", all_activity(&engine));

    // It starts alone, and is behind the wallet. The transfer waits again.
    drop(node);
    wait(&engine, "the node is gone", gone).await;
    tokio::task::block_in_place(|| (0..3).for_each(|index| net.connect(index, false)));
    copy_files(&left.0, &node_folder.0);
    let node = start();
    wait(&engine, "the wallet went back", |status| {
        status.node.state != NodeState::Failed
            && status.node.height <= before
            && status.node.read_to == Some(status.node.height)
    })
    .await;
    assert_eq!(transfer(&engine).height, None);
    assert_sums_of(&folder, rpc, &node_folder.0).await;

    // Then it gets the same blocks again, and new ones.
    tokio::task::block_in_place(|| {
        (0..3).for_each(|index| net.connect(index, true));
        net.wait_connected(&[0, 1, 2]);
    });
    wait(&engine, "the wallet followed it on", is_at(after)).await;
    assert_eq!(format!("{:?}", all_activity(&engine)), activity);
    net_mines(&net, 2).await;
    wait(&engine, "new blocks", is_at(net.height(0))).await;
    assert!(transfer(&engine).height.is_some());
    assert_sums_of(&folder, rpc, &node_folder.0).await;
    engine.end().await;
    drop(node);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_backup_brings_back_what_the_words_cannot() {
    let mine = addresses_of(PHRASE, 1);
    let net = network_mined_by("backup", &[mine[0]]);
    let folder = Folder::new("backup-wallet");
    let engine = wallet(&folder, &net);
    engine
        .restore(secret(PHRASE), secret("a passphrase"))
        .await
        .unwrap();
    let backups = folder.0.join("backups");
    let checked = engine
        .settings()
        .paper_checked
        .expect("a restore checks every word");

    // Noting the paper as checked is no reason for a backup.
    assert!(engine.backup_view().files.is_empty());
    // Each change is backed up, and read back before it counts.
    engine.set_label(1, "From the well").unwrap();
    let to = PEOPLE[3].text();
    engine
        .keep_contact(scarecrow_wallet::records::Contact {
            name: "The well".into(),
            address: to.clone(),
        })
        .unwrap();
    let view = engine.backup_view();
    assert_eq!(view.files.len(), 2, "{view:?}");
    assert!(view.files.iter().all(|file| file.opens == Some(true)));
    assert!(!view.waiting && view.trouble.is_none());

    // While locked, a change waits for the unlock, and the screen says so.
    engine.lock();
    engine.set_label(2, "Seeds").unwrap();
    let view = engine.backup_view();
    assert!(view.waiting);
    assert!(view.files.iter().all(|file| file.opens.is_none()));
    assert_eq!(view.files.len(), 2);
    engine.unlock(secret("a passphrase")).await.unwrap();
    let view = engine.backup_view();
    assert!(!view.waiting);
    assert_eq!(view.files.len(), 3);

    // No more than five are kept, and nothing else in the folder is touched.
    std::fs::write(backups.join("mine.txt"), "mine").unwrap();
    for number in 3..8 {
        engine
            .set_label(number, &format!("Field {number}"))
            .unwrap();
        // Names are by the second.
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }
    assert_eq!(engine.backup_view().files.len(), 5);
    assert!(backups.join("mine.txt").exists());

    // No key is in a backup: none of the files holds a word or the entropy.
    let newest = backups.join(&engine.backup_view().files[0].name);
    let bytes = std::fs::read(&newest).unwrap();
    assert!(!holds(&bytes, PHRASE.split(' ').nth(1).unwrap().as_bytes()));

    // Another computer, where the old files were copied: the same words, a
    // new wallet, then the file. Until a backup is made by hand, no backup
    // of the new wallet pushes the old ones out (Q83).
    let other_folder = Folder::new("backup-other");
    std::fs::create_dir_all(other_folder.0.join("backups")).unwrap();
    copy_files(&backups, &other_folder.0.join("backups"));
    let other = wallet(&other_folder, &net);
    other
        .restore(secret(PHRASE), secret("another one"))
        .await
        .unwrap();
    assert!(other.backup_view().held);
    let old: Vec<String> = engine
        .backup_view()
        .files
        .into_iter()
        .map(|file| file.name)
        .collect();
    for number in 0..6 {
        other.set_label(number, "New").unwrap();
    }
    let now: Vec<String> = other
        .backup_view()
        .files
        .into_iter()
        .map(|file| file.name)
        .collect();
    assert!(old.iter().all(|name| now.contains(name)), "{now:?}");
    assert!(now.len() > old.len());
    let newest = other_folder
        .0
        .join("backups")
        .join(&engine.backup_view().files[0].name);
    let summary = other.peek_backup(&newest).unwrap();
    assert_eq!((summary.labels, summary.contacts), (7, 1));
    assert!(
        other.contacts().unwrap().is_empty(),
        "peeking changes nothing"
    );
    other.restore_backup(&newest).unwrap();
    assert!(other.backup_view().held, "until a backup by hand");
    let contacts = other.contacts().unwrap();
    assert_eq!(contacts.len(), 1);
    assert_eq!(contacts[0].name, "The well");
    let labels: Vec<_> = other
        .addresses()
        .unwrap()
        .into_iter()
        .map(|own| own.label)
        .collect();
    assert_eq!(labels[1], "From the well");
    assert_eq!(labels[2], "Seeds");

    // Other words do not open it.
    let stranger_folder = Folder::new("backup-stranger");
    let stranger = wallet(&stranger_folder, &net);
    create(&stranger, "a passphrase").await;
    let refused = stranger.peek_backup(&newest).unwrap_err();
    assert!(
        refused.message.contains("another wallet"),
        "{}",
        refused.message
    );
    let junk = backups.join("mine.txt");
    assert!(
        stranger
            .peek_backup(&junk)
            .unwrap_err()
            .message
            .contains("not a Scarecrow backup")
    );

    // The paper: right or not right, and other places after three wrong tries.
    let words: Vec<&str> = PHRASE.split(' ').collect();
    let places = engine.paper_places().unwrap();
    let wrong = || places.iter().map(|_| secret("zoo")).collect::<Vec<_>>();
    for _ in 0..2 {
        let answer = engine.check_paper(wrong()).await.unwrap();
        assert!(!answer.right);
        assert_eq!(answer.places, places);
    }
    let third = engine.check_paper(wrong()).await.unwrap();
    assert!(!third.right);
    let now_asked = engine.paper_places().unwrap();
    assert_eq!(third.places, now_asked);
    let right: Vec<_> = now_asked
        .iter()
        .map(|place| secret(&format!(" {} ", words[place - 1].to_uppercase())))
        .collect();
    assert!(engine.check_paper(right).await.unwrap().right);
    assert!(engine.settings().paper_checked.unwrap() >= checked);
    engine.lock();
    assert!(
        engine.paper_places().is_err(),
        "the paper is checked only while unlocked"
    );

    // A full copy is the key file as it is, and it is not one of the five.
    // It goes only where it is sent, never by itself into the backup folder.
    // It is made unlocked, when the wallet knows its passphrase is long
    // enough (Q86).
    assert!(engine.copy_key_file("", false).is_err());
    engine.unlock(secret("a passphrase")).await.unwrap();
    let stick = folder.0.join("stick");
    std::fs::create_dir_all(&stick).unwrap();
    let KeyCopy::Saved { path: copy } = engine
        .copy_key_file(&stick.display().to_string(), false)
        .unwrap()
    else {
        panic!("saved")
    };
    // As people write it: on Windows without the \\?\ of a canonical path.
    assert!(!copy.starts_with(r"\\?\"), "{copy}");
    assert!(std::path::Path::new(&copy).starts_with(dunce::canonicalize(&stick).unwrap()));
    assert_eq!(
        std::fs::read(copy).unwrap(),
        std::fs::read(folder.0.join("wallet.dat")).unwrap()
    );
    assert_eq!(engine.backup_view().files.len(), 5);
    // A folder kept in a cloud is named, and nothing is saved until asked again.
    let cloud = folder.0.join("Dropbox");
    std::fs::create_dir_all(&cloud).unwrap();
    let place = cloud.display().to_string();
    assert_eq!(
        engine.copy_key_file(&place, false).unwrap(),
        KeyCopy::InCloud {
            cloud: "Dropbox".into()
        }
    );
    assert_eq!(std::fs::read_dir(&cloud).unwrap().count(), 0);
    assert!(matches!(
        engine.copy_key_file(&place, true).unwrap(),
        KeyCopy::Saved { .. }
    ));

    for engine in [engine, other, stranger] {
        engine.end().await;
    }
}
