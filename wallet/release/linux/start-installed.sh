#!/bin/sh
# Runs inside try-package.sh's container: starts the wallet that was installed.
set -eu
case "$1" in
    *.AppImage) wallet=$1 ;;
    *) wallet=scarecrow-wallet ;;
esac
export DISPLAY=:9 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1 HOME=/tmp/home XDG_RUNTIME_DIR=/tmp/runtime
# A container has no FUSE, so the AppImage unpacks itself.
export APPIMAGE_EXTRACT_AND_RUN=1
mkdir -p -m 700 "$HOME" "$XDG_RUNTIME_DIR"
Xvfb :9 -screen 0 1280x900x24 >/dev/null 2>&1 &
sleep 2
"$wallet" > /tmp/wallet.log 2>&1 &
wallet=$!

fail() {
    echo "$1" >&2
    tail -n 40 /tmp/wallet.log >&2
    ps ax >&2
    exit 1
}
data=$HOME/.local/share/com.donotbuystraw.wallet/testnet/node
for second in $(seq 90); do
    kill -0 "$wallet" 2>/dev/null || fail "the wallet ended by itself"
    if [ -s "$data/rpc-cookie" ] && xwininfo -root -tree | grep -q '"Scarecrow"'; then break; fi
    [ "$second" -lt 90 ] || fail "the wallet's window or its node did not come up"
    sleep 1
done
sleep 10
import -window root /tmp/window.png
colours=$(identify -format %k /tmp/window.png)
[ "$colours" -gt 100 ] || fail "the window is empty: $colours colours"
pgrep -x scarecrowd >/dev/null || fail "the node does not run"
pgrep -f WebKitWebProcess >/dev/null || fail "WebKit does not run"
