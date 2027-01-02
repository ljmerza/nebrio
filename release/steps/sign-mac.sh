#!/bin/sh
# Signs the packages for Macs, on a Mac: release/steps/sign-mac.sh <folder of the unsigned> <folder for the finished>
#
#   NEBRIO_MAC_KEYS, NEBRIO_MAC_KEYS_PASSWORD      both keys, "Developer ID Installer" and "Developer ID Application", in one .p12 as base64
#   NEBRIO_MAC_INSTALLER_KEY, NEBRIO_MAC_PROGRAM_KEY   their names in it
#   NEBRIO_MAC_NOTARY_ID, NEBRIO_MAC_NOTARY_TEAM, NEBRIO_MAC_NOTARY_PASSWORD   the account that has Apple look at them
# Without any of them the packages stay unsigned, and the release says so of each by name. With only some it ends: that is a mistake, not a choice.
#
# The unsigned folder has the desktop app's .dmg files, and for the server mac.tar.gz: the folder that package/service/build-mac.sh makes its package of.
set -eu
[ $# = 2 ] || { echo "release/steps/sign-mac.sh <folder> <folder>" >&2; exit 64; }
from=$(cd "$1" && pwd -P)
mkdir -p "$2/signed"
out=$(cd "$2" && pwd -P)

have=
missing=
look() { if [ -n "$2" ]; then have="$have $1"; else missing="$missing $1"; fi; }
look NEBRIO_MAC_KEYS "${NEBRIO_MAC_KEYS:-}"
look NEBRIO_MAC_KEYS_PASSWORD "${NEBRIO_MAC_KEYS_PASSWORD:-}"
look NEBRIO_MAC_INSTALLER_KEY "${NEBRIO_MAC_INSTALLER_KEY:-}"
look NEBRIO_MAC_PROGRAM_KEY "${NEBRIO_MAC_PROGRAM_KEY:-}"
look NEBRIO_MAC_NOTARY_ID "${NEBRIO_MAC_NOTARY_ID:-}"
look NEBRIO_MAC_NOTARY_TEAM "${NEBRIO_MAC_NOTARY_TEAM:-}"
look NEBRIO_MAC_NOTARY_PASSWORD "${NEBRIO_MAC_NOTARY_PASSWORD:-}"
[ -z "$have" ] || [ -z "$missing" ] || { echo "Signing for Macs needs all of its secrets or none. Missing:$missing" >&2; exit 1; }

work=$(mktemp -d "${RUNNER_TEMP:?}/signing-XXXXXX")
chain=$work/nebrio.keychain-db
end() {
  [ ! -e "$chain" ] || security delete-keychain "$chain" || :
  rm -rf "${work:?}"
}
trap end EXIT
unset NEBRIO_MAC_NOTARY
if [ -n "$have" ]; then
  (umask 077; printf %s "$NEBRIO_MAC_KEYS" | base64 -d >"$work/keys.p12")
  lock=$(od -An -N 16 -tx1 /dev/urandom | tr -d ' \n')
  security create-keychain -p "$lock" "$chain"
  security set-keychain-settings "$chain"
  security unlock-keychain -p "$lock" "$chain"
  security import "$work/keys.p12" -k "$chain" -P "$NEBRIO_MAC_KEYS_PASSWORD" -T /usr/bin/codesign -T /usr/bin/productsign
  # Lets Apple's own tools use the keys without a question that nobody is here to answer.
  security set-key-partition-list -S apple-tool:,apple: -s -k "$lock" "$chain" >/dev/null
  security list-keychains -d user -s "$chain"
  security default-keychain -d user -s "$chain"
  xcrun notarytool store-credentials nebrio --apple-id "$NEBRIO_MAC_NOTARY_ID" --team-id "$NEBRIO_MAC_NOTARY_TEAM" --password "$NEBRIO_MAC_NOTARY_PASSWORD"
  NEBRIO_MAC_NOTARY=nebrio
  export NEBRIO_MAC_NOTARY
fi

server() {
  mkdir "$work/stage"
  tar -xzf "$from/mac.tar.gz" -C "$work/stage"
  sh package/service/build-mac.sh "$work"/stage/nebrio-host-*-mac "$out" >"$work/said"
  cat "$work/said"
  [ "$(tail -n 1 "$work/said")" = unsigned ] || for f in "$out"/nebrio-host-*.pkg; do : >"$out/signed/${f##*/}"; done
}

sign() { codesign --force --timestamp --options runtime --entitlements release/steps/mac-app.entitlements --sign "$NEBRIO_MAC_PROGRAM_KEY" "$1"; }
# Apple looks into every archive too, so the libraries inside the .jar files are signed as well, then what lies in the app, and the app itself last.
desktop() { # the .dmg
  image=$1
  name=${image##*/}
  if [ -z "$have" ]; then cp "$image" "$out/$name"; return; fi
  dir=$work/${name%.dmg}
  mkdir -p "$dir/at" "$dir/image"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$dir/at" "$image"
  trap 'hdiutil detach -quiet "$dir/at"' EXIT
  ditto "$dir/at/Nebrio.app" "$dir/image/Nebrio.app"
  hdiutil detach -quiet "$dir/at"
  trap - EXIT
  app=$dir/image/Nebrio.app
  find "$app" -name '*.jar' >"$dir/jars"
  mkdir "$dir/jar"
  while read -r jar; do
    unzip -Z1 "$jar" | grep -E '\.(dylib|jnilib)$' >"$dir/inside" || continue
    while read -r part; do
      unzip -q -o "$jar" "$part" -d "$dir/jar"
      sign "$dir/jar/$part"
      (cd "$dir/jar" && zip -q "$jar" "$part")
    done <"$dir/inside"
  done <"$dir/jars"
  find "$app" -type f \( -name '*.dylib' -o -name '*.jnilib' -o -perm -100 \) >"$dir/parts"
  while read -r part; do sign "$part"; done <"$dir/parts"
  if [ -d "$app/Contents/runtime" ]; then sign "$app/Contents/runtime"; fi
  sign "$app"
  codesign --verify --deep --strict "$app"
  ln -s /Applications "$dir/image/Applications"
  hdiutil create -quiet -volname Nebrio -srcfolder "$dir/image" -format UDZO "$dir/$name"
  codesign --force --timestamp --sign "$NEBRIO_MAC_PROGRAM_KEY" "$dir/$name"
  xcrun notarytool submit "$dir/$name" --keychain-profile nebrio --wait
  xcrun stapler staple "$dir/$name"
  mv "$dir/$name" "$out/$name"
  : >"$out/signed/$name"
}

failed=
# Each in a process of its own that is waited for: after `||` a shell would go on past what fails in it.
if [ -f "$from/mac.tar.gz" ]; then
  (set -e; server) &
  wait $! || failed="$failed the server's package"
fi
for image in "$from"/*.dmg; do
  [ -f "$image" ] || continue
  (set -e; desktop "$image") &
  wait $! || failed="$failed ${image##*/}"
done
[ ! -d "$from/notices" ] || cp -R "$from/notices" "$out/"
[ -z "$failed" ] || { echo "Not finished:$failed. The release goes on without." >&2; exit 1; }
