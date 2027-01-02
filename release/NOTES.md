# The release action

One action makes, signs, tries and publishes everything of DESIGN §11.2 under the number in `version.json`. What the owner sets once, and what to do each time, is in `release/README.md`.

## Where it lies

The repository is the server's tree at its top, and in it beside the server: `app/`, `notices/`, `.github/` and `release/`.

| | |
|---|---|
| `.github/workflows/release.yml` | the action: 15 jobs |
| `.github/workflows/checks.yml` | the checks of every change: its two jobs are the release's `check-server` and `check-app`, held alike by `workflow.test.ts`. No action of others |
| `release/owner.json` | what only the owner knows, but for the repository's name and number: these stay in `server/upkeep/releases.json`, where the server and the installers read them. All empty |
| `release/src/` | the programs; `main.ts` names each with its words |
| `release/steps/` | what a job runs in a shell: making, signing, trying |
| `release/notes/<v>.md` | what changed, for people. `1.0.0.md` is a proposal: the owner should read it |
| `release/test/` | the tests, with a made-up build service, code host and computers |

The order: may there be a release → the checks → made → signed → each file installed and tried → put together, both one-line installers and an update from the version before tried → published.

## Running the tests

    node release/test/run.ts                      everything: the types and all the tests
    node release/test/run.ts refused small        only files with that in their name
    node release/test/run.ts keys --name=debug    only tests with that in their title

It takes 3 to 12 minutes, by how busy the computer is. It needs Linux, Node 24, a JDK, `ANDROID_HOME` with build tools and one platform, `dpkg-deb`, `zip`, `unzip`. At most four jobs run at once.

**How they work.** `service.ts` reads `release.yml` itself and does what it says: which job waits for which, conditions, matrices, artifacts (which lose the right to run), keys only for the environment `release`, a token that writes only where the job says so. `code-host.ts` answers as the code host does. `only-here.ts` is loaded into every Node of a run and leads the code host's and Node's addresses there; every other address is refused. A job's `PATH` holds nothing but named programs and stand-ins, so no agent and nothing else of the computer can be started.

| Asked for | Held by |
|---|---|
| the whole action into a throwaway repository | `whole.test.ts`, two releases one after the other |
| each key missing; a debug key; another key | `keys.test.ts` |
| each optional package failing, made or tried; what is needed failing | `packages.test.ts` |
| a number used already, another branch, the repository empty | `refused.test.ts`, and once more at the last step in `publish.test.ts` |
| a server of the version before updates itself; the older program takes nothing | `whole.test.ts` |
| CS-49, CS-51 to CS-54, NS-26, TS-120, TS-124, T-9.4 | tests with the id in their title |
| keys and rights only where they belong, others' actions fixed | `workflow.test.ts`, and in a real run `whole.test.ts` |

Seen to fail without what they hold: 59 breaks in the programs, the scripts, the workflow and, for the update, the server's own code. 57 were caught one at a time. Two are guarded twice, and only taking away both guards is caught: a failed try of the phone app or of `install-host.sh` stops the job, and the missing mark stops the putting together. The checks of `try-packages.sh` for the desktop's packages were not broken one by one: against stand-ins that would show little.

## What was real here, and what wasn't

Real: the server's program, archive and update, the installers, the `.deb` packages, the program that makes the notices, `apksigner`, `zipalign`, `aapt2` and keys made for the test.

Stand-ins, so **not tried**:

