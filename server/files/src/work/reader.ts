/**
 * What a session on a copy did since the copy began, and how the real folder stands against it (DESIGN §10.3).
 * Reads with `changes`' own reader, and trusts the copy less than any folder: a session could write everything in it, its
 * `.git` too. So the copy must be a plain repository of its own, borrowing nothing, and where its history ends is where
 * the copy began, whatever it says itself.
 *
 * A file's place is judged as if it lay in the real folder, which is where it would go.
 */
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import type { CommitItem, IncompleteWhy, RealFolderNow } from "../../../codec/src/index.ts"
import { Access, type ClosedWhy } from "../changes/access.ts"
import { Budget, inside, NotPlain, Place, readAt, realOf, Stop, toBytes, toWords } from "../changes/disk.ts"
import { entryAt, fitsIndex, isPlain, racy, status } from "../changes/status.ts"
import { readIndex, type Index } from "../changes/gitindex.ts"
import { aheadBehind, commitChanges, commitsOf, countCommit, treeChanges, type CommitRow } from "../changes/history.ts"
import type { DiffResult } from "../changes/jobs.ts"
import { commitRow, incomplete, judgeOf, Kit, Names, page, shownPath, wholePath, whyOf } from "../changes/look.ts"
import { blobId, FOLDER, InTree, LINK, SUBMODULE } from "../changes/objects.ts"
import { findRepository, Repository, type Found } from "../changes/repo.ts"
import { pairMoves, remember, Sides, type FileChange, type Side } from "../changes/sides.ts"
import { errnoOf } from "../ports.ts"
import { countWords, wordFor } from "../words.ts"
import { checkModules, isGitsOwn, isModules, Unsound } from "./gitwrite.ts"
import { stamp } from "./hands.ts"
import { marksOf, ProtectedBy } from "./marks.ts"
import { NOTHING_FROM_HERE, ONLY_AS_A_BRANCH, STOPPED } from "./says.ts"
import { FILES, MB, REPO, WORK } from "../values.ts"
import type { Based, NotDone, WorkDiff, WorkJob, WorkRead, WorkRow } from "./types.ts"

/** Asked to stop from outside: a device was removed, the server stops. */
class Halt extends Error {
  constructor() {
    super("stopped")
    this.name = "Halt"
  }
}

/** What kept a job from being done, in a word of the contract's. */
export function notDone(e: unknown): NotDone {
  if (e instanceof Halt) return "stopped"
  if (e instanceof Unsound) return "unsound"
  if (e instanceof Stop) return e.why === "time" ? "time" : e.why === "too_large" || e.why === "too_many_files" ? "too_large" : "unreadable"
  if (e instanceof NotPlain) return "unreadable"
  switch (errnoOf(e)) {
    case "EDQUOT":
    case "ENOSPC":
      return "disk_full"
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return "no_permission"
    default:
      return "other"
  }
}

/** A budget that also ends when somebody says so. */
export class JobBudget extends Budget {
  readonly #flag: Int32Array | undefined
  constructor(ms: number, o: { stop?: SharedArrayBuffer | undefined; inflate?: number; read?: number }) {
    super(ms, o)
    this.#flag = o.stop ? new Int32Array(o.stop) : undefined
  }
  override check(): void {
    if (this.#flag && Atomics.load(this.#flag, 0) !== 0) throw new Halt()
    super.check()
  }
}

/** Kept between jobs of one thread. */
export class WorkKit extends Kit {}

/**
 * Whether a link stays inside the folder by its own words: up at its beginning only (its own folder is never a link, so
 * each step up is a true one), never past the first folder, never into `.git`.
 */
export function linkStays(rel: string, said: string): boolean {
  if (said === "" || said.startsWith("/") || said.includes("\0") || said.length > FILES.path) return false
  let depth = rel.split("/").length - 1
  let down = false
  for (const part of said.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (down || --depth < 0) return false
      continue
    }
    down = true
    if (part.toLowerCase() === ".git") return false
  }
  return true
}

