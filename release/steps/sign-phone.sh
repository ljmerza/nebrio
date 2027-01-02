#!/bin/sh
# Signs the phone app: release/steps/sign-phone.sh <the unsigned file> <folder for the signed one>
#
# The keys are given from outside, in the names the app's own build knows:
#   NEBRIO_SIGNING_STORE            the key store, as base64
#   NEBRIO_SIGNING_STORE_PASSWORD
#   NEBRIO_SIGNING_KEY_ALIAS
#   NEBRIO_SIGNING_KEY_PASSWORD
# This job holds them and runs nothing else of the project's, so this file is all that has to be read to know what becomes of them. Without one of them it ends. It
# ends too when they are another key than the one named in release/owner.json (phoneCertificate): a phone refuses an update that another key signed.
set -eu
[ $# = 2 ] || { echo "release/steps/sign-phone.sh <file> <folder>" >&2; exit 64; }
missing=
[ -n "${NEBRIO_SIGNING_STORE:-}" ] || missing="$missing NEBRIO_SIGNING_STORE"
[ -n "${NEBRIO_SIGNING_STORE_PASSWORD:-}" ] || missing="$missing NEBRIO_SIGNING_STORE_PASSWORD"
[ -n "${NEBRIO_SIGNING_KEY_ALIAS:-}" ] || missing="$missing NEBRIO_SIGNING_KEY_ALIAS"
[ -n "${NEBRIO_SIGNING_KEY_PASSWORD:-}" ] || missing="$missing NEBRIO_SIGNING_KEY_PASSWORD"
[ -z "$missing" ] || { echo "The phone app can't be signed, so there is no release. Missing among the secrets:$missing" >&2; exit 1; }

value() { sed -n "s/.*\"$2\": *\"\([^\"]*\)\".*/\1/p" "$1"; }
version=$(value version.json version)
wanted=$(value release/owner.json phoneCertificate)
[ -n "$version" ] && [ -n "$wanted" ] || { echo "version.json or release/owner.json doesn't say which app and which key" >&2; exit 1; }

tools=
for at in "$ANDROID_HOME"/build-tools/*; do [ ! -x "$at/apksigner" ] || tools=$at; done
[ -n "$tools" ] || { echo "There are no build tools of Android here" >&2; exit 1; }

umask 077
work=$(mktemp -d "${RUNNER_TEMP:?}/signing-XXXXXX")
trap 'rm -rf "${work:?}"' EXIT
printf %s "$NEBRIO_SIGNING_STORE" | base64 -d >"$work/store" || { echo "NEBRIO_SIGNING_STORE isn't base64" >&2; exit 1; }

"$tools/zipalign" -P 16 4 "$1" "$work/app.apk"
"$tools/apksigner" sign --ks "$work/store" --ks-pass env:NEBRIO_SIGNING_STORE_PASSWORD --ks-key-alias "$NEBRIO_SIGNING_KEY_ALIAS" --key-pass env:NEBRIO_SIGNING_KEY_PASSWORD \
  --v4-signing-enabled false "$work/app.apk"
said=$("$tools/apksigner" verify --verbose --print-certs "$work/app.apk")
is=$(printf '%s\n' "$said" | sed -n 's/.*certificate SHA-256 digest: *\([0-9a-f]\{64\}\).*/\1/p' | sort -u)
case $said in *"CN=Android Debug"*) echo "This is Android's debug key, which everybody has. A release needs the owner's" >&2; exit 1 ;; esac
[ "$is" = "$wanted" ] || { echo "The key among the secrets isn't the one release/owner.json names: no phone would take this as an update" >&2; exit 1; }

code=$(echo "$version" | { IFS=. read -r major minor patch; echo $((major * 1000000 + minor * 1000 + patch)); })
app=$("$tools/aapt2" dump badging "$work/app.apk")
case $app in "package: name='io.github.ljmerza.nebrio' versionCode='$code' versionName='$version'"*) ;; *)
  echo "The app isn't Nebrio $version with the code $code: $(printf '%s\n' "$app" | sed -n 1p)" >&2; exit 1 ;;
esac
case $app in *application-debuggable*) echo "The app was built for debugging, and no such one goes out" >&2; exit 1 ;; esac

name=nebrio-phone-$version.apk
mkdir -p "$2/signed"
[ ! -e "$2/$name" ] || { echo "$2/$name is there already" >&2; exit 1; }
umask 022
cat "$work/app.apk" >"$2/$name"
: >"$2/signed/$name"
echo "$name is signed with the key release/owner.json names"
