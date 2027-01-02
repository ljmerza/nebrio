# The server's packages

Builds `nebrio-host-<v>-linux-x86_64.deb`, `…-linux-arm64.deb` and what `nebrio-host-<v>-mac.pkg` is made of. Needs Linux with `dpkg-deb` and `tar`.

`npm test -- package` takes about half a minute; the tests also need dpkg, g++, python3, dash, bash and BusyBox. Below, calls are from this folder.

| Where | What |
|---|---|
| `src/main.ts` | the command; how it is called stands at its top |
| `src/take.ts` | which files of the server's tree are shipped; one it doesn't know stops the build |
| `src/elf.ts`, `src/needs.ts` | what the native parts need, read from the files, as Debian's dependencies |
| `src/deb.ts`, `src/mac.ts`, `src/build.ts` | the two packages, and what they share |
| `src/notices.ts` | calls the tree's `notices/`, which has the lists |
| `src/words.ts` | everything a person reads |
| `src/node-copy.ts`, `node.json` | the Node that is brought: one version with its fingerprints |
| `mac/` | what runs on a person's Mac |
| `service/` | for the build service: node-pty on an old Linux, and Apple's tools |
| `try/containers.ts` | a finished package in real containers |

## Before a release

1. `maker.json`: the owner says who looks after the package, as `Name <address>`. The desktop's packages read the same file.
2. `node src/node-copy.ts pin` with a network, and look at the change. A security update of Node is the same command again.
3. The notices have to pass; what they still lack is below.

Without these the build stops. `--try` builds all the same, says what is missing, and calls the package `1.0.0~try` with `-try` in its name.

## The calls (for 24)

    node src/node-copy.ts fetch linux-x64 --out <folder>                          also linux-arm64, darwin-arm64, darwin-x64
    service/build-pty.sh <server's tree> <that archive> <folder>                  on a Linux of each processor, with Docker
    node src/main.ts deb --server <tree or archive> --packages <folder with node_modules/> --processor x86_64 --node <archive> --pty <pty.node> --notices <22> --out <folder>
    node src/main.ts mac --server … --packages … --node-arm64 … --node-x86_64 … --notices <22> --out <folder>
    service/build-mac.sh <the folder made> <folder>                               on a Mac; its last line is "unsigned" without keys
    node try/containers.ts <the .deb>                                             before it is published

`SOURCE_DATE_EPOCH` fixes the times: the same input gives the same `.deb`. Nothing that is there is overwritten.

## What the packages do

**Debian.** Files in `/usr/lib/nebrio-host/{program,node}`, links in `/usr/bin`. A server that runs goes on as it was until its user runs `nebrio setup`; each user has their own, with ports setup finds. The scripts only print: what to run next, what to do after an update, what stays after a removal. They look into no user's folder and start nothing.

**Mac.** Apple's installer lays the files into `~/Library/Application Support/nebrio-host/.package`, without a password. A Terminal window opens, because setup shows the pairing code and may have to ask about an older Nebrio's open sessions. There `finish.mts` moves program and Node to where the one-line installer has them and runs `nebrio setup`, which on an update also starts the server from the new version. If a newer version can't be set up, the one before comes back. Installed by command (`installer -pkg … -target CurrentUserHomeDirectory`) it runs `nebrio setup --yes` at once, which never leaves open sessions behind.

## What I chose

- **The oldest libraries**: those of Debian 11 and Ubuntu 20.04, as the one-line installer is tried there. A part that asks for newer ones stops a release.
- **xz**, because Debian 11's dpkg can't open what Ubuntu packs by default.
- **One Mac package for both processors**, as DESIGN §11.2 names one. It holds Node twice.
- **`copyright` is a link to the notices**, so each licence stands in one place. Debian's own archive wouldn't take a link.
- **No changelog and no manual pages**: `nebrio help` and the release notes have both.

## How it is joined

- `src/take.ts` says which files of this tree are shipped; `container/`, `install/`, `package/`, tests and tools stay behind. A new kind of file has to be named there, or the build stops.
- One test packs this very tree, installs it into a throwaway root and starts it from there: help, `setup --look`, how it is updated, a terminal; and that `notices/products/host.json` knows each of its files.
- `NOTICES` is the notices' name at the top of the program's folder. The tool in `notices/` writes it so, and finds the licences of `@xterm` where the server has them now.
- `server/box/src/door/endings.txt` isn't the whole public suffix list yet, so the real notices stop a release.

## What I couldn't try

- **Real containers**: `try/containers.ts` has never run beyond "no container program". Real `apt` neither.
- **`service/build-pty.sh`**: only its call was tried. That `buildpack-deps:bullseye` has compilers and Python 3 is from memory.
- **A Mac**: no `.pkg` has been made. The scripts and `finish.mts` ran on Linux with stand-ins for Apple's tools. From memory: the format of `Distribution`, `COMMAND_LINE_INSTALL`, that the installer lays files into the person's own folder as that person, and macOS 13.5 as Node 24's oldest.
- **arm64**: its package was built from made-up parts only.
- **`nebrio setup` and `nebrio run` from the package**: not run here, since they look for agents on this computer; with the installer they are (`install/test/real-server.test.ts`).
- **The table of libstdc++ versions** (`src/needs.ts`) is from memory, rounded up where I wasn't sure.
- **A real purge as root**: dpkg ran in throwaway roots, with a shim that answers for the changes of owner.
- Whether another package of Debian or Ubuntu has a `/usr/bin/nb`: dpkg would then refuse to install ours over it. Look at packages.debian.org once.
