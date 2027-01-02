# Notices and licence texts

Looks at every file of a thing that was built and asks who accounts for it. From the answers it writes the notices with all licence texts; a file nobody accounts for fails the build and is named. Node 24, no packages, no network.

    npm test          the tests that need no built app (about 5 s); those that do are skipped, and say so
    sh test.sh        every test: builds both apps in ../app first (some minutes, later about one)
    npm run types     the type check

## What a person has to do

- **A text or a POM is missing** (the build names it): fetch it from its maker, unchanged, put it into `by-hand/texts/` or `by-hand/poms/<group>/<name>-<version>.pom`, and add its line to `by-hand/SOURCES.tsv` (path, SHA-256, address). A test holds each file to its line. POMs are only needed where Gradle has no network; with one, its report has the licences.
- **A part got a new version**: an entry written for one version (`npm:node-pty@1.1.0`) stops the build then. Look at the part again and write down the new one. Entries that only name a holder go by a pattern and stay.
- **Nebrio's own licence** is MIT: `own-licence.json` names it and its text in `by-hand/texts/`, which a test holds to `LICENSE` at the top of the tree. A `package.json` that names another fails.
- Each `open` in `by-hand/` is a look somebody still has to take. It is only told on an ordinary build and fails with `--release`.

## The calls

    node src/main.ts make <product> --built <folder or archive> --version-file version.json --out <new folder> [lists]
    node src/main.ts check <product> --built <folder or archive> --version-file version.json [lists] [--release]
    node src/main.ts bundle --version-file version.json --out <folder> [--left-out <product>]... <product>=<folder made>...

Lists: `--lock package-lock.json`, `--packages <folder that holds node_modules/>`, `--gradle <report>`; for an image `--asked "<packages>"`, what its owner named in `PACKAGES`. `--at <folder>`: the one outer folder of an archive. Exit codes: 0 well, 1 wrong, 64 called wrongly. A wrong name for a product prints all names.

**In a build:** build without notices, `make`, put what it wrote where it says, pack, `check` the packed file. `check` reckons the notices anew and compares them byte for byte.

**The lists here are the only ones.** `package/`, `container/`, `app/packaging/` and `release/` call this program for their products and give it none of their own.

It opens folders, `.tar`, `.tar.gz`, `.zip`, `.jar`, `.apk`. For `.deb`, `.rpm`, `.dmg`, `.msi`, `.pkg` and AppImage, unpack with the system's tool and give the folder; the message says which tool. An image is given as the `.tar` of `docker export`.

## What it writes

- `NOTICES`: what `nebrio licences` prints (PROTOCOL §10.7). By the alphabet: version, licence, copyright lines, where each whole text lies.
- `licences/`: the texts; one that several parts share to the letter lies there once.
- `notices.json`: the same for the apps' settings: `{product, version, notTheirs, ownLicence, parts: [{name, version, from?, licence, copyright[], note?, texts: [{path, of?}]}]}`.
- `NOTICES-<v>.tar.gz` (DESIGN §11.2): a folder for each product.

## Who accounts for a file, in this order

1. `leaveOut` in `products/`: must not be shipped, with the reason.
2. An entry in `by-hand/`, with a reason and, for single files, a sum. `holds`: only a file with these words in it (the public list of endings, at the place of our own short one). It is asked too for files inside a part that was built into the app, so a copy of somebody else's in it is named.
3. A resolved part: npm's lockfile by its place, Gradle's report by the jar's sum, the system's packages by dpkg's books.
4. `own` in `products/`: ours, by place *and* kind. A font, a native file or an archive that can't be opened is never ours by its place, nor covered by the package it lies in. Kinds are told by the first bytes. A text of ours that names a holder or a licence fails.

A file in a package that calls on a licence the package's own text doesn't hold needs an entry too; that is how the piece of tmux in node-pty was found.

Whose licence a part of Gradle's has: Gradle's report; else the POM in the jar; else the one in `by-hand/poms/`, or its parents'; else the text it brings, when that is, word for word, one that is the same for everybody. Otherwise the build stops.

