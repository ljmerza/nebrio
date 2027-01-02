#!/bin/sh
# The first process of the container (docs: README.md; contract: DESIGN §11.6). It holds the volume, gets it ready, starts the server, passes
# signals on to it, and collects every process whose parent has gone: that is the first process's duty, and the server, which is Node, doesn't
# do it. When the server has ended it asks what is left to end, so that no conversation is cut off in its last line.
#
# With arguments it runs those in place of the server.
set -u

here=$(cd "$(dirname "$0")" && pwd -P)
# The volume: the server's state is one folder in it (Dockerfile).
data=$(dirname "${NEBRIO_STATE:-/data/state}")

# From asking the rest to end until it is made to: the contract's time for a program in a terminal. Writing the last lines takes under a second
# also on a busy disk; ten times that.
END_SECONDS=10
# How often it is looked who is left: five looks a second aren't felt as waiting, and cost nothing.
LOOKS_A_SECOND=5
LOOK_SECONDS=0.2
# What `flock` ends with when somebody else holds the lock; any number it doesn't use itself.
HELD_ELSEWHERE=75

say() { printf 'nebrio container: %s\n' "$*" >&2; }

# ---- signals: to whatever runs in front
front=
told=
pass_on() {
  told=$1
  [ -n "$front" ] && kill -s "$1" "$front" 2>/dev/null
}
trap 'pass_on HUP' HUP
trap 'pass_on INT' INT
trap 'pass_on TERM' TERM

# Waits for the process in front and leaves what it ended with in `code`. Waiting also collects whoever else has ended. A signal breaks the
# waiting off: as long as the process is there, or ended and not yet collected, it goes on.
wait_for_front() {
  # A signal may have come before there was anybody to pass it to.
  [ -n "$told" ] && kill -s "$told" "$front" 2>/dev/null
  while :; do
    wait "$front"
    code=$?
    kill -0 "$front" 2>/dev/null || break
  done
  front=
}

# ---- who is left
# The children of this process, without the ended ones, into `children`, and whoever has a child that still runs into `parents`. Read by the shell
# itself: a program started for it would be one of them.
look_for_children() {
  children=
  parents=' '
  for status in /proc/[0-9]*/status; do
    state=
    parent=
    {
      while read -r key value; do
        case $key in
          State:) state=$value ;;
          PPid:) parent=$value; break ;;
        esac
      done <"$status"
    } 2>/dev/null
    case $state in Z*) continue ;; esac
    parents="$parents$parent "
    [ "$parent" = "$$" ] || continue
    child=${status#/proc/}
    children="$children ${child%/status}"
  done
}

# Asks each child once. Whoever loses its parent by that becomes a child of this process, and is asked in its turn: so a terminal's berth ends its
# program in its own way, and nobody is passed over. A berth stays on after its program, to tell the server how that ended; no server comes any more,
# so whoever had something running when it was asked is asked once more when that is over. Nobody hears it twice while it still writes.
end_the_rest() {
  asked=' '
  holding=' '
  left=$((END_SECONDS * LOOKS_A_SECOND))
  while look_for_children; [ -n "$children" ]; do
    if [ "$left" -eq 0 ]; then say "something didn't end within $END_SECONDS seconds and is made to."; fi
    # A second more, for those who come to light when their parents are made to end.
    [ "$left" -le "-$LOOKS_A_SECOND" ] && return
    for child in $children; do
      if [ "$left" -le 0 ]; then
        kill -s KILL "$child" 2>/dev/null
      else
        case $asked in
          *" $child "*)
            case $parents in *" $child "*) continue ;; esac
            case $holding in
              *" $child "*) kill -s TERM "$child" 2>/dev/null; holding="${holding%" $child "*} ${holding#*" $child "}" ;;
            esac
            ;;
          *)
            kill -s TERM "$child" 2>/dev/null
            asked="$asked$child "
            case $parents in *" $child "*) holding="$holding$child " ;; esac
            ;;
        esac
      fi
    done
    left=$((left - 1))
    sleep "$LOOK_SECONDS" &
    wait "$!"
  done
}

# ---- one container for each volume
# The lock is the system's own, on the folder itself: it goes when this process goes, however that happens, and holds between all containers of one
# computer, whatever they are called. Nothing that is started here inherits it.
alone=unknown
if [ -d "$data" ] && [ -r "$data" ]; then
  exec 9<"$data"
  flock --nonblock --conflict-exit-code "$HELD_ELSEWHERE" 9 2>/dev/null
  case $? in
    0) alone=yes ;;
    "$HELD_ELSEWHERE")
      say "this volume is in use by another container. Stop that one, or give this one a new, empty volume: it is then paired as a computer of its own."
      exit 1
      ;;
  esac
fi

node "$here/prepare.ts" "$alone" 9<&- &
front=$!
wait_for_front
[ "$code" -eq 0 ] || exit "$code"
[ -z "$told" ] || exit 0

if [ $# -gt 0 ]; then "$@" 9<&- & else "$here/../nebrio" run 9<&- & fi
front=$!
if [ -n "${NEBRIO_PHONE_ADDRESS:-}" ]; then node "$here/address.ts" 9<&- & fi
wait_for_front
end_the_rest
exit "$code"
