#!/bin/sh
# Builds node-pty for Linux on an old system, so that the part runs on that one and all newer ones. For the build service, once on a computer of each
# processor; needs docker or podman, and a network for the image and for npm.
#
#   service/build-pty.sh <server's tree> <node-v24.…-linux-….tar.gz> <folder for pty.node> [docker|podman] [image]
#
# The Node is the one the package brings (src/node-copy.ts fetch): its header files are what is built against.
set -eu
[ $# -ge 3 ] || { sed -n '2,7p' "$0" >&2; exit 64; }
tree=$(cd "$1" && pwd -P)
node=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
mkdir -p "$3"
out=$(cd "$3" && pwd -P)
program=${4:-docker}
# Debian 11 with compilers and Python: the oldest system the package is for (LIBRARIES_NEWEST in src/numbers.ts).
image=${5:-buildpack-deps:bullseye}

"$program" run --rm --label nebrio.try=build-pty \
  --volume "$tree/package.json:/in/package.json:ro" --volume "$tree/package-lock.json:/in/package-lock.json:ro" --volume "$tree/.npmrc:/in/.npmrc:ro" \
  --volume "$node:/in/node.tar.gz:ro" --volume "$out:/out" --env OWNER="$(id -u):$(id -g)" "$image" sh -euc '
    mkdir -p /opt/build-node /build
    tar -xzf /in/node.tar.gz -C /opt/build-node --strip-components=1
    cp /in/package.json /in/package-lock.json /in/.npmrc /build/
    cd /build
    PATH=/opt/build-node/bin:$PATH
    export PATH npm_config_nodedir=/opt/build-node npm_config_update_notifier=false
    npm ci --omit=dev --no-audit --no-fund
    built=node_modules/node-pty/build/Release/pty.node
    # Names of functions and folders of this container that nobody needs.
    strip --strip-unneeded "$built"
    node -e "require(\"node-pty\").spawn(\"/bin/true\", [], {}).onExit((e) => process.exit(e.exitCode))"
    cp "$built" /out/pty.node
    chown "$OWNER" /out/pty.node'
echo "$out/pty.node"
