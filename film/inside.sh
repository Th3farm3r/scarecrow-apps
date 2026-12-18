#!/bin/bash
# Runs in the container of film.sh, as its root.
set -euo pipefail
say() { echo "$(date -u +%T) $*"; }
# The second node has a network space of its own, and the seed's address.
unshare -n sleep infinity & far=$!; sleep 0.5
ip link add near type veth peer name far netns "$far"
ip addr add 192.0.2.20/32 dev near; ip link set near up; ip route add 51.222.73.158/32 dev near
peer() { nsenter -t "$far" -n "$@"; }
peer ip link set lo up; peer ip addr add 51.222.73.158/32 dev far; peer ip link set far up; peer ip route add 192.0.2.20/32 dev far
node() { peer runuser -u somebody -- nice -n 19 /deb/usr/bin/scarecrowd --data-dir /tmp/peer --listen 51.222.73.158:28280 --rpc-bind 127.0.0.1:1111 "$@" 2>>/tmp/peer.log; }
ask() { peer curl -s -H "Authorization: Bearer $(cat /tmp/peer/rpc-cookie)" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"get_info"}' http://127.0.0.1:1111; }
say "the peer mines"
# A chain made by chain.sh, or some blocks first, so that the wallet has a
# chain to read.
if [ -f /chain.tar.gz ]; then
    tar -C /tmp -xzf /chain.tar.gz && mv /tmp/chain /tmp/peer && chown -R somebody /tmp/peer
else
# Some blocks first, so that the wallet has a chain to read.
node --mine --address "$PEER_ADDRESS" --threads 2 & mining=$!
until ask 2>/dev/null | grep -qE '"best_block":\{"height":([4-9]|[1-9][0-9])'; do sleep 2; kill -0 $mining; done
peer pkill -TERM scarecrowd || true; wait $mining || true
fi
if [ -f /barn.tar.gz ]; then
    # The second node mines during the film, and the Barn reads it.
    node --mine --address "$PEER_ADDRESS" --threads 2 --rpc-public 127.0.0.1:1112 & sleep 3
    install -d -o somebody /tmp/barn
    tar -C /tmp/barn --strip-components=1 -xzf /barn.tar.gz && chown -R somebody /tmp/barn
    peer runuser -u somebody -- env NO_COLOR=1 /tmp/barn/barn-indexer --node 127.0.0.1:1112 --database /tmp/barn/barn.db 2>>/tmp/barn.log &
    sleep 5
    peer runuser -u somebody -- env NO_COLOR=1 NODE_ENV=production HOSTNAME=127.0.0.1 PORT=28300 BARN_DATABASE=/tmp/barn/barn.db \
        BARN_NODE=http://127.0.0.1:1112 BARN_URL=http://127.0.0.1:28300 /tmp/barn/node /tmp/barn/web/barn/web/server.js >>/tmp/barn.log 2>&1 &
    sleep 5
else
    node & sleep 3
fi
say "the peer has $(ask | grep -o '"best_block":{"height":[0-9]*')"
install -d -o somebody /out
Xvfb :9 -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1 & sleep 2
# Outside the window, too, the pointer is the ordinary arrow.
DISPLAY=:9 xsetroot -xcf /usr/share/icons/Adwaita/cursors/left_ptr 48
say "filming"
if [ -f /barn.tar.gz ]; then
    # In the second node's network space, where the Barn is.
    peer runuser -u somebody -- env DISPLAY=:9 TZ=UTC HOME="$(getent passwd somebody | cut -d: -f6)" CHROME=/chrome/chrome node "/apps/film/$1" /out
else
runuser -u somebody -- env FILM_REAL=1 DISPLAY=:9 TZ=UTC CARGO_TARGET_DIR=run HOME="$(getent passwd somebody | cut -d: -f6)" WEBKIT_DRIVER="$(command -v WebKitWebDriver)" node "/apps/film/$1" /out
fi
kill $(jobs -p) 2>/dev/null || true
