# Trying the phone app on a real phone

Only a phone in the hand can show these things; in the tests a computer plays Android. You need the build in question, and Nebrio's server running on a computer in the same Wi-Fi
(`./gradlew :phone:assembleDebug`, then `adb install -r phone/build/outputs/apk/debug/phone-debug.apk`). It is "Nebrio trial",
`io.github.ljmerza.nebrio.trial`, and stands beside the app in use. The release is `io.github.ljmerza.nebrio` (put that in the commands below
for it), built with your own key: `./gradlew :phone:assembleRelease -Pnebrio.signing.storeFile=… -Pnebrio.signing.storePassword=…
-Pnebrio.signing.keyAlias=… -Pnebrio.signing.keyPassword=…`. Each step says what should happen.

## 0. Where the older Nebrio's app is

On a phone that can spare it: the older app goes, with its settings and unsent messages.

1. With the older app on the phone, open the new one's file and say yes to Android's question. → Android doesn't put it on, and says "App not installed",
   on newer phones with "as package conflicts with an existing package". The older app goes on as before. Write down the very words; nobody has seen them yet.
2. Take the older app off (hold its icon, Uninstall), then open the file again. → It installs. Its first page is the welcome, with nothing paired; no
   notification of the older one is left; a shortcut that was pinned is gone or grey.
3. Pair, put the app away, open it again. → Still paired: the second start deletes nothing.
4. The next release over this one, signed with the same key. → It installs, with its pairings and settings.
5. The same with the trial build's id beside it. → The app in use isn't touched.

## 0b. The link from the server's page

Neither step was tried on a real phone yet: write down what you see at each.

1. On a phone that has never had the app, point the camera at the code. The browser warns; go on, and press the page's button. → The app's file is fetched in the
   same tab. Install it, open the page again. → The app opens and asks before pairing. Write down the browser, its version, and whether the code after `#` arrived.
2. The same with every browser on the phone. Where nothing opens: "Copy the link", paste it into the app's field. → It asks before pairing.

## 1. Keys and files

1. Pair with the server by scanning its code. → Paired; Home shows the server.
2. `adb shell run-as io.github.ljmerza.nebrio.trial ls no_backup/` → the app's files are there; nothing under `files/` or
   `shared_prefs/` holds a key.
3. On a phone with StrongBox (Pixel 3+): `adb logcat | grep -i keystore` while pairing shows the key made in StrongBox.
   On one without, pairing still works.
4. `adb shell bmgr backupnow io.github.ljmerza.nebrio.trial` → refused or empty. Set up a new phone from this one (Android 12+
   device-to-device transfer) → the app arrives unpaired.
5. A key gone: there is no user way to remove only the app's keys, but removing the screen lock and setting a new
   one drops keys on some phones. → If they go, the app says the key is gone and asks to pair again; it doesn't crash.
6. Fill the storage almost full (`adb shell dd if=/dev/zero of=/sdcard/fill bs=1m count=…`), use the app →
   "Make some room on this phone: it is full, …" once, no crash. Remove the file afterwards.
7. On an Android 10 and on the newest: pair, disconnect, connect, and look at the server's log. → The connection comes about each time
   with the phone's certificate, over TLS 1.3 as over 1.2 (`Keystore.kt` allows the key SHA-256 and a digest made beforehand, nothing else).

## 2. Network

