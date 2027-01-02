/** A home with a projects folder in a temporary place, looks run straight (no thread), and an ear on every opening. */
import * as fs from "node:fs"
import { createRequire, syncBuiltinESMExports } from "node:module"
import * as path from "node:path"
import type { ChangePlace, DiffSide } from "../../../codec/src/index.ts"
import type { DiffResult, JudgeFacts, PlaceAsk, SessionAsk } from "../../src/changes/jobs.ts"
import { Kit, runJob } from "../../src/changes/look.ts"
import { removeScratch, scratch } from "../helpers/world.ts"

export interface Bench {
  root: string
  home: string
  code: string
  judge: JudgeFacts
  look(folder: string, o?: { commits?: PlaceAsk["commits"]; session?: SessionAsk; ms?: number; kit?: Kit }): ChangePlace
  diff(folder: string, p: string, side: DiffSide, session?: SessionAsk): DiffResult
  done(): Promise<void>
}

export async function bench(): Promise<Bench> {
  const root = fs.realpathSync(await scratch())
  const home = path.join(root, "home")
  const code = path.join(home, "code")
  fs.mkdirSync(code, { recursive: true })
  const judge: JudgeFacts = {
    home, platform: "linux", settings: { projectsFolder: code, allowedFolders: [] }, workedIn: [],
    privatePlaces: [path.join(home, ".claude"), path.join(home, ".codex"), path.join(root, "state")],
  }
  return {
    root, home, code, judge,
    look: (folder, o = {}) =>
      runJob({ kind: "look", judge, ms: o.ms ?? 5000, places: [{ folder, real: folder, commits: o.commits === undefined ? { max: 20 } : o.commits }], ...(o.session ? { session: o.session } : {}) }, o.kit ?? new Kit())[0]!,
    diff: (folder, p, side, session) => runJob({ kind: "diff", judge, ms: 5000, folder, path: p, side, ...(session ? { session } : {}) }, new Kit()),
    done: () => removeScratch(root),
  }
}

/** The uncommitted list as short lines: `how path[<from] +a -r flags`. */
export function short(p: ChangePlace): string[] {
  return (p.uncommitted ?? []).map((f) => `${f.how} ${f.path}${f.from ? `<${f.from}` : ""}${f.added !== undefined ? ` +${f.added} -${f.removed}` : ""}${f.binary ? " binary" : ""}${f.closed ? " closed" : ""}`)
}

/**
 * Runs `fn` with an ear on everything it opens or lists, everything it would write, and every process it would start. The
 * built-in modules themselves are listened in on, so nothing the code says about itself is taken on trust.
 */
export function listen<T>(fn: () => T): { value: T; opened: string[]; wrote: string[]; started: string[] } {
  const require = createRequire(import.meta.url)
  const f = require("node:fs") as Record<string, any>
  const c = require("node:child_process") as Record<string, any>
  const opened: string[] = []
  const wrote: string[] = []
  const started: string[] = []
  const old: [Record<string, any>, string, any][] = []
  const wrap = (o: Record<string, any>, name: string, hear: (args: any[]) => void): void => {
    const real = o[name]
    old.push([o, name, real])
    o[name] = (...a: any[]) => {
      hear(a)
      return real.apply(o, a)
    }
  }
  const at = (p: unknown): string => {
    const s = Buffer.isBuffer(p) ? p.toString() : String(p)
    const m = /^\/proc\/self\/fd\/(\d+)$/.exec(s)
    return m ? fs.readlinkSync(s) : s
  }
  const lookOnly = fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK | fs.constants.O_DIRECTORY
  wrap(f, "openSync", (a) => {
    opened.push(at(a[0]))
    if (typeof a[1] !== "number" || (a[1] & ~lookOnly) !== 0) wrote.push(at(a[0]))
    if (typeof a[1] !== "number" || !(a[1] & fs.constants.O_NOFOLLOW)) wrote.push(`follows links: ${at(a[0])}`)
  })
  for (const n of ["createReadStream", "open", "opendirSync", "readdirSync", "readFile", "readFileSync"]) wrap(f, n, (a) => opened.push(at(a[0])))
  for (const n of ["appendFileSync", "chmodSync", "copyFileSync", "cpSync", "futimesSync", "linkSync", "lutimesSync", "mkdir", "mkdirSync", "rename", "renameSync", "rmdirSync", "rmSync", "symlinkSync", "truncateSync", "unlinkSync", "utimesSync", "writeFile", "writeFileSync", "writeSync"])
    wrap(f, n, (a) => wrote.push(`${n} ${at(a[0])}`))
  for (const n of ["exec", "execFile", "execFileSync", "execSync", "fork", "spawn", "spawnSync"]) wrap(c, n, (a) => started.push(String(a[0])))
  syncBuiltinESMExports()
  try {
    return { value: fn(), opened, wrote, started }
  } finally {
    for (const [o, name, real] of old) o[name] = real
    syncBuiltinESMExports()
  }
}

/** Puts another function in the place of one of `node:fs`, for everybody who uses it; gives what puts the real one back. */
export function swap<N extends "linkSync" | "openSync" | "watch" | "writeSync">(name: N, make: (real: (typeof fs)[N]) => (...a: any[]) => unknown): () => void {
  const f = createRequire(import.meta.url)("node:fs") as Record<string, unknown>
  const real = f[name] as (typeof fs)[N]
  const put = (fn: unknown): void => {
    f[name] = fn
    syncBuiltinESMExports()
  }
  put(make(real))
  return () => put(real)
}

/** Everything under a folder: path, kind, bytes, times. To show that nothing was written. */
export function footprint(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (p: string): void => {
    const st = fs.lstatSync(p, { bigint: true })
    out[path.relative(dir, p)] = `${st.mode} ${st.size} ${st.mtimeNs} ${st.ctimeNs} ${st.isFile() ? fs.readFileSync(p).toString("base64").slice(0, 4000) : ""}`
    if (st.isDirectory()) for (const n of fs.readdirSync(p)) walk(path.join(p, n))
  }
  walk(dir)
  return out
}
