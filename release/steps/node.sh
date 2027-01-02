#!/bin/sh
# Puts Node 24 on the path of the job's next steps: the one the build service keeps ready, else the one package/node.json names, compared with its fingerprint.
# An action of somebody else's would do the same, and would be one more to trust.
set -eu
major=24
case ${RUNNER_ARCH:-} in
  ARM64) processor=arm64 ;;
  *) processor=x64 ;;
esac
found=
for at in "${RUNNER_TOOL_CACHE:-/nowhere}/node/$major".*/"$processor"; do
  # On Windows the program lies in the folder itself.
  if [ -x "$at/bin/node" ]; then found=$at/bin; elif [ -x "$at/node.exe" ]; then found=$at; fi
done
if [ -z "$found" ]; then
  case ${RUNNER_OS:-} in
    Linux) system=linux-$processor ;;
    macOS) system=darwin-$processor ;;
    *) echo "The build service keeps no Node $major for ${RUNNER_OS:-this system}" >&2; exit 1 ;;
  esac
  version=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' package/node.json)
  sum=$(sed -n "s/.*\"$system\": *\"\([0-9a-f]\{64\}\)\".*/\1/p" package/node.json)
  [ -n "$version" ] && [ -n "$sum" ] || { echo "package/node.json names no Node; run node package/src/node-copy.ts pin" >&2; exit 1; }
  name=node-v$version-$system
  packed=${RUNNER_TEMP:?}/$name.tar.gz
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 --output "$packed" "https://nodejs.org/dist/v$version/$name.tar.gz"
  if [ "$RUNNER_OS" = Linux ]; then is=$(sha256sum <"$packed"); else is=$(shasum -a 256 <"$packed"); fi
  [ "${is%% *}" = "$sum" ] || { echo "$name isn't the one whose sum stands in package/node.json: the release stops here" >&2; exit 1; }
  tar -xzf "$packed" -C "$RUNNER_TEMP"
  found=$RUNNER_TEMP/$name/bin
fi
echo "$found" >>"$GITHUB_PATH"
echo "Node from $found"
