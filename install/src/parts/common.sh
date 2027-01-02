# ---------------------------------------------------------------------------------------------------------------------
# What both installers share: words to the person, fetching, checking, asking, and giving everything back.

# How it ends (the codes of `nebrio setup`).
EXIT_FAILED=1
EXIT_USAGE=64

# Until a connection stands: a fourth first packet goes after 7 s, and TLS takes the rest.
CONNECT_SECONDS=10
# A download that gives almost nothing for so long won't finish: three times the slowest answer waited for.
STALL_SECONDS=30
# "Almost nothing", in bytes a second. At this speed the server's archive would take five hours.
STALL_BYTES=1000
# The list of a release has at most 60 files of some 250 bytes each, its page at GitHub 60 of some 2,000, and the notes.
TEXT_BYTES=1000000
# GitHub leads from a file's address to the place where it lies: one step, and two more should it change that.
MOST_REDIRECTS=3
# Room for an archive and what comes out of it: program text packs to about a quarter, so 1 + 4.
ROOM_TIMES=5

YES=no
LOOK=no
JSON=no
AGAIN=no
LEAVE_OLDER=no
BESIDE=no
FROM=
TTY=
STAGE=
MADE=
PLACES=
LINKED=no
SETTLED=no
WOULD=
SAYS=
VERSION=
INSTALLED=
RUNNING=false
OLDER=false
MISSING_JSON=
ADMIN_JSON=
PUTS_JSON=
MISSING_TEXT=
ADMIN_TEXT=
PUTS_TEXT=

# ---- Words ----------------------------------------------------------------------------------------------------------

say() { printf '%s\n' "$*"; }
complain() { printf '%s\n' "$*" >&2; }

# Ends the run. What was begun is given back by the trap that `open_staging` sets.
stop() {
  complain "$1"
  exit "${2:-$EXIT_FAILED}"
}

usage_error() {
  complain "$1"
  complain "Run it with --help to see what it takes."
  exit "$EXIT_USAGE"
}

# Text from outside, before a person sees it: one line, plain signs only, cut to $2 characters.
plain() { printf '%s' "$1" | LC_ALL=C tr '\t\r\n' '   ' | LC_ALL=C tr -cd ' -~' | cut -c "1-$2"; }

megabytes() { printf '%s MB' "$(($1 / 1000000 + 1))"; }

json_text() {
  printf '"%s"' "$(printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177' | LC_ALL=C sed 's/[\\"]/\\&/g')"
}

add_missing() { # what, how it comes, command, words for a person
  missing_one="{\"what\":$(json_text "$1"),\"comes\":$(json_text "$2")"
  [ -z "$3" ] || missing_one="$missing_one,\"command\":$(json_text "$3")"
  MISSING_JSON="$MISSING_JSON${MISSING_JSON:+,}$missing_one}"
  MISSING_TEXT="$MISSING_TEXT  $4
"
}

add_admin() { # command, why
  ADMIN_JSON="$ADMIN_JSON${ADMIN_JSON:+,}{\"command\":$(json_text "$1"),\"why\":$(json_text "$2")}"
  ADMIN_TEXT="$ADMIN_TEXT  $1
    $2
"
}

add_put() { # path, what
  PUTS_JSON="$PUTS_JSON${PUTS_JSON:+,}{\"path\":$(json_text "$1"),\"what\":$(json_text "$2")}"
  PUTS_TEXT="$PUTS_TEXT  $1 ($2)
"
}

# `cli.install.found`, one line.
found_json() {
  printf '{"at":%s000,"system":%s,"processor":%s,"version":%s,"would":%s,"says":%s,"older":%s' \
    "$(date +%s)" "$(json_text "$SYSTEM")" "$(json_text "$PROCESSOR")" "$(json_text "$VERSION")" \
    "$(json_text "$WOULD")" "$(json_text "$SAYS")" "$OLDER"
  printf ',"missing":[%s],"needsAdmin":[%s],"puts":[%s]' "$MISSING_JSON" "$ADMIN_JSON" "$PUTS_JSON"
  [ -z "$INSTALLED" ] || printf ',"installed":{"version":%s,"running":%s}' "$(json_text "$INSTALLED")" "$RUNNING"
  printf '}\n'
}