/** What may be seen and brought, judged at the real folder's place. */
export class WorkAccess extends Access {
  /** A name git keeps for itself, however it is written: no commit can hold it, so it stays where it is and is named (SAFETY TS-75). */
  override why(rel: string): ClosedWhy | null {
    return super.why(rel) ?? (rel.split("/").some(isGitsOwn) ? "out_of_reach" : null)
  }
  override link(rel: string, said: string): ClosedWhy | null {
    const own = this.why(rel)
    if (own) return own
    if (isModules(path.posix.basename(rel))) return "out_of_reach"
    if (!linkStays(rel, said)) return "out_of_reach"
    // The real folder may have a link of its own on the way that leads out.
    const parts = path.posix.join(path.posix.dirname(rel), said).split("/").filter((x) => x !== "" && x !== ".")
    for (let i = 1; i <= parts.length; i++) {
      const at = this.root.at(parts.slice(0, i).join("/"))
      const real = realOf(at)
      if (real !== undefined && !inside(real, this.root.raw)) return "out_of_reach"
      if (real === undefined && isLink(at)) return "out_of_reach" // it leads somewhere that isn't there: nobody knows where to
    }
    return super.link(rel, said)
  }
}
function isLink(raw: string): boolean {
  try {
    return fs.lstatSync(Buffer.from(raw, "latin1"), { throwIfNoEntry: false })?.isSymbolicLink() === true
  } catch {
    return true
  }
}

export interface CopyOpen {
  repo: Repository
  access: WorkAccess
  sides: Sides
}

/** The copy, or null when it isn't there. */
export function openCopy(j: Pick<Based, "beganAtCommit" | "copy" | "judge" | "real">, budget: Budget, kit: Kit): CopyOpen | null {
  const root = Place.of(j.copy)
  if (realOf(root.raw) !== root.raw) return null
  const git = root.lstat(".git")
  if (git === undefined && root.lstat("") === undefined) return null
  if (!git?.isDirectory()) throw new Stop("repository_unsupported")
  const own = root.sub(".git")
  if (own.lstat("commondir")) throw new Stop("repository_unsupported")
  const found: Found = { root, prefix: "", own, common: own, worktree: false }
  const repo = new Repository(found, (p) => inside(toBytes(p), root.raw), budget, kit.objects, { objectMax: WORK.objectBytes, endsAt: new Set([j.beganAtCommit]) })
  if (repo.borrowsElsewhere) throw new Stop("repository_unsupported")
  const access = new WorkAccess(judgeOf(j.judge), Place.of(j.real))
  // What was worked out about files before isn't used: a session can set a file's times as it likes.
  return { repo, access, sides: new Sides(root, budget, repo.objects, remember(), WORK.copyBytes) }
}

/** A changed file: before the copy began against now. Never paired with one that went. */
export interface Net extends FileChange {
  committed: boolean
}

export interface Work {
  copy: CopyOpen
  head?: string
  /** Every commit, newest first. */
  commits: CommitRow[]
  net: Net[]
  /** What isn't committed, each file for itself; `sha256` of what it holds now. */
  open: { c: FileChange; sha256?: string }[]
  /** All that isn't committed is in `open`. */
  openWhole: boolean
  digest: string
  /** Changed files in all, also those past what is listed. */
  total: number
  /** Every change is known and in the digest, though they may be more than are compared one by one. */
  whole: boolean
  stopped?: IncompleteWhy
  leftOut?: number
}

/** A path in quotes, bytes that are no UTF-8 as lone surrogates, so that two names never read the same. */
export function quoted(raw: string): string {
  const words = toWords(raw)
  if (toBytes(words) === raw) return JSON.stringify(words)
  return JSON.stringify([...raw].map((c) => (c.charCodeAt(0) < 0x80 ? c : String.fromCharCode(0xdc00 + c.charCodeAt(0)))).join(""))
}

export const octal = (mode: number): string => mode.toString(8).padStart(6, "0")