1. Turn Wi-Fi off and on while a session is open → the connection drops, then comes back on its own.
2. Move from Wi-Fi to mobile data → reconnects over the paired address if it leads outside the house (a VPN's); else it says the server can't be reached.
3. Turn a VPN on → the connection carries on over it.
4. Make the phone a hotspot, join the computer to it, turn mobile data off → the app reaches the computer directly. The same
   on a phone that stays in a Wi-Fi while it is a hotspot. In the connection log it is "being a hotspot itself", and no longer once the hotspot is off.
5. `adb shell dumpsys deviceidle force-idle` with stay-connected on → the lasting notification stays; after
   `adb shell dumpsys deviceidle unforce` the session is live again. With battery saver on, Home says so.
6. Try a server address over plain http in a page → refused.

## 3. Staying connected

1. Turn "stay connected" on → a lasting notification with one line of how things stand ("Connected. No session is working.") appears and stays; swiping it doesn't remove it
   (Android 14+ lets it be swiped; it comes back while connected).
2. Leave the app for an hour with the screen off → the server's sessions still arrive as notifications.
3. Reboot → after unlocking, the lasting notification comes back without opening the app.
4. Install an update (`adb install -r`) → it comes back after the update.
5. Press "Disconnect" in the lasting notification → the notification goes. In the app every computer now says "… is switched off here"
   and has a key "Connect". Close and open the app, then restart the phone → they still say so. Press "Connect" at one of them →
   that one comes back, and the lasting notification with it; the others stay off.
6. With "stay connected" off, leave the app → after about 15 s the server shows as disconnected on the computer.

## 4. Notifications

1. First pairing on Android 13+ → asked for notifications once. Android's no → never asked again; Home says "Notifications
   don't get through" and leads to the settings.
2. Lock the phone, have the server ask a question → the lock screen says only "Needs input on …", with "Deny" and nothing else. Press it →
   denied. Another question, unlocked → the full words and all buttons. "Approve" pressed on the lock screen → Android asks to unlock first.
3. Answer from the notification without opening the app → the computer has the answer.
4. A new announcement makes a sound; the same one updated doesn't.
5. Put a notification away on the phone → it goes on the computer too, and the other way round.
6. Three sessions on one server → grouped under the server.
7. Settings → Apps → Nebrio → Notifications → each channel is there with its own name.

8. Work that wants to run outside an isolated session → "Deny" and "Open", nothing that approves it.
9. `adb shell am kill io.github.ljmerza.nebrio.trial` with a question's notification standing, then press "Approve" → the computer has the answer, once.
10. Answer the question at the computer while the phone has no network, then press "Approve" on the phone and turn the network on → nothing is answered twice, and the notification goes.
11. Reply from a finished session's notification after the agent has said more → the words are in that session's box.

## 5. Widget, links, shares, shortcuts

1. Add the widget → it shows the questions waiting; answering from it works when unlocked and asks to unlock when
   locked.
2. Leave the phone asleep for an hour with the widget → battery use for the app stays near none
   (`adb shell dumpsys alarm | grep nebrio` shows no wakeup alarms).
3. Open a `nebrio://join#…` link from a message → the app asks before pairing; another app's link can't skip it.
4. Share a photo from the gallery → the share sheet; the photo arrives upright and without location
   (check with `exiftool` on the computer).
5. Long-press the icon → four sessions: first those that wait for you, then the latest. Pin one to the home screen, work in
   others for a while, restart the phone → the pinned one still opens its own session.
6. Leave the phone without network for six minutes with the widget in sight → each row says "Needed input at" and the time, and has no keys.

## 6. Camera, pickers, speech, clipboard

1. Scan the pairing code in dim light and on a dark screen → read. Press Scan and go back at once, several times → the camera's mark in the status
   bar goes out each time. On a tablet with only a front camera → its picture shows.
2. Attach a photo and a file → the system pickers open; the app never asks for storage permission.
3. Take a photo from the box → it arrives upright, 2,576 pixels on its long side.
4. Hold Send on an empty box and begin to speak at the knock → the app says first where the words go (on the phone, or the named service); the words land
   in the box.
5. Copy a pairing link → Android 13+ shows the copy as hidden in its preview.

## 7. Pages, files, updates

1. Open a server's page → it loads in the app's viewer; a link to another site asks first; `javascript:` and
   `file:` links do nothing. A `mailto:`, `sms:`, `tel:` or `geo:` link asks with the whole address, then opens a draft, the number put in and not
   called, or the place. Back goes back in the page before it leaves it.
2. Hand a file to another app ("open with") → it opens; an hour later the other app can't read it any more.
3. With an update offered by the server → Android's installer asks; refusing leaves the old app; accepting updates it. Put the
   app away while the update is fetched → the question waits until the app is in front, and the update's page says so.
   An APK signed by another key is refused by Android, and the app says that it carries another signature.

## 8. The screen

1. Rotate, fold and unfold (on a foldable), split screen → the screen follows; nothing is lost from the box.
2. Type with the on-screen keyboard → the message box stays above it.
3. Swipe back (Android 14+ with predictive back) → the preview shows the screen under; at Home, back goes to the
   launcher.
4. A phone with a cut-out in landscape → nothing important under it.
5. `adb shell am kill io.github.ljmerza.nebrio.trial` with words in two sessions' boxes and a share not yet
   placed → coming back from the recent apps, all three are still there. Switch the phone off and on → they aren't.
6. Animations off in developer options → no moving transitions.
7. Dark and light system theme → the bars stay dark, the app's own colours.

8. The icon on the home screen, round, square and as a themed icon, and the mark in the status bar → the spiral, not cut.
9. Turn on battery saver with an agent at work in sight → its mark stands still at once.

## 9. Terminal

1. Open a terminal, run `htop` → colours, cursor, the size follows rotation.
2. Type with Gboard, Samsung's keyboard and one for Japanese or Chinese: words with suggestions on, a word tapped to be corrected, a held
   Backspace, an emoji deleted, a word swiped, the clipboard's strip → what stands on the line is what the keyboard thinks. Then a hardware
   keyboard (Ctrl+C, arrows, Esc) → as in a terminal.
3. Long-press to select, copy → copied; paste with Ctrl+Shift+V into `cat` → pasted once.

## 10. Crashes

1. `adb shell am crash io.github.ljmerza.nebrio.trial` → the app's debug log keeps the crash; nothing is sent anywhere
   (`adb shell dumpsys netstats` shows no traffic but the server's).

## Android 10–14 in particular

The tests run at 35 and 36 only. On older phones check what each version changed:

- **Android 10 (API 29)**, the oldest it installs on: no `dataExtractionRules` (only `fullBackupContent` counts): check
  `bmgr backupnow` takes nothing. Hotspot clients can't be read (`/proc/net/arp` is hidden): the hotspot step 2.4
  still works. No notification permission to ask. The foreground service starts from the boot receiver without the
  12+ limits. The installer asks through its own screen (no `setRequireUserAction`).
- **Android 11 (API 30)**: the camera and microphone permission is asked "only this time" too: choose it and check the
  next scan asks again. Package visibility: the speech recogniser and the browser are found (`<queries>`).
- **Android 12 (API 31–32)**: foreground services can't start from the background: with stay-connected on, put the
  app away and wait → the service keeps going (started while in front); after a reboot it comes back
  (boot is an allowed start). Speech on the phone is offered where the phone has it. Notification trampolines are
  refused: pressing a notification opens the app directly. PendingIntents' mutability is required: nothing crashes on
  any press.
- **Android 13 (API 33)**: the notification permission is asked once. The clipboard hides sensitive copies. The
  photo picker is the system's.
- **Android 14 (API 34)**: the service's type `specialUse` is required (it starts; Play's review would read the
  subtype). Lasting notifications can be swiped away: it comes back while connected. Predictive back's preview
  (developer option on 14, on by default on 15+).
- **Android 15–16**: edge to edge is forced: nothing under the bars; the 6-hour limit doesn't apply to `specialUse`
  (`onTimeout` stops it cleanly if a later Android says so).