found_words() {
  say "$SAYS"
  if [ -n "$PUTS_TEXT" ]; then
    say ""
    say "What goes where:"
    printf '%s' "$PUTS_TEXT"
  fi
  if [ -n "$MISSING_TEXT" ]; then
    say ""
    say "Not here yet:"
    printf '%s' "$MISSING_TEXT"
  fi
  if [ -n "$ADMIN_TEXT" ]; then
    say ""
    say "Needs administrator rights, asked for one by one:"
    printf '%s' "$ADMIN_TEXT"
  fi
}

# The end of the look where nothing can be installed. Nothing has been changed.
cannot() {
  WOULD=stop
  SAYS=$1
  MISSING_JSON= ADMIN_JSON= PUTS_JSON= MISSING_TEXT= ADMIN_TEXT= PUTS_TEXT=
  if [ "$LOOK" = yes ]; then
    if [ "$JSON" = yes ]; then found_json; else say "$SAYS"; fi
    exit 0
  fi
  stop "$SAYS"
}

# ---- What it was asked ----------------------------------------------------------------------------------------------

read_options() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --again) AGAIN=yes ;;
      --lies-in)
        [ $# -gt 1 ] || usage_error "--lies-in needs a folder."
        FROM=$2
        shift
        ;;
      --beside)
        [ "$PRODUCT" = host ] || usage_error "--beside is for the server. The app has a trial of its own, which goes beside any other."
        BESIDE=yes
        ;;
      --help)
        help_words
        exit 0
        ;;
      --json) JSON=yes ;;
      --leave-older-sessions)
        [ "$PRODUCT" = host ] || usage_error "The app has no sessions of its own, so --leave-older-sessions has no meaning here."
        LEAVE_OLDER=yes
        ;;
      --look) LOOK=yes ;;
      --yes) YES=yes ;;
      *) usage_error "This installer doesn't know $(plain "$1" 80)." ;;
    esac
    shift
  done
  if [ "$JSON" = yes ] && [ "$LOOK" = no ]; then usage_error "--json goes with --look."; fi
  if [ "$BESIDE$LEAVE_OLDER" = yesyes ]; then usage_error "With --beside the older Nebrio keeps its sessions, so --leave-older-sessions has no meaning."; fi
  if [ -n "$FROM" ]; then
    FROM=$(cd "$FROM" 2>/dev/null && pwd -P) || usage_error "The folder named after --lies-in can't be opened."
  fi
}

# ---- Asking ---------------------------------------------------------------------------------------------------------

# The script itself may come in on standard input, so answers are read from the terminal and from nowhere else.
find_terminal() { if (: <"/dev/tty") 2>/dev/null; then TTY=/dev/tty; fi; }

ask() { # question; true only after a yes
  printf '%s [y/N] ' "$1" >"$TTY"
  answer=
  read -r answer <"$TTY" || answer=
  case "$answer" in
    (y | Y | yes | Yes | YES) return 0 ;;
  esac
  return 1
}

ask_for_the_whole() {
  [ "$YES" = no ] || return 0
  [ -n "$TTY" ] || stop "Run this in a terminal, where it can ask you, or say yes beforehand with --yes. It got as far as its first question, and so far nothing was done." "$EXIT_USAGE"
  say ""
  ask "$1" || stop "Everything is as it was."
}

ask_for_admin() { # command, why
  [ "$YES" = no ] || return 0
  say ""
  say "This needs administrator rights:"
  say "  $1"
  say "$2"
  ask "Run it when its turn comes?"
}

as_admin() {
  if [ "$AS_ROOT" = yes ]; then
    "$@" </dev/null
  elif [ -n "$TTY" ]; then
    sudo "$@" <"$TTY"
  else
    sudo -n "$@" </dev/null
  fi
}

# ---- The computer ---------------------------------------------------------------------------------------------------

