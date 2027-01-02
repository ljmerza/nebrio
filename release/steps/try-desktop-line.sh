#!/bin/sh
# Installs the desktop app from the finished files with its one line: release/steps/try-desktop-line.sh <release folder> <folder for the marks>
set -eu
[ $# = 2 ] || { echo "release/steps/try-desktop-line.sh <folder> <folder>" >&2; exit 64; }
. release/steps/only-here.sh
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' version.json)
files=$(cd "$1/files" && pwd -P)
[ -e "$files/install-desktop.sh" ] || { echo "There is no install-desktop.sh in this release"; exit 0; }

place=$HOME/.local/lib/nebrio-desktop
sh "$files/install-desktop.sh" --lies-in "$files" --yes
[ "$(readlink "$place/current")" = "$version" ] && [ -x "$place/current/AppRun" ] || { echo "the app isn't where it should be" >&2; exit 1; }
sh "$place/uninstall-desktop.sh" --yes
[ ! -e "$place" ] || { echo "taken off, and $place is still there" >&2; exit 1; }
mark "$files/install-desktop.sh" linux-x86_64 "$2"
