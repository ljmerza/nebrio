/** A real folder, a copy made of it by the code itself, and a session that works in the copy as git and an agent would. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import type { JudgeFacts } from "../../src/changes/jobs.ts"
import type { Hook } from "../../src/work/bring.ts"
import { bring, settle, undo } from "../../src/work/bring.ts"
import { makeCopy } from "../../src/work/copy.ts"
import { makePatch } from "../../src/work/patch.ts"
import { diffWork, readWork, WorkKit } from "../../src/work/reader.ts"
import type { BringWay, Bringing, CopyAt, CopyMade, PatchMade, Protects, Undone, WorkDiff, WorkRead } from "../../src/work/types.ts"
import { WORK } from "../../src/values.ts"
import { bench, type Bench } from "../changes/kit.ts"
import { GitMaker, type Files } from "../changes/git-maker.ts"

process.umask(0o022)

export interface Desk {
  b: Bench
  real: GitMaker
  /** `copies/<sessionId>`. */
  keep: string
  copyTo(folder?: string, o?: { to?: string; max?: number }): CopyMade
  /** The copy as a repository to work in; made by `begin`. */
  copy: GitMaker
  at: CopyAt
  /** The real folder with these files committed, and the copy of it. */
  begin(files: Files): void
  read(protects?: Protects): WorkRead
  diff(p: string, digest: string, commit?: string): WorkDiff
  /** Brought and noted, as the server does; without the moment, which only has to be one. */
  bring(how: BringWay, o?: { seen?: WorkRead; hook?: Hook; ms?: number; stop?: SharedArrayBuffer }): Bringing
  undo(hook?: Hook): Undone
  /** What the server does once it has noted a bringing. */
  settle(): Undone
  patch(max?: number): PatchMade
  patchFile: string
  done(): Promise<void>
}

export async function desk(): Promise<Desk> {
  const b = await bench()
  const keep = path.join(b.root, "state", "copies", "s-1")
  fs.mkdirSync(keep, { recursive: true })
  const real = GitMaker.init(path.join(b.code, "orchard"))
  const d: Desk = {
    b, real, keep, copy: undefined as never, at: undefined as never, patchFile: path.join(b.root, "state", "s-1.patch"),
    copyTo: (folder = real.root, o = {}) => makeCopy({ kind: "copy", judge: b.judge, ms: 20_000, within: 20_000, folder, to: o.to ?? path.join(keep, "orchard"), max: o.max ?? WORK.copyBytes }, new WorkKit()),
    begin(files) {
      real.begin(files)
      const m = d.copyTo()
      if (m.r !== "made") throw new Error(JSON.stringify(m))
      d.at = { copy: path.join(keep, "orchard"), real: m.real, beganAtCommit: m.beganAtCommit }
      d.copy = new GitMaker(d.at.copy)
    },
    read(protects = { kind: "none" }) {
      const r = readWork({ kind: "read", judge: b.judge, ms: 20_000, within: 20_000, protects, ...d.at }, new WorkKit())
      if (r.r !== "read") throw new Error(r.r)
      return r
    },
    diff: (p, digest, commit) => diffWork({ kind: "work_diff", judge: b.judge, ms: 20_000, within: 20_000, ...d.at, digest, path: p, side: commit !== undefined ? { kind: "commit", commit } : { kind: "began" } }, new WorkKit()),
    bring(how, o = {}) {
      const seen = o.seen ?? d.read()
      return untimed(bring({ kind: "bring", judge: b.judge, ms: 20_000, within: o.ms ?? 20_000, ...d.at, keep, digest: seen.digest, mark: seen.real.mark, how, ...(o.stop ? { stop: o.stop } : {}) }, new WorkKit(), o.hook), keep)
    },
    undo(hook) {
      return undo(keep, hook)
    },
    settle: () => settle(keep),
    patch: (max) => makePatch({ kind: "patch", judge: b.judge, ms: 20_000, within: 20_000, ...d.at, to: d.patchFile, max: max ?? WORK.patchBytes }, new WorkKit()),
    done: () => b.done(),
  }
  return d
}

/**
 * A server that is killed at a step, as a power cut would: a process of its own that sends itself SIGKILL there. False: it came
 * to its end before that step.
 */
export function killed(o: { way: "bring" | "undo"; step: string; n: number; keep: string; judge: JudgeFacts; at: CopyAt; digest?: string; mark?: string }): boolean {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("./killed.ts", import.meta.url)), JSON.stringify(o)], { env: {}, encoding: "utf8", timeout: 20_000 })
  assert.ok(r.signal === "SIGKILL" || r.stdout === "came to its end", r.stderr)
  return r.signal === "SIGKILL"
}

/** Takes the moment out of a result after looking at it; with `keep`, notes the bringing as done. */
export function untimed<T extends object>(made: T, keep?: string): T {
  if (!("r" in made) || made.r !== "brought") return made
  const { at, ...rest } = made as unknown as T & { at: number }
  assert.ok(Number.isSafeInteger(at) && at > 0)
  if (keep) settle(keep)
  return rest as T
}

export const onTop = (...leaveOut: string[]): BringWay => ({ kind: "on_top", leaveOut })

/** What the session commits: files on the disk, the commit, the index. */
export function commit(g: GitMaker, files: Files, message = "Work"): string {
  g.checkout(files)
  const id = g.commit(files, message)
  g.index(files)
  return id
}

/** Every file below a folder but `.git`: rights and contents, links by what they say. */
export function tree(dir: string, o: { git?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (p: string): void => {
    for (const n of fs.readdirSync(p).sort()) {
      const full = path.join(p, n)
      const rel = path.relative(dir, full)
      if (rel === ".git" && !o.git) continue
      const st = fs.lstatSync(full)
      if (st.isDirectory()) walk(full)
      else out[rel] = st.isSymbolicLink() ? `-> ${fs.readlinkSync(full)}` : `${(st.mode & 0o7777).toString(8)} ${fs.readFileSync(full, "latin1")}`
    }
  }
  walk(dir)
  return out
}

export const rows = (r: WorkRead): string[] =>
  r.files.map((f) => `${f.how} ${f.path}${f.from ? `<${f.from}` : ""}${f.added !== undefined ? ` +${f.added} -${f.removed}` : ""}${f.binary ? " binary" : ""}${f.closed ? ` closed:${f.closedWhy}` : ""}${f.committed ? "" : " open"}${f.leadsOut ? " out" : ""}${f.moreRights ? " rights" : ""}`)
