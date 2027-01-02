/** What the Debian package and the Mac's have in common: whoever isn't ready stops the build, unless the package is only for trying. */
import { spawnSync } from "node:child_process"
import { existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { archiveName, readNamed, sumOf, type NodeNamed, type NodeSystem } from "./node-copy.ts"
import { NODE_OLDEST } from "./numbers.ts"
import { checkNotices, makeNotices, type NoticesOf } from "./notices.ts"
import { copy, everything, filesIn, readVersion, takeProgram, type Take } from "./take.ts"

const MAKER_FILE = fileURLToPath(new URL("../maker.json", import.meta.url))

export interface Given {
  /** The server's tree, or `nebrio-host-<v>.tar.gz`. */
  server: string
  /** The folder with `node_modules/`; the server's tree where nothing is said. */
  packages?: string
  out: string
  /** The folder of the notices. */
  notices?: string | undefined
  /** For trying: what would stop a release is only said, and the package's version and name say what it is. */
  try: boolean
  /** Seconds since 1970, for the times in the package: the same input gives the same file. */
  date: number
  node?: NodeNamed
  maintainer?: string
  say: (line: string) => void
}

/** Something isn't as a release needs it. */
export class NotReady extends Error {}

export class Build {
  readonly given: Given
  readonly work: string
  readonly server: string
  readonly packages: string
  readonly version: string

  constructor(given: Given) {
    this.given = given
    mkdirSync(given.out, { recursive: true })
    // Beside the result, so that putting it in place is one rename.
    this.work = mkdtempSync(join(resolve(given.out), ".building-"))
    try {
      this.server = this.unpacked(given.server, "server")
      this.packages = given.packages === undefined ? this.server : resolve(given.packages)
      this.version = readVersion(this.server)
    } catch (e) {
      this.end()
      throw e
    }
  }

  end(): void {
    rmSync(this.work, { recursive: true, force: true })
  }

  /** What stops a release. */
  notReady(why: string): void {
    if (!this.given.try) throw new NotReady(why)
    this.given.say(`before a release: ${why}`)
  }

  /** A folder as it is, or the one folder out of an archive. */
  unpacked(from: string, name: string): string {
    if (!existsSync(from)) throw new Error(`${from} isn't there`)
    if (lstatSync(from).isDirectory()) return resolve(from)
    const to = join(this.work, `unpacked-${name}`)
    mkdirSync(to)
    run("tar", ["-xzf", resolve(from), "-C", to, "--no-same-owner"])
    const top = readdirSync(to)
    if (top.length !== 1) throw new Error(`${from} holds ${top.length} things and not one folder`)
    return join(to, top[0]!)
  }

  maintainer(): string {
    const said = this.given.maintainer ?? (JSON.parse(readFileSync(MAKER_FILE, "utf8")) as { maintainer: string }).maintainer
    if (/^[^<>\n,]+ <[^<>\s@]+@[^<>\s@]+>$/.test(said)) return said
    this.notReady("maker.json names nobody who looks after the package; the owner says who, as Name <address>")
    // An address that can't exist (RFC 2606).
    return "Nobody yet <nobody@nebrio.invalid>"
  }

  /** What is needed of a Node: the program, its licences, and the file that says its version. `at`: where the program goes. */
  takeNode(from: string, system: NodeSystem, to: string, at = "bin/node"): string {
    const named = this.given.node ?? readNamed()
    if (named.version === "" || basename(from) !== archiveName(named.version, system) || sumOf(readFileSync(from)) !== named.sums[system])
      this.notReady(`${basename(from)} isn't the Node that node.json names${named.version === "" ? ": it names none yet (node src/node-copy.ts pin)" : ""}`)
    const folder = this.unpacked(from, system)
    const words = readFileSync(join(folder, "include/node/node_version.h"), "utf8")
    const [major, minor, patch] = ["MAJOR", "MINOR", "PATCH"].map((w) => new RegExp(`#define NODE_${w}_VERSION (\\d+)`).exec(words)?.[1])
    if (Number(major) !== NODE_OLDEST) throw new Error(`${basename(from)} is Node ${major}, and Nebrio brings ${NODE_OLDEST}`)
    copy(join(folder, "bin/node"), join(to, at), true)
    copy(join(folder, "LICENSE"), join(to, "LICENSE"), false)
    copy(join(folder, "include/node/node_version.h"), join(to, "include/node/node_version.h"), false)
    return `${major}.${minor}.${patch}`
  }

  takeProgram(o: Pick<Take, "pty" | "system" | "to">): void {
    takeProgram({ ...o, server: this.server, packages: this.packages })
  }

  /** Has the notices made for what lies in `built`, puts them where the program looks for them, and gives what looks again at the finished package. */
  addNotices(product: NoticesOf["product"], built: string, program: string): (unpacked: string) => void {
    if (!this.given.notices) {
      this.notReady("no notices: name the folder of the notices with --notices")
      return () => {}
    }
    const o: NoticesOf = { tool: resolve(this.given.notices), product, server: this.server, packages: this.packages, release: !this.given.try }
    const judge = (r: { well: boolean; lines: string[] }): boolean => {
      for (const l of r.lines) this.given.say(l)
      if (!r.well) this.notReady("the notices don't account for everything in the package")
      return r.well
    }
    const made = join(this.work, "notices")
    if (!judge(makeNotices(o, built, made))) return () => {}
    for (const f of filesIn(made)) copy(join(made, f), join(program, f), false)
    return (unpacked) => void judge(checkNotices(o, unpacked))
  }

  /** One time for everything below a folder. */
  dated(folder: string): void {
    for (const f of [...everything(folder), folder]) lutimesSync(f, this.given.date, this.given.date)
  }

  /** Where the finished package goes. One that is there stays: a release is never changed (DESIGN §11.2). */
  place(name: string): string {
    const at = join(resolve(this.given.out), name)
    if (existsSync(at)) throw new Error(`${at} is there already, and nothing that was built is overwritten`)
    return at
  }
}

export function run(program: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
  const r = spawnSync(program, args, { encoding: "utf8", env: { ...process.env, ...env } })
  if (r.status !== 0) throw new Error(`${program} failed: ${(r.error?.message ?? `${r.stdout}${r.stderr}`).trim()}`)
  return r.stdout
}
