#!/bin/sh
# Packs the bot into one file for its server:
#
#   bot/deploy/pack.sh             makes target/bot-<commit>.tar.gz
#
# The pack holds the bot, its libraries, the Node.js that runs it, and the text
# of the website, which it answers from.
set -eu
cd "$(dirname "$0")/../.."

[ -z "$(git status --porcelain)" ] || { echo "there are uncommitted changes"; exit 1; }
[ "$(node --version)" = "v$(cat .nvmrc)" ] || { echo "Node.js $(cat .nvmrc) is needed"; exit 1; }

name=bot-$(git rev-parse --short=12 HEAD)
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
mkdir -p target "$work/$name/site" "$work/$name/site-pages"
pnpm --filter @scarecrow/bot --prod --legacy deploy "$work/$name/bot"
cp "$(node -p process.execPath)" "$work/$name/node"
cp site/index.html "$work/$name/site/"
cp -R site-pages/docs site-pages/strawpaper.md "$work/$name/site-pages/"
tar -C "$work" --owner=0 --group=0 --numeric-owner -czf "target/$name.tar.gz" "$name"
sha256sum "target/$name.tar.gz"
