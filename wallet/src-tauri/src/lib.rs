//! The native side of the Scarecrow wallet. It does everything that touches
//! keys, the node or the network. The interface only displays and asks,
//! through the commands in [`commands`].

pub mod about;
pub mod autostart;
pub mod backup;
pub mod commands;
pub mod console;
pub mod engine;
pub mod export;
pub mod instance;
pub mod node;
pub mod notify;
pub mod pages;
pub mod power;
pub mod private;
pub mod rates;
pub mod records;
pub mod settings;
pub mod sidecar;
pub mod status;
pub mod vault;
pub mod webcost;
pub mod window;
