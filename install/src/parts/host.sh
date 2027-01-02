# ---------------------------------------------------------------------------------------------------------------------
# The server: `install-host.sh`.

PRODUCT=host
KNOWN_SYSTEMS="Ubuntu, Debian and macOS"

# The oldest Node this program is tried on, and the oldest macOS that Node runs on.
NODE_OLDEST=24
MACOS_OLDEST=13.5
# Node's archive is about 60 MB and unpacks to about 200. Both lie there for a moment, and what is built needs some more.
NODE_ROOM=300000000
# Node's own archive and its list of fingerprints, at most: twice what they are now.
NODE_BYTES=120000000
# Parts that aren't script, and so have to fit the system. Where no ready one is brought along, it is built here.
NATIVE_PACKAGES="node-pty"

NODE=
NEW_NODE=
BUILD_PACKAGES=

help_words() {
  cat <<'WORDS'
Installs Nebrio's server for you on this computer, and brings one that is here up to date.

  curl -fsSL <address>/install-host.sh | sh
  curl -fsSL <address>/install-host.sh | sh -s -- --look
  curl -fsSL <address>/install-host.sh | sh -s -- --beside

  --look                  say what is here and what would be done, and change nothing
  --look --json           the same for a program
  --yes                   agree beforehand, also to what needs administrator rights
  --leave-older-sessions  agree to leave sessions open in the older Nebrio behind (--yes doesn't)
  --again                 put the same version in again
  --beside                keep the Nebrio that is here, and put this one next to it to try: its own ports, folders and command, nebrio-beside
  --lies-in <folder>      take a downloaded release or a checkout instead of fetching one

It ends with 0 when all is done, 1 when something failed, and 64 when it was asked wrongly or nobody could answer.
To take Nebrio off again: nebrio uninstall, or nebrio-beside uninstall for one put in with --beside
WORDS
}

find_places() {
  # With --beside every name of ours has a second half, so nothing here can be another Nebrio's.
  OUR_NAME=nebrio-host
  OUR_LABEL=io.github.ljmerza.nebrio.host
  COMMAND=nebrio
  if [ "$BESIDE" = yes ]; then
    OUR_NAME=nebrio-host-beside
    OUR_LABEL=io.github.ljmerza.nebrio.host.beside
    COMMAND=nebrio-beside
  fi
  if [ "$SYSTEM" = mac ]; then
    home_folder="$HOME/Library/Application Support/$OUR_NAME"
    ROOT=$home_folder/program
    STATE=$home_folder/state
    SERVICE=$HOME/Library/LaunchAgents/$OUR_LABEL.plist
  else
    ROOT=$HOME/.local/lib/$OUR_NAME
    STATE=$(folder_of "${XDG_STATE_HOME:-}" "$HOME/.local/state")/$OUR_NAME
    SERVICE=$(folder_of "${XDG_CONFIG_HOME:-}" "$HOME/.config")/systemd/user/$OUR_NAME.service
  fi
  # Beside the versions, where the launcher of each one looks for it.
  NODE_HOME=$ROOT/node
  COMMANDS=$HOME/.local/bin
}

check_release_of_system() {
  if [ "$SYSTEM" = mac ]; then
    mac_version=$(sw_vers -productVersion)
    mac_major=${mac_version%%.*}
    mac_minor=$(printf '%s.0' "$mac_version" | cut -d. -f2)
    if [ "$mac_major" -lt "${MACOS_OLDEST%%.*}" ] ||
      { [ "$mac_major" = "${MACOS_OLDEST%%.*}" ] && [ "$mac_minor" -lt "${MACOS_OLDEST#*.}" ]; }; then
      cannot "This Mac has macOS $(plain "$mac_version" 20). Nebrio needs $MACOS_OLDEST or newer, because Node.js does."
    fi
    return 0
  fi
  # Two things are wanted of a Linux: the C library that Node's ready copies lean on, and a compiler by the names Debian gives its packages. One question
  # to its package system answers for both, on Debian, on Ubuntu and on whatever is made out of them. What the system calls itself says neither.
  case "$(dpkg-query --show --showformat '${db:Status-Status} ' libc6 2>/dev/null)" in
    installed*) ;;
    *) cannot "This Linux isn't one Nebrio is tried on. It knows $KNOWN_SYSTEMS." ;;
  esac
}

