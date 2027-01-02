# The server in a container

Build from the top of the tree, be it a checkout or an unpacked release: the image takes files from all over it.

| File | What |
|---|---|
| `Dockerfile`, `Dockerfile.dockerignore` | the image; the second is a list of the only files the build may see |
| `compose.yaml`, `compose.phone.yaml`, `compose.projects.yaml` | how it is run; what the owner chooses stands in `.env` |
| `README.md` | the one page for the owner |
| `first.sh` | the first process: holds the volume, runs `prepare.ts`, starts `nebrio run` and `address.ts`, passes signals on, collects children, ends the rest |
| `prepare.ts` | is the volume there and writable; the home and the projects folder; a lock that a killed container left; the row of ports |
| `own.ts` | what these programs share |
| `address.ts` | `NEBRIO_PHONE_ADDRESS`, given to the server once it answers |
| `healthy.ts` | what the container program asks every 30 s |
| `try-real-docker.sh`, `try/` | the try with a real Docker |
| `test/` | the tests; `test/kit/` has a stand-in container and a stand-in `docker` |

The tests, `npm test -- container`, need neither Docker nor an agent and never look for one. They are through in ninety seconds.

## How it is joined

- **The server** is used by its command: `nebrio run`, `status --json`, `way-in on`, `way-in address`. `prepare.ts` and `address.ts` also use the server's own `port-row.ts`; that `prepare.ts` counts a lock as left after the server's own 30 s is compared by a test.
- It learns from the image: `NEBRIO_STATE`, `HOME`, `container`; and which folder has the projects from `~/.config/user-dirs.dirs`, which it asks at its first start.
- The program lies in `/opt/nebrio-host/program/`, `nebrio` and `nb` in `/usr/local/bin` lead there.
- In the tests the real `nebrio run` starts under the real `first.sh` (`test/kit/nebrio-here.ts`); only what it would look for on this computer is handed to it.
- **Notices**: the last step of the build makes them with `notices/` and `products/image.json`, out of the filled image, and lays them at the top of the program's folder for `nebrio licences`; `PACKAGES` goes along as `--asked`. A file nobody accounts for ends the build. The program that makes them doesn't stay in the image, nor do node-pty's parts for Windows, which the notices don't let through. Debian's packages are the list above the last `apt-get`.
- **Documents**: `README.md` is the page. **Installing, tried**: `try-real-docker.sh`.

## What was chosen

- **In the volume**: `state/`, `home/`, `projects/` side by side (DESIGN §11.6).
- **The first process is a shell script.** Node can't collect children it didn't start, and `dash`, which Debian's `/bin/sh` is, does so while it waits. No program from elsewhere is needed.
- **The end**: the server first, so that it takes no session for one that ended by itself. Then each child is asked, and those who come to light when their parents go. A terminal's berth stays on after its program; it is asked
  once more then. After 10 s (the contract's time for a program in a terminal) they are made to end. Docker is told to wait 30 s: the server's own end, and these ten.
- **One container for each volume**: a lock of the system's (`flock`) on `/data`, held by the first process. The server's own lock goes by names and process numbers, and those repeat among containers.
- **Without a volume, or as root, it stops** and says how to start it. An unnamed volume (`VOLUME`) would hide the mistake until the next rebuild. A full volume doesn't stop it: whoever makes room has to get in.
- **Naming an address opens the way in, once for each address.** Who turns it off after that finds it off after every restart. Taking the variable away changes nothing by itself; `nebrio way-in off` does.
- **Ports**: `NEBRIO_PORTS=6330-6331` publishes another pair, and `prepare.ts` writes that row before the server starts, as `nebrio setup` starts nothing here. Without the word it is the row the volume has, else the usual one. A
  damaged `program.json` that nothing else speaks for is left as it is, and the server says so.
- **A second server on one computer** has `NEBRIO_CONTAINER` as its name; its volume and its project are named after it.
- **What a system's package brought unchanged** is no finding of `try/layers.ts`: it compares a suspect with dpkg's own fingerprints in the image (`*.md5sums`, `Conffiles`). `libgnutls.so` holds the words that begin a key.
- **Agents by npm**, documented by both makers. The registry is asked for the newest version in a step of its own, so a rebuild brings it although the builder keeps old steps. Their files' fingerprints are kept in `/opt/nebrio-agents/`.
- `DISABLE_UPDATES=1` is Claude Code's own word. Codex has none; its folder is root's.
- Further build words: `USER_ID`, `PACKAGES`. `/projects` counts only from the first start on, as the server keeps the folder it began with.
- Numbers: healthy asked every 30 s, for at most 30 s (`nebrio status` takes up to 20), 60 s for the first start, three in a row; an address is tried for 2 minutes. Each has its reason beside it.

## Not tried

There was no container program and no network, so **the image was never built**. The recipe was read by a program, the first process ran with orphans that come to it as in a container, and the real server ran under it with the tests' app and agent.
`container/try-real-docker.sh` shows the rest (it needs Docker, Node 24, `node_modules`). It held whole with a real Docker on 31 December 2026, 45 of 45, in the order it has now (what an owner meets one after the other: work, an update, a power cut and a full disk, the way in taken back, another container). Nothing says that the steps of `--with-agents` were gone through. What to look at first:

1. The notices' step: what Debian's slim image, npm and the agents' packages really leave there may hold a file that nobody accounts for yet. The build names it then, and `notices/products/image.json` or an entry in `notices/by-hand/` has to say whose it is.
2. `npm rebuild node-pty` without a network: it takes Node's headers from `/usr/local/include/node` of the base image.
3. The two addresses of npm's registry, and that both agents run from another `--prefix`.
4. Whether Codex's own sandbox works under Docker's usual restrictions; it wants namespaces that Docker may refuse.
5. Docker Desktop on a Mac and on Windows, Podman, arm64; Compose's files, which only the tests' own small reader has read: that `name:` takes a variable, the ports as `address:6330-6331:6330-6331`, `--env-file`.
6. A sign-in inside: `docker exec -it nebrio-host nebrio accounts sign-in`.
