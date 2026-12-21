#!/bin/sh
# Checks deploy/check-pack.sh with small packs of known contents, and that the
# packs are built in the wallet's container with the wallet's Node.js (Q93).
set -eu
cd "$(dirname "$0")/.."
status=0

same() {
    a=$(grep -oE "$1" "$2" | head -n 1)
    b=$(grep -oE "$1" "$3" | head -n 1)
    if [ -z "$a" ] || [ "$a" != "$b" ]; then
        echo "$2 and $3 differ in $1: '$a', '$b'"
        status=1
    fi
}
same 'rust@sha256:[0-9a-f]{64}' deploy/pack.sh wallet/release/build.sh
same '[0-9a-f]{64} "\$root/tools/node.tar.xz"' deploy/pack-inside.sh wallet/release/build-inside.sh

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The examples' paths are put together here, so that the anonymity check
# finds none in this file.
home=/home win=C:

# try <name> pass|fail <file> <text>: a pack with a clean file, a library's
# example, and one more file.
try() {
    name=$1 expected=$2 file=$3 text=$4
    pack=$work/$name
    rm -rf "$pack"
    mkdir -p "$pack/bot-0/bot/src" "$pack/bot-0/bot/node_modules/.pnpm/lib@1.0.0/node_modules/lib"
    echo 'export const own = "/opt/scarecrow-bot/current";' > "$pack/bot-0/bot/src/main.ts"
    printf 'e.g. %s/user/dir or %s\\Users\\foo\\app\n' "$home" "$win" > "$pack/bot-0/bot/node_modules/.pnpm/lib@1.0.0/node_modules/lib/README.md"
    if [ -n "$file" ]; then
        mkdir -p "$(dirname "$pack/bot-0/$file")"
        printf '%s\n' "$text" > "$pack/bot-0/$file"
    fi
    tar -C "$pack" -czf "$pack.tar.gz" bot-0
    if sh deploy/check-pack.sh "$pack.tar.gz" > "$pack.out" 2>&1; then got=pass; else got=fail; fi
    if [ "$got" != "$expected" ]; then
        echo "check-pack.sh, $name: expected $expected, got $got"
        cat "$pack.out"
        status=1
    fi
}
try clean pass "" ""
try own-home fail bot/src/config.ts "const store = \"$home/someone/.local/share\";"
try own-tmp fail bot/src/config.ts 'const folder = "/tmp/build-1234/out";'
try pnpm-notes fail bot/node_modules/.modules.yaml "\"storeDir\": \"$home/someone/.local/share/pnpm/store\""
try container-in-a-library fail bot/node_modules/.pnpm/lib@1.0.0/node_modules/lib/index.js '"/scarecrow-pack-build/source/lib"'
try command-of-a-library fail bot/node_modules/.pnpm/lib@1.0.0/node_modules/.bin/lib "NODE_PATH=\"$home/someone/x/node_modules\""
try windows-user fail bot/src/config.ts "$win\\Users\\someone\\scarecrow"
try another-node fail node 'not the official program'
try indexer fail barn-indexer '/root/.cargo/registry/src/x/lib.rs'
try indexer-remapped pass barn-indexer 'cargo/registry/src/index.crates.io-0/x/lib.rs'

[ "$status" -eq 0 ] && echo "the pack check finds what it must, and passes the libraries' examples"
exit "$status"
