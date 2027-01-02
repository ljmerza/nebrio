/**
 * What isn't committed in a folder, whoever did it: the last commit against the files as they stand now, staged or not
 * (PROTOCOL §10.1), and the files git isn't told of yet. Size and times first, contents only where they differ
 * (DESIGN §9.1). A look that runs out of time gives what it found and says so.
 */
import type { IncompleteWhy } from "../../../codec/src/index.ts"
import type { Stats } from "node:fs"
import { REPO } from "../values.ts"
import { Access } from "./access.ts"
import { NotPlain, Stop } from "./disk.ts"
import { readIndex, type Index, type IndexEntry } from "./gitindex.ts"
import { ignored, readIgnore, type Rules } from "./ignore.ts"
import { FOLDER, LINK, readTree, SUBMODULE } from "./objects.ts"
import type { Repository } from "./repo.ts"
import { pairMoves, signature, Sides, type FileChange, type Side } from "./sides.ts"

export interface Status {
  /** By path; undefined: nothing can be told (the index can't be read). */
  files?: FileChange[]
  stopped?: IncompleteWhy
  /** Files not compared, when that is known. */
  leftOut?: number
}

const isUnder = (p: string, dir: string): boolean => dir === "" || p === dir || p.startsWith(dir + "/")

/** Where `path` would stand in the sorted entries. */
function lowerBound(entries: IndexEntry[], path: string, lo = 0, hi = entries.length): number {
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (entries[m]!.path < path) lo = m + 1
    else hi = m
  }
  return lo
}
/** The entries inside a folder. */
function rangeOf(entries: IndexEntry[], dir: string, lo = 0, hi = entries.length): [number, number] {
  if (dir === "") return [lo, hi]
  const from = lowerBound(entries, dir + "/", lo, hi)
  return [from, lowerBound(entries, dir + "0", from, hi)] // "0" comes right after "/"
}