# ---- What is here ---------------------------------------------------------------------------------------------------

find_installed() {
  if [ -e "$ROOT/current" ] && [ ! -L "$ROOT/current" ]; then
    cannot "$ROOT/current isn't Nebrio's link to the version in use. Move it away and run this again."
  fi
  INSTALLED=$(version_in "$ROOT/current/version.json") || INSTALLED=
  SET_UP=no
  [ ! -f "$STATE/installed.json" ] || SET_UP=yes
  if [ -n "$INSTALLED" ]; then
    if [ "$SYSTEM" = mac ]; then
      if launchctl print "gui/$(id -u)/$OUR_LABEL" 2>/dev/null | grep 'state = running' >/dev/null; then RUNNING=true; fi
    elif systemctl --user is-active --quiet "$OUR_NAME.service" 2>/dev/null; then
      RUNNING=true
    fi
    return 0
  fi
  if [ "$BESIDE" = no ] && [ -d "$SYSTEM_ROOT/usr/lib/nebrio-host" ]; then
    cannot "Nebrio is here from a Debian package, and the package system keeps it. Install the newer package over it, or remove it first: sudo apt remove nebrio-host"
  fi
}

# Whether a native part has to be built here.
has_to_build() {
  case " $READY_BUILDS " in (*" $SYSTEM-$PROCESSOR "*) return 1 ;; esac
  return 0
}

