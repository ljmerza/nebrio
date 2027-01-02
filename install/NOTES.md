# The one-line installers

`node install/src/make.ts server/upkeep/releases.json <folder>` writes `install-host.sh` and `install-desktop.sh`, each one file for `sh`. The release action calls it and publishes both.

| Where | What |
|---|---|
| `src/parts/common.sh` | words, JSON, fetching, checking, asking, staging and giving back |
| `src/parts/older.sh` | finds the older Nebrio and tells of it; the only part with its names |
| `src/parts/host.sh`, `desktop.sh`, `uninstall-desktop.sh` | what each one looks for and does |
| `src/ports.ts` | what is needed of others |
| `test/world.ts` | made-up computers: folders and a PATH of stand-ins |
| `test/real-server.test.ts` | the same with the server of this tree: put in, brought up to date, taken off |
| `try/containers.ts` | the rows of DESIGN §11.4 in real containers. `NEBRIO_TRY_AT=<address>`: where they reach the made-up release host, when that isn't this computer by the container program's own name for it. Behind a firewall that keeps containers out: a container with Node, openssl, the program's command and its socket, this tree in it, and `NEBRIO_TRY_AT="$(hostname -i)" node install/try/containers.ts` |
| `try/program.ts` | runs a container's command without holding up the release host, which lives in the same process |

`npm test -- install` takes two to three minutes; the tests need Linux with dash, bash and BusyBox.

## How it is joined to others

- **`server/upkeep/releases.json`**: `{ "repository": "owner/name", "number": 1 }`. The owner has named it; were it empty and 0, the installers would only work with `--lies-in`.
- **The server's archive**: one folder `nebrio-host-<v>/` with `nebrio`, `nb`, `version.json`, `node_modules/` and what else `shipped` (`src/ports.ts`) names. A checkout has the same, for `--lies-in <checkout>`.
- **`nebrio`** is started by its path, with `NEBRIO_NODE` naming the Node to use:
  - `setup --look --json` out of the staging folder, before anything is in place. It prints `cli.setup.older`.
  - `setup [--beside] [--yes] [--leave-older-sessions]` with the program in place and `current` leading to it. It puts in the commands and the service, takes the older Nebrio out, and starts the server from the new program. The installer starts nothing itself.
  - `setup --yes` of the version before, when a newer one's setup failed.
- **`installed.json`**: `setup` names the program's folder in it, so that `nebrio uninstall` takes it out, `node/` and `install.log` with it. While that file is missing, the installer takes setup for unfinished.
- **`readyBuilds`**: once the archive brings node-pty built for Linux, say so there, and nobody needs a compiler.
- **The app**: an AppImage that knows `--appimage-extract`, with `AppRun` and `nebrio-desktop.png` in it; a disk image with `Nebrio.app` in it.

## What I chose

- **Half a script**: everything stands between two braces, and the last line calls and closes. A shell has nothing to run until the last sign.
- **The release is asked for by the repository's number** at `api.github.com`. Redirects are followed by hand, only to GitHub's own hosts.
- **Staging** is `.coming` beside the program: putting in place is a rename, and the folder is the lock. What a killed run left is put back or cleared by the next one.
- **A failed setup**: an update goes back to the version before, which sets itself up again. A first install stays, and a further run finishes it.
- **Known Linux** for the server: Debian, Ubuntu and what names itself after them. The app installs on any Linux.
- **The system's Node** is used from 24 on. Where something has to be built it also needs npm and its header files, or the installer's own copy is taken.
- **A Debian package of Nebrio** is left to the package system: the installer stops and says so.
- **The app on Linux** is unpacked, since an AppImage run whole needs a library many systems leave out. The version before stays for an app that is open.
- **`install.log`** holds `cli.install.found` of the last run only. A run that changed nothing leaves none.
- **`--beside`** reckons the names of the second server here too (`find_places`), as the program does (`names.ts`): the installer has to know the folder before there is a program to ask.
- **No retries**: a broken download changes nothing, and running the line again is the retry.

## Not done

- Node's own copy isn't renewed while its major version is new enough. A security update of Node reaches it only with a new `NODE_OLDEST`, or when the folder `node` is taken away.
- After Ctrl-C in the middle of an update's setup the version before is in use again, but its setup isn't run anew. Running the line again does it.

## What I couldn't try

- **Real containers**: `try/containers.ts` was tried with a real Docker on 31 December 2026, on Ubuntu 24.04 and Debian 13: 21 of 25 rows went well, and the two reasons for the other four are mended (`~/.wget-hsts`, and a release that asks root too). It has not run since. Podman and the older systems weren't tried. It takes the server of this tree, but answers `setup` itself: nothing keeps a server running in them. Its release host is tested over real TLS, and that the script stops without a container program.
- **The real curl and wget** can't be run here; in the containers they did what was asked of them, but for GNU wget's list of hosts. That `--no-hsts` keeps it away is from that try's report and wget's manual, not seen since. Their stand-ins know only the options the installers use, from memory of their manuals.
- **Building node-pty** with a real npm. Ubuntu 20.04 and Debian 11 are on the container script's list because their compilers may be too old for Node 24's settings.
- **A Mac**: its commands are stand-ins and its shell and tools are Linux's. BusyBox's tools pass the same tests, which speaks for the scripts keeping to the common ground, not for a Mac.
- **systemd, lingering, sudo, GitHub, nodejs.org**: stand-ins. That GitHub answers `/repositories/<number>/releases/latest` is from memory: ask it once before the first release.
- **Numbers from memory**: macOS 13.5 as Node 24's oldest, Node's archive at about 60 MB and 200 MB unpacked.
- The older Nebrio's places are what is known of it, never seen on a real installation.
