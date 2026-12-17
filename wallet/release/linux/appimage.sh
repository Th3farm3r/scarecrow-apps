#!/bin/sh
# Packs the wallet's files as an AppImage: one file that runs on its own, with
# WebKit and GTK inside.
#
#   appimage.sh <files> <version> <output directory>
#
# linuxdeploy collects the libraries, and Tauri's script for it what GTK loads
# by itself. Tauri's own packager does the same, but takes its tools as they
# are on the day, without a checksum.
set -eu
files=$1 version=$2 out=$3
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

fetch() {
    curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$3" "$1"
    echo "$2  $3" | sha256sum --check --quiet
}
fetch https://github.com/linuxdeploy/linuxdeploy/releases/download/1-alpha-20251107-1/linuxdeploy-x86_64.AppImage \
    c20cd71e3a4e3b80c3483cef793cda3f4e990aca14014d23c544ca3ce1270b4d linuxdeploy
fetch https://raw.githubusercontent.com/tauri-apps/tauri/tauri-cli-v2.13.0/crates/tauri-bundler/src/bundle/linux/appimage/linuxdeploy-plugin-gtk.sh \
    ef6b9a980417243bc62e0241b51dc49876032afd1bab9b4762389f961b406d9b linuxdeploy-plugin-gtk.sh
fetch https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64 \
    2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d runtime
chmod +x linuxdeploy linuxdeploy-plugin-gtk.sh

app=$work/app
cp -R "$files" "$app"
# WebKit's own programs, which it starts beside the wallet.
libraries=/usr/lib/x86_64-linux-gnu
mkdir -p "$app$libraries/webkit2gtk-4.1/injected-bundle"
for file in WebKitNetworkProcess WebKitWebProcess injected-bundle/libwebkit2gtkinjectedbundle.so; do
    cp "$libraries/webkit2gtk-4.1/$file" "$app$libraries/webkit2gtk-4.1/$file"
done
# GTK reads its own icons with this, and ends without it.
mkdir -p "$app/usr/share/mime"
cp /usr/share/mime/mime.cache "$app/usr/share/mime/"
# The tray's library is loaded by name, so nothing shows that it is needed.
# The others would be taken from the system. But Ubuntu 22.04's HarfBuzz is too
# old for the Pango that comes along, and Debian 13 may lack the last two.
APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=1 ARCH=x86_64 ./linuxdeploy --verbosity 2 --appdir "$app" \
    --library "$libraries/libayatana-appindicator3.so.1" \
    --library "$libraries/libharfbuzz.so.0" \
    --library "$libraries/libgpg-error.so.0" \
    --library "$libraries/libcom_err.so.2" --plugin gtk > linuxdeploy.log 2>&1 || {
    tail -n 60 linuxdeploy.log
    exit 1
}
# linuxdeploy writes search paths into the two programs. They stay as they
# were built, so that their checksums are those of the release's list.
cp "$files"/usr/bin/* "$app/usr/bin/"
rm -f "$app/AppRun" "$app/AppRun.wrapped"
cp "$here/AppRun" "$app/AppRun"
chmod 755 "$app/AppRun"

# The same files in the same order, owned by nobody in particular, with the
# time of the commit (SOURCE_DATE_EPOCH, which mksquashfs knows).
mksquashfs "$app" image.squashfs -root-owned -noappend -no-xattrs -no-exports \
    -comp zstd -Xcompression-level 19 -b 131072 -processors 1 -quiet -no-progress
image=$out/scarecrow-wallet-$version-linux-x86_64.AppImage
cat runtime image.squashfs > "$image"
chmod 755 "$image"
