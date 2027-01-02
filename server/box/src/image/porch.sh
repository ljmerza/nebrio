#!/bin/sh
# The network porch of an isolated session starts here (DESIGN §10.13, §10.15). It is on `--network none`: only the loopback.
# With NEBRIO_BOX_ALL=1 (the internet, or the home network) it starts as root with NET_ADMIN, for this network alone, and makes
# the kernel turn every connection to anywhere to the porch, which asks the server's door; then every right is given up.
# Otherwise it starts as the session's user with no right at all.
set -u
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 022
if [ "${NEBRIO_BOX_ALL:-}" != 1 ]; then
  exec python3 -I /usr/local/lib/nebrio-box/porch.py
fi
turned=0
ip link set lo up 2>/dev/null
# Every address is this network's own, so there is no way on from it; and every connection to one goes to the porch. What isn't
# TCP finds nobody there.
if ip addr add 198.18.0.1/32 dev lo &&
  ip route add local 0.0.0.0/0 dev lo src 127.0.0.1 table local &&
  iptables -t nat -A OUTPUT -p tcp ! -d 127.0.0.0/8 -j REDIRECT --to-ports 63273; then
  turned=1
fi 2>/dev/null
exec setpriv --reuid="$NEBRIO_BOX_UID" --regid="$NEBRIO_BOX_GID" --clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs \
  env -i PATH=/usr/bin:/bin LANG=C.UTF-8 NEBRIO_BOX_TURNED="$turned" NEBRIO_BOX_WEB="${NEBRIO_BOX_WEB:-}" python3 -I /usr/local/lib/nebrio-box/porch.py
