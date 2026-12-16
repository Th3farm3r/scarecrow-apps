#!/bin/sh
# Fails if a program holds a path of the machine that built it.
#
#   check-paths.sh <program>...
set -eu
status=0
for program in "$@"; do
    found=$(LC_ALL=C grep -aoE \
        '/(home|Users|root|build|wallet/(source|cargo|target|tools)|opt|mnt|srv|github|workspace|usr/src)/[!-~]*|[/\\]\.cargo[/\\]registry|\.rustup/|[A-Za-z]:[\\/]+(Users|a|Windows|Program Files)[\\/][ -~]*' \
        "$program" | sort -u || true)
    if [ -n "$found" ]; then
        echo "${program##*/} holds:"
        echo "$found" | head -n 40
        status=1
    fi
done
[ "$status" -eq 0 ] && echo "no local paths in the programs"
exit "$status"
