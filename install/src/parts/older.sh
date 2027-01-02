# ---------------------------------------------------------------------------------------------------------------------
# The older Nebrio: the one place in the installers with its names, to be dropped a release later. It is only
# looked for here. `nebrio setup` takes it out.

OLDER_VERSION=
OLDER_PACKAGE=no
OLDER_APP=

find_older() {
  if [ "$SYSTEM" = mac ]; then
    if [ -e "$HOME/Library/LaunchAgents/io.github.ljmerza.nebrio.daemon.plist" ]; then OLDER=true; fi
    for older_app in "$SYSTEM_ROOT/Applications/Nebrio Client.app" "$HOME/Applications/Nebrio Client.app"; do
      [ ! -d "$older_app" ] || OLDER_APP=$older_app
    done
  else
    older_units=$(folder_of "${XDG_CONFIG_HOME:-}" "$HOME/.config")/systemd/user
    if [ -e "$older_units/nebrio.service" ] || [ -L "$older_units/nebrio.service" ]; then OLDER=true; fi
    OLDER_VERSION=$(older_package nebrio-server)
    [ -z "$OLDER_VERSION" ] || OLDER_PACKAGE=yes
    if [ -d "$SYSTEM_ROOT/usr/lib/nebrio-server" ]; then OLDER_PACKAGE=yes; fi
    [ "$OLDER_PACKAGE" = no ] || OLDER=true
    if [ -d "$SYSTEM_ROOT/opt/nebrio-client" ]; then OLDER_APP=$SYSTEM_ROOT/opt/nebrio-client; fi
  fi
  # Its command stands where ours goes. With one of ours installed, it is ours.
  if [ -z "$INSTALLED" ] && { [ -e "$HOME/.local/bin/nebrio" ] || [ -L "$HOME/.local/bin/nebrio" ]; }; then OLDER=true; fi
}

# The version of one of its packages, as 2.9.4 out of 2.9.4-1; nothing when it isn't installed.
older_package() {
  command -v dpkg-query >/dev/null 2>&1 || return 0
  older_state=$(dpkg-query --show --showformat '${db:Status-Status} ${Version}' "$1" 2>/dev/null) || return 0
  case "$older_state" in
    "installed "*) ;;
    *) return 0 ;;
  esac
  older_number=$(printf '%s' "${older_state#installed }" | sed 's/^\([0-9.]*\).*$/\1/')
  if is_version "$older_number"; then printf '%s' "$older_number"; fi
}

# Whether a real path lies in a folder where it keeps data, whatever link led there.
belongs_to_older() {
  if [ "$SYSTEM" = mac ]; then
    set -- "$1" "$HOME/Library/Application Support/Nebrio" "$HOME/Library/Logs/Nebrio"
  else
    set -- "$1" "$(folder_of "${XDG_DATA_HOME:-}" "$HOME/.local/share")/nebrio" \
      "$(folder_of "${XDG_STATE_HOME:-}" "$HOME/.local/state")/nebrio"
  fi
  for older_data in "$2" "$3"; do
    [ -d "$older_data" ] || continue
    older_real=$(cd -P "$older_data" 2>/dev/null && pwd -P) || continue
    case "$1/" in ("$older_real"/*) return 0 ;; esac
  done
  return 1
}

# What a person has to know before they agree to have its place taken.
older_words() {
  say ""
  say "The older Nebrio is on this computer. Before you go on:"
  say "- It is stopped, and its service, hooks and shell lines are taken out. Its data stays where it is, and isn't read."
  say "- Every device pairs again."
  say "- On the phone, take the older app off before you install the new one: Android doesn't put it over the older one."
  say "  That app's settings and unsent messages go with it. Your sessions stay on the computer."
  say "- Accounts, schedules and settings aren't read. Write down the names of your accounts, when each schedule goes and"
  say "  what it says, and which folder your new projects are made in."
  say "- Your conversations with Claude Code and Codex are all there: they are the agents' own files."
  if [ "$OLDER_PACKAGE" = yes ]; then
    say "- Its server package stays installed beside this one, without running. To remove it: sudo apt remove nebrio-server"
  fi
  older_app_words
}

older_app_words() {
  [ -n "$OLDER_APP" ] || return 0
  if [ "$SYSTEM" = mac ]; then
    say "- The older app, Nebrio Client, stays beside the new one. To remove it, move $OLDER_APP to the Trash."
  else
    say "- The older app, Nebrio Client, stays beside the new one. To remove it: sudo apt remove nebrio-client"
  fi
}
