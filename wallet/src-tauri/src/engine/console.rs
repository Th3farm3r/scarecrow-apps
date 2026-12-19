//! The console's answers. What it may do is in `crate::console`; here each
//! command is carried out, and nothing else can be.

use std::sync::Arc;

use jsonrpsee_core::rpc_params;
use serde_json::Value;

use super::{Engine, Trouble, trouble};
use crate::console::{self, BlockRef, Command, MOST_LISTED};
use crate::export::{local_time, straw};
use crate::records::Kind;

/// The most characters of one answer.
const MOST_ANSWER: usize = 20_000;
/// An amount while amounts are hidden, as everywhere in the wallet.
const HIDDEN: &str = "•••••";
/// Said under hidden amounts.
const SHOW_AGAIN: &str = "Amounts are hidden. The eye on Home shows them again.";

/// Long lists cut to their first entries, with a word of how many more.
fn cut(value: Value) -> Value {
    match value {
        Value::Array(items) => {
            let more = items.len().saturating_sub(MOST_LISTED);
            let mut kept: Vec<Value> = items.into_iter().take(MOST_LISTED).map(cut).collect();
            if more > 0 {
                kept.push(Value::String(format!("… and {more} more")));
            }
            Value::Array(kept)
        }
        Value::Object(fields) => Value::Object(
            fields
                .into_iter()
                .map(|(key, value)| (key, cut(value)))
                .collect(),
        ),
        other => other,
    }
}

fn shown(value: Value) -> String {
    let mut text = serde_json::to_string_pretty(&cut(value)).unwrap_or_default();
    if text.len() > MOST_ANSWER {
        let mut end = MOST_ANSWER;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("\n… cut here: the answer is longer.");
    }
    text
}

impl Engine {
    /// One line of the console. `offset` is the computer's distance from UTC.
    pub async fn console(self: &Arc<Self>, line: &str, offset: i64) -> Result<String, Trouble> {
        let command = console::parse(line, |text| super::recipient(text).is_ok())
            .map_err(|refused| trouble(refused.0))?;
        self.use_now();
        let ask = |method: &'static str, params| async move {
            let node = self.connected()?;
            Ok::<_, Trouble>(shown(node.ask_as_is(method, params).await?))
        };
        match command {
            Command::Help => Ok(console::help()),
            Command::Info => ask("get_info", rpc_params![]).await,
            Command::Block(BlockRef::Height(height)) => ask("get_block", rpc_params![height]).await,
            Command::Block(BlockRef::Id(id)) => ask("get_block", rpc_params![id]).await,
            Command::Share(id) => ask("get_share", rpc_params![id]).await,
            Command::Tx(id) => ask("get_transaction", rpc_params![id]).await,
            Command::Account(address) => {
                // With amounts hidden, this wallet's own straw stays hidden here.
                if self.settings().hide_amounts
                    && self.addresses()?.iter().any(|own| own.address == address)
                {
                    return Ok(format!("That is this wallet's own address.\n{SHOW_AGAIN}"));
                }
                ask("get_account", rpc_params![address]).await
            }
            Command::Window => ask("get_share_window", rpc_params![]).await,
            Command::Pool => ask("get_pool", rpc_params![0]).await,
            Command::Balance => Ok(self.balance_lines()),
            Command::Addresses => Ok(self
                .addresses()?
                .into_iter()
                .map(|own| format!("{:<4}{}  {}", own.number, own.address, own.label))
                .collect::<Vec<_>>()
                .join("\n")),
            Command::History(from) => self.history_lines(from, offset),
            Command::Mining(switch) => {
                if let Some(on) = switch {
                    self.set_mining(on)?;
                }
                let node = self.connected()?;
                let mining = node.mining().await?;
                Ok(format!(
                    "switched {}\nthreads {}\nhashrate {} H/s\nshares found {}\nblocks found {}{}",
                    if mining.mining { "on" } else { "off" },
                    mining.threads,
                    mining.hash_rate,
                    mining.shares_found,
                    mining.blocks_found,
                    mining
                        .waits_for
                        .map(|why| format!("\nwaits for {why}"))
                        .unwrap_or_default()
                ))
            }
        }
    }

    fn balance_lines(&self) -> String {
        let Some(balance) = self.status.borrow().balance.clone() else {
            return "The balance is not read yet.".into();
        };
        let hidden = self.settings().hide_amounts;
        let straw = |wisps, sign| {
            if hidden {
                HIDDEN.to_string()
            } else {
                straw(wisps, sign)
            }
        };
        let mut lines = vec![
            format!("spendable  {} straw", straw(balance.spendable, false)),
            format!("locked     {} straw", straw(balance.locked, false)),
        ];
        if balance.waiting > 0 {
            lines.push(format!(
                "on its way {} straw",
                straw(balance.waiting, false)
            ));
        }
        for unlock in balance.unlocks.iter().take(MOST_LISTED) {
            lines.push(format!(
                "  {} straw spendable from height {}",
                straw(unlock.amount, false),
                unlock.spendable_from
            ));
        }
        if hidden {
            lines.push(SHOW_AGAIN.into());
        }
        lines.join("\n")
    }

    fn history_lines(&self, from: Option<u64>, offset: i64) -> Result<String, Trouble> {
        let hidden = self.settings().hide_amounts;
        let straw = |wisps, sign| {
            if hidden {
                HIDDEN.to_string()
            } else {
                straw(wisps, sign)
            }
        };
        let mut lines = Vec::new();
        'pages: for page in 0.. {
            let (entries, more) = self.activity(page, None, offset)?;
            for entry in entries {
                if from.is_some_and(|from| entry.height.is_some_and(|height| height < from)) {
                    break 'pages;
                }
                let sign = entry.kind == Kind::Sent;
                lines.push(format!(
                    "{}  {:<8}  {:>20}  {}{}",
                    local_time(entry.time, offset),
                    format!("{:?}", entry.kind).to_lowercase(),
                    straw(entry.amount + if sign { entry.fee } else { 0 }, sign),
                    entry
                        .height
                        .map_or_else(|| "waiting".to_string(), |height| format!("block {height}")),
                    entry
                        .other
                        .map(|other| format!("  {other}"))
                        .unwrap_or_default(),
                ));
                if lines.len() == MOST_LISTED {
                    lines.push("… and more: give a later height".into());
                    break 'pages;
                }
            }
            if !more {
                break;
            }
        }
        if lines.is_empty() {
            return Ok("Nothing yet.".into());
        }
        if hidden {
            lines.push(SHOW_AGAIN.into());
        }
        Ok(lines.join("\n"))
    }
}
