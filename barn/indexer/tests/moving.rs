//! The node changes its best chain while the indexer reads it, at every point
//! at which it can.

mod common;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use barn_indexer::database::Database;
use barn_indexer::follow::catch_up;
use barn_indexer::node::NodeClient;
use barn_indexer::warnings::Thresholds;
use common::{Folder, Indexer, Net, PEOPLE, assert_same_contents, assert_whole, read};
use jsonrpsee::RpcModule;
use jsonrpsee::server::Server;
use jsonrpsee::types::ErrorObjectOwned;
use sc_node::rpc::{BlockRef, block, info, share};
use serde_json::Value;
use tokio::runtime::Runtime;

/// All that a node answers at one moment.
struct Answers {
    info: Value,
    /// By height on the best chain, and by ID.
    blocks: BTreeMap<String, Value>,
    shares: BTreeMap<String, Value>,
}

impl Answers {
    /// What the first node answers now.
    fn of(net: &Net) -> Answers {
        net.call(0, |node| {
            let json = |value| serde_json::to_value(value).unwrap();
            let chain = node.chain();
            let mut blocks = BTreeMap::new();
            for stored in chain.blocks().iter() {
                let id = *stored.id();
                let view = json(block(node, BlockRef::Id(id)).unwrap());
                if view["on_best_chain"] == true {
                    blocks.insert(stored.height().to_string(), view.clone());
                }
                blocks.insert(id.to_string(), view);
            }
            let mut shares = BTreeMap::new();
            for stored in chain.shares().iter() {
                let view = serde_json::to_value(share(node, *stored.id()).unwrap()).unwrap();
                shares.insert(stored.id().to_string(), view);
            }
            Answers {
                info: serde_json::to_value(info(node, false, None)).unwrap(),
                blocks,
                shares,
            }
        })
    }

    fn answer(&self, method: &str, params: &[Value]) -> Option<Value> {
        let name = params.first().map(|name| match name {
            Value::String(id) => id.clone(),
            height => height.to_string(),
        });
        match method {
            "get_info" => Some(self.info.clone()),
            "get_block" => self.blocks.get(&name?).cloned(),
            _ => self.shares.get(&name?).cloned(),
        }
    }
}

/// A node that answers from `first` until it was asked `left` times more, and
/// then from `then`.
struct Moving {
    first: &'static Answers,
    then: &'static Answers,
    left: AtomicUsize,
    /// The database that is filled from these answers.
    database: PathBuf,
}

impl Moving {
    fn answer(&self, method: &str, params: &[Value]) -> Result<Value, ErrorObjectOwned> {
        // Every change of the database is between two questions, so this sees
        // each of them as a reader would.
        assert_whole(&self.database);
        assert_one_branch(&self.database);
        let count_down = |left: usize| left.checked_sub(1);
        let before = self
            .left
            .try_update(Ordering::SeqCst, Ordering::SeqCst, count_down)
            .is_ok();
        let now = if before { self.first } else { self.then };
        now.answer(method, params)
            .ok_or_else(|| ErrorObjectOwned::owned(1, "not known", None::<()>))
    }
}

/// The last share is the last block's, or builds on that block. In between
/// taking back one branch and adding the other, it would not.
fn assert_one_branch(database: &Path) {
    let one_branch: bool = read(database)
        .query_row(
            "SELECT shares.id = blocks.id OR shares.prev_block = blocks.id
             FROM (SELECT * FROM blocks ORDER BY height DESC LIMIT 1) AS blocks,
                  (SELECT * FROM shares WHERE uncle_index IS NULL
                   ORDER BY chain_height DESC LIMIT 1) AS shares",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(one_branch, "blocks of one branch with shares of another");
}

/// Brings a copy of the database `from` up to a node that goes over from
/// `first` to `then` after `switch` questions, and looks once more after
/// that. Returns whether the node went over while it was read.
fn index(
    runtime: &Runtime,
    from: &Path,
    to: &Path,
    (first, then, switch): (&'static Answers, &'static Answers, usize),
    blocks_at_once: u64,
) -> bool {
    std::fs::copy(from, to).unwrap();
    let node = Arc::new(Moving {
        first,
        then,
        left: AtomicUsize::new(switch),
        database: to.to_path_buf(),
    });
    let mut module = RpcModule::new(node.clone());
    for method in ["get_info", "get_block", "get_share"] {
        module
            .register_method(method, move |params, node, _| {
                let params: Vec<Value> = params.parse().unwrap_or_default();
                node.answer(method, &params)
            })
            .unwrap();
    }
    runtime.block_on(async {
        let server = Server::builder().build("127.0.0.1:0").await.unwrap();
        let address = server.local_addr().unwrap();
        let _handle = server.start(module);
        let client = NodeClient::connect(address).await.unwrap();
        let mut database = Database::open(to, Thresholds::default()).unwrap();
        catch_up(&mut database, &client, blocks_at_once)
            .await
            .unwrap();
        assert_whole(to);
        let moved = node.left.swap(0, Ordering::SeqCst) == 0;
        catch_up(&mut database, &client, blocks_at_once)
            .await
            .unwrap();
        moved
    })
}

#[test]
fn the_node_can_change_its_chain_at_any_moment() {
    let net = Net::at_genesis();
    let address = net.serve(0);
    let folder = Folder::new("moving");
    // The database of an indexer that looked at this moment, in one file.
    let database = |name: &str| -> PathBuf {
        let path = folder.file(&format!("{name}.db"));
        let mut indexer = Indexer::new(&net, address, path.clone());
        indexer.catch_up(&net);
        path
    };

    net.mine_blocks(0, &PEOPLE[0], 2, &[0, 1, 2]);
    net.mine(0, &PEOPLE[1], &[0, 1, 2]);
    net.mine_beside(0, &PEOPLE[2], &[0, 1, 2]);
    net.mine_blocks(0, &PEOPLE[0], 1, &[0, 1, 2]);
    let common = database("common");

    net.connect(0, false);
    net.mine_blocks(0, &PEOPLE[1], 2, &[0]);
    let short = database("short");
    let on_short: &'static Answers = Box::leak(Box::new(Answers::of(&net)));

    net.mine_blocks(1, &PEOPLE[2], 4, &[1, 2]);
    net.connect(0, true);
    net.wait_connected(&[0, 1, 2]);
    net.mine(1, &PEOPLE[2], &[0, 1, 2]);
    net.wait_agree();
    let long = database("long");
    let on_long: &'static Answers = Box::leak(Box::new(Answers::of(&net)));

    let result = folder.file("result.db");
    let mut moments = 0;
    for (from, first, then, expected) in [
        (&common, on_short, on_long, &long),
        (&short, on_short, on_long, &long),
        (&common, on_long, on_short, &short),
        (&short, on_long, on_short, &short),
        (&long, on_long, on_short, &short),
    ] {
        for blocks_at_once in [1, 2, 3, 500] {
            let mut switch = 0;
            while index(
                net.runtime(),
                from,
                &result,
                (first, then, switch),
                blocks_at_once,
            ) {
                assert_whole(&result);
                assert_same_contents(&result, expected);
                switch += 1;
            }
            moments += switch;
        }
    }
    assert!(moments > 400, "only {moments} moments");
}