find_system() {
  SYSTEM=$(uname -s)
  PROCESSOR=$(uname -m)
  case "$SYSTEM" in
    Linux) SYSTEM=linux ;;
    Darwin) SYSTEM=mac ;;
    *) SYSTEM=$(plain "$SYSTEM" 40) ;;
  esac
  case "$PROCESSOR" in
    x86_64 | amd64) PROCESSOR=x86_64 ;;
    arm64 | aarch64) PROCESSOR=arm64 ;;
    *) PROCESSOR=$(plain "$PROCESSOR" 40) ;;
  esac
  # A shell translated for the older processor says x86_64 on a Mac with Apple's own.
  if [ "$SYSTEM $PROCESSOR" = "mac x86_64" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
    PROCESSOR=arm64
  fi
  AS_ROOT=no
  [ "$(id -u)" != 0 ] || AS_ROOT=yes
  USER_NAME=$(id -un)
}

# The marks Docker, Podman and systemd leave. Linux inside Windows has systemd's too, and is a person's own computer.
in_container() {
  [ -e "$SYSTEM_ROOT/.dockerenv" ] || [ -e "$SYSTEM_ROOT/run/.containerenv" ] ||
    { [ -s "$SYSTEM_ROOT/run/systemd/container" ] && ! grep wsl "$SYSTEM_ROOT/run/systemd/container" >/dev/null; }
}

