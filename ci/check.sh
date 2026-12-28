#!/bin/sh
# Every check of this repository. CI runs the same script.
#
# Needs: the Rust toolchain of rust-toolchain.toml, the Node.js of .nvmrc with
# corepack, cargo-deny, cargo-audit, and on Linux the libraries Tauri names
# (webkit2gtk 4.1, gtk 3, librsvg). Its tests need nginx, WebKitWebDriver and,
# without a screen, xvfb-run.
set -eu
cd "$(dirname "$0")/.."

# Next.js reports on builds to its maker unless told not to.
export NEXT_TELEMETRY_DISABLED=1
export CI=1

step() { printf '\n== %s\n' "$1"; }

step "Versions"
[ "$(node --version)" = "v$(cat .nvmrc)" ] || {
    echo "Node.js $(cat .nvmrc) is needed, and this is $(node --version)"
    exit 1
}
pnpm install --frozen-lockfile

step "Format and lints: TypeScript, styles, JSON"
pnpm check:format

step "Types"
pnpm typecheck

step "Builds: the Barn's site and the wallet's interface"
pnpm build

step "Tests: scripts, tokens, the Barn's site, the wallet's policy"
# The site's tests run a local network, the indexer and a browser.
cargo build --locked -p barn-indexer -p local-network
pnpm --filter @scarecrow/barn-web exec playwright-core install --only-shell chromium
pnpm test

step "No third parties in what was built"
node ci/third-parties.mjs wallet/dist barn/web/.next/static barn/web/.next/server/app

step "Rust: format, lints, tests"
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
# The wallet's tests start the stand-in for the node.
cargo build --locked -p local-network
cargo test --workspace --locked

step "The wallet with the real node"
wallet/build-node.sh
cargo test --locked -p scarecrow-wallet --test real_node -- --ignored

step "The wallet program, end to end, with the keyboard alone"
# A build of its own: it holds the interface, where others ask Vite for it.
cargo build --locked -p local-network -p scarecrow-wallet --features tauri/custom-protocol
if [ -n "${DISPLAY:-}" ]; then
    pnpm --filter @scarecrow/wallet test:e2e
else
    xvfb-run --auto-servernum --server-args="-screen 0 1280x900x24" \
        pnpm --filter @scarecrow/wallet test:e2e
fi

step "Workflows: actions pinned by hash, release files only from passed runs"
python3 -I ci/check-workflows.py

step "Packs for the server: no paths of the machine that built them"
sh ci/check-packs.sh

step "Anonymity"
ci/check-anonymity.sh
sh ci/check-anonymity-cases.sh

step "Texts for people: the figures match the code"
sh ci/check-figures.sh

step "Licences and sources"
cargo deny check bans licenses sources
pnpm -r licenses list --json | node ci/js-licences.mjs

step "Advisories"
# cargo-deny joins the systems into one graph, and cargo-audit reads the whole
# lock file. So both name zbus, which a plugin for Windows would bring on Linux
# only. The exception holds while it is built for neither (Q105).
for target in x86_64-unknown-linux-gnu x86_64-pc-windows-msvc; do
    tree=$(cargo tree --locked --workspace --all-features --target "$target" --prefix none)
    if printf '%s\n' "$tree" | grep '^zbus v'; then
        echo "zbus is built for $target: the exception for RUSTSEC-2026-0724 must go"
        exit 1
    fi
done
# cargo-deny takes what crates.io said when each crate was last asked for here,
# and misses a crate withdrawn since. This asks again, and changes nothing. Its
# own "fetch index" does not (Q107).
cargo update --dry-run --quiet
cargo deny check advisories
cargo audit --ignore RUSTSEC-2026-0724
pnpm audit

printf '\nAll checks passed.\n'