| What | Why not here | How to try it |
|---|---|---|
| The action on the real build service | no network; nothing may be sent | Make a throwaway public repository, fill in `releases.json` and `owner.json` with its values and a key made for it, run the action there. The names of the computers (`ubuntu-24.04-arm`, `macos-15-intel`, `windows-2025`) and what is ready on them are from memory |
| **The commits of the two actions of others** | from memory; no network | `git ls-remote --tags https://github.com/actions/upload-artifact v6.0.0` and `…/download-artifact v7.0.0`, compared with `release.yml`. **Do this before the first run.** A wrong one ends the run before anything goes out |
| git | may not be run here | every job begins with it |
| Building the app with Gradle, its checks | the tests take stand-ins, since each would build for minutes. By hand it went through here, but for signing: the phone's app, its list of parts and its notices (`release/src/main.ts phone-notices`), where only the owner's licence is missing | `cd app && ./gradlew :phone:assembleRelease :phone:resolvedParts` |
| The desktop's packages | the same. `steps/make-desktop.sh` made the real `.deb` here; the `.rpm` stopped for want of `rpmbuild` | `TRYING=1 sh release/steps/make-desktop.sh <folder> deb`; the jobs `desktop` and `try-packages` |
| Signing and trying on a Mac and on Windows | no such computer. `sign-mac.sh` and `sign-windows.sh` were run against stand-ins that only note how they were called | the jobs, with real keys |
| Installing the packages; the emulated phone; `docker` | no rights for it, no emulator | the jobs `try-packages`, `try-phone` |
| The terminals' part, built on an old Linux | no docker | the job `terminals`. The tests take the one built here, and let it pass as old enough |
| `nebrio setup` and the running service in `try-host.sh` | the real one looks for agents, and none may be touched here | the job `whole`; the tests put a made-up `main.ts` in its place |

A phone that refuses an app of another key (CS-49) is Android's own doing. Held here: the action never signs with another key than the older app's, never the same or a lower code, never another app.

## What I chose

- **Tried before the list is written.** The list must say what failed, so whatever can be left out is tried first.
- **A mark for each try** holds the fingerprint of the file that was installed. Putting together and publishing both go by it, so what goes out is what was tried, to the byte.
- **No release without**: the server's archive and `install-host.sh`, which it is tried with; the phone app; the licence texts. The rest may be missing. `install-desktop.sh` is tried with the AppImage for x86_64 and goes when that is missing.
- **Some of the keys for Macs or Windows, but not all**, is taken for a mistake: those files are left out. None at all: they go out unsigned, and the release says so.
- **`phoneCertificate`**, one more value from the owner: without it a wrong key would only be noticed on people's phones.
- **`commitAddress`** is compared with every commit's author and committer. The code host's own `noreply@github.com` passes. The log says how many others there are, not which.
- **Also refused while empty**: who looks after the packages, the pinned Node, the project's licence, the notes of the version.
- **Two actions of others**, both of the build service's maker, since files go from job to job in no other way. Checking out and finding Node are a few lines of our own.
- **A draft first**, compared at the code host by fingerprint, then published in one step. Only a draft can be deleted or added to by this program.
- **The first release** has none before it: the new server under the number 0.0.1 updates itself.
- **An rpm** is only installed and looked at in a container, not started: there is no screen in it.

## The workflow files

`release.yml` was written from what calls it and what it calls: the scripts in `steps/`, the programs in `src/`, `README.md`, DESIGN §11.2 and the tests. The two commits of others' actions in it are from memory and were compared with nothing: do that before the first run.

## How it is joined to the app

- `steps/make-desktop.sh` builds the app with Gradle and calls `app/packaging/src/main.ts` for each kind of package. It lays the file under its name of DESIGN §11.2, unsigned, and its notices under `notices/<product>/`.
- `:phone:resolvedParts` writes `app/phone/build/notices/resolved.json` in the form `nebrio-resolved-1`.
- Gradle, server and packages take the version from `version.json`.
- `workflow.test.ts` looks whether all it calls of the app is there. The tests of whole runs put stand-ins in its place, since each run would build it for minutes (`test/world.ts`).

## What is still wanted

- **Tries**: `try-packages.sh` installs, starts and removes. An update, a restart, an older Nebrio beside it belong into the same place.
- **The owner**: the values and keys in `README.md`, the whole list of public endings, and a look at each thing the notices still call `open`.
