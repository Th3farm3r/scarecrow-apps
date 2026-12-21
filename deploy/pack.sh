#!/bin/sh
# Builds a pack for the server, the Barn's or the bot's, in the release
# container: the wallet's, the node's (Q93).
#
#   deploy/pack.sh barn        makes target/barn-<commit>.tar.gz
#   deploy/pack.sh bot         makes target/bot-<commit>.tar.gz
#
# Only committed files go in. The pack is kept only if deploy/check-pack.sh
# finds no path of the machine that built it. Needs podman or docker, and an
# x86-64 machine. deploy/pack-inside.sh does the work.
set -eu
what=${1:-}
case $what in
barn | bot) ;;
*)
    echo "deploy/pack.sh barn|bot" >&2
    exit 1
    ;;
esac
cd "$(dirname "$0")/.."

# The same image as wallet/release/build.sh's, which ci/check.sh holds to.
image=docker.io/library/rust@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85

engine=${CONTAINER_ENGINE:-$(command -v podman || command -v docker || true)}
if [ -z "$engine" ]; then
    echo "podman or docker is needed" >&2
    exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
    echo "there are changes that are not committed; the pack takes commits only" >&2
    exit 1
fi

name=$what-$(git rev-parse --short=12 HEAD)
work=$(mktemp -d)
container=
clean_up() {
    [ -z "$container" ] || "$engine" rm -f "$container" >/dev/null
    rm -rf "$work"
}
trap clean_up EXIT
mkdir "$work/source"
git archive HEAD | tar -x -C "$work/source"

# The registry turns visitors away when it is busy, so this asks a few times.
for wait in 20 60 180 0; do
    "$engine" image inspect "$image" >/dev/null 2>&1 && break
    "$engine" pull --platform linux/amd64 "$image" && break
    [ "$wait" -gt 0 ] || exit 1
    sleep "$wait"
done
container=$("$engine" create --platform linux/amd64 --workdir / \
    --env "SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)" --env "PACK_NAME=$name" \
    "$image" sh /scarecrow-pack-build/source/deploy/pack-inside.sh "$what")
"$engine" cp "$work" "$container:/scarecrow-pack-build"
"$engine" start --attach "$container"
mkdir -p target
"$engine" cp "$container:/scarecrow-pack-build/out/$name.tar.gz" "target/$name.tar.gz"

if ! sh deploy/check-pack.sh "target/$name.tar.gz"; then
    rm -f "target/$name.tar.gz"
    exit 1
fi
echo "commit $(git rev-parse HEAD)"
sha256sum "target/$name.tar.gz"
