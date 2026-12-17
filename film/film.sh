#!/bin/bash
# Films a video with the real wallet and the real node, in a container without
# any network. A second node in it has the address of a seed, so the wallet
# finds it as it finds the test network, and nothing reaches the real one.
#
#   film/film.sh <script, such as mine.mjs> <the wallet's .deb> <folder for the video>
#
# PEER_ADDRESS is whose address the second node mines for before the film, or
# PEER_CHAIN names a chain made by chain.sh, which it starts from.
set -euo pipefail
apps=$(realpath "$(dirname "$0")/.."); script=$1; out=$(realpath "$3")
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
dpkg-deb -x "$2" "$work/deb"
mkdir -p "$work/apps/wallet" "$work/apps/barn/web" "$work/apps/run/debug"
cp -r "$apps/film" "$work/apps/"; cp -r "$apps/wallet/e2e" "$work/apps/wallet/"; cp -r "$apps/barn/web/test" "$work/apps/barn/web/"
cp "$work/deb/usr/bin/scarecrow-wallet" "$work/apps/run/debug/"
cp "$work/deb/usr/bin/scarecrowd" "$work/apps/run/debug/stand-in-scarecrowd"
chmod -R a+rX "$work"
podman build --quiet --tag scarecrow-film "$apps/film" >/dev/null
id=$(nice -n 19 podman create --network none --cap-add NET_ADMIN,SYS_ADMIN --hostname film --shm-size 1g --cpus 5 --memory 8g \
    -e PEER_ADDRESS="${PEER_ADDRESS:-}" -v "$work/apps:/apps:ro" ${PEER_CHAIN:+-v "$(realpath "$PEER_CHAIN"):/chain.tar.gz:ro"} -v "$(command -v node):/usr/local/bin/node:ro" \
    -v "$work/deb:/deb:ro" scarecrow-film bash /apps/film/inside.sh "$script")
trap 'podman rm -f "$id" >/dev/null 2>&1; rm -rf "$work"' EXIT
podman start --attach "$id"
podman cp "$id:/out/." "$out/"
