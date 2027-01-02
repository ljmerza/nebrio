# REAL-DESKTOP.md — what only a real desktop can show

The tests use stand-in programs. One of them works the app's real window with a mouse and keys, on a bare display made
for it on Linux (`stage/`): pairing by a second start, a session, the terminal, the server gone and back, a narrow window, the
same place after being killed, Ctrl+comma and Ctrl+Q. That display has no window manager, tray, keychain or graphics card. These steps are for a person at a real computer, with a Nebrio
server to pair with (or the made-up one from the core's tests). Each says what should be seen. Do them on Linux
(GNOME, and KDE if you can), macOS and Windows.

Start from a build with `./gradlew :desktop:run`, or from a package: `./gradlew :desktop:createDistributable`, then
`node packaging/src/main.ts deb|rpm|appimage|dmg|msi --try …` (its first lines say with what).
Links, starting with the computer and the Linux scheme need the packaged app.

## 1. Keychain and files

1. Pair a server. Open the system's keychain viewer (Seahorse "Passwords and Keys", macOS Keychain Access, Windows
   Credential Manager → Windows Credentials). Under "nebrio-desktop" there is one item, `key:nebrio-desktop-device`; its value
   starts `nb1.`. Pair a second server: it is still the one.
2. While pairing, watch `ps -ef` (Linux/macOS) or Process Explorer: no command line holds a value starting `nb1.`.
3. Lock the keychain (Seahorse: right-click Login → Lock; macOS: `security lock-keychain`), quit and start the app.
   The server says "The keychain is locked", and a note says to unlock it; the system asks to unlock it.
   Unlock: switching away from the window and back connects it. No file under the app's folder holds the key.
4. Linux without a Secret Service (stop `gnome-keyring-daemon`, or a bare window manager), before anything is paired:
   pairing works, and the window says that its key lies in a file. `~/.local/share/nebrio-desktop/keys/keys.json` is
   `-rw-------`. Close it, start again: it isn't said any more.
5. The app's folder (`~/.local/share/nebrio-desktop`, `~/Library/Application Support/nebrio-desktop`, `%LOCALAPPDATA%\nebrio-desktop`)
   is the owner's only (`ls -ld`: `drwx------`; Windows: Properties → Security lists only you). Linux: it holds
   `CACHEDIR.TAG`; macOS: `tmutil isexcluded <folder>` says excluded.

## 2. Window

1. Move and resize the window, quit, start: it comes back where it was. Maximise, quit, start: maximised. Move it to a
   second screen, quit, unplug that screen, start: it opens on the main screen, its size kept.
2. It can't be made narrower than 360 or shorter than 480. Widen it: the list and what was chosen stand side by side.
3. HiDPI screen with 200% scaling: the window is sharp and the right size. Large text (GNOME "Large Text", Windows
   "Text size"): the app's words grow.
4. macOS in dark and in light mode: the title bar follows; the app stays dark (the look is dark-only).
5. The title says "Nebrio", then "Nebrio (1 needs input)" when a session asks.
6. Shortcuts: Ctrl+N / Ctrl+F / Ctrl+1..3 / Ctrl+, / Esc (the app's); Ctrl+W hides or quits as below; Ctrl+Q quits.
   macOS: ⌘ instead, and the menu bar has "Close window" and "Quit Nebrio".
7. Start the app again while it runs: no second window; the first comes to the front.
8. Drag a session's card sideways with the mouse, with two fingers on a touchpad and, on a laptop with such a screen, by touch: the card stays
   where it is and nothing opens. Right-click it, or press the Menu key on it: its menu has "Mark as read", "Remove from list" and the rest.

## 3. Tray and alerts

1. The tray has the icon; its menu: Open Nebrio, the alerts waiting, "Start Nebrio when this computer starts",
   "Quit Nebrio". Its tooltip is the window's title.
2. With the window in the background, make a session ask something. Linux: a notification "<session> on <server> waits
   for you", with Open; pressing it opens that session. Windows/macOS: the tray's message; clicking it opens
   it. The alert never shows what would run. Bring the window to the front: the alert is withdrawn.
3. Close the window (Settings: stay connected on): it hides, once a notification says that it is in the tray, alerts keep
   coming; "Open Nebrio" brings it back. Turn stay connected off and close: the app quits, nothing of it is left
   (`ps`).
4. A desktop with no tray (GNOME without the AppIndicator extension): at start a note says alerts can't appear; the
   title counts what waits; closing the window quits.
5. Tick "Start Nebrio when this computer starts", log out and in: the app starts in the tray, no window. Untick: it doesn't.
   Nothing is set up to start with the computer unless ticked.

## 4. Outside the window

1. Open `nebrio://join#…` from a browser or `xdg-open`/`open`/`start`: the app (started or running) asks
   before pairing.
2. Drop a file on the window: the share sheet asks where it goes. Copy a file in the file manager and press Ctrl+V in
   the window: the same. Copy a screenshot to the clipboard, Ctrl+V: the same, as a picture. Ctrl+V in a text field
   pastes words as usual.
3. Attach files and pictures: the system's own dialog opens (GTK, Finder, Explorer); a 4000 px JPEG photo is sent at
   2,576 px, pressed at 90 of 100; a PNG screenshot is sent as it is.
4. A downloaded file: Share shows it in Downloads in the file manager, selected; Open in opens it in its program; Save
   asks where. The debug log's Share shows it in its folder.
5. Links in the app open in the browser. A development site on the server's computer (a link to `localhost` in a chat) opens
   in the browser at `http://127.0.0.1:…`, its live connection too, in Firefox, Chrome, Safari and Edge. The window
   says "Opened in your browser"; "Close there", or the line in the tray's menu: the page no longer loads.
6. Put the computer to sleep for a minute and wake it: the servers reconnect within seconds. Switch Wi-Fi to cable, or
   connect a VPN: the servers reconnect; the connection log says the network changed.

## 5. The terminal

1. Open a session's terminal. The computer's screen is drawn in the app's code font, with its colours; the cursor shows.
2. Type `ls`, Enter; arrows, Tab, Ctrl+C, Ctrl+D, F-keys, Alt+B (Linux/Windows), Home/End, PgUp/PgDn all work in bash,
   `vim` and `htop` (which use the alternate screen and application cursor keys). Type with a non-US layout, a dead key
   (`´` then `e`) and an input method (Chinese/Japanese): what you meant arrives.
3. Drag to select; double-click selects a word; Shift+click extends. Ctrl+Shift+C (⌘C) copies it; paste it elsewhere.
   Linux: middle-click pastes it in another program. Ctrl+Shift+V (⌘V) pastes into the terminal; a multi-line paste in
   bash arrives as one paste, not run line by line.
4. The wheel scrolls back through what scrolled off; typing returns to the bottom.
5. Resize the window: the next key sends the new size (`tput cols` agrees); watching alone never changes the size on the
   computer.

## 6. What a computer here lacks

1. Pairing has no camera: only the pasted link. Speaking works where there is a microphone, and is turned into words on the server. The app never offers to install its own
   update; it says how to update it instead.

## 7. Beside the older desktop app

1. With the older app installed (Debian package `nebrio-client`; "Nebrio Client" on a Mac or Windows), start this one: it
   says so once, with how to remove it. Both run. A pairing link opens this one (on a Mac the system may choose).
