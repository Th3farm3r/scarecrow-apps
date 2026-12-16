#!/bin/sh
# Installs a package on a clean system, in a container, and starts the wallet
# there: its window must show something, and its node must answer. While it
# runs, the container has no network, so it meets no real node.
#
#   try-package.sh <image> <package: .deb or .AppImage> [picture.png]
set -eu
here=$(cd "$(dirname "$0")" && pwd)
image=$1 package=$2 picture=${3:-}
engine=${CONTAINER_ENGINE:-$(command -v podman || command -v docker)}
file=${package##*/}

work=$(mktemp -d)
tag=scarecrow-try-$$
clean_up() {
    "$engine" rm -f "$tag" >/dev/null 2>&1 || true
    "$engine" rmi -f "$tag" >/dev/null 2>&1 || true
    rm -rf "$work"
}
trap clean_up EXIT
cp "$package" "$here/start-installed.sh" "$work/"
chmod 755 "$work/$file"

# An AppImage asks for what every desktop has. A .deb names what it needs.
case "$image" in
    *fedora*)
        tools="xorg-x11-server-Xvfb xwininfo ImageMagick procps-ng"
        desktop="mesa-libGL mesa-libEGL libglvnd-gles mesa-libgbm mesa-dri-drivers fontconfig fribidi harfbuzz libX11 libxcb alsa-lib dbus-daemon"
        install="dnf install -y -q $tools $desktop" ;;
    *)
        tools="xvfb x11-utils imagemagick procps"
        desktop="libgl1 libegl1 libgles2 libgbm1 libgl1-mesa-dri fontconfig libfribidi0 libharfbuzz0b libx11-6 libx11-xcb1 libasound2 dbus"
        case "$image" in *ubuntu:24*) desktop=$(echo "$desktop" | sed 's/libasound2/libasound2t64/') ;; esac
        case "$file" in *.deb) what="/try/$file" ;; *) what=$desktop ;; esac
        install="apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $tools $what" ;;
esac
cat > "$work/Containerfile" <<CONTAINERFILE
FROM $image
COPY $file start-installed.sh /try/
RUN $install
RUN useradd --create-home somebody
USER somebody
CONTAINERFILE
"$engine" build --quiet --tag "$tag" "$work" >/dev/null
"$engine" run --name "$tag" --network none --shm-size 1g "$tag" sh /try/start-installed.sh "/try/$file"
[ -z "$picture" ] || "$engine" cp "$tag:/tmp/window.png" "$picture"
echo "$file runs on $image"
