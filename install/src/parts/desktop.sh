# ---------------------------------------------------------------------------------------------------------------------
# The app for this computer's desktop: `install-desktop.sh`.

PRODUCT=desktop
KNOWN_SYSTEMS="Linux and macOS here, and Windows by its own installer"

help_words() {
  cat <<'WORDS'
Installs the Nebrio app on this computer, and brings one that is here up to date.

  curl -fsSL <address>/install-desktop.sh | sh
  curl -fsSL <address>/install-desktop.sh | sh -s -- --look

  --look           say what is here and what would be done, and change nothing
  --look --json    the same for a program
  --yes            agree beforehand, also to what needs administrator rights
  --again          put the same version in again
  --lies-in <folder>  take a downloaded release instead of fetching one

It ends with 0 when all is done, 1 when something failed, and 64 when it was asked wrongly or nobody could answer.
WORDS
}

find_places() {
  if [ "$SYSTEM" = mac ]; then
    APP="$SYSTEM_ROOT/Applications/Nebrio.app"
    ROOT="$HOME/Library/Caches/nebrio-desktop-install"
    LOG="$HOME/Library/Logs/nebrio-desktop-install.log"
  else
    data_home=$(folder_of "${XDG_DATA_HOME:-}" "$HOME/.local/share")
    ROOT=$HOME/.local/lib/nebrio-desktop
    LOG=$ROOT/install.log
    ENTRIES=$data_home/applications
    ENTRY=$ENTRIES/nebrio-desktop.desktop
  fi
}

find_installed() {
  INSTALLED=
  if [ "$SYSTEM" = mac ]; then
    if [ -L "$APP" ]; then cannot "$APP is a link, and Nebrio doesn't write through one. Take the link away and run this again."; fi
    if [ -d "$APP" ]; then
      INSTALLED=$(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null) || INSTALLED=
      is_version "$INSTALLED" || INSTALLED=
    fi
    open_mark=$APP/Contents/
  else
    if [ -e "$ROOT/current" ] && [ ! -L "$ROOT/current" ]; then
      cannot "$ROOT/current isn't Nebrio's link to the version in use. Move it away and run this again."
    fi
    if [ -x "$ROOT/current/AppRun" ]; then
      INSTALLED=$(cd -P "$ROOT/current" && pwd -P)
      INSTALLED=${INSTALLED##*/}
      is_version "$INSTALLED" || INSTALLED=
    fi
    if [ -z "$INSTALLED" ] && [ -d "$SYSTEM_ROOT/opt/nebrio-desktop" ]; then
      cannot "The Nebrio app is here from a package, and the package system keeps it. Install the newer package over it, or remove it first."
    fi
    open_mark=$ROOT/
  fi
  [ -n "$INSTALLED" ] || return 0
  if ps -A -o args= 2>/dev/null | grep -F "$open_mark" | grep -v 'grep -F' >/dev/null; then RUNNING=true; fi
}

# Copies the new app ($1) beside the old one ($2), which goes only when the copy is whole.
SWAP_APP='rm -rf "${2:?}.coming" && cp -R "$1" "$2.coming" && rm -rf "${2:?}" && mv "$2.coming" "$2" || { rm -rf "${2:?}.coming"; exit 1; }'

look() {
  find_system
  check_system
  find_places
  check_folder "$ROOT"
  find_installed
  find_older
  # An older app counts, and is told of. It isn't replaced, and an older server is the other installer's matter.
  OLDER=false
  [ -z "$OLDER_APP" ] || OLDER=true
  find_release
  UNSIGNED=no
  if [ "$SYSTEM" = mac ]; then
    app_file=nebrio-desktop-$VERSION-mac-$PROCESSOR.dmg
  else
    app_file=nebrio-desktop-$VERSION-linux-$PROCESSOR.AppImage
    check_folder "$ROOT/$VERSION"
  fi
  find_file "$app_file" desktop_app || cannot "$WHY Everything is as it was."
  if is_unsigned "$app_file"; then UNSIGNED=yes; fi

  WOULD=install
  SAYS="The Nebrio app $VERSION will be installed for your user."
  [ "$SYSTEM" = linux ] || SAYS="The Nebrio app $VERSION will be put in Applications."
  if [ -n "$INSTALLED" ]; then
    case "$(compare_versions "$INSTALLED" "$VERSION")" in
      older)
        WOULD=update
        SAYS="The Nebrio app $INSTALLED is replaced by $VERSION. Pairings and settings stay."
        ;;
      newer)
        WOULD=nothing
        SAYS="The Nebrio app $INSTALLED is installed already, and is newer than $VERSION."
        ;;
      same)
        if [ "$AGAIN" = yes ]; then
          SAYS="The Nebrio app $VERSION is put in again. Pairings and settings stay."
        elif [ -d "$ROOT/.coming" ]; then
          SAYS="The Nebrio app $VERSION is here, but putting it in was never finished. That is done now."
        else
          WOULD=nothing
          SAYS="The Nebrio app $VERSION is installed already."
        fi
        ;;
    esac
  fi
  [ "$WOULD" != nothing ] || return 0

  APP_ADMIN=no
  if [ "$SYSTEM" = mac ]; then
    add_put "$APP" "the app"
    if [ ! -w "$SYSTEM_ROOT/Applications" ] || { [ -e "$APP" ] && [ ! -w "$APP" ]; }; then
      APP_ADMIN=yes
      APP_COMMAND="sudo sh -c '$SWAP_APP' sh '$ROOT/.coming/Nebrio.app' '$APP'"
      APP_WHY="To put the app in Applications: it belongs to everybody on this Mac, and you may not write there."
      add_admin "$APP_COMMAND" "$APP_WHY"
    fi
  else
    add_put "$ROOT/$VERSION" "the app"
    add_put "$ENTRY" "its entry in the menus, which opens pairing links too"
    add_put "$ROOT/uninstall-desktop.sh" "the way to take it off"
  fi
  check_room "$ROOT" "$((FILE_SIZE * ROOM_TIMES))"
}