check_system() {
  case "$SYSTEM" in
    linux | mac) ;;
    *) cannot "Nebrio is made for $KNOWN_SYSTEMS, and this is $SYSTEM." ;;
  esac
  case "$PROCESSOR" in
    x86_64 | arm64) ;;
    *) cannot "Nebrio is made for processors of the kinds x86_64 and arm64, and this one is $PROCESSOR." ;;
  esac
  if [ "$AS_ROOT" = yes ] && ! in_container; then
    cannot "Run this from your own account: root would get a server of its own, with rights over the whole computer."
  fi
  case "${HOME:-}" in
    /*) ;;
    *) cannot "HOME doesn't name your home folder, so there is nowhere to install to." ;;
  esac
  case "$HOME" in
    *'
'*) cannot "The name of your home folder has a line break in it. Nebrio can't be installed there." ;;
  esac
  [ -d "$HOME" ] || cannot "Your home folder, $HOME, isn't there."
}

# A folder variable of the freedesktop.org rules counts only when it is a whole path.
folder_of() { case "$1" in (/*) printf '%s' "$1" ;; (*) printf '%s' "$2" ;; esac; }

# Where a path really is: its nearest folder that exists, with every link followed.
real_place() {
  real_at=$1
  while [ ! -d "$real_at" ]; do real_at=$(dirname "$real_at"); done
  (cd -P "$real_at" 2>/dev/null && pwd -P)
}

# Nothing is written through a link in place of a folder of ours, nor into a folder of the older program.
check_folder() {
  [ ! -L "$1" ] || cannot "$1 is a link, and Nebrio doesn't write through one. Take the link away and run this again."
  if [ -e "$1" ] && [ ! -d "$1" ]; then cannot "$1 is a file where Nebrio's folder belongs. Move it away and run this again."; fi
  check_real=$(real_place "$1")
  if belongs_to_older "$check_real"; then
    cannot "$1 leads into $check_real, where the older Nebrio keeps its data. Take that link away and run this again."
  fi
  [ -w "$check_real" ] || cannot "You may not write to $check_real, and Nebrio belongs there."
}

check_room() { # folder, bytes
  room_free=$(df -Pk "$(real_place "$1")" 2>/dev/null | sed -n '2s/^.*[^0-9]\([0-9][0-9]*\)  *[0-9][0-9]*%.*$/\1/p')
  [ -n "$room_free" ] || return 0
  if [ "$room_free" -lt "$(($2 / 1024 + 1))" ]; then
    cannot "The disk is too full: $(megabytes "$2") are needed in $1, and $(megabytes "$((room_free * 1024))") are free. Everything is as it was."
  fi
}

# ---- Versions -------------------------------------------------------------------------------------------------------

is_version() {
  case "$1" in (*[!0-9.]* | .* | *. | *..*) return 1 ;; esac
  case "$1" in (*.*.*.*) return 1 ;; (*.*.*) return 0 ;; esac
  return 1
}

# Prints older, same or newer: how $1 stands to $2.
compare_versions() {
  for compare_part in 1 2 3; do
    compare_a=$(printf '%s' "$1" | cut -d. -f"$compare_part")
    compare_b=$(printf '%s' "$2" | cut -d. -f"$compare_part")
    if [ "$compare_a" -lt "$compare_b" ]; then echo older; return; fi
    if [ "$compare_a" -gt "$compare_b" ]; then echo newer; return; fi
  done
  echo same
}

version_in() { # a version.json
  version_read=$(tr -d '\r\n' 2>/dev/null <"$1" | sed -n 's/^.*"version" *: *"\([0-9.]*\)".*$/\1/p')
  is_version "$version_read" || return 1
  printf '%s' "$version_read"
}

# ---- Fetching -------------------------------------------------------------------------------------------------------

# Only these places are asked, over TLS, also where one of them leads on to another.
may_ask() {
  case "$1" in
    https://api.github.com/* | https://github.com/* | https://nodejs.org/*) return 0 ;;
    https://objects.githubusercontent.com/* | https://release-assets.githubusercontent.com/*) return 0 ;;
  esac
  return 1
}

# One request that follows nothing. Sets STATUS and NEXT, and TEXT where no file is named.
request() { # address, file or nothing, most bytes
  STATUS= NEXT= TEXT=
  if [ "$FETCHER" = curl ]; then
    if [ -n "$2" ]; then
      TEXT=$(curl -q --silent --proto '=https' --tlsv1.2 --connect-timeout "$CONNECT_SECONDS" \
        --speed-limit "$STALL_BYTES" --speed-time "$STALL_SECONDS" --max-filesize "$3" \
        --output "$2" --write-out '%{http_code} %{redirect_url}' "$1" </dev/null) || return 1
    else
      TEXT=$(curl -q --silent --proto '=https' --tlsv1.2 --connect-timeout "$CONNECT_SECONDS" \
        --speed-limit "$STALL_BYTES" --speed-time "$STALL_SECONDS" --max-filesize "$3" \
        --write-out '\n%{http_code} %{redirect_url}' "$1" </dev/null) || return 1
    fi
    request_last=$(printf '%s\n' "$TEXT" | sed -n '$p')
    TEXT=$(printf '%s\n' "$TEXT" | sed '$d')
    STATUS=${request_last%% *}
    NEXT=${request_last#* }
    return 0
  fi
  request_heads=$(LC_ALL=C wget ${WGET_NO_HSTS:+"$WGET_NO_HSTS"} --server-response --max-redirect=0 --tries=1 --connect-timeout="$CONNECT_SECONDS" \
    --read-timeout="$STALL_SECONDS" --output-document="${2:-/dev/null}" "$1" 2>&1 </dev/null) || :
  STATUS=$(printf '%s\n' "$request_heads" | sed -n 's/^  HTTP\/[0-9.]* \([0-9][0-9][0-9]\).*$/\1/p' | sed -n '$p')
  NEXT=$(printf '%s\n' "$request_heads" | tr -d '\r' | sed -n 's/^  [Ll]ocation: \([^ ]*\).*$/\1/p' | sed -n '$p')
  [ -n "$STATUS" ] || return 1
  if [ -z "$2" ] && [ "$STATUS" = 200 ]; then
    TEXT=$(wget ${WGET_NO_HSTS:+"$WGET_NO_HSTS"} --quiet --max-redirect=0 --tries=1 \
      --connect-timeout="$CONNECT_SECONDS" --read-timeout="$STALL_SECONDS" --output-document=- "$1" 2>/dev/null </dev/null) || return 1
  fi
}

# Fetches, following only to places it may ask. On failure WHY says what happened.
fetch() { # address, file or nothing, most bytes
  fetch_at=$1
  fetch_steps=0
  while :; do
    fetch_host=${fetch_at#https://}
    fetch_host=$(plain "${fetch_host%%/*}" 100)
    if ! may_ask "$fetch_at"; then
      WHY="The download was sent on to $fetch_host, which isn't one of the release's places."
      return 1
    fi
    if ! request "$fetch_at" "$2" "$3"; then
      WHY="$fetch_host can't be reached, or the connection broke off. Look whether this computer is on the internet."
      return 1
    fi
    case "$STATUS" in
      200) return 0 ;;
      301 | 302 | 303 | 307 | 308) ;;
      403 | 429)
        WHY="$fetch_host has had too many questions from this address. Try again in an hour."
        return 1
        ;;
      *)
        WHY="$fetch_host answered with $(plain "$STATUS" 10) instead of the file."
        return 1
        ;;
    esac
    fetch_steps=$((fetch_steps + 1))
    if [ "$fetch_steps" -gt "$MOST_REDIRECTS" ]; then
      WHY="$fetch_host only sent the download on and on."
      return 1
    fi
    fetch_at=$NEXT
  done
}

find_fetcher() {
  if command -v curl >/dev/null 2>&1; then
    FETCHER=curl
  elif command -v wget >/dev/null 2>&1; then
    FETCHER=wget
    # GNU's keeps a list of hosts, ~/.wget-hsts, in the home of whoever runs it. "Nothing was changed" has to hold, and every
    # address here is https anyway. Other programs of this name don't know the word and would stop at it: so it is tried first.
    WGET_NO_HSTS=
    if wget --no-hsts --version >/dev/null 2>&1 </dev/null; then WGET_NO_HSTS=--no-hsts; fi
  else
    cannot "Neither curl nor wget is here, and one of them has to fetch the release."
  fi
}

sum_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum <"$1" | cut -c 1-64
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 <"$1" | cut -c 1-64
  else
    openssl dgst -sha256 <"$1" | sed 's/^.*[ =]\([0-9a-f]*\)$/\1/'
  fi
}

# True only when the file has exactly this fingerprint, and this size where one is known.
is_the_file() { # file, sha256, size or nothing
  [ -f "$1" ] || return 1
  if [ -n "$3" ] && [ "$(($(wc -c <"$1")))" != "$3" ]; then return 1; fi
  [ "${#2}" = 64 ] && [ "$(sum_of "$1")" = "$2" ]
}

# ---- What a release says of itself (`nebrio-release.json`) ----------------------------------------------------------

# Every object of the list on a line of its own. A quote inside a text is written \", so no text passes for a field.
objects_of() { printf '%s' "$1" | tr '\r\n\t' '   ' | sed 's/[{}]/\
/g'; }

text_field() { printf '%s\n' "$1" | sed -n "s/^.*\"$2\" *: *\"\([^\"]*\)\".*\$/\1/p"; }
number_field() { printf '%s\n' "$1" | sed -n "s/^.*\"$2\" *: *\([0-9][0-9]*\).*\$/\1/p"; }

# Finds the release and its version. Reading it changes nothing.
find_release() {
  BASE=
  CHECKOUT=no
  if [ -n "$FROM" ]; then
    if [ -f "$FROM/nebrio-release.json" ]; then
      MANIFEST=$(objects_of "$(cat "$FROM/nebrio-release.json")")
    elif [ "$PRODUCT" = host ] && [ -f "$FROM/version.json" ] && [ -f "$FROM/nebrio" ]; then
      CHECKOUT=yes
      VERSION=$(version_in "$FROM/version.json") || cannot "$FROM/version.json holds no version."
      [ -d "$FROM/node_modules" ] || cannot "The packages of this checkout aren't there. Run npm ci in $FROM first."
      return 0
    else
      cannot "$FROM is neither a downloaded release (nebrio-release.json isn't in it) nor a checkout of Nebrio."
    fi
  else
    [ -n "$RELEASES_NUMBER" ] || cannot "This installer wasn't told where Nebrio's releases are. Download a release and add --lies-in with its folder."
    find_fetcher
    # Asked by the repository's number: a rename or a move keeps it, and nobody else's repository ever gets it.
    fetch "https://api.github.com/repositories/$RELEASES_NUMBER/releases/latest" "" "$TEXT_BYTES" || cannot "$WHY Everything is as it was."
    BASE=$(printf '%s' "$TEXT" | tr ',{}' '\n\n\n' |
      sed -n 's/^.*"browser_download_url" *: *"\(https:\/\/github\.com\/[A-Za-z0-9._-]*\/[A-Za-z0-9._-]*\/releases\/download\/[A-Za-z0-9._-]*\/\)nebrio-release\.json".*$/\1/p')
    case "$BASE" in
      '' | *'
'*) cannot "What the newest release holds can't be compared with anything, as its list of files is missing. Everything is as it was." ;;
    esac
    fetch "${BASE}nebrio-release.json" "" "$TEXT_BYTES" || cannot "$WHY Everything is as it was."
    MANIFEST=$(objects_of "$TEXT")
  fi
  VERSION=$(text_field "$MANIFEST" version)
  if ! is_version "$VERSION"; then
    VERSION=
    cannot "The release came with a list of its files, and that list is unreadable. Everything is as it was."
  fi
}

# Looks a file up in the release: sets FILE, FILE_SIZE and FILE_SUM. False, with WHY, when it isn't there whole.
find_file() { # name, kind
  FILE=$1
  find_pattern=$(printf '%s' "$1" | sed 's/\./\\./g')
  find_line=$(printf '%s\n' "$MANIFEST" | grep "\"name\" *: *\"$find_pattern\"" | grep '"sha256"' | grep "\"kind\" *: *\"$2\"")
  FILE_SIZE=$(number_field "$find_line" size)
  FILE_SUM=$(text_field "$find_line" sha256)
  case "$FILE_SUM" in (*[!0-9a-f]*) FILE_SUM= ;; esac
  case "$FILE_SIZE" in (*[!0-9]*) FILE_SIZE= ;; esac
  if [ "${#FILE_SUM}" = 64 ] && [ -n "$FILE_SIZE" ]; then return 0; fi
  find_why=$(text_field "$(printf '%s\n' "$MANIFEST" | grep "\"name\" *: *\"$find_pattern\"")" why)
  WHY="Release $VERSION has no $1."
  [ -z "$find_why" ] || WHY="$WHY $(plain "$find_why" 300)"
  return 1
}

is_unsigned() {
  printf '%s\n' "$MANIFEST" | sed -n 's/^.*"unsigned" *: *\[\([^]]*\)\].*$/\1/p' | grep -F "\"$1\"" >/dev/null
}

# Brings the file that `find_file` found into the staging folder and checks it there.
bring_file() {
  if [ -n "$FROM" ]; then
    [ -f "$FROM/$FILE" ] || stop "$FILE isn't in $FROM. Everything is as it was."
    cp "$FROM/$FILE" "$STAGE/$FILE" || stop "$FILE couldn't be copied: the disk may be full. Everything is as it was."
  else
    say "Fetching $FILE ($(megabytes "$FILE_SIZE"))…"
    fetch "$BASE$FILE" "$STAGE/$FILE" "$FILE_SIZE" || stop "$WHY Everything is as it was."
  fi
  is_the_file "$STAGE/$FILE" "$FILE_SUM" "$FILE_SIZE" ||
    stop "Fetch the release again, from the page it is published on. By its fingerprint, the $FILE that came isn't the one of release $VERSION: it is deleted, and this computer is as it was."
}

# ---- A place to get things ready, and giving everything back --------------------------------------------------------

# Makes a folder and those above it, and remembers which weren't there.
make_folder() {
  [ ! -d "$1" ] || return 0
  make_folder "$(dirname "$1")" || return 1
  mkdir "$1" 2>/dev/null || return 1
  MADE="$1
$MADE"
}

# Puts back whatever a run had moved aside and not replaced.
put_back_aside() {
  for aside in "$STAGE/aside"/*; do
    [ -d "$aside" ] || continue
    aside_home=$ROOT/${aside##*/}
    [ -e "$aside_home" ] || mv "$aside" "$aside_home"
  done
}