/** SHA-256 of a file as it stands, read in parts. */
function sha256Of(place: Place, rel: string, budget: Budget): string {
  const h = place.open(rel, (fd, st) => {
    const x = createHash("sha256")
    for (let at = 0; at < st.size; ) {
      budget.check()
      const part = readAt(fd, at, Math.min(MB, st.size - at))
      if (part.length === 0) throw new NotPlain()
      x.update(part)
      at += part.length
    }
    return x.digest("hex")
  })
  if (h === undefined) throw new NotPlain()
  return h
}

/** Everything since the copy began. Throws `Stop` only when nothing at all can be told. */
export function gather(j: Pick<Based, "beganAtCommit" | "copy" | "judge" | "real">, budget: Budget, kit: Kit): Work | null {
  const copy = openCopy(j, budget, kit)
  if (!copy) return null
  const { repo, access, sides } = copy
  const began = repo.commit(j.beganAtCommit).tree
  const head = repo.head().id
  const w: Work = { copy, ...(head !== undefined ? { head } : {}), commits: [], net: [], open: [], openWhole: false, digest: "", total: 0, whole: false }
  const stop = (why: IncompleteWhy, leftOut?: number): void => {
    if (w.stopped !== undefined) return
    w.stopped = why
    if (leftOut !== undefined) w.leftOut = leftOut
  }
  const by = new Map<string, Net>()
  const more = { files: 0 }
  try {
    if (head !== undefined && head !== j.beganAtCommit) {
      commitsOf(repo, head, { notFrom: j.beganAtCommit, max: WORK.commitsAll + 1 }, w.commits)
      if (w.commits.length > WORK.commitsAll) stop("too_large")
    }
    const now = head === undefined ? undefined : repo.commit(head).tree
    for (const c of now === began ? [] : treeChanges(repo, began, now, access, more)) by.set(c.path, { ...c, committed: true })
  } catch (e) {
    stop(whyOf(e))
  }
  const s = status(repo, access, sides, "", head, { moves: false, named: true })
  if (s.stopped) stop(s.stopped, s.leftOut)
  w.openWhole = s.files !== undefined && s.stopped === undefined
  for (const c of s.files ?? []) {
    // Only what lies there can be brought: that a file "isn't there on purpose" is the copy's own word.
    const after = c.after && !c.after.now && c.after.mode !== SUBMODULE && c.after.mode !== FOLDER ? undefined : c.after
    const { after: _a, ...rest } = c
    // Nor is the index believed when it says what a file holds.
    if (after?.now) delete after.id
    const change: FileChange = { ...rest, how: c.before ? (after ? "changed" : "removed") : "made", ...(after ? { after } : {}) }
    if (!change.before && !after) continue
    w.open.push({ c: change })
    const had = by.get(c.path)
    const before = had ? had.before : c.before
    const closed = had?.closed ?? c.closed
    by.delete(c.path)
    if (!before && !after) continue
    by.set(c.path, {
      path: c.path, how: before ? (after ? "changed" : "removed") : "made", committed: false,
      ...(before ? { before } : {}), ...(after ? { after } : {}), ...(closed ? { closed } : {}),
    })
  }
  const order = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  if (by.size + more.files > WORK.files) stop("too_many_files", by.size + more.files - WORK.files)
  try {
    for (const c of by.values()) {
      // Changed and changed back: nothing is different from where it began.
      if (c.before && c.after && !c.closed && c.before.mode === c.after.mode && w.stopped === undefined) {
        const id = c.after.now ? sides.idNow(c.path, c.after) : c.after.id
        if (id !== undefined && id === c.before.id) by.delete(c.path)
      }
    }
    if (w.stopped === undefined || (w.stopped === "too_many_files" && more.files === 0 && w.openWhole)) {
      for (const o of w.open) {
        const { c } = o
        if (c.closed || !c.after?.now) continue
        try {
          if ((c.after.size ?? 0) > WORK.objectBytes) throw new NotPlain()
          o.sha256 = c.after.mode === LINK ? createHash("sha256").update(sides.read(c.path, c.after, REPO.lineBytes)).digest("hex") : sha256Of(repo.found.root, c.path, budget)
        } catch (e) {
          if (!(e instanceof NotPlain)) throw e
          // One file nobody may read, or larger than any commit of ours holds, costs only itself: it stays here and is named.
          c.closed = "out_of_reach"
          const n = by.get(c.path)
          if (n) n.closed = "out_of_reach"
        }
      }
      for (const c of [...by.values(), ...w.open.map((o) => o.c)]) if (unsoundModules(c, sides)) c.closed = "out_of_reach"
      w.whole = true
    }
  } catch (e) {
    stop(whyOf(e))
  }
  w.net = [...by.values()].sort(order)
  w.total = by.size + more.files
  w.open.sort((a, b) => order(a.c, b.c))
  w.digest = digestOf(j.beganAtCommit, w)
  return w
}

