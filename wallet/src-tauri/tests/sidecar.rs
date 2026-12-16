//! The bundled node as a process: started, stopped, killed and left behind.

mod common;

use std::net::TcpListener;
use std::path::PathBuf;
use std::time::Duration;

use common::stand_in;
use local_network::Folder;
use scarecrow_wallet::node::NodeClient;
use scarecrow_wallet::sidecar::{Plan, Problem, Sidecar, State};

fn plan(folder: &Folder) -> Plan {
    Plan {
        program: stand_in(),
        data_dir: folder.file("node"),
        wallet_dir: folder.0.clone(),
        options: Vec::new(),
    }
}

async fn wait(sidecar: &Sidecar, what: impl FnMut(&State) -> bool) -> State {
    let mut state = sidecar.state();
    let found = tokio::time::timeout(Duration::from_secs(30), state.wait_for(what));
    found.await.expect("in time").unwrap().clone()
}

async fn running(sidecar: &Sidecar) -> std::net::SocketAddr {
    match wait(sidecar, |state| matches!(state, State::Running(_))).await {
        State::Running(rpc) => rpc,
        _ => unreachable!(),
    }
}

fn process(folder: &Folder) -> Option<u32> {
    let text = std::fs::read_to_string(folder.file("running-node.json")).ok()?;
    let found: serde_json::Value = serde_json::from_str(&text).unwrap();
    Some(u32::try_from(found["process"].as_u64().unwrap()).unwrap())
}

fn kill(process: u32) {
    let status = if cfg!(windows) {
        std::process::Command::new("taskkill")
            .args(["/F", "/PID", &process.to_string()])
            .status()
    } else {
        std::process::Command::new("kill")
            .args(["-KILL", &process.to_string()])
            .status()
    };
    assert!(status.unwrap().success());
}

#[tokio::test]
async fn it_starts_and_stops_the_node() {
    let folder = Folder::new("starts");
    let sidecar = Sidecar::new(plan(&folder));
    assert_eq!(*sidecar.state().borrow(), State::Stopped);
    sidecar.start();
    let rpc = running(&sidecar).await;
    let node = NodeClient::connect(rpc, &folder.file("node"))
        .await
        .unwrap();
    assert_eq!(node.info().await.unwrap().best_block.height, 0);
    assert!(!sidecar.log().is_empty());
    sidecar.stop().await;
    assert!(
        NodeClient::connect(rpc, &folder.file("node"))
            .await
            .is_err()
    );
    assert_eq!(process(&folder), None);

    // And again, on the same folder.
    sidecar.start();
    running(&sidecar).await;
    sidecar.stop().await;
}

#[tokio::test]
async fn a_node_that_was_killed_comes_back() {
    let folder = Folder::new("killed");
    let sidecar = Sidecar::new(plan(&folder));
    sidecar.start();
    running(&sidecar).await;
    for _ in 0..2 {
        let first = process(&folder).unwrap();
        kill(first);
        wait(&sidecar, |state| matches!(state, State::Failed { .. })).await;
        running(&sidecar).await;
        assert_ne!(process(&folder), Some(first));
    }
    let before = process(&folder);
    sidecar.restart();
    wait(&sidecar, |state| *state == State::Starting).await;
    running(&sidecar).await;
    assert_ne!(process(&folder), before);
    sidecar.stop().await;
}

#[tokio::test]
async fn a_node_left_by_a_wallet_that_was_killed_is_ended_first() {
    let folder = Folder::new("left");
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let rpc = listener.local_addr().unwrap();
    drop(listener);
    let mut left = std::process::Command::new(stand_in())
        .arg("--data-dir")
        .arg(folder.file("node"))
        .args(["--rpc-bind", &rpc.to_string()])
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    while NodeClient::connect(rpc, &folder.file("node"))
        .await
        .is_err()
    {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    std::fs::write(
        folder.file("running-node.json"),
        format!(r#"{{"process":{},"rpc":"{rpc}"}}"#, left.id()),
    )
    .unwrap();
    // Nothing takes the process away once it ended, as init would.
    let waiting = std::thread::spawn(move || left.wait().unwrap());

    let sidecar = Sidecar::new(plan(&folder));
    sidecar.start();
    assert_ne!(running(&sidecar).await, rpc);
    assert!(!waiting.join().unwrap().success());
    sidecar.stop().await;
}

#[tokio::test]
async fn a_process_that_is_not_the_node_is_left_alone() {
    let folder = Folder::new("another");
    std::fs::create_dir_all(folder.file("node")).unwrap();
    // The number in a stale file now belongs to another program: this one.
    std::fs::write(
        folder.file("running-node.json"),
        format!(
            r#"{{"process":{},"rpc":"127.0.0.1:1"}}"#,
            std::process::id()
        ),
    )
    .unwrap();
    let sidecar = Sidecar::new(plan(&folder));
    sidecar.start();
    running(&sidecar).await;
    sidecar.stop().await;
}

#[tokio::test]
async fn it_says_why_the_node_does_not_run() {
    let folder = Folder::new("why");
    let taken = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = taken.local_addr().unwrap().to_string();
    let mut port_taken = plan(&folder);
    port_taken.options = vec!["--listen".into(), port];
    let sidecar = Sidecar::new(port_taken);
    sidecar.start();
    let failed = |state: &State| matches!(state, State::Failed { .. });
    let State::Failed { problem, detail } = wait(&sidecar, failed).await else {
        unreachable!()
    };
    assert_eq!(problem, Problem::PortInUse, "{detail}");
    // Once the port is free, the node starts without being asked to.
    drop(taken);
    running(&sidecar).await;

    let other = Folder::new("why-other");
    let mut same_folder = plan(&folder);
    same_folder.wallet_dir = other.0.clone();
    let second = Sidecar::new(same_folder);
    second.start();
    let State::Failed { problem, detail } = wait(&second, failed).await else {
        unreachable!()
    };
    assert_eq!(problem, Problem::FolderInUse, "{detail}");
    second.stop().await;
    sidecar.stop().await;

    let mut no_program = plan(&folder);
    no_program.program = PathBuf::from("no-such-program");
    let third = Sidecar::new(no_program);
    third.start();
    let State::Failed { problem, .. } = wait(&third, failed).await else {
        unreachable!()
    };
    assert_eq!(problem, Problem::Program);
    third.stop().await;
}
