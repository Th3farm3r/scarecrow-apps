//! The Barn's indexer. It follows one node over its read-only RPC and fills the
//! database the web site reads. Milestone A2 builds it.

fn main() {
    println!("barn-indexer {}", env!("CARGO_PKG_VERSION"));
}