# One rename, so that there is a version in use at every moment. A plain `mv` would move into the folder that the link
# leads to: Node renames everywhere, and the `mv` of every Linux knows -T.
link_current() { # version
  rm -f "${STAGE:?}/current"
  ln -s "$1" "$STAGE/current" || return 1
  if [ -n "${NODE:-}" ]; then
    NODE_OPTIONS= "$NODE" -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$STAGE/current" "$ROOT/current"
  else
    mv -f -T "$STAGE/current" "$ROOT/current"
  fi
}

# Takes out what this run put in place, as long as that isn't settled.
undo_places() {
  if [ "$LINKED" = yes ]; then
    if [ -n "$INSTALLED" ]; then link_current "$INSTALLED"; else rm -f "${ROOT:?}/current"; fi
    LINKED=no
  fi
  printf '%s' "$PLACES" | while IFS= read -r undo_place; do rm -rf "${undo_place:?}"; done
  PLACES=
}

give_back() {
  [ -n "$STAGE" ] || return 0
  undo_places
  put_back_aside
  rm -rf "${STAGE:?}"
  if [ "$SETTLED" = no ]; then
    printf '%s' "$MADE" | while IFS= read -r made_folder; do rmdir "$made_folder" 2>/dev/null; done
  fi
  STAGE=
}

