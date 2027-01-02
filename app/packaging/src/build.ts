/** What all the packages have in common: whoever isn't ready stops the build, unless the package is only for trying. */
import { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Processor } from "./elf.ts"
import { copy, everything, filesIn, write } from "./files.ts"
import { openImage, type Image, type System } from "./image.ts"
import { checkNotices, makeNotices, type Judged, type NoticesOf } from "./notices.ts"
import { DESKTOP } from "./numbers.ts"

const MAKER_FILE = fileURLToPath(new URL("../../../package/maker.json", import.meta.url))

export interface Given {
  /** The app as Gradle builds it. */
  app: string
  out: string
  /** The release's `version.json`; the app must say the same. */
  versionFile?: string
  /** The folder of the notices' tool, and what Gradle resolved (`:desktop:writeResolved`). */
  notices?: string
  gradle?: string
  /** For trying: what would stop a release is only said, and the package's version and name say what it is. */
  try: boolean
  /** Seconds since 1970, for the times in the package: the same input gives the same file. */
  date: number
  maintainer?: string
  say: (line: string) => void
}

/** A package that could have been signed, and whether it was. */
export interface Made { file: string; signed: boolean }

/** Both of two settings or none: what is signed by half is stopped like what isn't, and nobody would have said so. */
export function bothOf(first: string, second: string, env: NodeJS.ProcessEnv): [string, string] | undefined {
  const [a, b] = [env[first] ?? "", env[second] ?? ""]
  if ((a === "") !== (b === "")) throw new Error(`Signing needs both ${first} and ${second}, or neither`)
  return a === "" ? undefined : [a, b]
}

/** Something isn't as a release needs it. */
export class NotReady extends Error {}

export class Build {
  readonly given: Given
  readonly work: string
  readonly image: Image
  /** The product's name and the folder of its notices, once they are made. */
  #notices?: { product: string; made: string }

  constructor(given: Given, system: System) {
    this.given = given
    this.image = openImage(resolve(given.app), system)
    if (given.versionFile !== undefined) {
      const { version } = JSON.parse(readFileSync(given.versionFile, "utf8")) as { version?: unknown }
      if (version !== this.image.version) throw new Error(`${given.versionFile} says ${String(version)}, and the app says ${this.image.version}; build the app anew`)
    } else if (!given.try) throw new NotReady("name the release's version.json with --version-file")
    mkdirSync(given.out, { recursive: true })
    // Beside the result, so that putting it in place is one rename.
    this.work = mkdtempSync(join(resolve(given.out), ".building-"))
  }

  get version(): string {
    return this.image.version
  }
  get processor(): Processor {
    return this.image.processor
  }

  end(): void {
    rmSync(this.work, { recursive: true, force: true })
  }

  /** What stops a release. */
  notReady(why: string): void {
    if (!this.given.try) throw new NotReady(why)
    this.given.say(`before a release: ${why}`)
  }

  maintainer(): string {
    const said = this.given.maintainer ?? (JSON.parse(readFileSync(MAKER_FILE, "utf8")) as { maintainer: string }).maintainer
    if (/^[^<>\n,]+ <[^<>\s@]+@[^<>\s@]+>$/.test(said)) return said
    this.notReady("package/maker.json names nobody who looks after the packages; the owner says who, as Name <address>")
    // An address that can't exist (RFC 2606).
    return "Nobody yet <nobody@nebrio.invalid>"
  }

  /**
   * Has the notices made for what lies in `built`, puts them beside the app's files, where the app looks for them, and gives what looks again at the
   * finished package once it is unpacked. `app`: the app's folder as a path in `built`.
   */
  addNotices(product: string, built: string, app: string): (unpacked: string) => void {
    if (this.given.notices === undefined || this.given.gradle === undefined) {
      this.notReady("no notices: name the folder of the notices with --notices, and what Gradle resolved with --gradle")
      return () => {}
    }
    const o: NoticesOf = {
      tool: resolve(this.given.notices), product, gradle: resolve(this.given.gradle), release: !this.given.try,
      versionFile: write(join(this.work, "version.json"), `{ "version": "${this.version}" }\n`),
    }
    const judge = (r: Judged): boolean => {
      for (const l of r.lines) this.given.say(l)
      if (!r.well) this.notReady("the notices don't account for everything in the package")
      return r.well
    }
    const made = join(this.work, "notices")
    if (!judge(makeNotices(o, built, made))) return () => {}
    for (const f of filesIn(made)) copy(join(made, f), join(built, app, "resources/notices", f), false)
    this.#notices = { product, made }
    return (unpacked) => void judge(checkNotices(o, unpacked))
  }

  /** One time for everything below a folder, and folders that only their owner writes, whatever the builder's own rule for new ones is. */
  dated(folder: string): void {
    const all = [...everything(folder), folder]
    for (const f of all) if (lstatSync(f).isDirectory()) chmodSync(f, 0o755)
    for (const f of all) lutimesSync(f, this.given.date, this.given.date)
  }

  /** The release's name for a file (DESIGN §11.2). */
  name(system: string, ending: string): string {
    return `${DESKTOP}-${this.version}${this.given.try ? "-try" : ""}-${system}-${this.processor}.${ending}`
  }

  /** Where the finished package goes. One that is there stays: a release is never changed (DESIGN §11.2). */
  place(name: string): string {
    const at = join(resolve(this.given.out), name)
    if (existsSync(at)) throw new Error(`${at} is there already, and nothing that was built is overwritten`)
    return at
  }

  /** Puts it there, unless one has come meanwhile, and its notices beside it, where the release takes them from: `notices/<product>/`. */
  put(made: string, name: string): string {
    const at = this.place(name)
    if (this.#notices) {
      const beside = join(resolve(this.given.out), "notices", this.#notices.product)
      rmSync(beside, { recursive: true, force: true })
      for (const f of filesIn(this.#notices.made)) copy(join(this.#notices.made, f), join(beside, f), false)
    }
    renameSync(made, at)
    return at
  }
}

/** Builds with a folder of its own that is gone afterwards, whatever happens. */
export function building<T>(given: Given, system: System, make: (b: Build) => T): T {
  const b = new Build(given, system)
  try {
    return make(b)
  } finally {
    b.end()
  }
}
