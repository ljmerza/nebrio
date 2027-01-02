# Installing Nebrio

First the server, on the computer where your agents work. Then the app, on what you want to follow them from.

## What you need

- **A computer with Linux or a Mac**, with Claude Code or Codex on it, signed in. Linux needs glibc 2.31 or newer (Debian 11, Ubuntu 20.04) and an x86-64 or arm64 processor; a Mac needs macOS 13.5. On Windows, or to keep all of it apart, take the [container](../container/README.md) instead.
- **A phone with Android 10 or newer**, or another computer for the desktop app. An older Android doesn't show an app the whole certificate of a web page, and by that Nebrio knows your own computer.
- Both in the same network, or joined by a VPN.

Node doesn't have to be there. Where it is missing or older than 24, the installer fetches one for Nebrio alone and leaves yours as it is.

## 1. The server

Download `install-host.sh` from the [newest release](../../../releases/latest). Look first, then install:

```sh
sh install-host.sh --look
sh install-host.sh
```

`--look` says what is on this computer and what would be done, and changes nothing. Without it the installer says the same and asks. Run it from your own account, not as root. It puts everything into your home folder, and asks with the command in sight before anything needs administrator rights.

It ends with a code on the screen, for one device and 12 minutes. `nebrio pair` shows the next one.

**As a package.** The release has `nebrio-host-<number>-linux-x86_64.deb` and `…-linux-arm64.deb` for Debian and Ubuntu, and `nebrio-host-<number>-mac.pkg`. After the Debian one, each user who wants a server runs `nebrio setup` once.

**Your firewall**, if you have one, has to let two ports through from your own network: 6327 for the apps and 6328 for web links, or the ones the installer named.

## 2. The app on a phone

1. Scan the code with the phone's camera. The browser warns, because your computer signed its certificate itself. Go on: the code you scanned says which certificate is the right one, and the app checks it.
2. The page offers the app, or names the place to get it: `nebrio-phone-<number>.apk` in the [newest release](../../../releases/latest). Android asks whether the browser may install apps; you can take that back afterwards.
3. Open the page again and press "Open in Nebrio". It asks before it pairs.

If the older Nebrio's app is on the phone, [take it off first](#the-older-phone-app).

## 3. The app on a computer

For Linux and Mac download `install-desktop.sh` from the same release:

```sh
sh install-desktop.sh --look
sh install-desktop.sh
```

Or take a package: `.deb`, `.rpm`, `.AppImage`, `.dmg`, and `.msi` for Windows. A release says which of them are unsigned; a Mac or Windows then warns before it opens one.

To pair it, run `nebrio pair` on the computer with the agents and paste the link under the code into the app.

## Later

| You want to | Do |
|---|---|
| see whether all is well | `nebrio status`; `nebrio doctor` looks at everything and says how to mend it |
| update the server | nothing: it updates itself from the project's releases. `nebrio self-update off` ends that, and then `install-host.sh` updates it when you run it again. A server from a Debian package is updated as a package, then with `nebrio setup` |
| update the phone's app | it says when there is a newer one, and Android asks |
| update the desktop app | run `install-desktop.sh` again, or install the newer package |
| shut phones out for a while | `nebrio way-in off`, and `nebrio way-in on` |
| see or remove a device | `nebrio devices` |
| reach it over a VPN name | `nebrio way-in address vpn.example:6327` |
| give isolated sessions a task | you need Docker, on Linux; then `nebrio sealed guide` |

`nebrio --help` lists everything.

## If you have the older Nebrio

This one has a lower number and still comes after it. The older one doesn't bring it by itself, and nothing of the older one is carried over: not its pairings, not its accounts, schedules and settings. Your conversations with Claude Code and Codex are the agents' own files and are all there.

**The server.** `sh install-host.sh --look` tells what it found and what to write down first. The installer takes the older server's place only after your yes. If the new one doesn't start, the older one is put back.

**To try this one first**, keep the older one and put this next to it:

```sh
sh install-host.sh --beside
```

It then has ports and folders of its own, and its command is `nebrio-beside`. `nebrio-beside uninstall` ends the trial.

### The older phone app

It has to go before the new one comes. The new app is signed with another key, and Android puts no app over one that another key signed. It asks as always, and then says "App not installed", on some phones with "as package conflicts with an existing package". Nothing has changed then, and the older app still works.

1. Hold the older app's icon and choose Uninstall.
2. Its settings go with it, and messages that weren't sent yet. Send those first. Your sessions stay on the computer.
3. Install the new app, and pair it.

This is once only: every later release has the same key and goes over the one before.

The older desktop app can stay beside the new one. The new one says how to remove it.

## Taking it off

```sh
nebrio uninstall
```

It lists what goes and what stays, then does it. The agents, their conversations and your projects are never touched. Pairings and settings stay in case you come back; `nebrio uninstall --forget-everything` deletes them too. A Debian package goes with `sudo apt remove nebrio-host` after that.

The desktop app: as you installed it. For one from `install-desktop.sh`, `sh ~/.local/lib/nebrio-desktop/uninstall-desktop.sh`; on a Mac, drag it to the Trash.
