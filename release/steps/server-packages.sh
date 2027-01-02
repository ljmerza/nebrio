#!/bin/sh
# Makes one of the server's packages out of the release's own archive (package/):
#   release/steps/server-packages.sh deb <x86_64|arm64> <folder with the archive and the terminals' parts> <folder for what is made>
#   release/steps/server-packages.sh mac both <the same> <folder>     mac.tar.gz, which a Mac makes the package of
set -eu
[ $# = 4 ] || { echo "release/steps/server-packages.sh deb|mac <processor> <folder> <folder>" >&2; exit 64; }
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' version.json)
SOURCE_DATE_EPOCH=$(git log -1 --format=%ct)
export SOURCE_DATE_EPOCH
archive=$3/nebrio-host-$version.tar.gz
mkdir -p "$4"
work=$(mktemp -d "${RUNNER_TEMP:?}/packages-XXXXXX")
trap 'rm -rf "${work:?}"' EXIT

node_for() { [ -n "$(ls nodes/node-v*-"$1".tar.gz 2>/dev/null)" ] || node package/src/node-copy.ts fetch "$1" --out nodes >&2; ls nodes/node-v*-"$1".tar.gz; }
case $1 in
  deb)
    system=linux-x64
    [ "$2" = x86_64 ] || system=linux-arm64
    copy=$(node_for "$system")
    node package/src/main.ts deb --server "$archive" --processor "$2" --node "$copy" --pty "$3/$2/pty.node" --packages . --notices notices --out "$work"
    name=nebrio-host-$version-linux-$2.deb
    dpkg-deb --extract "$work/$name" "$work/x"
    node release/src/main.ts keep-notices "$work/x/usr/lib/nebrio-host/program" "$name" --out "$4"
    cp "$work/$name" "$4/$name"
    ;;
  mac)
    arm=$(node_for darwin-arm64)
    intel=$(node_for darwin-x64)
    node package/src/main.ts mac --server "$archive" --node-arm64 "$arm" --node-x86_64 "$intel" --packages . --notices notices --out "$work"
    node release/src/main.ts keep-notices "$work/nebrio-host-$version-mac/root/nebrio-host/program" "nebrio-host-$version-mac.pkg" --out "$4"
    # As one file: what is handed from job to job loses the rights to run.
    tar -czf "$4/mac.tar.gz" -C "$work" "nebrio-host-$version-mac"
    ;;
esac