# Node may be the system's own, or the copy beside the program. One that is to build something has to have npm and its
# own header files with it: some systems package these apart.
find_node() {
  NEED_NODE=yes
  for node_try in "$NODE_HOME/bin/node" "$(command -v node 2>/dev/null)"; do
    [ -x "$node_try" ] || continue
    node_said=$(NODE_OPTIONS= "$node_try" -p 'process.versions.node.split(".")[0] + " " + process.execPath' 2>/dev/null </dev/null) || continue
    case "$node_said" in ([0-9]*" /"*) ;; (*) continue ;; esac
    [ "${node_said%% *}" -ge "$NODE_OLDEST" ] || continue
    if has_to_build && ! can_build_with "$(dirname "$(dirname "${node_said#* }")")"; then continue; fi
    NODE=${node_said#* }
    NEED_NODE=no
    return 0
  done
}

can_build_with() { [ -f "$1/include/node/node_api.h" ] && [ -f "$1/lib/node_modules/npm/bin/npm-cli.js" ]; }

find_compiler() {
  BUILD_PACKAGES=
  has_to_build || return 0
  if ! command -v make >/dev/null 2>&1 || ! command -v g++ >/dev/null 2>&1; then BUILD_PACKAGES=build-essential; fi
  command -v python3 >/dev/null 2>&1 || BUILD_PACKAGES="$BUILD_PACKAGES${BUILD_PACKAGES:+ }python3"
  [ -n "$BUILD_PACKAGES" ] || return 0
  # A bare system has no lists of packages yet.
  BUILD_COMMAND="apt-get update && apt-get install -y $BUILD_PACKAGES"
  BUILD_WHY="So that the part that runs terminals can be built here."
  if [ "$AS_ROOT" = no ]; then
    command -v sudo >/dev/null 2>&1 ||
      cannot "A compiler is missing, and there is no sudo to install it with. Have an administrator run: $BUILD_COMMAND"
    BUILD_COMMAND="sudo apt-get update && sudo apt-get install -y $BUILD_PACKAGES"
  fi
  add_missing compiler by_command "$BUILD_COMMAND" "A compiler ($BUILD_PACKAGES)"
  [ "$AS_ROOT" = yes ] || add_admin "$BUILD_COMMAND" "$BUILD_WHY"
}

# Whether the system starts programs for a user, and goes on with them when the user signs out.
find_service_manager() {
  HAS_SERVICES=yes
  LINGER_COMMAND=
  [ "$SYSTEM" = linux ] || return 0
  # systemctl(1): `show` without a unit tells of the manager itself, so it can only be answered by one that runs.
  if ! systemctl --user show --property=Version >/dev/null 2>&1; then
    HAS_SERVICES=no
    add_missing service_manager by_command "$COMMAND setup" "A systemd that starts programs for you: Nebrio is started by hand here"
    return 0
  fi
  [ "$AS_ROOT" = no ] || return 0
  [ "$(loginctl show-user "$USER_NAME" --property=Linger 2>/dev/null)" != "Linger=yes" ] || return 0
  LINGER_COMMAND="sudo loginctl enable-linger $USER_NAME"
  LINGER_WHY="So that Nebrio goes on when you sign out."
  if command -v sudo >/dev/null 2>&1; then
    add_admin "$LINGER_COMMAND" "$LINGER_WHY"
  fi
}

look() {
  find_system
  # The system comes before everything that is asked of it.
  check_system
  check_release_of_system
  find_places
  for place in "${ROOT%/program}" "$ROOT" "$NODE_HOME"; do check_folder "$place"; done
  find_installed
  [ "$BESIDE" = yes ] || find_older
  find_release
  if [ "$CHECKOUT" = no ]; then
    find_file "nebrio-host-$VERSION.tar.gz" server || cannot "$WHY Everything is as it was."
  fi
  check_folder "$ROOT/$VERSION"

  NEED_PROGRAM=yes
  if [ -n "$INSTALLED" ]; then
    case "$(compare_versions "$INSTALLED" "$VERSION")" in
      older)
        WOULD=update
        SAYS="Nebrio $INSTALLED is replaced by $VERSION. Pairings, settings and running sessions stay."
        ;;
      newer)
        WOULD=nothing
        SAYS="Nebrio $INSTALLED is installed already, and is newer than $VERSION."
        ;;
      same)
        if [ "$AGAIN" = yes ]; then
          WOULD=install
          SAYS="Nebrio $VERSION is put in again. Pairings, settings and running sessions stay."
        elif [ "$SET_UP" = no ] || [ -d "$ROOT/.coming" ]; then
          # Setup never ran to its end, or a run was killed before it had cleared up.
          NEED_PROGRAM=no
          WOULD=install
          SAYS="Nebrio $VERSION is here, but putting it in was never finished. That is done now."
        else
          WOULD=nothing
          SAYS="Nebrio $VERSION is installed already."
        fi
        ;;
    esac
  elif [ "$OLDER" = true ]; then
    WOULD=replace_older
    SAYS="The older Nebrio${OLDER_VERSION:+ $OLDER_VERSION} is taken out and $VERSION put in. Its pairings aren't carried over."
  else
    WOULD=install
    SAYS="Nebrio $VERSION will be installed for your user."
  fi
  if [ "$BESIDE" = yes ] && [ "$WOULD" != nothing ]; then
    SAYS="$SAYS It stands beside any other Nebrio here, and leaves that one as it is."
  fi
  [ "$WOULD" != nothing ] || return 0

  find_node
  [ "$NEED_NODE" = no ] || add_missing node with_nebrio "" "Node.js $NODE_OLDEST or newer. Nebrio brings its own and leaves the computer's alone"
  [ "$NEED_PROGRAM" = no ] || find_compiler
  find_service_manager

  need_room=0
  if [ "$NEED_PROGRAM" = yes ]; then
    [ "$CHECKOUT" = yes ] || need_room=$((FILE_SIZE * ROOM_TIMES))
    add_put "$ROOT/$VERSION" "the program"
  fi
  if [ "$NEED_NODE" = yes ]; then
    find_fetcher
    need_room=$((need_room + NODE_ROOM))
    add_put "$NODE_HOME" "its own copy of Node.js"
  fi
  add_put "$COMMANDS/$COMMAND" "the command"
  [ "$BESIDE" = yes ] || add_put "$COMMANDS/nb" "its short name"
  [ "$HAS_SERVICES" = no ] || add_put "$SERVICE" "the service"
  check_room "$ROOT" "$need_room"
}

# ---- Getting it ready, beside what is there -------------------------------------------------------------------------