more_words() {
  if [ "$OLDER" = true ]; then
    say ""
    older_app_words
    say "  The new app reads nothing of it, and opens pairing links from now on."
  fi
  if [ "$UNSIGNED" = yes ] && [ "$SYSTEM" = mac ]; then
    say ""
    say "Apple hasn't signed this app. That it is the file the project put out is checked here, by its SHA-256, before it"
    say "is put in. Should the Mac keep it shut all the same: xattr -dr com.apple.quarantine $APP"
  fi
}

# ---- Linux ----------------------------------------------------------------------------------------------------------

# The file is unpacked and not kept whole: run as it is, it needs a system library that many Linuxes leave out.
bring_linux_app() {
  bring_file
  chmod +x "$STAGE/$FILE"
  (cd "$STAGE" && "./$FILE" --appimage-extract >/dev/null 2>&1 </dev/null) && [ -x "$STAGE/squashfs-root/AppRun" ] ||
    stop "The app couldn't be unpacked: the disk may be full, or it doesn't run on this Linux. Everything is as it was."
  rm -f "${STAGE:?}/${FILE:?}"
  # The rights that came with it aren't taken over: the person's own to change, and everybody's to read.
  chmod -R u+rwX,go+rX,go-w "$STAGE/squashfs-root"
}

# A path inside the quotes of an entry's Exec line (Desktop Entry Specification, "The Exec key").
exec_path() { printf '%s' "$1" | sed 's/\\/\\\\\\\\/g; s/"/\\\\"/g; s/`/\\\\`/g; s/\$/\\\\$/g; s/%/%%/g'; }

write_entry() {
  make_folder "$ENTRIES" || return 1
  [ ! -L "$ENTRY" ] || return 1
  entry_icon=$ROOT/current/nebrio-desktop.png
  [ -f "$entry_icon" ] || entry_icon=$ROOT/current/.DirIcon
  cat >"$STAGE/entry" <<ENTRY || return 1
[Desktop Entry]
Type=Application
Name=Nebrio
Comment=Where your coding agents find you when they need a decision
Exec="$(exec_path "$ROOT/current/AppRun")" %u
Icon=$(printf '%s' "$entry_icon" | sed 's/\\/\\\\/g')
Terminal=false
Categories=Development;
MimeType=x-scheme-handler/nebrio;
ENTRY
  mv -f "$STAGE/entry" "$ENTRY" || return 1
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$ENTRIES" >/dev/null 2>&1 || :; fi
}

# The new app opens pairing links. Who opened them before is written down, to be given back.
take_links() {
  command -v xdg-mime >/dev/null 2>&1 || return 1
  links_before=$(xdg-mime query default x-scheme-handler/nebrio 2>/dev/null) || links_before=
  case "$links_before" in
    '' | nebrio-desktop.desktop | *[!A-Za-z0-9._-]*) ;;
    *) printf '%s\n' "$links_before" >"$ROOT/links-before" ;;
  esac
  xdg-mime default nebrio-desktop.desktop x-scheme-handler/nebrio >/dev/null 2>&1
}

