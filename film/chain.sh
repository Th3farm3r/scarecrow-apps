#!/bin/bash
# Makes a private chain for the films, with real mining, in a container without
# any network. The miners take turns, so that the payout window holds miners of
# different sizes, and no more than 2 threads mine at a time.
#
#   film/chain.sh <the wallet's .deb> <file for the chain> <address>=<minutes>...
#
# The chain is the folder of a node, packed. film.sh's PEER_CHAIN starts its
# second node from it.
set -euo pipefail
apps=$(realpath "$(dirname "$0")/.."); deb=$1; out=$(realpath "$2"); shift 2
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
dpkg-deb -x "$deb" "$work/deb"; chmod -R a+rX "$work"
podman build --quiet --tag scarecrow-film "$apps/film" >/dev/null
nice -n 19 podman run --rm --network none --cpus 2 --memory 6g -v "$work/deb:/deb:ro" -v "$work:/out" \
    scarecrow-film bash -c '
set -euo pipefail
ask() { curl -s -H "Authorization: Bearer $(cat /tmp/chain/rpc-cookie)" -H "Content-Type: application/json" -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\"}" http://127.0.0.1:1111; }
for turn in "$@"; do
    address=${turn%=*} minutes=${turn#*=}
    /deb/usr/bin/scarecrowd --data-dir /tmp/chain --rpc-bind 127.0.0.1:1111 --listen 127.0.0.1:28280 --mine --address "$address" --threads 2 2>>/tmp/chain.log & node=$!
    sleep $((minutes * 60)); kill -TERM $node; wait $node || true
    echo "$(date -u +%T) ${address:0:12}… mined $minutes minutes"
done
/deb/usr/bin/scarecrowd --data-dir /tmp/chain --rpc-bind 127.0.0.1:1111 --listen 127.0.0.1:28280 2>>/tmp/chain.log & node=$!
sleep 3; ask get_info | grep -o "\"best_block\":{\"height\":[0-9]*"; ask get_share_window | grep -o "\"weight\":\"[0-9]*\"" | tr "\n" " "; echo
kill -TERM $node; wait $node || true; rm -f /tmp/chain/rpc-cookie
tar -C /tmp -czf /out/chain.tar.gz chain' chain "$@"
cp "$work/chain.tar.gz" "$out"
