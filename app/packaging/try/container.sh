#!/bin/sh
# Tries a Linux package in a container of the system it is for. On the build service, or any Linux with docker or podman (and a network, for the container's
# own programs):
#
#   JAVA_HOME=… sh try/container.sh debian:11 <package> <newer package>
#
# Systems: debian:11, debian:13, ubuntu:20.04, ubuntu:24.04 for .deb and AppImage; fedora:latest, opensuse/leap:15.6 for .rpm. For arm64 on an arm64 machine.
set -eu

if [ "${1:-}" = inside ]; then
  # In the container: a display, the desktop's small programs, and a person. The app's own needs are left to the package.
  if command -v apt-get >/dev/null; then
    apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends xvfb xdg-utils desktop-file-utils procps ca-certificates
    # An AppImage has nobody to bring what it needs of the system; every desktop has these.
    case $2 in *.AppImage) DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libgl1 libfontconfig1 libasound2 libxi6 libxtst6 libxrender1 || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends libgl1 libfontconfig1 libasound2t64 libxi6 libxtst6 libxrender1 ;; esac
  elif command -v zypper >/dev/null; then
    zypper --non-interactive --quiet install --no-recommends xorg-x11-server-Xvfb xdg-utils desktop-file-utils procps util-linux
  else
    dnf install -y -q --setopt=install_weak_deps=False xorg-x11-server-Xvfb xdg-utils desktop-file-utils procps-ng util-linux
  fi
  useradd --create-home priya
  Xvfb :7 -screen 0 1280x800x24 -ac >/dev/null 2>&1 &
  screen=$!
  # Its socket is there once it answers; where none comes, the app says so itself.
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ -S /tmp/.X11-unix/X7 ] && break; sleep 1; done
  code=0
  DISPLAY=:7 NEBRIO_THROWN_AWAY=yes /node /packaging/try/try.ts "$2" "$3" --eyes /eyes/eyes.jar || code=$?
  kill "$screen"
  exit "$code"
fi

[ $# = 3 ] || { echo "sh try/container.sh <system> <package> <newer package>" >&2; exit 64; }
engine=$(command -v docker || command -v podman) || { echo "neither docker nor podman is here" >&2; exit 1; }
here=$(cd "$(dirname "$0")/.." && pwd -P)
first=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
newer=$(cd "$(dirname "$3")" && pwd -P)/$(basename "$3")
eyes=$(mktemp -d)
trap 'rm -rf "$eyes"' EXIT
"$JAVA_HOME/bin/javac" --release 21 -d "$eyes/classes" "$here/try/Eyes.java"
printf 'Premain-Class: Eyes\n' >"$eyes/mf"
"$JAVA_HOME/bin/jar" --create --file "$eyes/eyes.jar" --manifest "$eyes/mf" -C "$eyes/classes" .
chmod -R a+rX "$eyes"
# --init: something has to take the programs that ended off the list.
"$engine" run --rm --init -v "$here:/packaging:ro" -v "$eyes:/eyes:ro" -v "$first:/first/$(basename "$first"):ro" -v "$newer:/newer/$(basename "$newer"):ro" \
  -v "$(node -p process.execPath):/node:ro" "$1" sh /packaging/try/container.sh inside "/first/$(basename "$first")" "/newer/$(basename "$newer")"
