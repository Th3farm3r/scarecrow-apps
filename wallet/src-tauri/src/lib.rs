//! The native side of the Scarecrow wallet. It does everything that touches
//! keys, the node or the network. The interface only displays and asks,
//! through the commands in [`commands`].

pub mod commands;
pub mod engine;
pub mod node;
pub mod power;
pub mod records;
pub mod settings;
pub mod sidecar;
pub mod status;
pub mod vault;
