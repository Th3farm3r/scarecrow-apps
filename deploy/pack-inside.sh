#!/bin/sh
# Builds a pack inside the container that deploy/pack.sh starts. The source is
# in /scarecrow-pack-build/source, and the pack goes to
# /scarecrow-pack-build/out/$PACK_NAME.tar.gz.
#
# Every folder of the build is under /scarecrow-pack-build, a name nothing else
# uses, so that deploy/check-pack.sh can find any of them in the pack. The
# compilers' paths are replaced as in wallet/release/build-inside.sh.
set -eu
what=$1
root=/scarecrow-pack-build
source=$root/source
: "${SOURCE_DATE_EPOCH:?the time of the commit}"
: "${PACK_NAME:?the pack's name}"
export SOURCE_DATE_EPOCH LC_ALL=C TZ=UTC HOME="$root/home"
umask 022
mkdir -p "$root/tools" "$root/out" "$HOME"

# fetch <address> <SHA-256> <file>
fetch() {
    curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$3" "$1"
    echo "$2  $3" | sha256sum --check --quiet
}

echo "== Node.js, as the wallet's build takes it"
version_of_node=$(cat "$source/.nvmrc")
node=node-v$version_of_node-linux-x64
fetch "https://nodejs.org/dist/v$version_of_node/$node.tar.xz" \
    e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 "$root/tools/node.tar.xz"
tar -xJf "$root/tools/node.tar.xz" -C "$root/tools"
export PATH="$root/tools/$node/bin:$PATH"
# package.json names pnpm with its checksum, which corepack compares.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true NEXT_TELEMETRY_DISABLED=1
corepack enable pnpm
cd "$source"

pack=$root/pack/$PACK_NAME
mkdir -p "$pack"
cp "$root/tools/$node/bin/node" "$pack/node"

case $what in
barn)
    echo "== The Barn's site"
    pnpm install --frozen-lockfile --filter '@scarecrow/barn-web...'
    pnpm --filter @scarecrow/barn-web build
    cp -R barn/web/.next/standalone "$pack/web"
    # Next.js writes down where it was built. On the server the same folders
    # are under /opt/scarecrow-barn/current/web, where the pack puts them.
    for file in "$pack/web/barn/web/server.js" "$pack/web/barn/web/.next/required-server-files.json"; do
        sed -i "s|$source|/opt/scarecrow-barn/current/web|g" "$file"
    done

    echo "== The indexer"
    export RUSTUP_TOOLCHAIN
    RUSTUP_TOOLCHAIN=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
    export CARGO_HOME="$root/cargo" CARGO_TARGET_DIR="$root/target" CARGO_INCREMENTAL=0
    c_paths="-ffile-prefix-map=$source=scarecrow-apps -ffile-prefix-map=$root/cargo=cargo -ffile-prefix-map=$root/target=target"
    export CFLAGS="$c_paths" CXXFLAGS="$c_paths"
    export RUSTFLAGS="--remap-path-prefix=$source=scarecrow-apps --remap-path-prefix=$root/cargo=cargo --remap-path-prefix=$root/target=target"
    cargo build --release --locked -p barn-indexer
    cp "$root/target/release/barn-indexer" "$pack/"
    cp -R barn/deploy "$pack/deploy"
    ;;
bot)
    echo "== The bot"
    pnpm install --frozen-lockfile --filter '@scarecrow/bot...'
    pnpm --filter @scarecrow/bot --prod --legacy deploy "$pack/bot"
    # pnpm's own notes for a later install name its store. Node.js reads
    # nothing from them.
    rm -f "$pack/bot/node_modules/.modules.yaml"
    mkdir -p "$pack/site" "$pack/site-pages"
    cp site/index.html "$pack/site/"
    cp -R site-pages/docs site-pages/strawpaper.md "$pack/site-pages/"
    ;;
esac

echo "== The pack"
find "$pack" -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
tar -C "$root/pack" --sort=name --owner=0 --group=0 --numeric-owner -cf - "$PACK_NAME" |
    gzip -n > "$root/out/$PACK_NAME.tar.gz"
