#!/bin/sh
# Writes Cloudflare's published address ranges where nginx-barn.conf reads
# them. Nothing is changed unless both lists arrive whole.
#
#   cloudflare-ranges.sh [folder]      default: /etc/nginx/cloudflare
set -eu
folder=${1:-/etc/nginx/cloudflare}

ranges=$(
    curl --proto '=https' --fail --silent --show-error https://www.cloudflare.com/ips-v4
    echo
    curl --proto '=https' --fail --silent --show-error https://www.cloudflare.com/ips-v6
    echo
)
ranges=$(printf '%s\n' "$ranges" | tr -d '\r' | sed '/^$/d')
if printf '%s\n' "$ranges" | grep -qvE '^[0-9a-f.:]+/[0-9]{1,3}$' ||
    [ "$(printf '%s\n' "$ranges" | wc -l)" -lt 10 ]; then
    echo "that is not Cloudflare's list; nothing is changed" >&2
    exit 1
fi

mkdir -p "$folder"
printf '%s\n' "$ranges" | sed 's/$/ 1;/' >"$folder/from.conf.new"
printf '%s\n' "$ranges" | sed 's/^/set_real_ip_from /; s/$/;/' >"$folder/real-ip.conf.new"
mv "$folder/from.conf.new" "$folder/from.conf"
mv "$folder/real-ip.conf.new" "$folder/real-ip.conf"
echo "$(printf '%s\n' "$ranges" | wc -l) ranges in $folder"