/** `prefix`: only what is in this folder (raw, "" for all). `moves: false`: what moved stays one that went and one that came. */
export function status(repo: Repository, access: Access, sides: Sides, prefix: string, headId: string | undefined, o: { moves?: boolean; /** Folders that can't be opened are named as closed, and not passed over as git does. */ named?: boolean } = {}): Status {
  const { root, own } = repo.found
  const budget = repo.budget
  let index: Index
  let indexAt: Stats | undefined
  try {
    const got = own.open("index", (_fd, st) => st)
    indexAt = got
    const b = got ? own.read("index", REPO.indexBytes) : undefined
    index = b ? readIndex(b, budget) : { entries: [], trees: new Map() }
  } catch (e) {
    if (e instanceof NotPlain) return { stopped: "index_unreadable" }
    if (e instanceof Stop) return { stopped: e.why }
    throw e
  }
  const { entries } = index
  const exec = repo.config.get("core.filemode")?.toLowerCase() !== "false"
  const [first, end] = prefix === "" ? [0, entries.length] : rangeOf(entries, prefix)
  /** What the last commit has where it isn't what the index has; null: nothing. */
  const headHas = new Map<string, Side | null>()
  const out: FileChange[] = []
  const done = (r: Omit<Status, "files"> = {}): Status => {
    let files = out
    let stopped = r.stopped
    if (!stopped)
      try {
        if (o.moves !== false) files = pairMoves(out, sides)
      } catch (e) {
        if (!(e instanceof Stop)) throw e
        stopped = e.why
      }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    return { files, ...(stopped ? { stopped } : {}), ...(r.leftOut !== undefined ? { leftOut: r.leftOut } : {}) }
  }
  let compared = 0
  const stoppedBy = (e: unknown): Status => {
    if (e instanceof Stop) return done({ stopped: e.why, ...(e.why === "time" && end - first > compared ? { leftOut: end - first - compared } : {}) })
    throw e
  }

  try {
    if (headId !== undefined) headAgainstIndex(repo, index, repo.commit(headId).tree, prefix, headHas)
    else for (let i = first; i < end; i++) headHas.set(entries[i]!.path, null)
  } catch (e) {
    // Without the last commit's list there is nothing to compare with.
    if (e instanceof Stop) return { stopped: e.why, ...(e.why === "time" ? { leftOut: end - first } : {}) }
    throw e
  }

  // ---- files git knows ----
  const real = new Map<string, boolean>([["", true]])
  /** Whether a folder and all above it are folders of their own, not links. */
  const realFolder = (dir: string): boolean => {
    const had = real.get(dir)
    if (had !== undefined) return had
    const cut = dir.lastIndexOf("/")
    const ok = realFolder(cut < 0 ? "" : dir.slice(0, cut)) && root.lstat(dir)?.isDirectory() === true
    real.set(dir, ok)
    return ok
  }
  const add = (c: FileChange): void => {
    if (out.length >= REPO.changed) throw new Stop("too_many_files")
    out.push(c)
  }
  const sameSide = (a: Side, b: Side): boolean => a.id !== undefined && a.id === b.id && (a.mode === b.mode || (!exec && isPlain(a.mode) && isPlain(b.mode)))
  const look = (path: string, before: Side | null, e: IndexEntry | undefined): void => {
    const cut = path.lastIndexOf("/")
    const st = realFolder(cut < 0 ? "" : path.slice(0, cut)) ? root.lstat(path) : undefined
    let after: Side | undefined
    let closed = access.why(path)
    if (e?.mode === SUBMODULE || before?.mode === SUBMODULE) {
      if (e && (st?.isDirectory() || (!st && e.skip))) after = { mode: SUBMODULE, id: e.id }
      else if (st?.isFile()) after = standing(st)
    } else if (!st) {
      if (e?.skip) after = { mode: e.mode, id: e.id }
    } else if (st.isFile() || st.isSymbolicLink()) {
      after = standing(st)
      if (!exec && e && isPlain(e.mode) && isPlain(after.mode)) after.mode = e.mode
      if (after.mode === LINK && !closed) closed = access.link(path, root.link(path) ?? "\0")
      if (e && !e.conflict && e.mode === after.mode) {
        const fits = fitsIndex(e, st)
        if (fits === "same" && !racy(e, indexAt)) after.id = e.id
        // A closed file isn't read: its size, and whether it was written since, say whether it changed.
        else if (closed) after.id = writtenSince(e, st) ? undefined : e.id
        else if (fits !== "no" || e.size === 0 || st.size === 0) {
          if (idNow(path, after) !== e.id && after.mode !== LINK && sides.isPointedAt(path, e.id)) after.id = e.id
        } else if (sides.isPointedAt(path, e.id)) after.id = e.id
      } else if (!closed && before && before.id !== undefined) idNow(path, after)
    }
    if (before && after ? sameSide(before, after) : !before && !after) return
    // Of a closed file only times and sizes are known: without the index's there is no saying that it changed.
    if (closed && before && after && !e) return
    add({
      path, how: before ? (after ? "changed" : "removed") : "made",
      ...(before ? { before } : {}), ...(after ? { after } : {}), ...(closed ? { closed } : {}),
    })
  }
  /** A file that turned into something else meanwhile costs only itself: the next look sees it. */
  const each = (fn: () => void): void => {
    try {
      fn()
    } catch (e) {
      if (!(e instanceof NotPlain)) throw e
    }
  }
  /** Works out what a file holds now; one that may not be read counts as changed. */
  const idNow = (path: string, s: Side): string | undefined => {
    try {
      return sides.idNow(path, s)
    } catch (e) {
      if (e instanceof NotPlain) return undefined
      throw e
    }
  }
  try {
    for (let i = first; i < end; i++) {
      budget.tick()
      const e = entries[i]!
      const h = headHas.get(e.path)
      each(() => look(e.path, h === undefined ? { mode: e.mode, id: e.id } : h, e))
      compared++
    }
    for (const [path, h] of headHas) {
      budget.tick()
      if (h && entryAt(entries, path) === undefined) each(() => look(path, h, undefined))
    }
  } catch (e) {
    return stoppedBy(e)
  }

  // ---- files git isn't told of ----
  const rulesAt = (dir: string): Rules | undefined => {
    try {
      const text = root.read(dir === "" ? ".gitignore" : `${dir}/.gitignore`, REPO.ignoreBytes)
      return text ? readIgnore(text.toString("latin1"), dir) : undefined
    } catch (e) {
      if (e instanceof NotPlain || (e instanceof Stop && e.why === "too_large")) return undefined
      throw e
    }
  }
  const lists: Rules[] = []
  /** In a folder nobody may look into it can't be told: `walk` finds that out, and only that folder is lost for it. */
  const hasGit = (p: string): boolean => {
    try {
      return root.lstat(`${p}/.git`) !== undefined
    } catch (e) {
      if (e instanceof NotPlain) return false
      throw e
    }
  }
  const walk = (dir: string, rules: readonly Rules[]): void => {
    budget.check()
    let names
    try {
      names = root.list(dir)
    } catch (e) {
      if (!(e instanceof NotPlain)) throw e
      if (o.named && dir !== "" && root.lstat(dir)?.isDirectory()) add({ path: dir, how: "made", after: { mode: FOLDER }, closed: "out_of_reach" })
      return
    }
    if (!names) return
    const here = rulesAt(dir)
    const all = here && here.rules.length > 0 ? [...rules, here] : rules
    names.sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const n of names) {
      budget.tick()
      const p = dir === "" ? n.name : `${dir}/${n.name}`
      if (n.name.toLowerCase() === ".git" || n.kind === "other") continue
      const known = entryAt(entries, p)
      if (n.kind === "folder") {
        if (known?.mode === SUBMODULE) continue
        if (ignored(p, true, all)) continue
        const closed = access.why(p)
        const [a, b] = rangeOf(entries, p)
        // A closed folder isn't looked into: that it is there is all that is said.
        if (closed === "private_place" || closed === "telling_name") {
          if (a === b) add({ path: p, how: "made", after: { mode: FOLDER }, closed })
          continue
        }
        if (a === b && hasGit(p)) {
          add({ path: p, how: "made", after: { mode: SUBMODULE }, ...(closed ? { closed } : {}) })
          continue
        }
        walk(p, all)
        continue
      }
      if (known || headHas.get(p) || ignored(p, false, all)) continue
      const link = n.kind === "link"
      const closed = link ? access.link(p, root.link(p) ?? "\0") : access.why(p)
      const st = root.lstat(p)
      if (!st || !(st.isFile() || st.isSymbolicLink())) continue
      add({ path: p, how: "made", after: standing(st), ...(closed ? { closed } : {}) })
    }
  }
  try {
    const own = repo.found.common.read("info/exclude", REPO.ignoreBytes)
    if (own) lists.push(readIgnore(own.toString("latin1"), ""))
    // The lists of the folders above the one looked at hold for it too.
    const above = prefix === "" ? [] : prefix.split("/")
    for (let i = 0; i < above.length; i++) {
      const dir = above.slice(0, i).join("/")
      const r = rulesAt(dir)
      if (r) lists.push(r)
    }
    const hidden = above.some((_, i) => ignored(above.slice(0, i + 1).join("/"), true, lists))
    if (!hidden && (prefix === "" || realFolder(prefix))) walk(prefix, lists)
  } catch (e) {
    if (e instanceof NotPlain) return done()
    if (e instanceof Stop) return done({ stopped: e.why })
    throw e
  }
  return done()
}

