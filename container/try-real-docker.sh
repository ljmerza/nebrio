#!/bin/sh
# Tries the container with a real Docker: builds the image, starts it, pairs with the tests' app, rebuilds it, breaks it, and takes everything away.
#
#   ./try-real-docker.sh                 without the makers' agents: nothing of theirs is fetched or run
#   ./try-real-docker.sh --with-agents   besides, builds an image with each of them and looks what the server says of it. Nobody signs in and no
#                                        session is begun, but the server asks each for its version. For whoever may run them here.
#
# It needs Docker with BuildKit, Node 24 or newer, and `npm ci` done in the server's tree. The first build takes most of its time.
#
# It touches nothing but its own: every container, volume and image it makes has a name that begins with `nebrio-try-<number>`, and those alone go at
# the end, also after Ctrl+C. It uses two ports, on 127.0.0.1 only. What stays is what Docker keeps by itself: the base image and its build cache.
set -u

here=$(cd "$(dirname "$0")" && pwd -P)
docker=${DOCKER:-docker}
with_agents=no
case ${1:-} in
  '') ;;
  --with-agents) with_agents=yes ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 64 ;;
esac

# The server's tree, which is what the image is built from.
tree=$(cd "$here/.." && pwd -P)

id=nebrio-try-$$-$(date +%s)
label=nebrio.try=$id
image=$id
work=$(mktemp -d "${TMPDIR:-/tmp}/$id.XXXXXX") || exit 1
# The first of two free ones, one after the other: the row a second container on a computer gets (README.md).
port=${NEBRIO_TRY_PORT:-$(node -e '
  const at = (p) => new Promise((done) => { const s = require("net").createServer().once("error", () => done(null)).listen(p, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)) }) })
  const look = async () => { const p = await at(0); return p < 65533 && (await at(p + 1)) ? console.log(p) : look() }
  look()')}
# A start makes keys and folders, and Docker asks for its health every 30 s: here it is asked directly, each second.
STARTS_WITHIN=${NEBRIO_TRY_SECONDS:-120}
volumes=
images=
steps=0
# The steps that failed, a line for each, and whether the last one did.
failed=
last=held
cut_short=no

clean_up() {
  trap '' INT TERM HUP
  echo
  echo "Taking away what was made here."
  for c in $("$docker" ps -aq --filter "label=$label"); do "$docker" rm -f "$c" >/dev/null; done
  for v in $volumes; do "$docker" volume rm "$v" >/dev/null 2>&1; done
  for i in $images; do "$docker" image rm "$i" >/dev/null 2>&1; done
  rm -rf "$work"
  left="$("$docker" ps -aq --filter "label=$label")$("$docker" volume ls -q --filter "name=$id")$("$docker" image ls -q "$id*")"
  [ -z "$left" ] || outcome fails "everything made here is gone again" "still there, to be taken away by hand: $left"
}
# By the time it ends the first steps have scrolled away: those that failed are named once more, by their numbers.
finish() {
  clean_up
  echo
  [ "$cut_short" = no ] || echo "Broken off after step $steps."
  if [ -n "$failed" ]; then
    printf 'To be looked into:%s\n' "$failed"
    exit 1
  fi
  [ "$cut_short" = no ] || exit 1
  echo "The container keeps what README.md promises, in $steps steps."
  exit 0
}
trap 'cut_short=yes; finish' INT TERM HUP

# ---- what the steps are made of. Each is a sentence that is to be true, and there are three ways to find out: a command that has to succeed, one that has
# to be refused, and a text that has to be, or to have in it, what was expected.
outcome() { # held|fails "sentence" ["what was seen"]
  steps=$((steps + 1)); last=$1
  printf '%3d  %-5s  %s\n' "$steps" "$1" "$2"
  [ "$1" = fails ] || return 0
  failed="$failed
$(printf '%3d' "$steps")  $2"
  [ -z "${3:-}" ] || printf '%s\n' "$3" | sed 's/^/     | /'
}
succeeds() { # "sentence" command…
  sentence=$1; shift
  if seen=$("$@" 2>&1); then outcome held "$sentence"; else outcome fails "$sentence" "$seen"; fi
}
refused() { # "sentence" command…
  sentence=$1; shift
  if seen=$("$@" 2>&1); then outcome fails "$sentence" "it went through: $seen"; else outcome held "$sentence"; fi
}
reads() { # "sentence" "words to be found in it" "text"
  case $3 in *"$2"*) outcome held "$1" ;; *) outcome fails "$1" "expected in it: $2
