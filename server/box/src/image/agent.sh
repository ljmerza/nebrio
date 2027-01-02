#!/bin/sh
# The agent's container starts here, as the session's user and with no right at all: its network is the porch's, its hooks
# go to the porch. It puts the person's answers into the agent's new folder, says once that it is ready, and waits; the agent comes by
# `docker exec`, once the server has made sure of everything (DESIGN §10.13).
set -eu
PATH=/usr/local/bin:/usr/bin:/bin
export PATH
umask 022
fail() {
  python3 -I /usr/local/lib/nebrio-box/said.py "$*" || true
  exit 1
}
[ -n "${NEBRIO_BOX_HOME:-}" ] && [ -n "${NEBRIO_BOX_CWD:-}" ] || fail "missing settings"
if [ -n "${NEBRIO_BOX_WEB:-}" ]; then
  # A session with a browser (DESIGN §10.19): this begins as root with the right to become others and no other one. It starts the
  # browser's keeper as a user who owns nothing here, gives both sides one word for each other, and goes on as the session's user.
  [ "$(id -u)" = 0 ] && [ "$NEBRIO_BOX_WEB" != "$NEBRIO_BOX_UID" ] && [ "$NEBRIO_BOX_WEB" != 0 ] || fail "browser"
  OFF="--clear-groups --inh-caps=-all --ambient-caps=-all --bounding-set=-all --no-new-privs"
  shut=""
  if [ "${NEBRIO_BOX_SHUT:-}" = 1 ]; then shut="python3 -I /usr/local/lib/nebrio-box/shut.py"; fi
  word=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  printf '%s\n' "$word" | setpriv --reuid="$NEBRIO_BOX_UID" --regid="$NEBRIO_BOX_GID" $OFF sh -c 'umask 077; cat > "$NEBRIO_BOX_HOME/.nebrio-browser"' || fail "browser"
  printf '%s\n' "$word" | setpriv --reuid="$NEBRIO_BOX_WEB" --regid="$NEBRIO_BOX_WEB" $OFF env -i PATH=/usr/bin:/bin LANG=C.UTF-8 HOME=/run/web \
    nice -n 19 ionice -c 3 -t $shut python3 -I /usr/local/lib/nebrio-box/web.py 2>/dev/null &
  unset word
  exec setpriv --reuid="$NEBRIO_BOX_UID" --regid="$NEBRIO_BOX_GID" $OFF env -u NEBRIO_BOX_WEB /usr/local/lib/nebrio-box/agent.sh
fi
[ "$(id -u)" != 0 ] || fail "the session's user can't be root"
python3 -I /usr/local/lib/nebrio-box/setup.py || fail "setup"
python3 -I /usr/local/lib/nebrio-box/said.py ok
cd /
if [ "${NEBRIO_BOX_SHUT:-}" = 1 ]; then
  exec python3 -I /usr/local/lib/nebrio-box/shut.py sleep infinity
fi
exec sleep infinity