bring_node() {
  node_system=linux
  [ "$SYSTEM" = linux ] || node_system=darwin
  node_processor=x64
  [ "$PROCESSOR" = x86_64 ] || node_processor=arm64
  fetch "https://nodejs.org/dist/latest-v$NODE_OLDEST.x/SHASUMS256.txt" "" "$TEXT_BYTES" || stop "$WHY Everything is as it was."
  node_line=$(printf '%s\n' "$TEXT" | grep -E "^[0-9a-f]{64}  node-v$NODE_OLDEST\\.[0-9]+\\.[0-9]+-$node_system-$node_processor\\.tar\\.gz\$" | sed -n 1p)
  [ -n "$node_line" ] || stop "Nebrio needs Node.js $NODE_OLDEST, and nodejs.org has none for a computer like this. Everything is as it was."
  node_sum=${node_line%% *}
  node_file=${node_line##* }
  node_name=${node_file%.tar.gz}
  node_version=${node_name#node-}
  say "Fetching Node.js ${node_version%%-*}…"
  fetch "https://nodejs.org/dist/${node_version%%-*}/$node_file" "$STAGE/$node_file" "$NODE_BYTES" || stop "$WHY Everything is as it was."
  is_the_file "$STAGE/$node_file" "$node_sum" "" ||
    stop "Install Node.js $NODE_OLDEST yourself, then run this again. By its fingerprint, the $node_file that came isn't the one nodejs.org lists: it is deleted, and this computer is as it was."
  unpack "$STAGE/$node_file" "$node_name" "$STAGE/node"
  NODE=$STAGE/node/$node_name/bin/node
  node_said=$(NODE_OPTIONS= "$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null </dev/null) || node_said=
  [ "$node_said" = "$NODE_OLDEST" ] || stop "Node.js ${node_version%%-*} won't start here. The system may be older than it can bear. Everything is as it was."
  NEW_NODE=$STAGE/node/$node_name
}

bring_program() {
  program_name=nebrio-host-$VERSION
  NEW_PROGRAM=$STAGE/program/$program_name
  if [ "$CHECKOUT" = yes ]; then
    # What an archive holds, taken from the checkout. A checkout has no fingerprint to compare with.
    mkdir "$STAGE/program" "$NEW_PROGRAM" || stop "The disk is full. Everything is as it was."
    for program_part in $SHIPPED; do
      [ -e "$FROM/$program_part" ] || continue
      cp -R "$FROM/$program_part" "$NEW_PROGRAM/$program_part" || stop "The checkout couldn't be copied: the disk may be full. Everything is as it was."
    done
  else
    bring_file
    unpack "$STAGE/$FILE" "$program_name" "$STAGE/program"
  fi
  program_says=$(version_in "$NEW_PROGRAM/version.json") || program_says=
  if [ "$program_says" != "$VERSION" ] || [ ! -x "$NEW_PROGRAM/nebrio" ]; then
    stop "The archive was to hold Nebrio $VERSION, and something else was in it. Everything is as it was."
  fi
}

# Runs a program's own `nebrio`, with the Node that was found. $1 is the program's folder.
run_nebrio() {
  run_program=$1
  shift
  NEBRIO_NODE=$NODE "$run_program/nebrio" "$@"
}

# What only the program itself can say about the older one: everything it left, and which sessions are open there. They
# are asked about by name, and before anything is put in place. A session list that can't be had counts as open ones.
ask_about_older() { # the program's folder
  # What stays isn't asked about.
  [ "$BESIDE" = no ] || return 0
  older_report=$(run_nebrio "$1" setup --look --json 2>/dev/null </dev/null) || older_report=
  older_lines=$(printf '%s' "$older_report" | NODE_OPTIONS= "$NODE" -e "$READ_OLDER" 2>/dev/null) || older_lines=
  case "$older_lines" in
    none*) return 0 ;;
    found*) ;;
    *) [ "$OLDER" = true ] || return 0 ;;
  esac
  if [ "$OLDER" = false ]; then
    OLDER=true
    older_words
    ask_for_the_whole "Take the older Nebrio out?"
  fi
  case "$older_lines" in
    "found all-known") return 0 ;;
    "found all-known"*)
      say ""
      say "Open in the older Nebrio's terminals:"
      printf '%s\n' "$older_lines" | sed '1d'
      older_question="Leave them behind? They go on running there, and this Nebrio can't show them."
      ;;
    *)
      say ""
      say "Whether sessions are open in the older Nebrio's terminals couldn't be found out."
      older_question="Go on, and leave any that are open behind?"
      ;;
  esac
  [ "$LEAVE_OLDER" = no ] || return 0
  # Agreeing to the whole isn't agreeing to this.
  [ "$YES" = no ] && [ -n "$TTY" ] ||
    stop "Those sessions would be lost to Nebrio. Bring them to an end, or say with --leave-older-sessions that they may be. Everything is as it was." "$EXIT_USAGE"
  ask "$older_question" || stop "Everything is as it was."
  LEAVE_OLDER=yes
}