seen: $3" ;; esac
}
equals() { # "sentence" "expected" "seen"; that nothing was seen is never as expected
  if [ -n "$3" ] && [ "$3" = "$2" ]; then outcome held "$1"; else outcome fails "$1" "expected: $2
seen: $3"; fi
}
# After a step that all later ones build on.
needed() { [ "$last" = held ] || { "$docker" logs "$box" 2>&1 | tail -n 30; finish; }; }

make_volume() { volumes="$volumes $1"; "$docker" volume create --label "$label" "$@" >/dev/null; }
build() { # name, further words
  name=$1; shift
  images="$images $name"
  "$docker" build --label "$label" -f "$tree/container/Dockerfile" -t "$name" "$@" "$tree"
}
# As README.md starts it. start NAME VOLUME IMAGE [words for docker run]
start() {
  box=$1; volume=$2; from=$3; shift 3
  "$docker" run -d --name "$box" --label "$label" --hostname "$box" --stop-timeout 30 --cap-drop ALL --security-opt no-new-privileges -v "$volume:/data" "$@" "$from" >/dev/null
}
# One that is thought to stop by itself: what it says, and its number.
runs_out() { "$docker" run --rm --label "$label" "$@" 2>&1; }
healthy() { "$docker" exec "$1" node /opt/nebrio-host/program/container/healthy.ts; }
wait_until() { # seconds, command…
  left=$1; shift
  until out=$("$@" 2>&1); do
    left=$((left - 1))
    [ "$left" -gt 0 ] || { printf '%s\n' "$out"; return 1; }
    sleep 1
  done
}
app() { node "$here/try/app.ts" "$@"; }
status_of() { "$docker" exec "$1" nebrio status --json; }
# The value a step compares, out of the JSON on standard input (try/reads.ts).
value() { node "$here/try/reads.ts" "$1"; }
# Where the volume's projects are, as the container itself sees it.
projects_of() { "$docker" exec "$1" node -p 'require("path").join(process.env.NEBRIO_STATE, "../projects")'; }
ports=$port-$((port + 1))
phone_open="-e NEBRIO_PHONE_ADDRESS=127.0.0.1 -e NEBRIO_PORTS=$ports -p 127.0.0.1:$ports:$ports"