# The staging folder lies beside the program, so that putting in place is one rename. It is also the lock.
open_staging() { # folder it lies in
  SETTLED=no
  open_stage=$1/.coming
  trap 'end_code=$?; trap - EXIT; give_back; exit "$end_code"' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  # A folder that couldn't be made whole leaves none of the ones above it.
  if ! make_folder "$1"; then
    STAGE=$open_stage
    stop "$1 can't be made. Everything is as it was."
  fi
  if ! mkdir "$open_stage" 2>/dev/null; then
    [ -d "$open_stage" ] && [ ! -L "$open_stage" ] || stop "$open_stage can't be made: the disk may be full. Everything is as it was."
    open_other=$(cat "$open_stage/pid" 2>/dev/null)
    if [ -z "$open_other" ]; then
      # Another run may be between its folder and its number.
      sleep 1
      open_other=$(cat "$open_stage/pid" 2>/dev/null)
    fi
    if [ -n "$open_other" ] && kill -0 "$open_other" 2>/dev/null; then
      stop "Somebody is installing Nebrio already (process $open_other). Let that finish or end it first. Everything is as it was."
    fi
    # Left by a run that was killed.
    STAGE=$open_stage
    put_back_aside
    rm -rf "${STAGE:?}"
    mkdir "$STAGE" 2>/dev/null || stop "$STAGE can't be made. Everything is as it was."
  fi
  STAGE=$open_stage
  echo "$$" 2>/dev/null >"$STAGE/pid" || stop "There isn't room on the disk for a single line. Everything is as it was."
  mkdir "$STAGE/aside" || stop "The disk is full. Everything is as it was."
}

