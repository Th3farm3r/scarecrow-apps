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

| Library                                 | Version                     | Licence            | Used by                         | Why                                                                                                                                                                              |
| --------------------------------------- | --------------------------- | ------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React, React DOM                        | 19.3.1                      | MIT                | both apps                       | Named in the specification                                                                                                                                                       |
| Next.js                                 | 16.5.2                      | MIT                | the Barn                        | Named in the specification. 16.5.2 came out on 2026-12-15 with fixes for five high-severity advisories, so it is taken before its 7 days.                                        |
| Tauri                                   | 2.13.0, `tauri-build` 2.8.0 | MIT or Apache-2.0  | the wallet                      | Named in the specification                                                                                                                                                       |
| `sc-crypto`, `sc-primitives`            | commit `ed318c9`            | MIT or Apache-2.0  | both                            | The node's own crates: addresses, and the treasury's                                                                                                                             |
| jsonrpsee (core, WebSocket client)      | 0.26.2                      | MIT                | both                            | The node's RPC library, at the node's version. No TLS: the node is on the same machine.                                                                                          |
| rusqlite, with SQLite built in          | 0.44.0                      | MIT, public domain | both                            | The usual SQLite library for Rust. Built in, so the version of SQLite is ours and not the system's.                                                                              |
| Tokio, Serde, tracing                   | 1.54, 1.0, 0.1              | MIT or Apache-2.0  | both                            | As in the node                                                                                                                                                                   |
| `sc-wallet`                             | commit `ed318c9`            | MIT or Apache-2.0  | the wallet                      | The node's own wallet library: phrase, keys, encrypted file, signing                                                                                                             |
| `sc-private-file`                       | commit `ed318c9`            | MIT or Apache-2.0  | the wallet                      | The node's own: files for their owner alone, as its key file is, for key copies, backups and the export (Q86)                                                                    |
| starship-battery                        | 0.12.0                      | ISC                | the wallet                      | Says whether the computer runs on its battery, on Linux, Windows and macOS                                                                                                       |
| getrandom, zeroize, hex                 | 0.4.4, 1.9.2, 0.4.3         | MIT or Apache-2.0  | the wallet                      | As in the node: random choice of the words to confirm, secrets wiped from memory, text                                                                                           |
| http                                    | 1.6.0                       | MIT or Apache-2.0  | the wallet                      | The header with the node's token, for jsonrpsee                                                                                                                                  |
| `@tauri-apps/api`                       | 2.13.0                      | MIT or Apache-2.0  | the wallet                      | How the interface calls the native side, from the makers of Tauri                                                                                                                |
| Tauri's tray, through `libappindicator` | 0.10                        | MIT or Apache-2.0  | the wallet                      | A part of Tauri that is switched on. The library for it is the system's, and the wallet runs without it.                                                                         |
| qrcodegen                               | 1.8.0                       | MIT                | the wallet                      | Makes the QR code of an address. No dependencies, and no image library: the interface draws it.                                                                                  |
| `tauri-plugin-notification`, on Windows | 2.8.1                       | MIT or Apache-2.0  | the wallet                      | Notifications on Windows, from the makers of Tauri. Adds 8 crates there. Its Linux side would add 37, so Linux doesn't use it (Q80); they are in Cargo.lock but never built.     |
| `gio`, on Linux                         | 0.22.11                     | MIT                | the wallet                      | Notifications on Linux, over the session bus. Already built for GTK; now named by the wallet itself.                                                                             |
| `windows-sys`, on Windows               | 0.61.2                      | MIT or Apache-2.0  | the wallet                      | For "only when I'm away", in `wallet/away` (Q80), and the node's job, in `wallet/tied` (Q84). Already built for Tauri; no crate is added.                                        |
| `libc`, on Linux                        | 0.2.191                     | MIT or Apache-2.0  | the wallet                      | Ends the node with a wallet that is killed, in `wallet/tied` (Q84). Already built for Tokio; no crate is added.                                                                  |
| sha2                                    | 0.11.3                      | MIT or Apache-2.0  | the wallet                      | The checksums on the About screen                                                                                                                                                |
| dunce                                   | 1.0.5                       | CC0 or Apache-2.0  | the wallet                      | The path shown, without the `\\?\` that Windows puts before a canonical path (Q89).                                                                                              |
| chacha20poly1305, hkdf, sha3            | 0.11.0, 0.13.0, 0.12.0      | MIT or Apache-2.0  | the wallet                      | Seal the backup file under a key from the 24 words. The node's key file uses the same, at the same versions, so nothing new is built.                                            |
| ureq, with rustls                       | 3.6.0                       | MIT or Apache-2.0  | the wallet                      | Asks GitHub for the newest release when the button is pressed, and nothing else                                                                                                  |
| marked                                  | 18.4.1                      | MIT                | the website, the wallet's build | Turns the documentation's Markdown into pages when they are made, and into the wallet's help when it is built. No dependencies, and nothing of it is in the pages or the wallet. |
| discord.js                              | 14.28.1                     | Apache-2.0         | the bot                         | The usual Discord library for Node.js: the gateway, its limits and its reconnects                                                                                                |
| `@anthropic-ai/sdk`                     | 1.19.0                      | MIT                | the bot                         | The model provider's own library                                                                                                                                                 |
| `@scure/bip39`                          | 2.5.0                       | MIT                | the bot                         | The list of the 2,048 words, so that the bot notices a recovery phrase in a message.                                                                                             |

`sharp`, an optional part of Next.js that resizes images, is left out: the Barn
needs no resizing, and its library is under the LGPL.

## What the packages are made with

Each download is checked against its SHA-256 in `wallet/release`.

| Tool                       | Version             | Why                                                                                      |
| -------------------------- | ------------------- | ---------------------------------------------------------------------------------------- |
| Debian's packages          | 12, of 2026-12-15   | WebKit, GTK and the tools to pack, from one day of `snapshot.debian.org`                 |
| linuxdeploy                | 1-alpha-20251107-1  | Collects the libraries of the AppImage                                                   |
| Tauri's GTK script for it  | of Tauri's CLI 2.13 | Collects what GTK loads by itself                                                        |
| AppImage's `type2-runtime` | 20251108            | The first part of the AppImage, which opens the rest. MIT, with parts of other licences. |
| NSIS, with Tauri's plugin  | 3.13, 0.6.1         | The installer. Both are checked by SHA-256: NSIS here (Q88), the plugin by Tauri.        |

The AppImage brings Debian's WebKit, GTK and what they need, unchanged but for
the paths in them. Many are under the LGPL. Their licences are in the AppImage's
`usr/share/doc`, and their source is on `snapshot.debian.org` at the same day.

## Licences beyond MIT and Apache-2.0

- **MPL-2.0:** the HTML and CSS readers inside Tauri, used unchanged. The
  licence asks that changes to those files be published, and there are none.
  `lightningcss`, which Vite uses to build, is not in what is shipped.
- **Unicode-3.0, Zlib, BSD-3-Clause, ISC, Apache-2.0 with the LLVM
  exception:** permissive, and they ask for their text to be kept.
- **CC0-1.0:** a dedication to the public domain. It covers `bip39` and
  `bitcoin_hashes`, which `sc-wallet` uses for the recovery phrase.
- **CDLA-Permissive-2.0:** `webpki-roots`, Mozilla's list of certificate
  authorities as data. It checks that the wallet talks to GitHub.
- **CC-BY-4.0:** `caniuse-lite`, data that Next.js uses when it builds.

## Fonts

Bundled in `ui/fonts`, each under the SIL Open Font License 1.1.

| Font                    | Source                            | Used for                            |
| ----------------------- | --------------------------------- | ----------------------------------- |
| Rokkitt, Libre Franklin | The project website               | Headings, text                      |
| IBM Plex Mono           | `@fontsource/ibm-plex-mono` 5.3.2 | IDs and addresses, as in the mockup |

## Only in tests

The local network in `testing/` runs real nodes for the tests: `sc-net`, `sc-node`, `sc-chain`,
`sc-sharechain` and `sc-pow` from the node's repository, at the same commit. They bring in libp2p,
and with it `paste`, which is no longer maintained (RUSTSEC-2024-0436).

The bot's tests run a small Discord of their own, with `ws` 8.23.2 as its gateway. The bot's
database is the SQLite built into Node.js.
