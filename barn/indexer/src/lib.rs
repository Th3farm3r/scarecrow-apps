//! The Barn's indexer: it follows one node over its read-only RPC and keeps
//! that node's best chain in a SQLite database, which the web site reads.
//!
//! - [`node`] asks the node.
//! - [`database`] holds the tables and what is written to them.
//! - [`warnings`] measures how mining is spread, and raises the hashrate
//!   warnings.
//! - [`follow`] brings the database to the node's best chain.
//!
//! Nothing here decides whether a block, share or transaction is valid. The
//! node has done that, and the indexer records what the node says.

pub mod database;
pub mod follow;
pub mod node;
pub mod warnings;
