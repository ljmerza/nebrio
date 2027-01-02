/**
 * Commits: how far a branch and what it follows are apart, which were made since a moment, and what each changed. All
 * from what is on this computer already; nothing is fetched.
 */
import type { IncompleteWhy } from "../../../codec/src/index.ts"
import { LOOK, REPO } from "../values.ts"
import type { Access } from "./access.ts"
import { NotPlain, Stop } from "./disk.ts"
import { FOLDER, LINK, readTree, SUBMODULE, type Commit } from "./objects.ts"
import type { Repository } from "./repo.ts"
import { pairMoves, Sides, type FileChange } from "./sides.ts"

/** Newest first; a commit's own date decides, and among the same the one that was put in first. */
class Queue {
  #heap: { at: number; no: number; id: string }[] = []
  #no = 0
  get size(): number {
    return this.#heap.length
  }
  put(at: number, id: string): void {
    const h = this.#heap
    h.push({ at, no: this.#no++, id })
    let i = h.length - 1
    while (i > 0) {
      const up = (i - 1) >> 1
      if (!this.#before(i, up)) break
      ;[h[i], h[up]] = [h[up]!, h[i]!]
      i = up
    }
  }
  #before(i: number, j: number): boolean {
    const a = this.#heap[i]!
    const b = this.#heap[j]!
    return a.at > b.at || (a.at === b.at && a.no < b.no)
  }
  take(): string | undefined {
    const h = this.#heap
    const top = h[0]
    const last = h.pop()
    if (!top || !last) return undefined
    if (h.length > 0) {
      h[0] = last
      for (let i = 0; ; ) {
        let m = i
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && this.#before(c, m)) m = c
        if (m === i) break
        ;[h[i], h[m]] = [h[m]!, h[i]!]
        i = m
      }
    }
    return top.id
  }
}

const LEFT = 1
const RIGHT = 2
const BOTH = 3
/** Looked at beyond where it seems to be decided, for commits whose clocks were wrong. */
const SLACK = 32

/** Every commit reachable from only one of two sides, each of one commit or of several. */
export function apart(repo: Repository, left: string | readonly string[], right: string | readonly string[] | undefined, max: number): { left: Set<string>; right: Set<string>; order: string[] } {
  const flags = new Map<string, number>()
  const q = new Queue()
  const commits = new Map<string, Commit>()
  const order: string[] = []
  /** In the queue and not common yet. */
  let open = 0
  const inQueue = new Map<string, number>()
  const mark = (id: string, f: number): void => {
    const had = flags.get(id) ?? 0
    if ((had | f) === had) return
    const now = had | f
    flags.set(id, now)
    const waiting = inQueue.get(id) ?? 0
    if (waiting > 0) {
      if (had !== BOTH && now === BOTH) open--
      return
    }
    let c = commits.get(id)
    if (!c) {
      repo.budget.check()
      if (commits.size >= max) throw new Stop("too_large")
      c = repo.commit(id)
      commits.set(id, c)
      order.push(id)
    }
    inQueue.set(id, 1)
    if (now !== BOTH) open++
    q.put(c.at, id)
  }
  for (const id of [left].flat()) mark(id, LEFT)
  for (const id of [right ?? []].flat()) mark(id, RIGHT)
  let slack = SLACK
  while (q.size > 0) {
    if (open === 0 && slack-- <= 0) break
    const id = q.take()!
    inQueue.delete(id)
    const f = flags.get(id)!
    if (f !== BOTH) open--
    for (const p of commits.get(id)!.parents) mark(p, f)
  }
  const l = new Set<string>()
  const r = new Set<string>()
  for (const [id, f] of flags) if (f === LEFT) l.add(id)
  else if (f === RIGHT) r.add(id)
  return { left: l, right: r, order }
}

export function aheadBehind(repo: Repository, head: string, upstream: string): { ahead: number; behind: number } {
  if (head === upstream) return { ahead: 0, behind: 0 }
  const a = apart(repo, head, upstream, REPO.apart)
  return { ahead: a.left.size, behind: a.right.size }
}

export interface CommitRow {
  id: string
  commit: Commit
}

/**
 * The commits to list, newest first. `notFrom`: those reachable from there are left out (where `HEAD` was when the
 * session began). `since`: only those dated from then on (seconds), when that isn't known. They are put in `out` as they
 * are found, so those before one that can't be read aren't lost.
 */
export function commitsOf(repo: Repository, head: string, o: { notFrom?: string; since?: number; max: number }, out: CommitRow[] = []): CommitRow[] {
  let left: Set<string> | undefined
  if (o.notFrom !== undefined) {
    if (o.notFrom === head) return out
    left = apart(repo, head, o.notFrom, REPO.beganApart).left
  }
  const q = new Queue()
  const seen = new Set<string>([head])
  q.put(repo.commit(head).at, head)
  while (q.size > 0 && out.length < o.max) {
    repo.budget.check()
    const id = q.take()!
    const commit = repo.commit(id)
    if (left && !left.has(id)) continue
    if (o.since !== undefined && commit.at < o.since) continue
    out.push({ id, commit })
    for (const p of commit.parents) {
      if (seen.has(p) || (left && !left.has(p))) continue
      seen.add(p)
      q.put(repo.commit(p).at, p)
    }
  }
  return out
}

/**
 * What a commit changed against its first parent (for the first one: everything it has). Files past the most that are
 * listed are only counted, in `more`, for whoever asks for that.
 */
export function commitChanges(repo: Repository, commit: Commit, access: Access, sides: Sides, more?: { files: number }): FileChange[] {
  const parent = commit.parents[0] !== undefined ? repo.commit(commit.parents[0]).tree : undefined
  return pairMoves(treeChanges(repo, parent, commit.tree, access, more), sides)
}

/** From one tree to another, file by file; what moved is one that went and one that came. */
export function treeChanges(repo: Repository, from: string | undefined, to: string | undefined, access: Access, more?: { files: number }): FileChange[] {
  const out: FileChange[] = []
  const add = (c: FileChange): void => {
    if (out.length >= REPO.commitFiles) {
      if (!more) throw new Stop("too_many_files")
      more.files++
      return
    }
    let closed = access.why(c.path)
    for (const s of [c.before, c.after])
      if (!closed && s?.mode === LINK) closed = access.link(c.path, repo.objects.need(s.id!, "blob").toString("latin1"))
    out.push(closed ? { ...c, closed } : c)
  }
  const walk = (a: string | undefined, b: string | undefined, dir: string): void => {
    if (a === b) return
    repo.budget.check()
    const A = a === undefined ? [] : readTree(repo.objects.need(a, "tree"))
    const B = b === undefined ? [] : readTree(repo.objects.need(b, "tree"))
    const old = new Map(A.map((t) => [t.name, t]))
    const p = (name: string): string => (dir === "" ? name : `${dir}/${name}`)
    for (const t of B) {
      repo.budget.tick()
      const o = old.get(t.name)
      old.delete(t.name)
      if (o && o.id === t.id && o.mode === t.mode) continue
      const tDir = t.mode === FOLDER
      const oDir = o?.mode === FOLDER
      if (tDir || oDir) walk(oDir ? o!.id : undefined, tDir ? t.id : undefined, p(t.name))
      const before = o && !oDir ? { mode: o.mode, id: o.id } : undefined
      const after = !tDir ? { mode: t.mode, id: t.id } : undefined
      if (before || after) add({ path: p(t.name), how: before ? (after ? "changed" : "removed") : "made", ...(before ? { before } : {}), ...(after ? { after } : {}) })
    }
    for (const o of old.values()) {
      if (o.mode === FOLDER) walk(o.id, undefined, p(o.name))
      else add({ path: p(o.name), how: "removed", before: { mode: o.mode, id: o.id } })
    }
  }
  walk(from, to, "")
  return out
}

export interface CommitCounts {
  files: number
  added: number
  removed: number
  /** Not every file could be counted: the numbers are what was. */
  partly?: IncompleteWhy
  /** The first files below `prefix` that may be opened, raw, from the repository's first folder; closed ones aren't among them. */
  named: string[]
  /** The commit changed a link. Where one leads can change without the commit doing so: not to be remembered (NS-4). */
  links: boolean
}

/** A closed file counts as a file; its lines aren't in the numbers (NS-4), nor is its name among the named. */
export function countCommit(repo: Repository, commit: Commit, access: Access, sides: Sides, prefix = ""): CommitCounts {
  const more = { files: 0 }
  const files = commitChanges(repo, commit, access, sides, more)
  const out: CommitCounts = { files: files.length + more.files, added: 0, removed: 0, ...(more.files > 0 ? { partly: "too_many_files" as const } : {}), named: [], links: false }
  for (const c of files) {
    if (c.before?.mode === LINK || c.after?.mode === LINK) out.links = true
    if (!c.closed && out.named.length < LOOK.commitPaths && (prefix === "" || c.path.startsWith(`${prefix}/`))) out.named.push(c.path)
    if (c.closed || c.after?.mode === SUBMODULE || c.before?.mode === SUBMODULE) continue
    try {
      const m = sides.measure(c)
      if (m === "not_counted") out.partly ??= "too_large"
      else if (!("binary" in m)) {
        out.added += m.added
        out.removed += m.removed
      }
    } catch (e) {
      if (e instanceof NotPlain) continue
      throw e
    }
  }
  return out
}
