#!/bin/sh
# Signs the package for Windows, on Windows: release/steps/sign-windows.sh <folder of the unsigned> <folder for the finished>
#
#   NEBRIO_WINDOWS_KEY            the key with its certificate, a .pfx as base64
#   NEBRIO_WINDOWS_KEY_PASSWORD
# Without either the package stays unsigned, and the release says so. With only one it ends.
set -eu
[ $# = 2 ] || { echo "release/steps/sign-windows.sh <folder> <folder>" >&2; exit 64; }
key=${NEBRIO_WINDOWS_KEY:-}
password=${NEBRIO_WINDOWS_KEY_PASSWORD:-}
if [ -n "$key" ]; then [ -n "$password" ] || { echo "NEBRIO_WINDOWS_KEY_PASSWORD is missing" >&2; exit 1; }
else [ -z "$password" ] || { echo "NEBRIO_WINDOWS_KEY is missing" >&2; exit 1; }; fi
mkdir -p "$2/signed"
[ ! -d "$1/notices" ] || cp -R "$1/notices" "$2/"

work=$(mktemp -d "${RUNNER_TEMP:?}/signing-XXXXXX")
trap 'rm -rf "${work:?}"' EXIT
# The shell here is a Unix one: words that look like paths are left alone, and paths are given as Windows writes them.
export MSYS2_ARG_CONV_EXCL='*'
for file in "$1"/*.msi; do
  [ -f "$file" ] || continue
  name=${file##*/}
  cp "$file" "$work/$name"
  if [ -n "$key" ]; then
    tool=
    for at in "${NEBRIO_WINDOWS_KITS:-/c/Program Files (x86)/Windows Kits/10/bin}"/*/x64/signtool.exe; do [ ! -x "$at" ] || tool=$at; done
    [ -n "$tool" ] || { echo "There is no signtool here" >&2; exit 1; }
    (umask 077; printf %s "$key" | base64 -d >"$work/key.pfx")
    # The time is countersigned (RFC 3161), so the signature holds after its certificate has run out; this service does it for everybody.
    "$tool" sign /q /fd SHA256 /td SHA256 /tr http://timestamp.digicert.com /f "$(cygpath -w "$work/key.pfx")" /p "$password" "$(cygpath -w "$work/$name")"
    "$tool" verify /q /pa "$(cygpath -w "$work/$name")"
    : >"$2/signed/$name"
  fi
  mv "$work/$name" "$2/$name"
done
