#!/bin/sh
# Installs Node.js on a Windows machine of GitHub Actions, at the version of
# .nvmrc and checked against its SHA-256, as the Linux build checks its own
# (Q88). actions/setup-node took it from the runner or a mirror, unchecked,
# and this Node.js runs Vite, which builds the wallet's whole interface.
set -eu
version=24.24.0
sha256=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
[ "$(cat .nvmrc)" = "$version" ] || {
    echo "the checksum here is for Node.js $version, and .nvmrc names $(cat .nvmrc)" >&2
    exit 1
}
to=$(cygpath --unix "$RUNNER_TEMP")/node
mkdir -p "$to"
curl --fail --silent --show-error --location --retry 5 --retry-all-errors --output "$to/node.zip" \
    "https://nodejs.org/dist/v$version/node-v$version-win-x64.zip"
echo "$sha256  $to/node.zip" | sha256sum --check --quiet
# Windows' own tar reads zip files. The one in Git's shell does not.
/c/Windows/System32/tar.exe -xf "$(cygpath --windows "$to/node.zip")" -C "$(cygpath --windows "$to")"
"$to/node-v$version-win-x64/node" --version
cygpath --windows "$to/node-v$version-win-x64" >> "$GITHUB_PATH"
