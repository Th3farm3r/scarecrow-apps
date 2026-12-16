#!/usr/bin/env bash
# Builds the node that the wallet brings along, from the commit of the node
# repository that Cargo.toml names, with that repository's own lock file. It
# ends up in target/node/bin.
set -euo pipefail
cd "$(dirname "$0")/.."
commit=$(sed -n 's/^sc-node = .*rev = "\([0-9a-f]*\)".*/\1/p' Cargo.toml)
[ ${#commit} = 40 ] || { echo "Cargo.toml names no commit for sc-node" >&2; exit 1; }
cargo install --quiet --locked --root target/node \
    --git https://github.com/Th3farm3r/scarecrow --rev "$commit" --bin scarecrowd sc-node
