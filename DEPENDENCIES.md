# Dependencies

Every version is exact, and the lockfiles are committed. A JavaScript package
must have been public for 7 days before it is taken, and none may run a script
when it is installed (`pnpm-workspace.yaml`).

## Tools

| Tool                        | Version      | Why                                                                                      |
| --------------------------- | ------------ | ---------------------------------------------------------------------------------------- |
| Rust                        | 1.100.1      | The node's toolchain                                                                     |
| Node.js                     | 24.24.0      | The long-term support line                                                               |
| pnpm                        | 12.28.0      | Named in the specification                                                               |
| TypeScript                  | 6.0.3        | See Q7 in DECISIONS.md                                                                   |
| Biome                       | 2.6.10       | Formatter and linter in one program with no dependencies, accessibility rules included.  |
| Vitest                      | 5.1.2        | Tests of TypeScript code. Other tests use the runner built into Node.js.                 |
| Vite, with its React plugin | 8.4.2, 6.3.1 | Builds the wallet's interface, as Tauri's own template does                              |
| playwright-core             | 1.65.2       | Opens the built site in Chromium for the tests. It names the exact build of the browser. |
| cargo-deny, cargo-audit     | current      | Licences, sources and advisories                                                         |

## Libraries

| Library                            | Version                     | Licence            | Used by     | Why                                                                                                                                       |
| ---------------------------------- | --------------------------- | ------------------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| React, React DOM                   | 19.3.1                      | MIT                | both apps   | Named in the specification                                                                                                                |
| Next.js                            | 16.5.2                      | MIT                | the Barn    | Named in the specification. 16.5.2 came out on 2026-12-15 with fixes for five high-severity advisories, so it is taken before its 7 days. |
| Tauri                              | 2.13.0, `tauri-build` 2.8.0 | MIT or Apache-2.0  | the wallet  | Named in the specification                                                                                                                |
| `sc-crypto`, `sc-primitives`       | commit `600516f`            | MIT or Apache-2.0  | the indexer | The node's own crates: addresses, and the treasury's                                                                                      |
| jsonrpsee (core, WebSocket client) | 0.26.2                      | MIT                | the indexer | The node's RPC library, at the node's version. No TLS: the node is on the same machine.                                                   |
| rusqlite, with SQLite built in     | 0.44.0                      | MIT, public domain | the indexer | The usual SQLite library for Rust. Built in, so the version of SQLite is ours and not the system's.                                       |
| Tokio, Serde, tracing              | 1.54, 1.0, 0.1              | MIT or Apache-2.0  | the indexer | As in the node                                                                                                                            |

`sharp`, an optional part of Next.js that resizes images, is left out: the Barn
needs no resizing, and its library is under the LGPL.

## Licences beyond MIT and Apache-2.0

- **MPL-2.0:** the HTML and CSS readers inside Tauri, used unchanged. The
  licence asks that changes to those files be published, and there are none.
  `lightningcss`, which Vite uses to build, is not in what is shipped.
- **Unicode-3.0, Zlib, BSD-3-Clause, ISC, Apache-2.0 with the LLVM
  exception:** permissive, and they ask for their text to be kept.
- **CC-BY-4.0:** `caniuse-lite`, data that Next.js uses when it builds.

## Fonts

Bundled in `ui/fonts`, each under the SIL Open Font License 1.1.

| Font                    | Source                            | Used for                            |
| ----------------------- | --------------------------------- | ----------------------------------- |
| Rokkitt, Libre Franklin | The project website               | Headings, text                      |
| IBM Plex Mono           | `@fontsource/ibm-plex-mono` 5.3.2 | IDs and addresses, as in the mockup |

## Only in tests

The indexer's tests run real nodes: `sc-net`, `sc-node`, `sc-chain`,
`sc-sharechain` and `sc-pow` from the node's repository, at the same commit. They bring in libp2p,
and with it `paste`, which is no longer maintained (RUSTSEC-2024-0436).
