#!/bin/sh
# Builds the Barn and packs it into one file for its server:
#
#   barn/deploy/pack.sh            makes target/barn-<commit>.tar.gz
#
# The pack holds the indexer, the site, the Node.js that runs it, and the files
# beside this script. Build it on the same kind of system as the server's.
set -eu
cd "$(dirname "$0")/../.."

[ -z "$(git status --porcelain)" ] || { echo "there are uncommitted changes"; exit 1; }
[ "$(node --version)" = "v$(cat .nvmrc)" ] || { echo "Node.js $(cat .nvmrc) is needed"; exit 1; }

name=barn-$(git rev-parse --short=12 HEAD)
export NEXT_TELEMETRY_DISABLED=1
pnpm install --frozen-lockfile
pnpm --filter @scarecrow/barn-web build
cargo build --release --locked -p barn-indexer

work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
mkdir "$work/$name"
cp target/release/barn-indexer "$work/$name/"
cp "$(node -p process.execPath)" "$work/$name/node"
cp -R barn/web/.next/standalone "$work/$name/web"
cp -R barn/deploy "$work/$name/deploy"
tar -C "$work" --owner=0 --group=0 --numeric-owner -czf "target/$name.tar.gz" "$name"
sha256sum "target/$name.tar.gz"
