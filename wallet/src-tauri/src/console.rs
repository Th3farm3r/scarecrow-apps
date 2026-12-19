//! The console's commands. It is not a way to the RPC: each command is known
//! here by name, what follows it is checked, and everything else is refused.
//! None of them sends, signs, shows or takes words, takes a passphrase, or
//! sets the address that mining pays to: `mining on` uses the wallet's own.

/// The longest line the console reads.
pub const MOST_LINE: usize = 200;
/// No command has more than this many parts. The page neither shows nor keeps
/// a longer line, whatever is in it.
pub const MOST_PARTS: usize = 3;
/// From this many parts on, a line is taken for a pasted recovery phrase.
pub const PHRASE_PARTS: usize = 12;

/// The parts of a line, between spaces, commas or semicolons: as the page
/// counts them.
pub fn parts_of(line: &str) -> usize {
    line.split(|c: char| c.is_whitespace() || c == ',' || c == ';')
        .filter(|part| !part.is_empty())
        .count()
}
/// The most entries an answer lists.
pub const MOST_LISTED: usize = 50;

/// A block by its height or its ID.
#[derive(Debug, PartialEq, Eq)]
pub enum BlockRef {
    Height(u64),
    Id(String),
}

#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    Help,
    Info,
    Block(BlockRef),
    Share(String),
    Tx(String),
    Account(String),
    Window,
    Pool,
    Balance,
    Addresses,
    History(Option<u64>),
    Mining(Option<bool>),
}

/// The commands, what each takes, and what it says; `help` lists them.
pub const COMMANDS: &[(&str, &str, &str)] = &[
    ("info", "", "The node's state: height, peers, difficulties"),
    (
        "block",
        "<height or ID>",
        "A block, its transfers and what it paid",
    ),
    ("share", "<ID>", "A share and its uncles"),
    ("tx", "<ID>", "Where a transfer is"),
    (
        "account",
        "<address>",
        "An address's balance and what is locked",
    ),
    ("window", "", "The payout window, summed by miner"),
    ("pool", "", "Transfers that wait for a block"),
    ("balance", "", "What you can spend, and what unlocks when"),
    ("addresses", "", "Your addresses and their labels"),
    ("history", "[from height]", "Your transfers and payouts"),
    ("mining", "[on or off]", "The miner's state, or its switch"),
];

/// Commands people are talked into typing, with the plain reason they do
/// not exist here.
const NEVER: &[(&str, &str)] = &[
    (
        "send",
        "Nothing typed here sends straw. Send is on its own screen.",
    ),
    (
        "transfer",
        "Nothing typed here sends straw. Send is on its own screen.",
    ),
    (
        "submit_transaction",
        "Nothing typed here sends straw. Send is on its own screen.",
    ),
    ("sign", "Nothing typed here signs anything."),
    ("words", "Nothing here shows or takes your 24 words."),
    ("phrase", "Nothing here shows or takes your 24 words."),
    ("seed", "Nothing here shows or takes your 24 words."),
    ("mnemonic", "Nothing here shows or takes your 24 words."),
    ("recovery", "Nothing here shows or takes your 24 words."),
    ("restore", "Nothing here shows or takes your 24 words."),
    ("export", "Nothing here gives out keys."),
    ("dumpprivkey", "Nothing here gives out keys."),
    ("key", "Nothing here gives out keys."),
    ("keys", "Nothing here gives out keys."),
    ("passphrase", "Nothing here takes your passphrase."),
    ("password", "Nothing here takes your passphrase."),
    ("unlock", "Nothing here takes your passphrase."),
    (
        "start_mining",
        "Mining pays only to this wallet. Use mining on.",
    ),
    ("stop", "The node is stopped from the Overview tab."),
];

/// Why a line is refused, in plain words.
#[derive(Debug, PartialEq, Eq)]
pub struct Refused(pub String);

fn refused(text: impl Into<String>) -> Refused {
    Refused(text.into())
}

fn id_of(text: &str, what: &str) -> Result<String, Refused> {
    let text = text.to_ascii_lowercase();
    if text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(text)
    } else {
        Err(refused(format!("{what} is 64 hexadecimal digits.")))
    }
}

