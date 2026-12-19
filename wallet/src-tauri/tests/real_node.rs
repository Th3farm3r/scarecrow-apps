//! The wallet with the real `scarecrowd`, as `wallet/build-node.sh` builds it.
//! The other tests use a stand-in, which joins a local network. This one shows
//! that the real one takes the same options and says what the wallet expects.

mod common;

use std::path::Path;
use std::time::Duration;

use local_network::Folder;
use scarecrow_wallet::engine::{Engine, Setup};
use scarecrow_wallet::sidecar::Problem;
use scarecrow_wallet::status::NodeState;

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs wallet/build-node.sh first, which ci/check.sh runs"]
async fn the_real_node_runs_under_the_wallet() {
    let name = format!("bin/scarecrowd{}", std::env::consts::EXE_SUFFIX);
    let program = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/node")
        .join(name);
    let start = |folder: &Folder, listen: &str| {
        Engine::start(Setup {
            folder: folder.0.clone(),
            program: program.clone(),
            // Nothing outside this computer is asked: nobody is at this seed.
            node_options: ["--seed", "/ip4/127.0.0.1/tcp/1", "--listen", listen]
                .map(String::from)
                .to_vec(),
            on_battery: || false,
            idle: || None,
            backups: folder.0.join("backups"),
        })
        .unwrap()
    };
    let folder = Folder::new("real");
    let engine = start(&folder, "127.0.0.1:0");
    let status = common::wait(&engine, "the real node", |status| {
        status.node.state == NodeState::Alone
    })
    .await;
    assert!(status.node.version.unwrap().starts_with("scarecrowd/"));
    assert_eq!(status.node.height, 0);
    assert!(status.node.enough_memory_to_mine.is_some());
    common::restart(&engine, &folder).await;
    common::wait(&engine, "the real node again", |status| {
        status.node.state == NodeState::Alone
    })
    .await;

    // A port that is taken has its own advice.
    let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let other = Folder::new("real-other");
    let second = start(&other, &taken.local_addr().unwrap().to_string());
    common::wait(&second, "the port is taken", |status| {
        status.node.problem == Some(Problem::PortInUse)
    })
    .await;
    drop(taken);
    common::wait(&second, "the port is free", |status| {
        status.node.state == NodeState::Alone
    })
    .await;
    second.end().await;
    engine.end().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(common::node_process(&folder), None);
}
