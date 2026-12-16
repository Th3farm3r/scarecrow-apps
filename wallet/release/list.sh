#!/bin/sh
# Joins the lists of the Linux and the Windows build into the two of a release.
# `SHA256SUMS` names every file that can be downloaded, and is what the Farmer
# signs. `PROGRAMS-SHA256SUMS`, which it names too, has the programs inside the
# packages, as the wallet's About screen shows them.
#
#   list.sh <folder with the files of both builds>
set -eu
cd "$1"
{
    sed 's,  ,  linux/,' PROGRAMS-SHA256SUMS-linux
    sed 's,  ,  windows/,' PROGRAMS-SHA256SUMS-windows
} > PROGRAMS-SHA256SUMS
{
    cat SHA256SUMS-linux SHA256SUMS-windows
    sha256sum PROGRAMS-SHA256SUMS BUILT-WITH-windows.txt
} > SHA256SUMS
rm ./*SHA256SUMS-linux ./*SHA256SUMS-windows
sha256sum --check SHA256SUMS