export function entryAt(entries: IndexEntry[], path: string): IndexEntry | undefined {
  const e = entries[lowerBound(entries, path)]
  return e?.path === path ? e : undefined
}

export const isPlain = (mode: number): boolean => (mode & 0o170000) === 0o100000
const modeOf = (st: Stats): number => (st.isSymbolicLink() ? LINK : st.mode & 0o100 ? 0o100755 : 0o100644)

/** A file as it stands on disk. */
export function standing(st: Stats): Side {
  const sig = signature(st)
  return { mode: modeOf(st), now: true, size: st.size, ...(sig !== undefined ? { sig } : {}) }
}

/** `times`: only its times differ, so its contents have to be asked. */
export function fitsIndex(e: IndexEntry, st: Stats): "no" | "same" | "times" {
  if (e.size !== st.size % 2 ** 32) return "no"
  const near = (ms: number, s: number, ns: number): boolean => Math.abs(ms - (s * 1000 + ns / 1e6)) < 0.002
  if (!near(st.mtimeMs, e.mtimeS, e.mtimeNs)) return "times"
  if ((e.ctimeS !== 0 || e.ctimeNs !== 0) && !near(st.ctimeMs, e.ctimeS, e.ctimeNs)) return "times"
  return "same"
}
/** Rather said to have changed when it was only written anew than passed over; not when the index knows nothing of it. */
function writtenSince(e: IndexEntry, st: Stats): boolean {
  if (e.size === 0 && e.mtimeS === 0) return false
  return e.size !== st.size % 2 ** 32 || Math.abs(st.mtimeMs - (e.mtimeS * 1000 + e.mtimeNs / 1e6)) >= 0.002
}
/** Written in the index's own moment or after it: its times can't be trusted to tell. */
export function racy(e: IndexEntry, index: Stats | undefined): boolean {
  return !index || e.mtimeS * 1000 + e.mtimeNs / 1e6 >= index.mtimeMs - 0.002
}

/**
 * Where the last commit's files aren't the index's. Folders whose tree the index says it is the same as are passed
 * over, so an ordinary look reads next to nothing.
 */
function headAgainstIndex(repo: Repository, index: Index, tree: string, prefix: string, out: Map<string, Side | null>): void {
  const { entries, trees } = index
  const walk = (id: string, dir: string, lo: number, hi: number): void => {
    if (trees.get(dir) === id) return
    repo.budget.check()
    const seen = new Set<number>()
    for (const t of readTree(repo.objects.need(id, "tree"))) {
      repo.budget.tick()
      const p = dir === "" ? t.name : `${dir}/${t.name}`
      if (t.mode === FOLDER) {
        if (!isUnder(p, prefix) && !isUnder(prefix, p)) continue
        const [a, b] = rangeOf(entries, p, lo, hi)
        walk(t.id, p, a, b)
        for (let i = a; i < b; i++) seen.add(i)
        continue
      }
      if (!isUnder(p, prefix)) continue
      const i = lowerBound(entries, p, lo, hi)
      const e = entries[i]
      if (e?.path === p) {
        seen.add(i)
        if (e.id !== t.id || e.mode !== t.mode || e.conflict) out.set(p, { mode: t.mode, id: t.id })
      } else out.set(p, { mode: t.mode, id: t.id })
    }
    for (let i = lo; i < hi; i++) if (!seen.has(i) && isUnder(entries[i]!.path, prefix)) out.set(entries[i]!.path, null)
  }
  walk(tree, "", 0, entries.length)
}