/**
 * PROTOCOL §11.2. A file not committed is one line: its path, how it changed (each file for itself: one that moved went
 * here and came there), its mode in six octal digits and what it holds. Of a closed file, which is never read and never
 * brought, and of one that is gone, `-`; of a repository inside, the commit it points to.
 */
export function digestOf(began: string, w: Pick<Work, "commits" | "open">): string {
  const lines = [began, ...w.commits.map((c) => c.id).reverse()]
  for (const { c, sha256 } of w.open) {
    const what = c.closed || !c.after ? "-" : (sha256 ?? c.after.id ?? "-")
    lines.push(`${quoted(c.path)} ${c.how} ${octal(c.after?.mode ?? 0)} ${what}`)
  }
  return createHash("sha256").update(lines.join("\n")).digest("hex")
}

/** Whether this is a list of sub-repositories that git wouldn't take: one that would make it run something is refused by every place. */
export function unsoundModules(c: FileChange, sides: Sides): boolean {
  if (c.closed || !c.after || !isPlain(c.after.mode) || !isModules(path.posix.basename(c.path))) return false
  try {
    checkModules(path.posix.basename(c.path), sides.read(c.path, c.after, MB))
    return false
  } catch (e) {
    if (e instanceof Unsound || e instanceof NotPlain || (e instanceof Stop && e.why === "too_large")) return true
    throw e
  }
}

/** Files that can be laid somewhere: not closed, and plain files or links on both sides. */
export function bringable(c: FileChange): boolean {
  const ok = (s: Side | undefined): boolean => s === undefined || isPlain(s.mode) || s.mode === LINK
  return !c.closed && ok(c.before) && ok(c.after)
}

/** The same list with what moved joined, for showing. */
export function joined(w: Work): Net[] {
  const list = w.net.map((c) => ({ ...c }))
  const open = new Set(w.net.filter((c) => !c.committed).map((c) => c.path))
  try {
    pairMoves(list, w.copy.sides)
  } catch (e) {
    whyOf(e)
    return w.net
  }
  const from = new Set(list.map((c) => c.from).filter((x) => x !== undefined))
  return list.filter((c) => !(c.how === "removed" && from.has(c.path))).map((c) => ({ ...c, committed: !open.has(c.path) && (c.from === undefined || !open.has(c.from)) }))
}

/** Every file any of these commits has otherwise than where the copy began, and why it is closed if it is. */
export function writtenIn(copy: CopyOpen, began: string, commits: readonly CommitRow[]): Map<string, ClosedWhy | undefined> {
  const out = new Map<string, ClosedWhy | undefined>()
  const from = copy.repo.commit(began).tree
  for (const to of new Set(commits.map((c) => c.commit.tree))) for (const c of treeChanges(copy.repo, from, to, copy.access)) out.set(c.path, out.get(c.path) ?? c.closed)
  return out
}