# ---- ready?
"$docker" version >/dev/null 2>&1 || { echo "Docker doesn't answer. Start it first." >&2; rm -rf "$work"; exit 69; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || { echo "This needs Node 24 or newer." >&2; rm -rf "$work"; exit 69; }
(cd "$tree" && node -e 'require("ws")') 2>/dev/null || { echo "Run \`npm ci\` in $tree first: the tests' app needs it." >&2; rm -rf "$work"; exit 69; }
echo "Trying as $id, on 127.0.0.1:$port."

# ---- 1. the image
echo "Building, which takes some minutes the first time…"
if build "$image" --pull --build-arg AGENTS=none >"$work/build.log" 2>&1; then outcome held "the image builds, with no agent in it"
else outcome fails "the image builds, with no agent in it" "$(tail -n 40 "$work/build.log")"; finish; fi
succeeds "no layer holds a key, a sign-in or somebody's settings" sh -c '"$1" save "$2" | node "$3"' sh "$docker" "$image" "$here/try/layers.ts"
succeeds "no agent is in it" "$docker" run --rm --label "$label" --entrypoint sh "$image" -c '[ ! -e /usr/local/bin/claude ] && [ ! -e /usr/local/bin/codex ] && [ -x /usr/local/bin/nebrio ]'
refused "a wrong USER_ID fails the build" build "$image-root" --build-arg USER_ID=0 --build-arg AGENTS=none

# ---- 2. what it refuses
reads "without a volume it stops and says how" "nothing is mounted at /data" "$(runs_out "$image")"
volumes="$volumes $id-none"
reads "as root it stops and says so" "started as root" "$(runs_out --user 0 -v "$id-none:/data" "$image")"

# ---- 3. a first start, nothing published
make_volume "$id-a"
start "$id-a" "$id-a" "$image"
succeeds "it becomes healthy" wait_until "$STARTS_WITHIN" healthy "$id-a"
needed
reads "healthy, and says that no phone gets in" "The way in for phones is off." "$(healthy "$id-a" 2>&1)"
succeeds "nothing is published" sh -c '[ -z "$("$1" port "$2")" ]' sh "$docker" "$id-a"
refused "no pairing while the way in is off" "$docker" exec "$id-a" nebrio pair --json
succeeds "it runs as an ordinary user" sh -c '[ "$("$1" exec "$2" id -u)" = 1000 ]' sh "$docker" "$id-a"
first_id=$(status_of "$id-a" | value computer-inside)
reads "a second container on the same volume stops" "this volume is in use by another container" "$(runs_out -v "$id-a:/data" "$image")"

# ---- 4. the documented step, and the tests' app
"$docker" stop "$id-a" >/dev/null && "$docker" rm "$id-a" >/dev/null
# shellcheck disable=SC2086
start "$id-a" "$id-a" "$image" $phone_open
succeeds "it starts again with an address for phones" wait_until "$STARTS_WITHIN" sh -c '"$1" exec "$2" nebrio status | grep -q "the way in is on"' sh "$docker" "$id-a"
needed
succeeds "the tests' app pairs by \`nebrio pair\` inside" app pair "$work/phone.json" "$docker" exec "$id-a" nebrio pair --json
needed
facts=$(app facts "$work/phone.json" 2>&1)
phone_was_told() { printf '%s' "$facts" | value "$1" 2>&1; }
# In the order of what they prove: who gets in (SAFETY CS-19), whose computer it is (CS-20), then what else DESIGN §11.6 promises: the volume, the notices, how it is
# updated, and that there are no isolated sessions.
equals "CS-19: the phone is given the owner's address and no other" "127.0.0.1:$port" "$(phone_was_told phone-addresses)"
equals "CS-20: it is the computer of the first start" "$first_id" "$(phone_was_told computer)"
equals "projects lie in the volume" "$(projects_of "$id-a")" "$(phone_was_told projects)"
reads "whose the parts of the image are can be read" "ws 8." "$("$docker" exec "$id-a" nebrio licences 2>&1)"
equals "the server says that a rebuild updates it" container "$(phone_was_told update-by)"
equals "the app is told before anybody asks that there are no isolated sessions" "false
container" "$(phone_was_told isolated-possible)"
equals "and who asks all the same hears why" machine_cannot "$(phone_was_told isolated-asked)"

# From here on in the order in which an owner meets it: work, an update, what goes wrong, the way in taken back, another one beside it.

# ---- 5. a day's work: a session, with the tests' agent in place of a real one
began=$(date +%s)
"$docker" stop "$id-a" >/dev/null
took=$(($(date +%s) - began))
if [ "$took" -lt 28 ]; then outcome held "it ends when it is asked to ($took s)"; else outcome fails "it ends when it is asked to" "it took $took s and was made to"; fi
"$docker" rm "$id-a" >/dev/null
make_volume "$id-s"
"$docker" run --rm --label "$label" -v "$id-s:/data" -v "$tree/test:/opt/nebrio-host/program/test:ro" -v "$tree/contract/fixtures:/opt/nebrio-host/program/contract/fixtures:ro" --entrypoint node "$image" \
  -e 'require("fs").mkdirSync("/data/projects/larder", { recursive: true }); import("/opt/nebrio-host/program/test/agents/fake-agent.ts").then((m) => m.installClaude("/data", {}))'
# shellcheck disable=SC2086
start "$id-s" "$id-s" "$image" $phone_open -e NEBRIO_CLAUDE=/data/fake-claude -v "$tree/test:/opt/nebrio-host/program/test:ro" -v "$tree/contract/fixtures:/opt/nebrio-host/program/contract/fixtures:ro"
succeeds "it starts with the tests' agent" wait_until "$STARTS_WITHIN" sh -c '"$1" exec "$2" nebrio status | grep -q "the way in is on"' sh "$docker" "$id-s"
succeeds "the app pairs" app pair "$work/other.json" "$docker" exec "$id-s" nebrio pair --json
succeeds "a session starts in a terminal and the agent answers" app session "$work/other.json" "$(projects_of "$id-s")/larder"
# An agent leaves commands behind whose parent has ended: without somebody to collect them they fill the table of processes in weeks.
"$docker" exec "$id-s" sh -c '(sleep 1 &) ; (sleep 1 &)'
sleep 3
succeeds "ended children are collected" sh -c '! "$1" exec "$2" ps -eo stat= | grep -q "^Z"' sh "$docker" "$id-s"
"$docker" stop "$id-s" >/dev/null
equals "asked to end, server and session end by themselves" 0 "$("$docker" inspect --format '{{.State.ExitCode}}' "$id-s")"
refused "and nobody had to be made to" sh -c '"$1" logs "$2" 2>&1 | grep "is made to"' sh "$docker" "$id-s"
"$docker" rm "$id-s" >/dev/null

# ---- 6. an update, which is a rebuild
# Under a name of its own: with the old one's, that one would be left behind without any.
if build "$image-2" --build-arg AGENTS=none --build-arg PACKAGES=tree >"$work/build.log" 2>&1; then outcome held "it is rebuilt with one more package"
else outcome fails "it is rebuilt with one more package" "$(tail -n 40 "$work/build.log")"; fi
# shellcheck disable=SC2086
start "$id-a" "$id-a" "$image-2" $phone_open
succeeds "the new one starts on the old volume" wait_until "$STARTS_WITHIN" healthy "$id-a"
succeeds "the phone is still paired" wait_until 30 app facts "$work/phone.json"
succeeds "it is the new image" "$docker" exec "$id-a" tree --version
reads "its notices name the package that came with it" "tree" "$("$docker" exec "$id-a" nebrio licences 2>&1)"

# ---- 7. what goes wrong: the power, and the disk
"$docker" kill "$id-a" >/dev/null
"$docker" start "$id-a" >/dev/null
succeeds "killed and started again it is healthy" wait_until "$STARTS_WITHIN" healthy "$id-a"
succeeds "and the phone is paired as before" wait_until 30 app facts "$work/phone.json"
# A volume of 64 MB in memory, so that filling it fills nothing of this computer.
make_volume "$id-full" --driver local --opt type=tmpfs --opt device=tmpfs --opt o=size=64m,uid=1000,gid=1000,mode=0700
start "$id-full" "$id-full" "$image"
succeeds "it starts on a small volume" wait_until "$STARTS_WITHIN" healthy "$id-full"
"$docker" exec "$id-full" sh -c 'cat /dev/zero > /data/home/fill' 2>/dev/null
refused "with a full volume it isn't healthy" healthy "$id-full"
reads "and says why" "its volume is full" "$(healthy "$id-full" 2>&1)"
"$docker" exec "$id-full" rm /data/home/fill
succeeds "with room again it is" wait_until 30 healthy "$id-full"
"$docker" rm -f "$id-full" >/dev/null

# ---- 8. the way in taken back
"$docker" exec "$id-a" nebrio way-in off >/dev/null
refused "with the way in closed the phone doesn't get in" app facts "$work/phone.json"
reads "and it is healthy all the same" "The way in for phones is off." "$(healthy "$id-a" 2>&1)"
"$docker" restart "$id-a" >/dev/null
succeeds "it starts again" wait_until "$STARTS_WITHIN" healthy "$id-a"
sleep 5
reads "and the way in stays closed" "The way in for phones is off." "$(healthy "$id-a" 2>&1)"

# ---- 9. another one beside it: a second computer, not the first once more
make_volume "$id-b"
start "$id-b" "$id-b" "$image"
succeeds "a second container starts beside it" wait_until "$STARTS_WITHIN" healthy "$id-b"
second_id=$(status_of "$id-b" | value computer-inside)
if [ -n "$second_id" ] && [ "$second_id" != "$first_id" ]; then outcome held "it is another computer"; else outcome fails "it is another computer" "both are $first_id"; fi

# ---- 10. the makers' agents, only when asked for
if [ "$with_agents" = yes ]; then
  for agent in claude-code codex; do
    if build "$image-$agent" --build-arg "AGENTS=$agent" >"$work/build.log" 2>&1; then outcome held "an image with $agent alone builds"; else outcome fails "an image with $agent alone builds" "$(tail -n 40 "$work/build.log")"; continue; fi
    succeeds "no layer of it holds a key or a sign-in" sh -c '"$1" save "$2" | node "$3"' sh "$docker" "$image-$agent" "$here/try/layers.ts"
    make_volume "$id-$agent"
    start "$id-$agent" "$id-$agent" "$image-$agent"
    succeeds "it is healthy" wait_until "$STARTS_WITHIN" healthy "$id-$agent"
    reads "the server finds it" "/usr/local/bin/" "$("$docker" exec "$id-$agent" nebrio status)"
    succeeds "its files are as the maker shipped them" "$docker" exec "$id-$agent" sha256sum --quiet --check "/opt/nebrio-agents/$agent.sha256"
    "$docker" rm -f "$id-$agent" >/dev/null
  done
fi

finish
