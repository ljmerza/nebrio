/**
 * Puts the release together: the files that were made and tried, the installers, the licence texts, the list of all of it and the notes.
 *
 * It is done twice in one job. First as a candidate, which the two one-line installers are then tried with; then for good, when every file but the licence
 * texts must have its mark. A mark holds the fingerprint of the file that was installed, so what goes out is what was tried, to the byte.
 */
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join, resolve } from "node:path"
import { readReleaseManifest, type ReleaseManifest } from "../../contract/ts/cli.ts"
import { newContext } from "../../contract/ts/read.ts"
import { makeInstallers, readReleasesPlace } from "../../install/src/make.ts"
import { MANIFEST, markOf, noticesArchive, olderTakes, fileForPhone, readVersion, releaseFiles, serverArchive, SUMS, triedWithDesktopLine, versionCode, type ReleaseFile } from "./files.ts"
import { Notices, productOf } from "./notices.ts"
import { readNotes, wholeNotes } from "./notes.ts"
import { APP_FILE_MOST, SERVER_ARCHIVE_MOST } from "./numbers.ts"
import { RELEASES } from "./settings.ts"

/** The archive brings the terminals' part for these (src/archive.ts), so nobody needs a compiler. In the words of `install/src/ports.ts`. */
export const READY_BUILDS = ["linux-arm64", "linux-x86_64", "mac-arm64", "mac-x86_64"] as const

/** The names inside the folder that is handed on to be published. */
export const FILES = "files"
export const NOTES = "notes.md"
export const TRIED = "tried"

export interface GatherWishes {
  root: string
  /** What the jobs before made: the files, `notices/<product>/`, and `signed/<file>` for each that was signed. */
  made: string
  /** The marks of what was installed. */
  tried: string
  out: string
  final: boolean
  /** Milliseconds since 1970. */
  now: number
}

export const sumOf = (file: string): string => createHash("sha256").update(readFileSync(file)).digest("hex")

/** On which computers a file still has to be tried: no mark, or one of another file. */
export function untried(f: Pick<ReleaseFile, "name" | "triedOn">, sha256: string, tried: string): string[] {
  return f.triedOn.filter((on) => {
    const mark = join(tried, markOf(f.name, on))
    return !existsSync(mark) || readFileSync(mark, "utf8").trim() !== sha256
  })
}

export function gather(o: GatherWishes): ReleaseManifest {
  const version = readVersion(join(o.root, "version.json"))
  const changed = readNotes(o.root, version)
  const all = releaseFiles(version)
  mkdirSync(o.out, { recursive: true })
  const files = join(resolve(o.out), FILES)
  rmSync(files, { recursive: true, force: true })
  mkdirSync(files)
  const strangers = readdirSync(o.made).filter((n) => n !== "notices" && n !== "signed" && !all.some((f) => f.name === n && !f.madeLast))
  if (strangers.length > 0) throw new Error(`these are no files of a release, by their names: ${strangers.join(", ")}`)

  const leftOut: ReleaseManifest["leftOut"] = []
  const without = (f: ReleaseFile, why: string): void => {
    if (f.needed) throw new Error(`${why} Without ${f.name} there is no release.`)
    leftOut.push({ name: f.name, why })
  }
  const there = (name: string): boolean => existsSync(join(files, name))
  const notTried = (f: ReleaseFile): string => `${f.title} didn't pass its install test.`

  for (const f of all.filter((x) => !x.madeLast)) {
    const from = join(o.made, f.name)
    const s = lstatSync(from, { throwIfNoEntry: false })
    if (!s?.isFile() || s.size === 0) without(f, `${f.title} couldn't be made.`)
    // The archive is tried with the installer that is made below.
    else if ((o.final || f.kind !== "server") && untried(f, sumOf(from), o.tried).length > 0) without(f, notTried(f))
    else copyFileSync(from, join(files, f.name))
  }

  const installers = makeInstallers({ releases: readReleasesPlace(readFileSync(join(o.root, RELEASES), "utf8")), ready: READY_BUILDS })
  for (const f of all.filter((x) => x.kind === "installer")) {
    const at = join(files, f.name)
    if (f.name === "install-desktop.sh" && !there(triedWithDesktopLine(version))) {
      without(f, `${f.title} is tried with ${triedWithDesktopLine(version)}, which is missing too.`)
      continue
    }
    writeFileSync(at, installers[f.name as keyof typeof installers])
    chmodSync(at, 0o755)
    if (o.final && untried(f, sumOf(at), o.tried).length > 0) {
      rmSync(at)
      without(f, notTried(f))
    }
  }

  const given = new Map<string, string>()
  for (const f of all.filter((x) => !x.madeLast && there(x.name))) {
    const product = productOf(f.name, version)
    const at = join(o.made, "notices", product)
    if (!existsSync(at)) throw new Error(`${f.name} came without its notices (notices/${product}/), and nothing goes out without them`)
    given.set(product, at)
  }
  new Notices(o.root).bundle(files, given)

  const listed = all.filter((f) => there(f.name)).map((f) => ({
    name: f.name, kind: f.kind, size: lstatSync(join(files, f.name)).size, sha256: sumOf(join(files, f.name)),
    ...(f.system ? { system: f.system } : {}), ...(f.processor ? { processor: f.processor } : {}),
  }))
  for (const [name, most] of [[serverArchive(version), SERVER_ARCHIVE_MOST], [fileForPhone(version), APP_FILE_MOST]] as const) {
    if (listed.find((f) => f.name === name)!.size > most) throw new Error(`${name} is larger than the ${most} bytes a server takes`)
  }
  const manifest: ReleaseManifest = {
    version, versionCode: versionCode(version), publishedAt: o.now, files: listed, leftOut,
    // What nobody says was signed counts as not signed.
    unsigned: all.filter((f) => f.asksForSigner && there(f.name) && !existsSync(join(o.made, "signed", f.name))).map((f) => f.name),
  }
  // As a server and an installer will read it.
  readReleaseManifest(JSON.parse(JSON.stringify(manifest)), "$", newContext())
  writeFileSync(join(files, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(join(files, SUMS), listed.map((f) => `${f.sha256}  ${f.name}\n`).join(""))
  writeFileSync(join(o.out, NOTES), wholeNotes(changed, manifest))
  const taken = olderTakes(version, readdirSync(files))
  if (taken.length > 0) throw new Error(`the older program's updater would take these up by itself: ${taken.join(", ")}`)
  if (!there(noticesArchive(version))) throw new Error("the licence texts weren't written")
  return manifest
}
