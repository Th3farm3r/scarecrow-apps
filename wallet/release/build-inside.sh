#!/bin/sh
# Builds the wallet's Linux packages inside the container that
# wallet/release/build.sh starts. The source is in /wallet/source and the
# files go to /wallet/out.
#
# What could make two builds differ is fixed here: the tools' versions, the
# time (SOURCE_DATE_EPOCH, the commit's), the locale, and the paths, which are
# replaced in everything the compilers write.
set -eu
root=/wallet
source=$root/source
release=$source/wallet/release
: "${SOURCE_DATE_EPOCH:?the time of the release commit}"
export SOURCE_DATE_EPOCH LC_ALL=C TZ=UTC
umask 022
mkdir -p "$root/tools" "$root/out"

# fetch <address> <SHA-256> <file>
fetch() {
    curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$3" "$1"
    echo "$2  $3" | sha256sum --check --quiet
}

echo "== The system's packages, as they were on one day"
day=20261215T000000Z
rm -f /etc/apt/sources.list.d/*
for suite in "debian bookworm" "debian bookworm-updates" "debian-security bookworm-security"; do
    echo "deb [check-valid-until=no] https://snapshot.debian.org/archive/${suite% *}/$day ${suite#* } main"
done > /etc/apt/sources.list
export DEBIAN_FRONTEND=noninteractive
apt-get -o Acquire::Retries=5 update -qq
apt-get -o Acquire::Retries=5 install -qq --yes --no-install-recommends \
    file libayatana-appindicator3-dev librsvg2-dev libwebkit2gtk-4.1-dev \
    patchelf squashfs-tools > "$root/apt.log" || { cat "$root/apt.log"; exit 1; }

echo "== The node, by its own repository's release build"
# The same steps in the same place give the same bytes as the node's release.
commit=$(sed -n 's/^sc-node = .*rev = "\([0-9a-f]*\)".*/\1/p' "$source/Cargo.toml")
git clone --quiet https://github.com/Th3farm3r/scarecrow /build/source
git -C /build/source checkout --quiet "$commit"
git -C /build/source submodule --quiet update --init
(
    SOURCE_DATE_EPOCH=$(git -C /build/source log -1 --format=%ct)
    export SOURCE_DATE_EPOCH
    rm -rf /build/source/.git
    sh /build/source/release/build-inside.sh
)
tar -xzf /build/out/scarecrow-*-linux-x86_64.tar.gz -C "$root/tools"
node_files=$(echo "$root"/tools/scarecrow-*-linux-x86_64)

echo "== The interface"
version_of_node=$(cat "$source/.nvmrc")
node=node-v$version_of_node-linux-x64
fetch "https://nodejs.org/dist/v$version_of_node/$node.tar.xz" \
    e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 "$root/tools/node.tar.xz"
tar -xJf "$root/tools/node.tar.xz" -C "$root/tools"
export PATH="$root/tools/$node/bin:$PATH"
# package.json names pnpm with its checksum, which corepack compares.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
corepack enable pnpm
cd "$source"
pnpm install --frozen-lockfile --filter '@scarecrow/wallet...'

echo "== The wallet"
cmake=$(echo /build/tools/cmake-*/bin)
export PATH="$cmake:$PATH" RUSTUP_TOOLCHAIN
RUSTUP_TOOLCHAIN=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
export CARGO_HOME="$root/cargo" CARGO_TARGET_DIR="$root/target" CARGO_INCREMENTAL=0
c_paths="-ffile-prefix-map=$source=scarecrow-apps -ffile-prefix-map=$root/cargo=cargo -ffile-prefix-map=$root/target=target"
export CFLAGS="$c_paths" CXXFLAGS="$c_paths"
export RUSTFLAGS="--remap-path-prefix=$source=scarecrow-apps --remap-path-prefix=$root/cargo=cargo --remap-path-prefix=$root/target=target"
cargo fetch --locked --target x86_64-unknown-linux-gnu
(cd wallet && pnpm tauri build --no-bundle --ci -- --frozen)

echo "== The files of both packages"
version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"$/\1/p' Cargo.toml)
files=$root/files
mkdir -p "$files/usr/bin" "$files/usr/share/applications" "$files/usr/share/doc/scarecrow-wallet"
cp "$root/target/release/scarecrow-wallet" "$node_files/scarecrowd" "$files/usr/bin/"
cp "$release/linux/scarecrow-wallet.desktop" "$files/usr/share/applications/"
for size in 32x32 128x128 512x512; do
    mkdir -p "$files/usr/share/icons/hicolor/$size/apps"
    cp "wallet/src-tauri/icons/$size.png" "$files/usr/share/icons/hicolor/$size/apps/scarecrow-wallet.png"
done
doc=$files/usr/share/doc/scarecrow-wallet
cp "$release/linux/copyright" LICENSE-MIT LICENSE-APACHE "$doc/"
{
    node "$release/licences.mjs" x86_64-unknown-linux-gnu
    cat "$node_files/THIRD-PARTY-LICENCES.txt"
} > "$doc/THIRD-PARTY-LICENCES.txt"
sh "$release/check-paths.sh" "$files"/usr/bin/*

sh "$release/linux/deb.sh" "$files" "$version" "$root/out"
sh "$release/linux/appimage.sh" "$files" "$version" "$root/out"

cd "$files/usr/bin"
sha256sum scarecrow-wallet scarecrowd > "$root/out/PROGRAMS-SHA256SUMS-linux"
cd "$root/out"
sha256sum ./*.AppImage ./*.deb | sed 's, \./, ,' > SHA256SUMS-linux