/// Reads a line. `is_address` says whether a text is an address of this
/// network.
pub fn parse(line: &str, is_address: impl Fn(&str) -> bool) -> Result<Command, Refused> {
    // Twelve parts or more is somebody pasting a recovery phrase, numbered,
    // with commas or capitals as it may be: nothing here takes it. This is
    // looked at before the length, so a long phrase gets this answer too.
    let counted = parts_of(line);
    if counted >= PHRASE_PARTS {
        return Err(refused(
            "That looks like the words of a recovery phrase. Nothing here takes them. Whoever asked you to paste them wants your straw.",
        ));
    }
    if counted > MOST_PARTS {
        return Err(refused(
            "A command has at most two parts after its name. Type help for the list.",
        ));
    }
    if line.chars().count() > MOST_LINE {
        return Err(refused(format!(
            "A command has at most {MOST_LINE} characters."
        )));
    }
    let parts: Vec<&str> = line.split_whitespace().collect();
    let Some((name, rest)) = parts.split_first() else {
        return Err(refused("Type a command, or help."));
    };
    let name = name.to_ascii_lowercase();
    if let Some((_, why)) = NEVER.iter().find(|(never, _)| *never == name) {
        return Err(refused(*why));
    }
    let none = |command: Command| {
        if rest.is_empty() {
            Ok(command)
        } else {
            Err(refused(format!("{name} takes nothing after it.")))
        }
    };
    let one = || match rest {
        [one] => Ok(*one),
        [] => Err(refused(format!(
            "{name} needs something after it. Type help."
        ))),
        _ => Err(refused(format!("{name} takes one thing after it."))),
    };
    match name.as_str() {
        "help" => none(Command::Help),
        "info" => none(Command::Info),
        "window" => none(Command::Window),
        "pool" => none(Command::Pool),
        "balance" => none(Command::Balance),
        "addresses" => none(Command::Addresses),
        "block" => {
            let what = one()?;
            match what.parse::<u64>() {
                Ok(height) if what.bytes().all(|byte| byte.is_ascii_digit()) => {
                    Ok(Command::Block(BlockRef::Height(height)))
                }
                _ => Ok(Command::Block(BlockRef::Id(id_of(
                    what,
                    "A block is a height, or an ID that",
                )?))),
            }
        }
        "share" => Ok(Command::Share(id_of(one()?, "A share's ID")?)),
        "tx" => Ok(Command::Tx(id_of(one()?, "A transfer's ID")?)),
        "account" => {
            let address = one()?;
            if is_address(address) {
                Ok(Command::Account(address.to_owned()))
            } else {
                Err(refused("That is not an address of the test network."))
            }
        }
        "history" => match rest {
            [] => Ok(Command::History(None)),
            [from] => from
                .parse()
                .ok()
                .filter(|_| from.bytes().all(|byte| byte.is_ascii_digit()))
                .map(|from| Command::History(Some(from)))
                .ok_or_else(|| refused("history takes a height, or nothing.")),
            _ => Err(refused("history takes a height, or nothing.")),
        },
        "mining" => match rest {
            [] => Ok(Command::Mining(None)),
            ["on"] => Ok(Command::Mining(Some(true))),
            ["off"] => Ok(Command::Mining(Some(false))),
            _ => Err(refused(
                "mining takes on or off, and nothing else. It always pays this wallet.",
            )),
        },
        _ => Err(refused(format!(
            "There is no command {} here. Type help.",
            shown(&name)
        ))),
    }
}

/// A name as it is repeated back: short, and only plain characters.
fn shown(name: &str) -> String {
    let plain: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(24)
        .collect();
    if plain.is_empty() {
        "like that".into()
    } else {
        format!("\"{plain}\"")
    }
}

