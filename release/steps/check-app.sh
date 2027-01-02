#!/bin/sh
# Every check of the app: on every change (.github/workflows/checks.yml), and before a release (release.yml). From the top of the tree.
# With it go the walks on the real server beside it (app/together), which need Node and what npm brings, and the packages with their notices, made of the app that was built.
set -eu
# On the build service the tree lies deep and is a repository. The tests make sockets below it, whose whole path the system allows 107 bytes, and folders that
# mustn't lie inside a repository. So they run in a copy of it that is neither.
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  # Below ten letters every test has room enough. Where that can't be had (the release's own tests play the build service), one in the home folder does.
  copy=/nb
  sudo mkdir "$copy" 2>/dev/null && sudo chown "$(id -u):$(id -g)" "$copy" || copy=$(mktemp -d "$HOME/nXXXXXX")
  tar --exclude=./.git -cf - . | tar -xf - -C "$copy"
  cd "$copy"
fi
# On the build service what the tests of windows and packages need besides. At home whoever tries it has these, or some tests are passed over and say so.
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  sudo apt-get update -q
  sudo apt-get install -q -y --no-install-recommends busybox cpio desktop-file-utils fonts-noto-cjk libglib2.0-bin squashfs-tools xdg-utils xwayland
fi
npm ci --no-audit --no-fund
(cd app && ./gradlew --no-daemon check)
export GRADLE_WORDS=--no-daemon
sh app/packaging/test.sh
sh notices/test.sh
