#!/bin/sh
# Fails if a pack for the server holds a path of the machine that built it
# (Q93). The packs are built in the release container (deploy/pack.sh), but
# this checks any pack, however it was built:
#
#   deploy/check-pack.sh <pack.tar.gz>
#
# - Every file, the libraries' included, must not name the container's own
#   folders, which have names nothing else uses.
# - Our files must not name a home folder, /root, /tmp, a Windows user's
#   folder or Cargo's and rustup's folders. The libraries' own files, as their
#   authors published them, are left out of this one: some show such paths as
#   examples. A file a library writes when it is installed is ours.
# - The programs we compile must pass wallet/release/check-paths.sh.
# - Node.js must be the official program, by its SHA-256: it holds the paths
#   of the machine Node.js was built on, which are not ours.
set -eu
here=$(dirname "$0")
pack=$1

# Node.js 24.24.0 for Linux x86-64: bin/node from the archive that
# wallet/release/build-inside.sh and deploy/pack-inside.sh check by its SHA-256.
official_node=33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar -xzf "$pack" -C "$work"
cd "$work"
status=0
fail() {
    echo "$1"
    status=1
}

# The container's folders (deploy/pack-inside.sh).
found=$(grep -rlaF -e /scarecrow-pack-build . || true)
[ -z "$found" ] || fail "these name the container's folders:
$found"

machine='/(home|Users)/[A-Za-z0-9._-]+/|/root/|/tmp/[A-Za-z0-9._-]+/|[A-Za-z]:[\\/]+Users[\\/]|\.cargo/registry|\.cargo/git|\.rustup/|/usr/local/cargo/'
# A library's files as published: node_modules/.pnpm/<package>/node_modules/<name>/…,
# but not the commands that pnpm writes into .bin folders.
ours=$(find . -type f ! -name node -print | awk '
    /\/node_modules\/\.pnpm\/[^/]+\/node_modules\// && !/\/\.bin\// { next }
    { print }')
found=$(echo "$ours" | tr '\n' '\0' | xargs -0 grep -laE "$machine" || true)
[ -z "$found" ] || fail "these name a folder of the machine that built them:
$found"

for program in $(find . -type f -name node); do
    sum=$(sha256sum "$program" | cut -d' ' -f1)
    [ "$sum" = "$official_node" ] || fail "$program is not the official Node.js: $sum"
done

for program in $(find . -type f -name barn-indexer); do
    sh "$OLDPWD/$here/../wallet/release/check-paths.sh" "$program" >/dev/null ||
        fail "$program holds a path (wallet/release/check-paths.sh)"
done

[ "$status" -eq 0 ] && echo "${pack##*/}: no paths of the machine that built it"
exit "$status"