/** What a person leaves out, named as it was shown: raw paths, one that moved with where it came from; and their names. */
export function leftOut(rows: readonly Net[], leaveOut: readonly string[]): { out: Set<string>; names: string[] } | { missing: string } {
  const out = new Set<string>()
  const names: string[] = []
  for (const name of new Set(leaveOut)) {
    const hit = rows.filter((c) => c.path === toBytes(name) || shownPath(c.path) === name)
    if (hit.length === 0) return { missing: name }
    for (const c of hit) {
      out.add(c.path)
      if (c.from !== undefined) out.add(c.from)
      names.push(shownPath(c.path))
    }
  }
  return { out, names }
}

// ---------------------------------------------------------------------------------------------------------------------
// The real folder.

export interface ProjectNow {
  now: RealFolderNow
  head?: string
  branch?: string
  /** What stood at each place the work touches, by its stamp. */
  stamps: Map<string, string>
  repo?: Repository
}

/** The real repository, opened as `changes` opens any; null when the folder isn't there. */
export function openReal(real: string, judge: Based["judge"], budget: Budget, kit: Kit, objectMax?: number): Repository | null {
  const place = Place.of(real)
  if (place.lstat("") === undefined) return null
  if (realOf(place.raw) !== place.raw) throw new Stop("repository_unsupported")
  const j = judgeOf(judge)
  const may = (p: string): boolean => j.judgeReal(p, "view").open
  const found = findRepository(place, may)
  if (!found || found.prefix !== "" || found.root.raw !== place.raw) throw new Stop("repository_unsupported")
  return new Repository(found, may, budget, kit.objects, objectMax !== undefined ? { objectMax } : {})
}

export function readProjectNow(j: Pick<Based, "beganAtCommit" | "judge" | "real">, w: Work, budget: Budget, kit: Kit): ProjectNow {
  const stamps = new Map<string, string>()
  const rest = { folder: shownPath(toBytes(j.real)), sameFiles: [], sameFilesTotal: 0 }
  const marked = (state: RealFolderNow["state"], more: unknown[]): string => createHash("sha256").update(JSON.stringify([j.real, state, ...more])).digest("hex").slice(0, 40)
  const cannot = (r: { head?: string; branch?: string }): ProjectNow => ({
    now: { ...rest, state: "cannot_tell", ...(r.branch !== undefined ? { branch: shownPath(r.branch).slice(0, 255) } : {}), mark: marked("cannot_tell", [r.head ?? "", r.branch ?? ""]) }, ...r, stamps,
  })
  let at: { id?: string; branch?: string } = {}
  let repo: Repository | null = null
  try {
    repo = openReal(j.real, j.judge, budget, kit, WORK.objectBytes)
    if (!repo) return { now: { ...rest, state: "gone", mark: marked("gone", []) }, stamps }
    at = repo.head()
    const known = { ...(at.id !== undefined ? { head: at.id } : {}), ...(at.branch !== undefined ? { branch: at.branch } : {}) }
    if (w.stopped !== undefined || at.id === undefined) return { ...cannot(known), repo }
    const words = stand(repo, at.id, j.beganAtCommit, w, budget, stamps)
    let commitsSince: number | undefined
    try {
      const r = repo
      const id = at.id
      commitsSince = at.id === j.beganAtCommit ? 0 : budget.within(0.5, () => aheadBehind(r, id, j.beganAtCommit).ahead)
    } catch (e) {
      whyOf(e) // not counted
    }
    const same = [...words].filter(([, s]) => s !== "=")
    const state = same.length > 0 ? "same_files" : at.id === j.beganAtCommit ? "as_it_was" : "moved_on"
    return {
      now: {
        ...rest, state, ...(at.branch !== undefined ? { branch: shownPath(at.branch).slice(0, 255) } : {}), ...(commitsSince !== undefined ? { commitsSince } : {}),
        sameFiles: same.slice(0, WORK.listed).map(([p]) => shownPath(p)), sameFilesTotal: same.length,
        mark: marked(state, [at.id, at.branch ?? "", commitsSince ?? "", same.map(([p, s]) => [p, s])]),
      },
      ...known, stamps, repo,
    }
  } catch (e) {
    whyOf(e)
    return { ...cannot({ ...(at.id !== undefined ? { head: at.id } : {}), ...(at.branch !== undefined ? { branch: at.branch } : {}) }), ...(repo ? { repo } : {}) }
  }
}