# The version in use and the one before it stay, so that an app that is open keeps its files.
clear_old_versions() {
  for old_version in "$ROOT"/*; do
    old_name=${old_version##*/}
    if [ -d "$old_version" ] && [ ! -L "$old_version" ] && is_version "$old_name" &&
      [ "$old_name" != "$VERSION" ] && [ "$old_name" != "$INSTALLED" ]; then rm -rf "${ROOT:?}/${old_name:?}"; fi
  done
}

install_on_linux() {
  open_staging "$ROOT"
  bring_linux_app
  write_uninstaller "$STAGE/uninstall-desktop.sh" || stop "The disk is full. Everything is as it was."
  [ ! -L "$ROOT/$VERSION" ] || stop "$ROOT/$VERSION has become a link meanwhile. Everything is as it was."
  put_folder "$STAGE/squashfs-root" "$ROOT/$VERSION"
  LINKED=yes
  link_current "$VERSION" || stop "The link to the version in use couldn't be set. What was there before stands again."
  mv -f "$STAGE/uninstall-desktop.sh" "$ROOT/uninstall-desktop.sh" ||
    stop "The way to take it off couldn't be written. What was there before stands again."
  settle
  clear_old_versions
  write_log "$LOG"
  say ""
  if write_entry; then
    say "The Nebrio app $VERSION is installed. You find it in your menus as Nebrio."
  else
    complain "The entry for the menus couldn't be written to $ENTRY."
    say "The Nebrio app $VERSION is installed. Start it with: $ROOT/current/AppRun"
  fi
  take_links || say "Pairing links couldn't be set to open the app by themselves: paste them into it."
  if ! command -v secret-tool >/dev/null 2>&1; then
    say "Its keys are safest in the system's keychain. If the app says that it finds none, install gnome-keyring."
  fi
  say "To bring it up to date, run the same line again. To take it off: sh $ROOT/uninstall-desktop.sh"
}

# ---- Mac ------------------------------------------------------------------------------------------------------------

install_on_mac() {
  open_staging "$ROOT"
  bring_file
  mkdir "$STAGE/disk"
  hdiutil attach -nobrowse -readonly -mountpoint "$STAGE/disk" "$STAGE/$FILE" >/dev/null 2>&1 </dev/null ||
    stop "macOS wouldn't open the disk image the app came in. Everything is as it was."
  cp -R "$STAGE/disk/Nebrio.app" "$STAGE/Nebrio.app" 2>/dev/null
  mac_copied=$?
  hdiutil detach "$STAGE/disk" >/dev/null 2>&1 </dev/null || hdiutil detach -force "$STAGE/disk" >/dev/null 2>&1 </dev/null
  if [ "$mac_copied" != 0 ] || [ ! -d "$STAGE/Nebrio.app/Contents" ]; then
    stop "The app couldn't be taken out of its disk image: the disk may be full. Everything is as it was."
  fi
  if [ "$APP_ADMIN" = yes ]; then
    as_admin sh -c "$SWAP_APP" sh "$STAGE/Nebrio.app" "$APP"
  else
    sh -c "$SWAP_APP" sh "$STAGE/Nebrio.app" "$APP" </dev/null
  fi || stop "The app couldn't be put in Applications. What was there before stands."
  if make_folder "$(dirname "$LOG")"; then write_log "$LOG"; fi
  say ""
  say "The Nebrio app $VERSION is in Applications."
  say "To bring it up to date, run the same line again. To take it off, move Nebrio from Applications to the Trash: your"
  say "pairings and settings stay in $HOME/Library/Application Support/nebrio-desktop until you remove that folder too."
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
      more_words
    fi
    exit 0
  fi
  found_words
  if [ "$WOULD" = nothing ]; then
    [ "$INSTALLED" != "$VERSION" ] || say "To put the same version in again, add --again."
    exit 0
  fi
  more_words
  ask_for_the_whole "Go on?"
  if [ "$APP_ADMIN" = yes ]; then
    ask_for_admin "$APP_COMMAND" "$APP_WHY" || stop "Only an administrator can put the app into Applications, so it isn't installed. Everything is as it was."
  fi
  if [ "$SYSTEM" = mac ]; then install_on_mac; else install_on_linux; fi
  [ "$RUNNING" = false ] || say "Nebrio is open: close it and open it again to use the new version."
}
