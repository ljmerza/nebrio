#!/bin/sh
# Makes the Mac's package out of the folder that `node src/main.ts mac` put ready. For the build service, on a Mac.
#
#   service/build-mac.sh <that folder> <folder for the package>
#
# Signed when these are set, and else unsigned, which it says as its last line and the release then says too (release.manifest, `unsigned`):
#   NEBRIO_MAC_INSTALLER_KEY   the name of a "Developer ID Installer" key in the keychain
#   NEBRIO_MAC_PROGRAM_KEY     the name of a "Developer ID Application" key, for node-pty's parts
#   NEBRIO_MAC_NOTARY          the name of a profile that notarytool keeps
# All three or none: a package signed by half is stopped by the Mac like one that isn't.
set -eu
[ $# = 2 ] || { sed -n '2,11p' "$0" >&2; exit 64; }
stage=$(cd "$1" && pwd -P)
mkdir -p "$2"
out=$(cd "$2" && pwd -P)
version=$(cat "$stage/version")
identifier=$(cat "$stage/identifier")
name=$(basename "$stage").pkg
[ ! -e "$out/$name" ] || { echo "$out/$name is there already, and nothing that was built is overwritten" >&2; exit 1; }

signs=no
if [ -n "${NEBRIO_MAC_INSTALLER_KEY:-}${NEBRIO_MAC_PROGRAM_KEY:-}${NEBRIO_MAC_NOTARY:-}" ]; then
  if [ -z "${NEBRIO_MAC_INSTALLER_KEY:-}" ] || [ -z "${NEBRIO_MAC_PROGRAM_KEY:-}" ] || [ -z "${NEBRIO_MAC_NOTARY:-}" ]; then
    echo "Signing needs all three of NEBRIO_MAC_INSTALLER_KEY, NEBRIO_MAC_PROGRAM_KEY and NEBRIO_MAC_NOTARY, or none" >&2
    exit 1
  fi
  signs=yes
fi

work=$(mktemp -d "$out/.building-XXXXXX")
trap 'rm -rf "$work"' EXIT
cp -R "$stage/root" "$work/root"
if [ "$signs" = yes ]; then
  # Node itself is signed by its makers.
  for part in "$work"/root/nebrio-host/program/node_modules/node-pty/prebuilds/darwin-*/*; do
    codesign --force --timestamp --options runtime --sign "$NEBRIO_MAC_PROGRAM_KEY" "$part"
  done
fi

# The place is below the person's own folder: Distribution lets nothing else be chosen. Files belong to whoever installs.
pkgbuild --root "$work/root" --identifier "$identifier" --version "$version" --scripts "$stage/scripts" \
  --install-location "/Library/Application Support/nebrio-host/.package" "$work/nebrio-host.pkg"
productbuild --distribution "$stage/Distribution" --resources "$stage/resources" --package-path "$work" "$work/whole.pkg"
if [ "$signs" = yes ]; then
  productsign --timestamp --sign "$NEBRIO_MAC_INSTALLER_KEY" "$work/whole.pkg" "$work/signed.pkg"
  xcrun notarytool submit "$work/signed.pkg" --keychain-profile "$NEBRIO_MAC_NOTARY" --wait
  xcrun stapler staple "$work/signed.pkg"
  mv "$work/signed.pkg" "$work/whole.pkg"
fi
mv "$work/whole.pkg" "$out/$name"
echo "$out/$name"
[ "$signs" = yes ] || echo "unsigned"