/// The list `help` gives.
pub fn help() -> String {
    COMMANDS
        .iter()
        .map(|(name, takes, does)| format!("{:<24}{does}", format!("{name} {takes}")))
        .chain(std::iter::once(format!(
            "{:<24}Empties this screen",
            "clear"
        )))
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "00000000000000000000000000000000000000000000000000000000000000ab";

    fn read(line: &str) -> Result<Command, Refused> {
        parse(line, |text| text.starts_with("tscrw1") && text.len() > 20)
    }

    #[test]
    fn the_commands_are_read() {
        assert_eq!(read("info"), Ok(Command::Info));
        assert_eq!(
            read("  BLOCK   7412 "),
            Ok(Command::Block(BlockRef::Height(7412)))
        );
        assert_eq!(
            read(&format!("block {}", ID.to_uppercase())),
            Ok(Command::Block(BlockRef::Id(ID.into())))
        );
        assert_eq!(read(&format!("tx {ID}")), Ok(Command::Tx(ID.into())));
        assert_eq!(read(&format!("share {ID}")), Ok(Command::Share(ID.into())));
        assert_eq!(
            read("account tscrw1qqqqqqqqqqqqqqqqqqqq"),
            Ok(Command::Account("tscrw1qqqqqqqqqqqqqqqqqqqq".into()))
        );
        assert_eq!(read("history"), Ok(Command::History(None)));
        assert_eq!(read("history 100"), Ok(Command::History(Some(100))));
        assert_eq!(read("mining"), Ok(Command::Mining(None)));
        assert_eq!(read("mining on"), Ok(Command::Mining(Some(true))));
        assert_eq!(read("mining off"), Ok(Command::Mining(Some(false))));
        assert!(help().contains("history [from height]"));
    }

    #[test]
    fn each_forbidden_thing_is_refused() {
        for line in [
            "send tscrw1qqqqqqqqqqqqqqqqqqqq 100",
            "transfer tscrw1qqqqqqqqqqqqqqqqqqqq 1",
            "submit_transaction 00ff",
            "sign 00ff",
            "words",
            "phrase",
            "seed",
            "export",
            "dumpprivkey tscrw1qqqqqqqqqqqqqqqqqqqq",
            "passphrase hunter2",
            "unlock hunter2",
            "start_mining tscrw1qqqqqqqqqqqqqqqqqqqq",
            "stop",
        ] {
            assert!(read(line).is_err(), "{line}");
        }
        // Mining always pays this wallet: no address, no threads.
        assert!(read("mining on tscrw1qqqqqqqqqqqqqqqqqqqq").is_err());
        assert!(read("mining on 12").is_err());
        // The RPC's own methods are not commands.
        for method in [
            "get_info",
            "get_block 1",
            "ban_peer somebody",
            "set_upload_limit 0",
        ] {
            assert!(read(method).is_err(), "{method}");
        }
    }

    #[test]
    fn a_phrase_in_any_form_gets_the_warning() {
        let warned = |line: &str| matches!(read(line), Err(Refused(why)) if why.starts_with("That looks like the words of a recovery phrase"));
        let words = "legal winner thank year wave sausage worth useful legal winner thank year";
        assert!(warned(words));
        let numbered = words
            .split(' ')
            .enumerate()
            .map(|(at, word)| format!("{}. {word}", at + 1))
            .collect::<Vec<_>>()
            .join(" ");
        assert!(warned(&numbered));
        assert!(warned(&words.replace(' ', ",")));
        assert!(warned(&words.replace(' ', ", ")));
        assert!(warned(&words.to_uppercase()));
        assert!(warned(
            "Legal winner thank year wave sausage worth useful legal winner thank year."
        ));
        // Twenty-four words with their numbers are far over 200 characters,
        // and still get the warning, not the answer about length.
        let long = format!("{numbered} {numbered}");
        assert!(long.chars().count() > MOST_LINE);
        assert!(warned(&long));
        // Four to eleven parts: refused, as no command has them.
        assert!(
            matches!(read("history 7400 now please"), Err(Refused(why)) if why.contains("two parts"))
        );
        assert_eq!(parts_of("mining on"), 2);
        assert_eq!(parts_of("a,b;c  d"), 4);
    }

    #[test]
    fn a_pasted_phrase_is_not_repeated() {
        let phrase = "legal winner thank year wave sausage worth useful legal winner thank year";
        let Err(Refused(why)) = read(phrase) else {
            panic!("taken")
        };
        assert!(!why.contains("legal") && !why.contains("winner"), "{why}");
        let Err(Refused(why)) = read("abandon") else {
            panic!("taken")
        };
        assert!(why.contains("abandon"), "a single unknown word is named");
        let Err(Refused(why)) = read("<script>alert(1)</script>") else {
            panic!("taken")
        };
        assert!(!why.contains('<'), "{why}");
    }

    #[test]
    fn what_follows_is_checked() {
        assert!(read("info now").is_err());
        assert!(read("block").is_err());
        assert!(read("block 1 2").is_err());
        assert!(read("block -1").is_err());
        assert!(read("block 12ab").is_err());
        assert!(read("tx 1234").is_err());
        assert!(read("account somebody").is_err());
        assert!(read("history +5").is_err());
        assert!(read(&"info ".repeat(50)).is_err());
        assert!(read("").is_err());
    }
}