# Unpacks an archive that was checked. Everything in it has to lie under one folder.
unpack() { # archive, the folder it has to hold, where to
  unpack_list=$(tar -tzf "$1" 2>/dev/null) || stop "${1##*/} can't be read as an archive. Everything is as it was."
  unpack_other=$(printf '%s\n' "$unpack_list" | sed 's/^\.\///' | grep -Ev "^($(printf '%s' "$2" | sed 's/\./\\./g')(/.*)?)?\$" | sed -n 1p)
  [ -z "$unpack_other" ] || stop "In ${1##*/} there should be $2 and nothing else, but there is more, so it stayed packed. Everything is as it was."
  mkdir "$3" 2>/dev/null && tar -xzof "$1" -C "$3" 2>/dev/null && [ -d "$3/$2" ] ||
    stop "${1##*/} couldn't be unpacked: the disk may be full. Everything is as it was."
  rm -f "${1:?}"
}

# Moves a new folder to its place. What stood there is kept aside until the end.
put_folder() { # new, place
  if [ -e "$2" ]; then
    mv "$2" "$STAGE/aside/${2##*/}" || stop "$2 couldn't be moved aside. Everything is as it was."
  fi
  PLACES="$2
$PLACES"
  mv "$1" "$2" || stop "$2 couldn't be put in place. What was there before stands again."
}

# From here on what was put in place stays.
settle() {
  PLACES=
  LINKED=no
  SETTLED=yes
}

# What this run found, for whoever looks afterwards. The last run only: it is about what lies here now.
write_log() { # file
  { found_json >"$STAGE/install.log" && mv -f "$STAGE/install.log" "$1"; } 2>/dev/null ||
    complain "(What was found couldn't be written to $1. The rest goes on.)"
}
