#!/bin/sh
# Builds the wallet's Linux packages of the current commit in a container, so
# that anyone gets the same bytes: an AppImage and a .deb. Needs podman or
# docker, and an x86-64 machine.
#
#   wallet/release/build.sh [output directory, default: target/wallet-release]
#
# Only committed files go in. The container image is pinned by its digest, the
# system's packages by a day of Debian's archive, and every other download by
# its checksum. wallet/release/build-inside.sh does the work.
set -eu
cd "$(dirname "$0")/../.."

# docker.io/library/rust:1.100.1-bookworm, for linux/amd64: the image that the
# node's release is built in.
image=docker.io/library/rust@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85

out=${1:-target/wallet-release}
engine=${CONTAINER_ENGINE:-$(command -v podman || command -v docker || true)}
if [ -z "$engine" ]; then
    echo "podman or docker is needed" >&2
    exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
    echo "there are changes that are not committed; the build uses commits only" >&2
    exit 1
fi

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
    --env "SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)" \
    "$image" sh /wallet/source/wallet/release/build-inside.sh)
"$engine" cp "$work" "$container:/wallet"
"$engine" start --attach "$container"
mkdir -p "$out"
"$engine" cp "$container:/wallet/out/." "$out"

echo "commit $(git rev-parse HEAD)"
cat "$out/SHA256SUMS-linux" "$out/PROGRAMS-SHA256SUMS-linux"
