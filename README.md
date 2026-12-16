# Scarecrow apps

The apps of [Scarecrow](https://github.com/Th3farm3r/scarecrow), an
experimental proof-of-work blockchain. They run on the test network only, and
its coins have no value.

| Folder          | Holds                                                                      |
| --------------- | -------------------------------------------------------------------------- |
| `ui/`           | The theme tokens, fonts and components both apps share                     |
| `barn/indexer/` | The service that follows a node and fills the Barn's database              |
| `barn/web/`     | The Barn, the public block explorer                                        |
| `wallet/`       | The Scarecrow wallet: a wallet, a full node and a miner in one desktop app |
| `testing/`      | A local network of nodes, for the tests of both                            |
| `site/`         | The project website                                                        |

## Status

The Barn works on a local network: its indexer (milestone A2) and its site
(milestone A3). The wallet's native side works and is tested (milestone A4).
Its window shows an empty page so far.

## Building

You need the Rust toolchain of `rust-toolchain.toml`, which `rustup` installs
by itself, and Node.js at the version in `.nvmrc`, with `corepack enable pnpm`.
On Debian or Ubuntu, the wallet also needs `libwebkit2gtk-4.1-dev` and
`librsvg2-dev`.

```
pnpm install
pnpm build
cargo build
```

`ci/check.sh` runs every check. It also needs `cargo-deny` and `cargo-audit`.

## The Barn's indexer

It follows one node on the same machine and keeps that node's best chain in a
SQLite database:

```
scarecrowd --rpc-public 127.0.0.1:28282
barn-indexer --node 127.0.0.1:28282 --database barn.db
```

It can be stopped at any time and goes on from where it was. `--rebuild`
empties the database and fills it again from the genesis block on. The tables
are in `barn/indexer/src/schema.sql`.

It also raises and clears the hashrate warnings. `barn/indexer/warnings.json`
holds their thresholds, and `--warnings <file>` takes others.

Its tests run networks of real nodes on
127.0.0.1, with a stand-in for RandomX, and take some minutes.

## The Barn's site

It reads the indexer's database and asks the same node for balances:

```
pnpm --filter @scarecrow/barn-web build
BARN_DATABASE="$PWD/barn.db" BARN_NODE=http://127.0.0.1:28282 \
    HOSTNAME=127.0.0.1 PORT=28300 \
    node barn/web/.next/standalone/barn/web/server.js
```

`BARN_URL` is its public address, for the sitemap. The pages need no
JavaScript: with it, they follow the chain by themselves.

The same data is at `/api`, read-only:

| Path                      | Gives                                                                             |
| ------------------------- | --------------------------------------------------------------------------------- |
| `/api/status`             | Height, difficulties, hashrate, the newest blocks and shares, the current warning |
| `/api/blocks?below=`      | Blocks, newest first                                                              |
| `/api/block/<height, ID>` | A block with its transactions and payouts                                         |
| `/api/share/<ID>`         | A share with its uncles                                                           |
| `/api/transaction/<ID>`   | A transaction, in a block or waiting                                              |
| `/api/address/<address>`  | Balance, locks, activity. `?page=`, and `?show=transfers`, `payouts` or `unlocks` |
| `/api/field`              | Each miner's part of the payout window, and the largest over time                 |
| `/api/treasury`           | Balance and daily income                                                          |
| `/api/warnings`           | The hashrate warnings that stand, all so far, and the deep reorganizations        |
| `/api/search?q=`          | The path of the page that shows it                                                |
| `/api/events`             | Server-sent events: `share`, `block`, `warning`, `reorganization`                 |

Amounts are strings of wisps, 100,000,000 to a straw. One address may ask 120
times a minute.

Its tests start a local network, the indexer and the built site, and open it in
Chromium, which `pnpm --filter @scarecrow/barn-web exec playwright-core install
--only-shell chromium` fetches. [barn/deploy](barn/deploy/README.md) says how to
put the Barn online.

## The wallet

`wallet/src-tauri` is everything that touches keys, the node and the network:

| File          | Does                                                                  |
| ------------- | --------------------------------------------------------------------- |
| `engine.rs`   | Ties the others together: addresses, sending, mining, locking         |
| `vault.rs`    | The recovery phrase and the keys, in memory only while it is unlocked |
| `records.rs`  | Addresses, labels and activity in a SQLite database, with no secrets  |
| `sidecar.rs`  | Starts, watches and ends the bundled node                             |
| `node.rs`     | Talks to a node's RPC on this computer                                |
| `commands.rs` | What the interface may ask for. There is nothing else it can reach.   |

The wallet starts the `scarecrowd` beside its own program.
`wallet/build-node.sh` builds it into `target/node/bin`, from the commit of the
node's repository that `Cargo.toml` names.

Its tests run whole wallets on a local network. They need
`cargo build -p local-network` first.

## Rules

- Nothing loads from a third party when an app runs: no fonts, scripts,
  images or analytics. `ci/third-parties.mjs` checks what was built.
- Anything that decides whether a block, share or transaction is valid stays
  in the node's repository.
- Questions the specification leaves open are in [DECISIONS.md](DECISIONS.md),
  and every library in [DEPENDENCIES.md](DEPENDENCIES.md).

The code is licensed under [MIT](LICENSE-MIT) or
[Apache-2.0](LICENSE-APACHE), at your choice. The fonts are under the SIL Open
Font License: see `ui/fonts`. Report security problems as the node's
[SECURITY.md](https://github.com/Th3farm3r/scarecrow/blob/main/SECURITY.md)
says.