# Reads `cli.setup.older`. First line: "none", "found all-known" or "found some-unknown"; then a line for each session.
READ_OLDER='
const of = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
if (typeof of.found !== "boolean" || !Array.isArray(of.openSessions)) process.exit(1)
const seen = (text) => String(text).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => "\u27e8U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") + "\u27e9")
const agents = { claude_code: "Claude Code", codex: "Codex" }
if (!of.found) console.log("none")
else {
  console.log(of.openSessionsUnknown === false ? "found all-known" : "found some-unknown")
  for (const s of of.openSessions) console.log("  " + seen(s.name) + " (" + (agents[s.agent] ?? seen(s.agent)) + ", in " + seen(s.folder) + ")")
}'

build_native() {
  has_to_build || return 0
  if [ -n "$BUILD_PACKAGES" ]; then
    say "Installing a compiler…"
    # shellcheck disable=SC2086 # several names
    { as_admin apt-get update && as_admin apt-get install -y $BUILD_PACKAGES; } >"$STAGE/build.log" 2>&1 || {
      show_end_of_log
      stop "The compiler couldn't be installed. Run this yourself and then this installer again: $BUILD_COMMAND"
    }
  fi
  say "Building the part that opens terminals…"
  build_prefix=$(dirname "$(dirname "$NODE")")
  for native in $NATIVE_PACKAGES; do
    # Nothing is fetched: the header files are those of the Node it is built for, and the person's npm settings stay out.
    (
      cd "$NEW_PROGRAM" &&
        NODE_OPTIONS= PATH="$build_prefix/bin:$PATH" npm_config_nodedir="$build_prefix" npm_config_offline=true \
          npm_config_cache="$STAGE/npm" npm_config_userconfig="$STAGE/npmrc-user" npm_config_globalconfig="$STAGE/npmrc-global" \
          npm_config_ignore_scripts=false "$NODE" "$build_prefix/lib/node_modules/npm/bin/npm-cli.js" rebuild "$native" </dev/null
    ) >"$STAGE/build.log" 2>&1 &&
      (cd "$NEW_PROGRAM" && NODE_OPTIONS= "$NODE" -e "require(process.argv[1])" "$native" </dev/null) >>"$STAGE/build.log" 2>&1 || {
      show_end_of_log
      stop "The part that opens terminals ($native) couldn't be built. Nothing of Nebrio was changed."
    }
  done
}

show_end_of_log() {
  # A compiler's last words fill about a screen.
  tail -n 20 "$STAGE/build.log" | LC_ALL=C tr -cd '\n -~' >&2
}

# ---- Putting it in place --------------------------------------------------------------------------------------------

put_in_place() {
  # Looked at again: time has passed since the first look.
  for place in "$ROOT" "$NODE_HOME" "$ROOT/$VERSION"; do
    [ ! -L "$place" ] || stop "$place has become a link meanwhile. Everything is as it was."
  done
  if [ -n "$NEW_NODE" ]; then
    put_folder "$NEW_NODE" "$NODE_HOME"
    NODE=$NODE_HOME/bin/node
  fi
  if [ "$NEED_PROGRAM" = yes ]; then put_folder "$NEW_PROGRAM" "$ROOT/$VERSION"; fi
  LINKED=yes
  link_current "$VERSION" || stop "The link to the version in use couldn't be set. What was there before stands again."
}

