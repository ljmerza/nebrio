#!/bin/sh
# Installs, starts and removes every package that is for this computer: release/steps/try-packages.sh <system>-<processor> <folder of the files> <folder for the marks>
#
# Each is tried by itself, and only one that passes gets its mark; a file without one is left out of the release. What an owner goes through beyond that
# (an update, a restart, an older Nebrio beside it) isn't in it yet.
set -u
[ $# = 3 ] || { echo "release/steps/try-packages.sh <system>-<processor> <folder> <folder>" >&2; exit 64; }
here=$1
files=$(cd "$2" && pwd -P)
mkdir -p "$3"
tried=$(cd "$3" && pwd -P)
. release/steps/only-here.sh
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' version.json)
processor=${here#*-}
# An app that runs this long has drawn its window; a start takes 2 to 5 s.
UP=20

must() { "$@" || { echo "failed: $*" >&2; exit 1; }; }
is() { [ "$1" = "$2" ] || { echo "$3: it says \"$1\" and should say \"$2\"" >&2; exit 1; }; }
# A window needs a screen, and there is none here. `timeout` ends with 124 when what it started still ran.
stays_up() {
  command -v xvfb-run >/dev/null || must sudo apt-get install -y xvfb
  timeout "$UP" xvfb-run -a "$@"
  up=$?
  [ "$up" = 124 ] || { echo "the app ended by itself with $up" >&2; exit 1; }
}

try_one() {
  file=$1
  case ${file##*/} in
    nebrio-host-*.deb) must node package/try/containers.ts "$file" ;;
    nebrio-desktop-*.deb)
      must sudo apt-get install -y "$file"
      is "$(dpkg-query --show --showformat '${Version}' nebrio-desktop | sed 's/-[0-9]*$//')" "$version" "the package"
      stays_up /opt/nebrio-desktop/bin/nebrio-desktop
      must sudo apt-get remove -y nebrio-desktop
      [ ! -e /opt/nebrio-desktop/bin ] || { echo "removed, and the program is still there" >&2; exit 1; } ;;
    *.rpm)
      must docker run --rm --volume "$file:/tmp/nebrio.rpm:ro" fedora:43 sh -euc "
        dnf install -y /tmp/nebrio.rpm
        [ \"\$(rpm -q --queryformat '%{VERSION}' nebrio-desktop)\" = $version ]
        [ -x /opt/nebrio-desktop/bin/nebrio-desktop ]
        if ldd /opt/nebrio-desktop/bin/nebrio-desktop | grep 'not found'; then exit 1; fi
        dnf remove -y nebrio-desktop
        [ ! -e /opt/nebrio-desktop/bin ]" ;;
    *.AppImage)
      work=$(mktemp -d "${RUNNER_TEMP:?}/try-XXXXXX")
      must cp "$file" "$work/app"
      must chmod +x "$work/app"
      stays_up "$work/app" --appimage-extract-and-run ;;
    *.dmg)
      at=$(mktemp -d "${RUNNER_TEMP:?}/try-XXXXXX")
      must hdiutil attach -quiet -nobrowse -readonly -mountpoint "$at" "$file"
      must ditto "$at/Nebrio.app" /Applications/Nebrio.app
      must hdiutil detach -quiet "$at"
      is "$(defaults read /Applications/Nebrio.app/Contents/Info CFBundleShortVersionString)" "$version" "the app"
      must open -a /Applications/Nebrio.app
      sleep "$UP"
      must pkill -x Nebrio
      must rm -rf /Applications/Nebrio.app ;;
    *.pkg)
      must installer -pkg "$file" -target CurrentUserHomeDirectory
      runs "$HOME/.local/bin/nebrio"
      must "$HOME/.local/bin/nebrio" uninstall --yes
      [ ! -e "$HOME/.local/bin/nebrio" ] || { echo "taken off, and the command is still there" >&2; exit 1; } ;;
    *.msi)
      export MSYS2_ARG_CONV_EXCL='*'
      app=$(cygpath "$LOCALAPPDATA")/Programs/Nebrio/Nebrio.exe
      must msiexec /i "$(cygpath -w "$file")" /qn /norestart
      [ -x "$app" ] || { echo "installed, and $app isn't there" >&2; exit 1; }
      "$app" &
      sleep "$UP"
      must taskkill /f /im Nebrio.exe
      must msiexec /x "$(cygpath -w "$file")" /qn /norestart
      [ ! -e "$app" ] || { echo "removed, and the program is still there" >&2; exit 1; } ;;
    *) echo "nobody knows how to try ${file##*/}" >&2; exit 1 ;;
  esac
}

failed=
for file in "$files"/*; do
  name=${file##*/}
  case $here:$name in
    linux-*:*-linux-"$processor".* | mac-*:*-mac-"$processor".dmg | mac-*:*-mac.pkg | windows-*:*.msi) ;;
    *) continue ;;
  esac
  echo "== $name"
  # A process of its own: what fails in one try says nothing of the next.
  if (try_one "$file"); then mark "$file" "$here" "$tried"; else failed="$failed $name"; fi
done
[ -z "$failed" ] || { echo "Not passed:$failed. The release goes on without." >&2; exit 1; }
