# ---------------------------------------------------------------------------------------------------------------------
# The way back from `install-desktop.sh`. It knows the folders that script fills and the marks it leaves there, and looks at the mark before it deletes.

# The code of a wrong use, as the installers have it.
EXIT_USAGE=64

say() { printf '%s\n' "$*"; }

help_words() {
  cat <<'WORDS'
Takes the Nebrio app off this computer.

  --forget-everything  also its pairings, settings and keys
  --look               say what goes and what stays, and change nothing
  --yes                agree beforehand
WORDS
}

folder_of() { case "$1" in (/*) printf '%s' "$1" ;; (*) printf '%s' "$2" ;; esac; }

is_version() {
  case "$1" in (*[!0-9.]* | .* | *. | *..*) return 1 ;; esac
  case "$1" in (*.*.*.*) return 1 ;; (*.*.*) return 0 ;; esac
  return 1
}

# Taken out only when it is what it should be: a link leads to somebody's own folder and is left, by name.
take_out() {
  if [ -L "$1" ]; then
    say "Left: $1 is a link."
  elif [ -e "$1" ]; then
    rm -rf "${1:?}" || FAILED=yes
  fi
}

main() {
  unset CDPATH
  forget=no look=no yes=no FAILED=no
  while [ $# -gt 0 ]; do
    case "$1" in
      --forget-everything) forget=yes ;;
      --help)
        help_words
        exit 0
        ;;
      --look) look=yes ;;
      --yes) yes=yes ;;
      *)
        help_words >&2
        exit "$EXIT_USAGE"
        ;;
    esac
    shift
  done
  case "${HOME:-}" in
    /*) ;;
    *)
      say "The variable HOME should name your home folder and doesn't. Everything is as it was." >&2
      exit 1
      ;;
  esac
  data_home=$(folder_of "${XDG_DATA_HOME:-}" "$HOME/.local/share")
  root=$HOME/.local/lib/nebrio-desktop
  entry=$data_home/applications/nebrio-desktop.desktop
  autostart=$(folder_of "${XDG_CONFIG_HOME:-}" "$HOME/.config")/autostart/nebrio-desktop.desktop
  data=$data_home/nebrio-desktop
  if [ -L "$root" ]; then
    say "$root is only a link to somewhere else, and what lies there isn't touched. Everything is as it was." >&2
    exit 1
  fi

  say "This goes:"
  say "  the app, $root"
  say "  its entries in the menus and among what starts with your desktop"
  if [ "$forget" = yes ]; then
    say "  its pairings and settings, $data, and its keys in the system's keychain"
  else
    say "This stays:"
    say "  its pairings and settings, $data, and its keys in the system's keychain (--forget-everything takes them too)"
  fi
  say "Your agents, their conversations and the servers you paired with aren't touched."
  [ "$look" = no ] || exit 0
  if [ "$yes" = no ]; then
    if ! (: <"/dev/tty") 2>/dev/null; then
      say "Run this in a terminal, where it can ask you, or say yes beforehand with --yes. It got as far as its first question, and so far nothing was done." >&2
      exit "$EXIT_USAGE"
    fi
    printf 'Take it off? [y/N] ' >/dev/tty
    answer=
    read -r answer </dev/tty || answer=
    case "$answer" in
      (y | Y | yes | Yes | YES) ;;
      (*)
        say "Everything is as it was."
        exit 1
        ;;
    esac
  fi

  # Pairing links go back to the app that opened them before, unless the person has chosen another since.
  links_to=
  if command -v xdg-mime >/dev/null 2>&1 && [ -f "$root/links-before" ] &&
    [ "$(xdg-mime query default x-scheme-handler/nebrio 2>/dev/null)" = nebrio-desktop.desktop ]; then
    links_to=$(sed -n 1p "$root/links-before")
    case "$links_to" in (*[!A-Za-z0-9._-]*) links_to= ;; esac
  fi
  take_out "$entry"
  take_out "$autostart"
  [ -z "$links_to" ] || xdg-mime default "$links_to" x-scheme-handler/nebrio >/dev/null 2>&1
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$data_home/applications" >/dev/null 2>&1; fi
  if [ -d "$root" ]; then
    [ ! -L "$root/current" ] || rm -f "${root:?}/current"
    for part in "$root"/*; do
      if is_version "${part##*/}"; then take_out "$part"; fi
    done
    for part in .coming install.log links-before uninstall-desktop.sh; do take_out "$root/$part"; done
    rmdir "$root" 2>/dev/null || say "Left, since it holds things that aren't the app's: $root"
  fi
  if [ "$forget" = yes ]; then
    take_out "$data"
    if command -v secret-tool >/dev/null 2>&1; then
      secret-tool clear service nebrio-desktop >/dev/null 2>&1 </dev/null
    else
      say "Keys in the system's keychain can't be reached from here: remove what is named nebrio-desktop in the keychain's own program."
    fi
  fi
  if [ "$FAILED" = yes ]; then
    say "Not everything could be taken out: look at what is named above." >&2
    exit 1
  fi
  say "The Nebrio app is off this computer."
}