/** Of each place the work touches: `=` when it is as it was where the copy began, committed and not; else a word for how it is. */
function stand(repo: Repository, head: string, began: string, w: Work, budget: Budget, stamps: Map<string, string>): Map<string, string> {
  const root = repo.found.root
  const touched = w.net.filter(bringable)
  const goes = new Set(touched.filter((c) => c.before && !c.after).map((c) => c.path))
  const sides = new Sides(root, budget, repo.objects, remember(), WORK.copyBytes)
  let index: Index
  let indexAt: fs.Stats | undefined
  try {
    indexAt = repo.found.own.open("index", (_fd, st) => st)
    const b = indexAt ? repo.found.own.read("index", REPO.indexBytes) : undefined
    index = b ? readIndex(b, budget) : { entries: [], trees: new Map() }
  } catch (e) {
    if (e instanceof NotPlain) throw new Stop("index_unreadable")
    throw e
  }
  const exec = repo.config.get("core.filemode")?.toLowerCase() !== "false"
  const alike = (a: number, b: number): boolean => a === b || (!exec && isPlain(a) && isPlain(b))
  const last = head === began ? undefined : new InTree(repo.objects, repo.commit(head).tree)
  /** Whether everything in a folder is something the work takes away. */
  const onlyGoes = (dir: string): boolean =>
    (root.list(dir) ?? []).every((n) => {
      budget.check()
      return n.kind === "folder" ? onlyGoes(`${dir}/${n.name}`) : goes.has(`${dir}/${n.name}`)
    })
  const word = (c: Net): string => {
    const { path: p, before } = c
    if (last) {
      const came = last.at(p)
      if (before ? !came || came.id !== before.id || came.mode !== before.mode : came) return `committed ${came?.id ?? "-"} ${came?.mode ?? 0}`
    }
    const e = entryAt(index.entries, p)
    if (before ? !e || e.conflict || e.id !== before.id || !alike(e.mode, before.mode) : e) return `staged ${e?.id ?? "-"} ${e?.mode ?? 0}`
    // On the way there only folders: a link may stand for one, but nothing is written through it.
    const parts = p.split("/")
    for (let i = 1; i < parts.length; i++) {
      const up = parts.slice(0, i).join("/")
      const st = root.lstat(up)
      if (st === undefined || (!st.isDirectory() && goes.has(up))) {
        stamps.set(p, "-")
        return before ? "removed" : "="
      }
      if (!st.isDirectory()) return `in the way ${up}`
    }
    const st = root.lstat(p)
    stamps.set(p, stamp(fs.lstatSync(root.bytes(p), { bigint: true, throwIfNoEntry: false })))
    if (!st) return before ? "removed" : "="
    if (st.isDirectory()) return !before && onlyGoes(p) ? "=" : "a folder"
    const now: Side = { mode: st.isSymbolicLink() ? LINK : st.mode & 0o100 ? 0o100755 : 0o100644, now: true, size: st.size }
    const other = (): string => `now ${stamps.get(p)}`
    if (!before || !(st.isFile() || st.isSymbolicLink())) return other()
    if (!alike(now.mode, before.mode)) return other()
    if (now.mode === LINK) return blobId(Buffer.from(root.link(p) ?? "\0", "latin1")) === before.id ? "=" : other()
    if (fitsIndex(e!, st) === "same" && !racy(e!, indexAt)) return "="
    return sides.idNow(p, now) === before.id || sides.isPointedAt(p, before.id!) ? "=" : other()
  }
  const out = new Map<string, string>()
  for (const c of touched) {
    budget.check()
    try {
      out.set(c.path, word(c))
    } catch (e) {
      if (!(e instanceof NotPlain)) throw e
      out.set(c.path, "not to be read")
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// As it is given back.

const newBudget = (within: number, stop: SharedArrayBuffer | undefined): JobBudget => new JobBudget(within, { stop, inflate: WORK.lookBytes, read: WORK.lookBytes })

export function readWork(j: Extract<WorkJob, { kind: "read" }>, kit: Kit): WorkRead | { r: "gone" } {
  const budget = newBudget(j.within, j.stop)
  let w: Work | null
  try {
    w = budget.within(0.6, () => gather(j, budget, kit))
  } catch (e) {
    const why = whyOf(e)
    return {
      r: "read", commits: [], commitsTotal: 0, files: [], filesTotal: 0, bringable: 0, marked: [], closed: [], digest: createHash("sha256").update(j.beganAtCommit).digest("hex"),
      real: { folder: shownPath(toBytes(j.real)), state: "cannot_tell", sameFiles: [], sameFilesTotal: 0, mark: "cannot-tell" }, incomplete: cut(why, undefined, false),
    }
  }
  if (!w) return { r: "gone" }
  const real = budget.within(0.5, () => readProjectNow(j, w, budget, kit))
  const byPath = budget.within(0.3, () => joined(w))
  const inRepository = repositoriesIn(w)
  const by = new ProtectedBy(j.protects)
  // Marked ones first, then by path.
  const rows = byPath.slice(0, WORK.named).map((c) => ({ c, row: rowOf(c, w, inRepository, by) }))
  const ordered = [...rows.filter((x) => x.row.marks.length > 0), ...rows.filter((x) => x.row.marks.length === 0)]
  const list = ordered.slice(0, WORK.files).map((x) => x.c)
  const files = ordered.slice(0, WORK.files).map((x) => x.row)
  let counting = w.stopped === undefined
  const count = (fn: () => void): void => {
    if (!counting) return
    try {
      fn()
    } catch (e) {
      whyOf(e)
      counting = false // the rest stays without numbers; nothing is missing from the work for that
    }
  }
  budget.within(0.6, () =>
    list.forEach((c, i) =>
      count(() => {
        const row = files[i]!
        if (c.closed || row.repository) return
        const m = w.copy.sides.measure(c)
        if (m === "not_counted") return
        if ("binary" in m) row.binary = true
        else Object.assign(row, m)
      }),
    ),
  )
  const commits: CommitItem[] = []
  let stopped = w.stopped
  const names = new Names()
  const closed = new Set(w.net.filter((c) => c.closed).map((c) => shownPath(c.path)))
  try {
    for (const c of w.commits.slice(-WORK.commits).reverse()) {
      const n = countCommit(w.copy.repo, c.commit, w.copy.access, w.copy.sides)
      commits.push(commitRow(c.id, c.commit.firstLine, c.commit.at, n, names.of(n.named, "", closed)))
    }
  } catch (e) {
    stopped ??= whyOf(e)
  }
  return {
    r: "read", commits, commitsTotal: w.commits.length, files, filesTotal: w.total - (w.net.length - byPath.length),
    bringable: rows.filter((x) => bringable(x.c)).length, // What stays here whatever is chosen stands in the other list, links that lead out and sub-repositories too: no name is ever in both.
    marked: ordered.filter((x) => x.row.marks.length > 0 && bringable(x.c)).map((x) => x.row.path), closed: rows.filter((x) => !bringable(x.c)).map((x) => x.row.path),
    digest: w.digest, real: real.now, ...(stopped !== undefined ? { incomplete: cut(stopped, w.leftOut, w.whole) } : {}),
  }
}

function cut(why: IncompleteWhy, leftOut: number | undefined, whole: boolean): NonNullable<WorkRead["incomplete"]> {
  const n = leftOut !== undefined && leftOut > 0 ? leftOut : undefined
  const first = why === "time" ? STOPPED : why === "too_many_files" ? `Stopped after ${countWords(WORK.files)} files${n !== undefined ? `; ${countWords(n)} not compared` : ""}.` : incomplete(why).says
  return { why, says: `${first} ${why === "too_many_files" && whole ? ONLY_AS_A_BRANCH : NOTHING_FROM_HERE}`, ...(n !== undefined ? { leftOut: n } : {}) }
}

/**
 * Folders that git would take for a repository by what is in them, whatever they are called (SAFETY TS-112): `HEAD` with `objects`
 * and `refs`, or `HEAD` with `commondir`. As they lie in the copy, or as the work would lay them.
 */
function repositoriesIn(w: Work): (raw: string) => boolean {
  const root = w.copy.repo.found.root
  const names = new Set<string>()
  for (const c of w.net) if (c.after) for (let p = c.path; p !== ""; p = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "") names.add(p.toLowerCase())
  const known = new Map<string, boolean>()
  const isOne = (dir: string): boolean => {
    let is = known.get(dir)
    if (is === undefined) {
      const has = (n: string): boolean => names.has(`${dir}/${n}`.toLowerCase()) || root.lstat(`${dir}/${n}`) !== undefined
      known.set(dir, (is = has("HEAD") && ((has("objects") && has("refs")) || has("commondir"))))
    }
    return is
  }
  return (raw) => {
    for (let cut = raw.indexOf("/"); cut > 0; cut = raw.indexOf("/", cut + 1)) if (isOne(raw.slice(0, cut))) return true
    return false
  }
}

function rowOf(c: Net, w: Work, inRepository: (raw: string) => boolean, by: ProtectedBy): WorkRow {
  const st = c.after?.now && !c.closed ? w.copy.repo.found.root.lstat(c.path) : undefined
  const row = {
    path: shownPath(c.path), how: c.how, ...(c.from !== undefined ? { from: shownPath(c.from) } : {}), binary: false,
    closed: c.closed !== undefined, ...(c.closed ? { closedWhy: c.closed } : {}), committed: c.committed,
    leadsOut: c.closed === "out_of_reach" && c.after?.mode === LINK && w.copy.access.why(c.path) === null,
    moreRights: st?.isFile() === true && (st.mode & 0o6000) !== 0,
    repository: c.before?.mode === SUBMODULE || c.after?.mode === SUBMODULE,
    inRepository: inRepository(c.path),
  }
  // By the whole name, however it is shown.
  return { ...row, marks: marksOf({ ...row, path: wholePath(c.path), ...(c.from !== undefined ? { from: wholePath(c.from) } : {}) }, by) }
}

export function diffWork(j: Extract<WorkJob, { kind: "work_diff" }>, kit: Kit): WorkDiff {
  const budget = newBudget(j.within, j.stop)
  try {
    const w = gather(j, budget, kit)
    if (!w) return { r: "no_copy" }
    if (w.stopped !== undefined) return { r: "cant", why: w.stopped }
    if (w.digest !== j.digest) return { r: "stale" }
    const { repo, access, sides } = w.copy
    let list: FileChange[]
    const more = { files: 0 }
    if (j.side.kind === "commit") {
      const { commit } = j.side
      const row = w.commits.find((c) => c.id === commit)
      if (!row) return { r: "gone", what: "commit" }
      list = commitChanges(repo, row.commit, access, sides, more)
    } else list = joined(w)
    const c = list.find((x) => x.path === toBytes(j.path)) ?? list.find((x) => shownPath(x.path) === j.path)
    if (c) return page(c, "", sides, budget) as DiffResult
    const closed = access.why(toBytes(j.path))
    if (!closed && more.files > 0) return { r: "cant", why: "too_many_files" }
    return { r: "view", view: closed ? { kind: "closed", path: j.path, how: "changed", why: wordFor(closed) } : { kind: "unchanged", path: j.path } }
  } catch (e) {
    return { r: "cant", why: whyOf(e) }
  }
}