## Joined to others

| Piece | What it does |
|---|---|
| 21 | Writes Gradle's report for the desktop (`app/packaging/gradle/resolved.gradle.kts`), in the form described at the top of `src/gradle.ts`, and runs `make` and `check` for each package. |
| The phone | The same file writes it for the phone, as `:phone:resolvedParts`. What `make nebrio-phone` gives is built in by `-Pnebrio.notices=<folder>`; the app's page of licences reads `notices.json` (DESIGN §11.1). |
| 15 | `nebrio licences` prints `NOTICES` from the top of the program's folder. |
| 19 | `package/src/notices.ts` runs `make` and `check` for `host`, the `.deb` and the Mac's package. |
| 20 | The last step of the image's build calls `make nebrio-host-image` with what its owner asked for. `products/image.json` has each system package of the Dockerfile with its reason, and a test compares the two. |
| 24 | Runs `check` on what it packed, all with `--release`, and `bundle`. |

## What is in Skiko 0.150.1's library

Its makers say nothing of it. Found in the names and words of the five built files, and compared with Skia's `BUILD.gn` and `DEPS` at m150-1f14f1166a. With another Skiko, look again: `nm -D`, `strings`, and those two files.

- **On every system**: Skia, ICU, HarfBuzz, libpng, libjpeg-turbo, zlib (Chromium's), Expat, libwebp, Wuffs, the DNG SDK, piex (of the last two no sign for Windows).
- **Linux only**: FreeType. **Mac only**: the font SpiderSymbol. **Windows only**: SPIRV-Cross, and the D3D12 Memory Allocator (by `BUILD.gn` alone).
- **Not in it**: ANGLE, Vulkan, libyuv, Brotli, AVIF, JPEG XL. The C++ library on Linux is the system's.

## What I chose

- node-pty's parts for Windows (winpty, conpty, ready builds) must be left out of the server: it runs there only inside WSL.
- A licence text stands in for a missing one only where it is the same for everybody (`standard-texts.json`, today Apache 2.0). MIT and BSD name their holders, so such a part needs an entry.
- **A holder no jar names** is taken from the part's published sources, and the entry says from which. Where neither has a line, the entry says "No copyright line" and who published it, by its POM.
- **Skiko's entry is for one version**, since its library says nothing of what is in it; another version stops the build until somebody has looked at its parts.
- **AndroidX and JetBrains' Compose** have one entry each for all their parts: every file with a holder in the parts and the sources looked at names the same one.
- **The Java runtime** is told by the words `Temurin-<version>` in it. Another maker's stops the build, since the address of the source (GPL 2, section 3) would be wrong.
- **Claude Code and Codex in the image** have entries written by hand. No lockfile knows them, since they come into the image only when somebody builds it.
- **gitleaks** (`by-hand/gitleaks.json`): how keys begin, some words for secrets and two file names come from its rules (MIT) into files of ours, told by its name in them. It isn't a package, so its text lies here.
- Numbers of our own: 4 archives in each other, 3 files of a folder named, copyright lines cut at 300 signs, 10 parents of a POM. Each has its reason beside it.
- Hidden and steering signs in others' texts are written out as `⟨U+202E⟩` (DESIGN §6.3).

## What isn't seen

- Code compiled into `classes.dex` or a native file: it is accounted for by the lists and entries alone. A jar put into the phone app by hand must be in Gradle's report (group `local`).
- Source of others copied into a part under a name of its own, when nothing in the part says so. Three such copies were found by looking (`flatbuffers`, `kotlinx-collections-immutable`, `jcip-annotations`).
- A copied source file that says nothing of where it came from, and lies where ours lie.
- Resources Android's build merges from its parts: they count as made by the build, but for fonts and native files.
- The AppImage's runtime: it lies in front of the files that are looked at. A test holds its entry to the version in `app/packaging/runtime.json`.
