#!/bin/sh
# Builds the desktop app for the computer it runs on and has its packages made by the app's own packaging, each by itself, so that one that fails takes no other along:
#   release/steps/make-desktop.sh <folder> <kind>…       kinds: AppImage deb dmg msi rpm
# Each file comes into the folder unsigned and under its name of DESIGN §11.2, and its notices beside it under notices/<product>/.
#   TRYING=1        only to try it: what would stop a release is said, and the files have "-try" in their names
#   RUNTIME=<file>  AppImage: the runtime, when it is there already; else the one app/packaging/runtime.json names is fetched
#   GRADLE_WORDS    what Gradle is called with, --no-daemon when nothing is said
set -u
packaging=app/packaging/src
out=$1
shift
[ -f "$packaging/main.ts" ] || { echo "$packaging/main.ts isn't there, and it makes the desktop app's packages" >&2; exit 1; }
# The words are several.
# shellcheck disable=SC2086
(cd app && ./gradlew ${GRADLE_WORDS:---no-daemon} :desktop:createDistributable :desktop:writeResolved) || { echo "The desktop app couldn't be built, so there is no package of it" >&2; exit 1; }
built=app/desktop/build/compose/binaries/main/app
mkdir -p "$out"

make() {
  kind=$1
  shift
  node "$packaging/main.ts" "$kind" "$@" --out "$out" --version-file version.json --notices notices --gradle app/desktop/build/resolved.json ${TRYING:+--try}
}
appimage() {
  runtime=${RUNTIME:-}
  if [ -z "$runtime" ]; then
    case $(uname -m) in aarch64 | arm64) processor=arm64 ;; *) processor=x86_64 ;; esac
    fetched=$(mktemp -d) || return 1
    runtime=$(node "$packaging/runtime.ts" fetch "$processor" "$fetched") || { rm -rf "$fetched"; return 1; }
  fi
  make appimage --app "$built/nebrio-desktop" --runtime "$runtime"
  ended=$?
  [ -z "${fetched:-}" ] || rm -rf "$fetched"
  return $ended
}

failed=
for kind; do
  case $kind in
    AppImage) appimage ;;
    deb | rpm) make "$kind" --app "$built/nebrio-desktop" ;;
    dmg) make dmg --app "$built/Nebrio.app" ;;
    msi) make msi --app "$built/Nebrio" ;;
    *) echo "$kind is no package of the desktop app" >&2; false ;;
  esac || failed="$failed $kind"
done
[ -z "$failed" ] || { echo "Not made:$failed. The release goes on without." >&2; exit 1; }
