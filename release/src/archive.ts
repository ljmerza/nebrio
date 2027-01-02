/**
 * Makes `nebrio-host-<v>.tar.gz`: the server for all systems it runs on, and what servers update themselves from (DESIGN §11.2).
 *
 * A server that updates itself only unpacks it and builds nothing, so the part that opens terminals has to come ready for every system: for Macs node-pty
 * brings it, and for Linux it is built on both processors before (`package/service/build-pty.sh`) and laid where node-pty looks for ready ones.
 */
import { chmodSync, cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { readElf } from "../../package/src/elf.ts"
import { dependencies } from "../../package/src/needs.ts"
import { copy, everything, takeProgram } from "../../package/src/take.ts"
import { readVersion, serverArchive } from "./files.ts"
import { keepNotices, Notices } from "./notices.ts"
import { run } from "./run.ts"

/** Beside the server in the repository, and none of its: the server's own list of what is shipped speaks only of the server's tree. */
const NOT_THE_SERVERS = [".git", ".github", "app", "docs", "node_modules", "notices", "release", "scratch"]
const READY = "node_modules/node-pty/prebuilds"
/** As node-pty names them: `process.platform` and `process.arch`. */
const LINUX = { x86_64: "linux-x64", arm64: "linux-arm64" } as const

export interface ArchiveWishes {
  root: string
  /** The terminals' part, built for each processor. */
  pty: { x86_64: string; arm64: string }
  /** Seconds since 1970, for the times in it: the same input gives the same file. */
  date: number
  /** Gets the archive, and its notices under `notices/`. */
  out: string
}

export function makeArchive(o: ArchiveWishes): string {
  const version = readVersion(join(o.root, "version.json"))
  mkdirSync(o.out, { recursive: true })
  const at = join(resolve(o.out), serverArchive(version))
  if (existsSync(at)) throw new Error(`${at} is there already, and nothing that was built is overwritten`)
  const work = mkdtempSync(join(resolve(o.out), ".building-"))
  try {
    const tree = join(work, "tree")
    // What was brought here and what is being made lies in folders of the checkout, too.
    const brought = [o.out, ...Object.values(o.pty)].map((p) => relative(resolve(o.root), resolve(p)).split(sep)[0]!)
    for (const name of readdirSync(o.root)) if (!NOT_THE_SERVERS.includes(name) && !brought.includes(name)) cpSync(join(o.root, name), join(tree, name), { recursive: true, verbatimSymlinks: true })
    const name = `nebrio-host-${version}`
    const top = join(work, "packed", name)
    takeProgram({ server: tree, packages: o.root, to: top, system: "mac" })
    for (const processor of ["x86_64", "arm64"] as const) {
      const part = readElf(readFileSync(o.pty[processor]))
      if (part.processor !== processor) throw new Error(`${o.pty[processor]} is for ${part.processor}, and not for ${processor}`)
      const { wrong, tooNew } = dependencies(new Map([[o.pty[processor], part]]))
      if (wrong.length + tooNew.length > 0) throw new Error(`the oldest systems couldn't run it; build it with package/service/build-pty.sh:\n  ${[...wrong, ...tooNew].join("\n  ")}`)
      copy(o.pty[processor], join(top, READY, LINUX[processor], "pty.node"), false)
    }

    const notices = new Notices(o.root)
    const lists = ["--lock", join(top, "package-lock.json"), "--packages", o.root]
    notices.make("nebrio-host", top, join(work, "notices"), lists)
    cpSync(join(work, "notices"), top, { recursive: true })
    keepNotices(top, "nebrio-host", o.out)

    for (const f of [...everything(top), top]) {
      const s = lstatSync(f)
      if (s.isDirectory()) chmodSync(f, 0o755)
      else if (s.isFile()) chmodSync(f, s.mode & 0o100 ? 0o755 : 0o644)
      // A server refuses an archive with a link in it (`onlyFolder` in server/upkeep).
      else throw new Error(`${f} is neither a file nor a folder, and no server would take the archive`)
      lutimesSync(f, o.date, o.date)
    }
    const packed = join(work, "packed.tar.gz")
    run("tar", ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "--format=ustar", "-czf", packed, "-C", dirname(top), name], { GZIP: "" })
    // What was packed is looked at, not what was meant to be.
    notices.check("nebrio-host", packed, [...lists, "--at", name])
    cpSync(packed, at)
    return at
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
