# Building Nebrio and changing it

Start with what you have: something that went wrong, or something you would change. Either helps.

**Something doesn't work?** Open an issue: what you did, what you saw, what `nebrio doctor` says, and your system. Look through what you paste, for it names your folders. If it could let a stranger in, don't open one: see [SECURITY.md](SECURITY.md).

**A change?** Send a small one as it is. If yours takes more than an evening, describe it in an issue and wait for an answer: we may have begun on the same, or know why it can't be done. Your change comes under the project's [MIT licence](LICENSE).

## Where things are

The server is one program of sixteen parts and has no build: Node takes the types off, and what is tested is what is shipped. The app is one, in Kotlin, for Android, Linux, Mac and Windows.

| Where | What |
|---|---|
| `contract/` | what the server and the app say to each other: the documents, the types in TypeScript and Kotlin, a sample of every message. Begin with `contract/PROTOCOL.md` and `contract/DESIGN.md` |
| `server/<part>/` | a part of the server: `src/`, `test/` and its `NOTES.md` |
| `app/` | the app. `app/ARCHITECTURE.md` says how it is made, `app/NOTES.md` what helps to work there, `app/VOICE.md` how it speaks |
| `container/`, `install/`, `package/` | what brings the server to a computer |
| `notices/` | whose every shipped file is, and the licence texts |
| `release/`, `.github/` | the release, and the checks of every change |
| `test/`, `tools/` | stand-ins for agents, containers and code hosts; the checks and the test runner |

A part of the server uses only the contract and parts that come before it; `tools/parts.ts` has the order and `tools/rules.ts` holds it. What a part needs of a later one stands in its `src/ports.ts`, and `server/program/` hands it in.

Where a comment says **recorded**, the thing was seen on the real program and written down. Where it says **assumed** or **a guess**, nobody has looked yet: a good place to begin.

## The server

You need Node 24. No test starts a real agent, Docker or a service, or goes to the network.

```sh
npm ci
npm run check -- --whole
node contract/check.ts
npm test
```

The second looks at imports, versions, licences and types, the third at the contract. The tests take about ten minutes on a fast computer. `npm test -- way-in install` runs those of the parts or folders you name.

Keep the folder's own path short, `~/nebrio` for example. The tests make sockets in `scratch/tests` below it, and the system allows a socket's path 107 bytes at most; in a deep folder, some tests of isolated sessions fail for that alone.

To see the whole server work from an app's side, with a made-up agent:

```sh
node tools/try-real.ts --fake
```

With the path of a real Claude Code in place of `--fake` it does the same with that one, in a home folder of its own and without using your account.

## The app

You need a JDK (17 or newer) in `JAVA_HOME` and Android's SDK in `ANDROID_HOME`. The first build fetches its parts.

```sh
cd app
./gradlew :desktop:run
./gradlew :core:desktopTest :look:desktopTest :screens:desktopTest :phone:testDebugUnitTest :desktop:test :phone:lintDebug
./gradlew :together:whole
```

The first starts the desktop app. The second is the app's tests, about an hour; name a single module for less. The third runs the app against the real server and counts that every message of the contract was used. On a small computer add `-Dorg.gradle.jvmargs=-Xmx3g --max-workers=4`. `app/TRY-IT.md` puts a build of yours beside the app you use.

## The packages and the release

```sh
sh app/packaging/test.sh
sh notices/test.sh
node release/test/run.ts
```

They build the desktop's packages, account for every file in both apps, and play a whole release on this computer without publishing anything. `release/README.md` is for whoever makes one.

## What a change has to keep

- **The contract first.** A new message, limit or word goes into `contract/` with a sample, in TypeScript and in Kotlin; `node contract/check.ts` finds what you left out.
- **A test for each fault**, one that fails without your change.
- **Numbers carry their reason**: a limit says beside it what it was reckoned from, or that it is a guess.
- **Words for people** follow `app/VOICE.md`.
- **Nothing real in samples**: no name, address, key or conversation of anybody's. Make people up, at addresses that end in `.example`.
- **Others' work** is named in `notices/` before it is used, and its licence has to let us pass it on.

Every change is checked by the same commands, server and app (`.github/workflows/checks.yml`).
