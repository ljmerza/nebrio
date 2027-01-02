#!/bin/sh
# Every check of the server and what is around it: on every change (.github/workflows/checks.yml), and before a release (release.yml). From the top of the tree.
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
npm ci --no-audit --no-fund
npm run check -- --whole
node contract/check.ts
npm test
(cd notices && npm run types && npm test)
node release/test/run.ts
node tools/try-real.ts --fake
