#!/bin/sh
# Builds the wallet's Windows installer of the current commit, and a zip file
# with the same programs for those who want no installer (Q106). GitHub Actions
# runs it on a Windows runner. It also runs in Git Bash on a Windows machine
# with rustup, Python 3, NASM, the Node.js of .nvmrc and the C++ tools of
# Visual Studio.
#
#   wallet/release/build-windows.sh [output directory, default: target/wallet-release]
#
# Only committed files go in. It builds in C:\wallet-build, which
# must not exist. What could make two builds differ is fixed as in the node's
# release/build-windows.sh. The version of Visual Studio cannot be fixed, so
# the build names it: the same version gives the same bytes.
set -eu
cd "$(dirname "$0")/../.."
mkdir -p "${1:-target/wallet-release}"
out=$(cd "${1:-target/wallet-release}" && pwd)
if [ -n "$(git status --porcelain)" ]; then
    echo "there are changes that are not committed; the build uses commits only" >&2
    exit 1
fi
[ "$(node --version)" = "v$(cat .nvmrc)" ] || { echo "Node.js $(cat .nvmrc) is needed" >&2; exit 1; }
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
export SOURCE_DATE_EPOCH LC_ALL=C TZ=UTC
windows() { cygpath --windows "$1"; }

# The node is built in C:\scarecrow-build, as in its own repository. Windows also
# gives a folder a short name, which ends up in the programs. If this folder
# began with "scarec" too, the node's would be SCAREC~2, and not the one that its
# own release build has. See Q70.
root=/c/wallet-build
mkdir "$root" || {
    echo "remove $root, or wait for the build that uses it" >&2
    exit 1
}
trap 'cd /; rm -rf "$root"' EXIT
source=$root/source
mkdir "$source"
git archive HEAD | tar -x -C "$source"

echo "== The node, by its own repository's release build"
commit=$(sed -n 's/^sc-node = .*rev = "\([0-9a-f]*\)".*/\1/p' "$source/Cargo.toml")
git clone --quiet https://github.com/Th3farm3r/scarecrow "$root/node"
git -C "$root/node" checkout --quiet "$commit"
git -C "$root/node" submodule --quiet update --init
"$root/node/release/build-windows.sh" "$root/node-files"
mkdir "$root/node-unpacked"
python -I -m zipfile -e "$(windows "$root"/node-files/scarecrow-*.zip)" "$(windows "$root/node-unpacked")"
node_files=$(echo "$root"/node-unpacked/scarecrow-*)

echo "== The interface"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
cd "$source"
corepack enable pnpm
pnpm install --frozen-lockfile --filter '@scarecrow/wallet...'

echo "== The wallet"
from=$(windows "$source")
CARGO_HOME=$(windows "$root/cargo")
CARGO_TARGET_DIR=$(windows "$root/target")
export CARGO_HOME CARGO_TARGET_DIR CARGO_INCREMENTAL=0
RUSTFLAGS="-Ctarget-feature=+crt-static -Clink-arg=/Brepro"
RUSTFLAGS="$RUSTFLAGS --remap-path-prefix=$from=scarecrow-apps"
RUSTFLAGS="$RUSTFLAGS --remap-path-prefix=$CARGO_HOME=cargo"
RUSTFLAGS="$RUSTFLAGS --remap-path-prefix=$CARGO_TARGET_DIR=target"
CFLAGS="-Brepro -experimental:deterministic"
CFLAGS="$CFLAGS -pathmap:$from=scarecrow-apps -pathmap:$CARGO_HOME=cargo -pathmap:$CARGO_TARGET_DIR=target"
export RUSTFLAGS CFLAGS CXXFLAGS="$CFLAGS"
target=x86_64-pc-windows-msvc
cargo fetch --locked --target $target
(cd wallet && pnpm tauri build --no-bundle --ci --target $target -- --frozen)
built=$root/target/$target/release