set_up() { # the program's folder, then `yes` to take every default
  set -- "$1" "$2" setup
  [ "$BESIDE" = no ] || set -- "$@" --beside
  [ "$2" = no ] || set -- "$@" --yes
  [ "$LEAVE_OLDER" = no ] || set -- "$@" --leave-older-sessions
  setup_program=$1
  shift 2
  if [ -n "$TTY" ]; then
    run_nebrio "$setup_program" "$@" <"$TTY"
  else
    run_nebrio "$setup_program" "$@" </dev/null
  fi
}

last_words() {
  say ""
  say "Nebrio $VERSION is installed. To bring it up to date, run the same line again. To take it off: $COMMAND uninstall"
  case ":$PATH:" in
    *":$COMMANDS:"*) ;;
    *) say "This terminal doesn't find the command $COMMAND yet: open a new one, or run $COMMANDS/$COMMAND" ;;
  esac
  if [ "$HAS_SERVICES" = no ]; then
    say "This system doesn't start programs for you, so Nebrio doesn't come back by itself after a restart."
    say "Start it by hand then: $COMMAND setup"
    say "With systemd, \"lingering\" is what keeps your programs going while you are signed out: loginctl enable-linger"
  elif [ -n "$LINGER_COMMAND" ] && [ "$LINGERS" = no ]; then
    say "Nebrio ends when you sign out, because lingering is off for you: that is systemd's word for keeping your"
    say "programs going while you are signed out. To turn it on: $LINGER_COMMAND"
  elif [ "$SYSTEM" = mac ]; then
    say "It starts when you sign in to this Mac, and not before."
  fi
}

main() {
  unset CDPATH
  umask 022
  read_options "$@"
  find_terminal
  look
  if [ "$LOOK" = yes ]; then
    if [ "$JSON" = yes ]; then found_json; else
      found_words
      [ "$OLDER" = false ] || older_words
    fi
    exit 0
  fi
  found_words
  if [ "$WOULD" = nothing ]; then
    [ "$INSTALLED" != "$VERSION" ] || say "To put the same version in again, add --again."
    exit 0
  fi
  [ "$OLDER" = false ] || older_words

  ask_for_the_whole "Go on?"
  if [ "$NEED_PROGRAM" = yes ] && [ -n "$BUILD_PACKAGES" ] && [ "$AS_ROOT" = no ]; then
    ask_for_admin "$BUILD_COMMAND" "$BUILD_WHY" ||
      stop "One part of Nebrio has to be compiled on this computer, and there is nothing to compile it with. Everything is as it was."
  fi
  LINGERS=no
  if [ -n "$LINGER_COMMAND" ] && command -v sudo >/dev/null 2>&1; then
    if ask_for_admin "$LINGER_COMMAND" "$LINGER_WHY"; then LINGERS=agreed; fi
  fi

  open_staging "$ROOT"
  make_folder "$(dirname "$NODE_HOME")" || stop "$NODE_HOME can't be made. Everything is as it was."
  [ "$NEED_NODE" = no ] || bring_node
  if [ "$NEED_PROGRAM" = yes ]; then
    bring_program
    ask_about_older "$NEW_PROGRAM"
    build_native
  else
    ask_about_older "$ROOT/$VERSION"
  fi

  put_in_place
  if [ "$LINGERS" = agreed ]; then
    if as_admin loginctl enable-linger "$USER_NAME" >/dev/null 2>&1; then LINGERS=yes; else LINGERS=no; fi
  fi

  # Without a version before it there is nothing to go back to: what is in place stays, and a further run finishes it.
  [ "$WOULD" = update ] || settle
  say ""
  set_up "$ROOT/$VERSION" "$YES"
  setup_code=$?
  if [ "$setup_code" != 0 ]; then
    if [ "$WOULD" = update ]; then
      # The version that worked comes back, and mends its own service.
      give_back
      find_node
      LEAVE_OLDER=no
      set_up "$ROOT/$INSTALLED" yes >/dev/null 2>&1 || complain "Nebrio $INSTALLED didn't start again by itself. Run: $COMMAND setup"
      stop "Nebrio $VERSION couldn't be set up, so $INSTALLED is in use again."
    fi
    stop "Nebrio $VERSION is on this computer, but its setup didn't finish. Mend what it names above, and run this again." "$setup_code"
  fi
  settle
  write_log "$ROOT/install.log"
  last_words
}
