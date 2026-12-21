#!/bin/sh
# Fails if a text for people says what the code does not (Q96): the reward
# lock, the miner's memory, shares mined in secret, and a ban.
#
#   ci/check-figures.sh
#
# Each pattern is a way these were once said wrongly.
set -eu
cd "$(dirname "$0")/.."
texts="site/index.html site-pages wallet/src"
status=0

wrong() {
    found=$(grep -rniE --include='*.md' --include='*.html' --include='*.tsx' --include='*.ts' \
        -e "$1" $texts || true)
    if [ -n "$found" ]; then
        echo "$2:"
        echo "$found"
        status=1
    fi
}

# Unlocked at the start of the eighth day after the day of the payout.
wrong '(locked|wait|waits)( for)? 7 days|7 days before (you|mined|it)|locked 7 days' \
    "The reward lock is 7 to 8 days, not 7"
# memory.rs: 2,400 MiB free, which is 2.5 GB.
wrong '(mine|miner|mining|miners use)[^.]*[^0-9.]2(\.4)? GB' \
    "The miner needs about 2.5 GB of free memory"
wrong 'secret[^.]*earn nothing' \
    "Shares mined in secret win with more than half the work, as in any proof of work"
wrong 'or (re)?start from a clean data directory|clean data directory (lifts|ends|clears)' \
    "A clean data directory does not lift a ban: the other nodes keep it on the address"

[ "$status" -eq 0 ] && echo "the figures match the code"
exit "$status"