echo "== The installer"
mkdir wallet/release-files
cp "$node_files/scarecrowd.exe" "wallet/release-files/scarecrowd-$target.exe"
{
    node wallet/release/licences.mjs $target
    cat "$node_files/THIRD-PARTY-LICENCES.txt"
} > wallet/release-files/THIRD-PARTY-LICENCES.txt
wallet/release/check-paths.sh "$built/scarecrow-wallet.exe" "$node_files/scarecrowd.exe"
# The installer holds the time of each file.
find wallet/release-files LICENSE-* "$built/scarecrow-wallet.exe" -type f -exec touch -d "@$SOURCE_DATE_EPOCH" {} +
# NSIS, fixed by its SHA-256 (Q88). Tauri would fetch the same file and check
# it by SHA-1 only. Given NSIS_PATH, it takes this one. Its plugin, which it
# still fetches, it checks by SHA-256 itself.
curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$root/nsis.zip" \
    https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip
echo "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8  $root/nsis.zip" | sha256sum --check --quiet
python -I -m zipfile -e "$(windows "$root/nsis.zip")" "$(windows "$root")"
# The installer keeps the time of each file it takes from NSIS, its plugins
# among them. Unpacked, they have the time of the unpacking, which differs from
# one build to the next: they get the commit's time, as the wallet's own files.
find "$root/nsis-3.13" -type f -exec touch -d "@$SOURCE_DATE_EPOCH" {} +
NSIS_PATH=$(windows "$root/nsis-3.13")
export NSIS_PATH
# Tauri keeps what it fetches here. A folder that appears now means that it
# did not take ours.
fetched=$(cygpath --unix "$LOCALAPPDATA")/tauri/NSIS-3.13
there_before=
[ ! -e "$fetched" ] || there_before=yes
# Without the mark that Tauri would write into the program, its checksum stays
# the one of what was built.
installer() {
    (cd wallet && pnpm tauri bundle --bundles nsis --ci --no-binary-patching --target $target \
        --config release/windows/bundle.json)
}
# Tauri fetches NSIS's plugin here, and gives up at the first error of the server.
installer || { sleep 60; installer; } || { sleep 300; installer; }
[ -n "$there_before" ] || [ ! -e "$fetched" ] || {
    echo "Tauri fetched NSIS itself, checked by SHA-1 only, and did not take the one checked here" >&2
    exit 1
}
version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"$/\1/p' Cargo.toml)
name=scarecrow-wallet-$version-windows-x86_64-setup.exe
cp "$built"/bundle/nsis/*-setup.exe "$out/$name"

echo "== The zip file"
folder=scarecrow-wallet-$version-windows-x86_64
mkdir -p "$root/zip/$folder"
cp "$built/scarecrow-wallet.exe" "$node_files/scarecrowd.exe" \
    wallet/release-files/THIRD-PARTY-LICENCES.txt wallet/release/windows/README.txt "$root/zip/$folder/"
cp LICENSE-MIT "$root/zip/$folder/LICENSE-MIT.txt"
cp LICENSE-APACHE "$root/zip/$folder/LICENSE-APACHE.txt"
# The node's own script: sorted names, one time, one set of permissions.
python -I "$(windows "$root/node/release/zip.py")" "$(windows "$root/zip")" \
    "$(windows "$out/$folder.zip")" "$SOURCE_DATE_EPOCH"

list() { sha256sum "$@" | sed 's/ \*/  /'; }
(cd "$out" && list "$name" "$folder.zip" > SHA256SUMS-windows)
mkdir "$root/programs"
cp "$built/scarecrow-wallet.exe" "$node_files/scarecrowd.exe" "$root/programs/"
(cd "$root/programs" && list scarecrow-wallet.exe scarecrowd.exe > "$out/PROGRAMS-SHA256SUMS-windows")
{
    echo "Runner image: ${ImageOS:-none} ${ImageVersion:-}"
    echo "Visual Studio: $("$(cygpath --unix "$PROGRAMFILES (x86)")/Microsoft Visual Studio/Installer/vswhere.exe" \
        -latest -products '*' -property catalog_productDisplayVersion)"
} > "$out/BUILT-WITH-windows.txt"
cat "$out/BUILT-WITH-windows.txt" "$out/SHA256SUMS-windows" "$out/PROGRAMS-SHA256SUMS-windows"
