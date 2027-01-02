#!/bin/sh
# Installs the server from the finished files with its one line, on a computer that is thrown away: release/steps/try-host.sh <release folder> <folder for the marks>
set -eu
[ $# = 2 ] || { echo "release/steps/try-host.sh <folder> <folder>" >&2; exit 64; }
. release/steps/only-here.sh
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' version.json)
files=$(cd "$1/files" && pwd -P)

sh "$files/install-host.sh" --lies-in "$files" --yes
runs "$HOME/.local/bin/nebrio"
# The part that opens terminals came ready: nothing was built, and it runs here.
program=$HOME/.local/lib/nebrio-host/current
[ ! -e "$program/node_modules/node-pty/build" ] || { echo "something was built, though the archive should bring everything" >&2; exit 1; }
node -e 'require(process.argv[1]).spawn("/bin/true", [], {}).onExit((e) => process.exit(e.exitCode))' "$program/node_modules/node-pty"
# The same line again changes nothing.
sh "$files/install-host.sh" --lies-in "$files" --yes
runs "$HOME/.local/bin/nebrio"
"$HOME/.local/bin/nebrio" uninstall --yes
[ ! -e "$HOME/.local/bin/nebrio" ] && [ ! -e "$program" ] || { echo "taken off, and something of the program is still there" >&2; exit 1; }
mark "$files/nebrio-host-$version.tar.gz" linux-x86_64 "$2"
mark "$files/install-host.sh" linux-x86_64 "$2"
