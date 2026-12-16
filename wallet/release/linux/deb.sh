#!/bin/sh
# Packs the wallet's files as a Debian package.
#
#   deb.sh <files> <version> <output directory>
set -eu
files=$1 version=$2 out=$3
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tree=$work/tree
cp -R "$files" "$tree"

# What the two programs are linked with, and since which version it will do.
mkdir "$work/debian"
echo "Source: scarecrow-wallet" > "$work/debian/control"
depends=$(cd "$work" && dpkg-shlibdeps -O tree/usr/bin/* | sed -n 's/^shlibs:Depends=//p')
[ -n "$depends" ]

mkdir "$tree/DEBIAN"
cat > "$tree/DEBIAN/control" <<CONTROL
Package: scarecrow-wallet
Version: $version
Architecture: amd64
Maintainer: The Farmer <thefarm3r@proton.me>
Installed-Size: $(du -sk --apparent-size "$files" | cut -f1)
Depends: $depends, xdg-utils
Recommends: libayatana-appindicator3-1
Section: net
Priority: optional
Homepage: https://donotbuystraw.com
Description: wallet, node and miner for the Scarecrow test network
 A desktop wallet that brings its own full node and miner.
 .
 Do not buy straw.
CONTROL
(cd "$tree" && find usr -type f | sort | xargs md5sum) > "$tree/DEBIAN/md5sums"
# It takes the files' order and owners as given here, and their times from
# SOURCE_DATE_EPOCH.
dpkg-deb --root-owner-group -Zxz --build "$tree" "$out/scarecrow-wallet_${version}_amd64.deb"
