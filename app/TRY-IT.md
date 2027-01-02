# Trying Nebrio

Two apps: one for the desktop, one for the phone. They have met the real server, but with
made-up agents, and neither has met a real phone or a real desktop yet. So expect to find things.

## Before you start

- **A server that speaks this app's protocol** must run on the computer where your agents run
  (`contract/PROTOCOL.md`): the one of this tree (`nebrio`, at its top). If the app says "… is too old for this. Update Nebrio there.", that server is too
  old for it, and nothing below will work with it.
- **On Linux, a keychain** is better: GNOME Keyring or KWallet, and the program `secret-tool` (Debian and Ubuntu:
  `sudo apt install libsecret-tools`). Without one the app pairs all the same, keeps its key in a file only you can
  read, and says so once and in its settings.
- **Alerts on Linux** need `notify-send` (package `libnotify-bin`).
- Use a session you don't mind. What you approve really runs.

## Build and start the desktop app

    cd app
    export JAVA_HOME=<a JDK> ANDROID_HOME=<Android's SDK>
    ./gradlew --no-daemon :desktop:createDistributable
    desktop/build/compose/binaries/main/app/nebrio-desktop/bin/nebrio-desktop

It needs nothing else installed; its own Java is inside. Its things are in `~/.local/share/nebrio-desktop`, and in the
keychain under "nebrio-desktop".

## Put the phone's app beside the one you use

    ./gradlew --no-daemon :phone:assembleDebug
    adb install -r phone/build/outputs/apk/debug/phone-debug.apk

- It is called **Nebrio trial** and has its own id (`io.github.ljmerza.nebrio.trial`). It doesn't touch the app you use now.
- It needs Android 10 or newer, and USB debugging turned on.
- Your phone will show **two** Nebrios and both will notify you. That is right.
- Pair it as a new device. Your present app stays paired.
- Pair from **inside** the trial app. A pairing link pressed in a browser may open the other one.
- Phones can get it from a server that you run for the trial, too: copy the file into `app/` of its state folder
  (`nebrio status` names the folder). Its pairing page then leads to the trial app, and a newer build placed there is offered to it.
  Released apps are offered nothing by that server until the file is gone again.
- To be rid of it: `adb uninstall io.github.ljmerza.nebrio.trial`. Then remove the device on the computer.
- The release build (`:phone:assembleRelease`) is `phone/build/outputs/apk/release/phone-release-unsigned.apk` as long as
  it has no key, and a phone won't take that; `phone/REAL-PHONE.md` says how to give it yours. Its id is
  `io.github.ljmerza.nebrio`. Android puts it only over an app signed with the same key. Where another Nebrio is on the phone, the older one too, that
  one has to be taken off first, and its pairings, settings and unsent messages go with it.

## Twenty-five things, in order

D is the desktop, P the phone.

**First meeting**

1. **D: Start it.** → A window with three steps and a place for a link. Words in about two or three seconds.
2. **D: Pair.** Run `nebrio pair` on the server's computer. Paste the link under the square code. Press Pair. →
   "Paired with …", which stays until you press on it; then your sessions. Your keychain may ask to be unlocked first.
3. **P: Pair.** Open Nebrio trial, press "Hold the camera to the code" and do so with a new one. → The same sessions.
   It then asks whether to notify you. Say yes.

**A question from an agent** (the heart of it)

4. **P: Let an agent ask for something** while the app is closed. → A notification with what it wants, with "Approve" and
   "Deny".
5. **P: Press "Approve" there.** → The notification goes. The agent goes on. You didn't open the app.
6. **P: Lock the phone and let it ask again.** → Only "Needs input on …", with "Deny". No command until you unlock.
7. **D and P: Let it ask with both open; answer on one.** → The question goes on the other within a moment. Nothing is
   answered twice.
8. **D: Let it ask something long.** → The card says part of it is shortened, and offers "Deny" and "Open", not "Approve".
   Open shows it whole.

**A session**

9. **D: Press a session.** → The conversation in the middle. In a wide window its details are on the right.
10. **D: Write to it and press Enter.** → The message stands in the conversation, and the agent starts.
11. **D: Press "By the way"**, in the details under Session. → An answer comes there. The work isn't interrupted.
12. **D: Open the terminal** (the key at the top) and type `git status` in it. → It types as your own terminal does.
    Ctrl+Shift+C copies, Ctrl+Shift+V pastes. Look at the colours of a full-screen program.
13. **P: The same terminal.** → It fits the screen, the keyboard works, a long press selects.
14. **P: Send a photo** ("Attach", beside the message box). → It goes along with your message, upright.

**Coming and going**

15. **P: Turn Wi-Fi off, wait, turn it on.** → It says it isn't connected and shows what it last saw, faded. It comes back by
    itself.
16. **D: Put the computer to sleep and wake it.** → It connects again by itself, without a press.
17. **D: Close the window.** → With a tray, the app stays there and says so once. Without one, it ends. Settings says
    which it will be.
18. **D: Quit with Ctrl+Q inside a session, start again.** → The same place, the same size, the same session.

**Yours**

19. **D: Settings (Ctrl+comma), "Appearance".** Change the size of text, the font, what Enter does. → It
    changes as you press. Quit and start: it is kept.
20. **D: Open one of a session's parts** ("Changes", "Files") from its details. → It stands beside the chat as a third pane. Drag the
    line between them. Escape closes the pane first, then the session.
21. **D: Press a key over the list, or a card with the right button.** → A small box under the key, or where the mouse is; never a sheet from below.
22. **D: Open a pairing link** in a browser or a message while the app runs. → The window that is open comes forward and asks. No second one starts.
23. **D or P: Settings, your server, Claude Code, "What Claude Code runs on".** → Everything it can run on, each with who is paid; one is for new sessions.
    "Add" asks what it is. A subscription opens the agent's own sign-in in a terminal: do that with an account you can spare. Anything else opens a form:
    who sees what you write stands above the key, and "Test key" says whether it works before you save. Then start a session on it, and move that session back.
24. **D or P: On the same page, "Isolated sessions".** → It says what the sign-in there means before you sign in.
25. **D: Make the window narrow, then wide.** → Narrow: one page at a time, with Back. Wide: list, session, details.
    What you had half typed is still there. Drag the line beside the list; its place is kept.

## If something is wrong

- Settings, "This app", "Debug log": turn on "Write a debug log", do it again, then open the folder it is kept in.
- Settings, "Connection log" says what was tried and why it failed.
- `desktop/REAL-DESKTOP.md` and `phone/REAL-PHONE.md` are the long lists, for every system and every corner.
