#!/bin/sh
# Puts Nebrio in its place and sets it up. Nebrio's package opens this in a Terminal window; it can be opened again until it has come to its end.
here=$(cd "$(dirname "$0")" && pwd -P) || exit 1
processor=$(uname -m)
# A program made for Intel is told that the Mac is one.
[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ] || processor=arm64
node="$here/node/$processor/bin/node"
[ -x "$node" ] || { echo "Nebrio: this Mac has a processor Nebrio doesn't know: $processor" >&2; exit 1; }
unset NODE_OPTIONS NEBRIO_NODE
exec "$node" "$here/finish.mts" "$processor" "$@"
