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
| `site/`         | The project website                                                        |

## Status

The Barn's indexer works (milestone A2). The Barn's site and the wallet build,
and show an empty page so far.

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
