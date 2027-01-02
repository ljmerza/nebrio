/**
 * A changed file's two sides, what they hold, and what the comparison of them says: for the list (`measure`) and for
 * finding a file that only moved (`pairMoves`). Whoever calls has judged the file: nothing here opens a closed one.
 */
import { createHash, type Hash } from "node:crypto"
import type { ChangeHow } from "../../../codec/src/index.ts"
import { mimeOf } from "../view.ts"
import { pictureMime } from "../names.ts"
import { LOOK, MB, REPO } from "../values.ts"
import { NotPlain, readAt, Stop, type Budget, type Place } from "./disk.ts"
import { compare, countLines } from "./lines.ts"
import { blobId, LINK, SUBMODULE, type Objects } from "./objects.ts"
import type { ClosedWhy } from "./access.ts"

/** One side: as a commit holds it (`id`), or as it stands in the folder now (`now`; `id` too once it was worked out). */
export interface Side {
  mode: number
  id?: string
  now?: true
  size?: number
  /** For a file as it stands now: what changes whenever it is written. */
  sig?: string
}

/** What was worked out about files before, kept between looks: only for files that have stood still for a while. */
export class Memory<T> {
  #by = new Map<string, T>()
  readonly #max: number
  constructor(max: number) {
    this.#max = max
  }
  get(key: string | undefined): T | undefined {
    return key === undefined ? undefined : this.#by.get(key)
  }
  put(key: string | undefined, v: T): void {
    if (key === undefined) return
    this.#by.set(key, v)
    if (this.#by.size > this.#max) this.#by.delete(this.#by.keys().next().value!)
  }
}
export const signature = (st: { ino: number; size: number; mtimeMs: number; ctimeMs: number }): string | undefined =>
  Date.now() - st.ctimeMs > REPO.stillMs ? `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}` : undefined

export interface Remembered {
  ids: Memory<string>
  counts: Memory<Measured>
}
export const remember = (): Remembered => ({ ids: new Memory(REPO.filesKept), counts: new Memory(REPO.filesKept) })

export interface FileChange {
  /** Raw, from the repository's first folder. */
  path: string
  how: ChangeHow
  from?: string
  before?: Side
  after?: Side
  closed?: ClosedWhy
}

export class Sides {
  readonly #objects: Objects | undefined
  readonly #root: Place
  readonly budget: Budget
  readonly memory: Remembered
  /** A larger file's id isn't worked out. */
  readonly #idMax: number

  constructor(root: Place, budget: Budget, objects?: Objects, memory: Remembered = remember(), idMax: number = LOOK.objectBytes) {
    this.#idMax = idMax
    this.memory = memory
    this.#root = root
    this.budget = budget
    this.#objects = objects
  }

  /** A side's size, or undefined when it can't be told. */
  size(path: string, s: Side): number | undefined {
    if (s.size !== undefined) return s.size
    if (s.mode === SUBMODULE) return undefined
    const n = s.now ? this.#root.lstat(path)?.size : s.id !== undefined ? this.#objects?.size(s.id) : undefined
    if (n !== undefined) s.size = n
    return n
  }

  /** A side's bytes, at most `max`; a link's are what it says. Throws `Stop("too_large")` beyond. */
  read(path: string, s: Side, max: number): Buffer {
    if (s.mode === SUBMODULE) return Buffer.from(`Subproject commit ${s.id ?? ""}\n`)
    if (s.now) {
      if (s.mode === LINK) {
        const said = this.#root.link(path)
        if (said === undefined) throw new NotPlain()
        return Buffer.from(said, "latin1")
      }
      const b = this.#root.open(path, (fd, st) => {
        if (st.size > max || st.size > this.budget.read) throw new Stop("too_large")
        this.budget.read -= st.size
        this.budget.check()
        return readAt(fd, 0, st.size)
      })
      if (!b) throw new NotPlain()
      return b
    }
    if (s.id === undefined || !this.#objects) throw new Stop("repository_unsupported")
    if ((this.#objects.size(s.id) ?? 0) > max) throw new Stop("too_large")
    return this.#objects.need(s.id, "blob")
  }

  /** The blob a file in the folder would be. */
  idNow(path: string, s: Side): string | undefined {
    if (s.id !== undefined) return s.id
    if (s.mode === LINK) return (s.id = blobId(this.read(path, s, REPO.lineBytes)))
    const key = s.sig === undefined ? undefined : `${this.#root.at(path)}\0${s.sig}`
    const had = this.memory.ids.get(key)
    if (had !== undefined) return (s.id = had)
    const id = this.#root.open(path, (fd, st) => (st.size > this.#idMax ? undefined : this.#sum(createHash("sha1").update(`blob ${st.size}\0`), fd, st.size)))
    if (id !== undefined) {
      s.id = id
      this.memory.ids.put(key, id)
    }
    return id
  }

  /** `measure`, remembered. */
  measure(c: FileChange): Measured {
    const side = (s: Side | undefined): string | undefined => (!s ? "-" : s.now ? s.sig : s.id)
    const a = side(c.before)
    const b = side(c.after)
    const key = a === undefined || b === undefined ? undefined : `${this.#root.at(c.path)}\0${a}\0${b}`
    const had = this.memory.counts.get(key)
    if (had !== undefined) return had
    const m = measure(c, this)
    this.memory.counts.put(key, m)
    return m
  }

  /** Whether the file now is the one a stored-elsewhere pointer (LFS) stands for: then nothing changed. */
  isPointedAt(path: string, pointerId: string): boolean {
    if ((this.#objects?.size(pointerId) ?? MB) > REPO.pointerBytes) return false
    const text = this.#objects!.need(pointerId, "blob").toString("latin1")
    const m = text.startsWith("version https://git-lfs.github.com/spec/") ? /\noid sha256:([0-9a-f]{64})\nsize (\d{1,15})\n/.exec(text) : null
    if (!m) return false
    return this.#root.open(path, (fd, st) => {
      if (st.size !== Number(m[2]) || st.size > this.budget.read) return false
      this.budget.read -= st.size
      return this.#sum(createHash("sha256"), fd, st.size) === m[1]
    }) === true
  }

  /** The sum of an open file's `size` bytes; undefined when it has fewer by now. */
  #sum(h: Hash, fd: number, size: number): string | undefined {
    for (let at = 0; at < size; at += MB) {
      this.budget.check()
      const part = readAt(fd, at, Math.min(MB, size - at))
      if (part.length < Math.min(MB, size - at)) return undefined
      h.update(part)
    }
    return h.digest("hex")
  }
}

/** Not text: what git takes for binary, and what a viewer wouldn't show as text. */
export function isBinary(b: Uint8Array): boolean {
  const head = b.subarray(0, REPO.binaryBytes)
  return head.includes(0) || pictureMime(head) !== null || mimeOf("", head) !== undefined
}

export type Measured = { added: number; removed: number } | { binary: true } | "not_counted"

/** Lines that came and went, as the page of the same file says them. Never throws for a file that is only too large. */
export function measure(c: FileChange, sides: Sides): Measured {
  if (c.before?.mode === SUBMODULE || c.after?.mode === SUBMODULE) return "not_counted"
  if (c.before && c.after && !c.before.now && c.before.id !== undefined && c.before.id === c.after.id) {
    // The same bytes: only its place or its rights changed.
    if ((sides.size(c.from ?? c.path, c.before) ?? Infinity) > REPO.countBytes) return "not_counted"
    return isBinary(sides.read(c.from ?? c.path, c.before, REPO.countBytes)) ? { binary: true } : { added: 0, removed: 0 }
  }
  try {
    const a = c.before ? sides.read(c.from ?? c.path, c.before, REPO.countBytes) : undefined
    const b = c.after ? sides.read(c.path, c.after, REPO.countBytes) : undefined
    if ((a && isBinary(a)) || (b && isBinary(b))) return { binary: true }
    if (!a) return { added: b ? countLines(b) : 0, removed: 0 }
    if (!b) return { added: 0, removed: countLines(a) }
    const d = compare(a, b, sides.budget)
    return { added: d.added, removed: d.removed }
  } catch (e) {
    if (e instanceof NotPlain) return "not_counted"
    // One file too large for the list isn't the look's end; the look's own bytes being used up is.
    if (e instanceof Stop && e.why === "too_large" && tooLargeItself(c, sides)) return "not_counted"
    throw e
  }
}

function tooLargeItself(c: FileChange, sides: Sides): boolean {
  const over = (p: string, s: Side | undefined): boolean => s !== undefined && (sides.size(p, s) ?? 0) > REPO.countBytes
  return over(c.from ?? c.path, c.before) || over(c.path, c.after)
}

/**
 * Joins a file that went with one that came when they are the same, or at least half of the one is in the other (git's own measure: its
 * documentation of `diff --find-renames`): it moved. A closed file is never joined with anything. Works on the list it is given.
 */
export function pairMoves(list: FileChange[], sides: Sides): FileChange[] {
  const plain = (s: Side | undefined): boolean => s !== undefined && s.mode !== SUBMODULE && s.mode !== LINK
  const went = new Set(list.filter((c) => c.how === "removed" && !c.closed && plain(c.before)).slice(0, REPO.pairs * 5))
  const came = new Set(list.filter((c) => c.how === "made" && !c.closed && plain(c.after)).slice(0, REPO.pairs * 5))
  const joined = new Set<FileChange>()
  const join = (from: FileChange, to: FileChange): void => {
    went.delete(from)
    came.delete(to)
    joined.add(from)
    Object.assign(to, { how: "moved", from: from.path, before: from.before })
  }
  if (went.size > 0 && came.size > 0) sameBytes(went, came, sides, join)
  if (went.size > 0 && came.size > 0) muchAlike([...went].slice(0, REPO.pairs), [...came].slice(0, REPO.pairs), sides, join)
  return joined.size === 0 ? list : list.filter((c) => !joined.has(c))
}

type Join = (from: FileChange, to: FileChange) => void
const sameName = (a: FileChange, b: FileChange): boolean => a.path.slice(a.path.lastIndexOf("/") + 1) === b.path.slice(b.path.lastIndexOf("/") + 1)

/** The same bytes: of several, first the one that kept its name. Only of a file whose size one that went had is the sum worked out. */
function sameBytes(went: ReadonlySet<FileChange>, came: ReadonlySet<FileChange>, sides: Sides, join: Join): void {
  const bySize = Map.groupBy(went, (g) => (sides.budget.check(), sides.size(g.path, g.before!)))
  for (const c of [...came]) {
    // An empty file is like every other empty one, and says nothing.
    const size = sides.size(c.path, c.after!)
    const some = size ? (bySize.get(size) ?? []).filter((g) => went.has(g)) : []
    if (some.length === 0) continue
    const id = attempt(() => (c.after!.now ? sides.idNow(c.path, c.after!) : c.after!.id))
    const same = some.filter((g) => g.before!.id === id)
    const from = same.find((g) => sameName(g, c)) ?? same[0]
    if (from) join(from, c)
  }
}

/** By the lines they have in common, wherever these stand; the most alike first, and of two as much alike the one that kept its name. */
function muchAlike(went: FileChange[], came: FileChange[], sides: Sides, join: Join): void {
  const read = (c: FileChange, p: string, s: Side): { c: FileChange; size: number; lines: Map<string, number> }[] => {
    const size = sides.size(p, s)
    const bytes = size && size <= REPO.alikeBytes ? attempt(() => sides.read(p, s, REPO.alikeBytes)) : undefined
    if (!size || !bytes || isBinary(bytes)) return []
    const lines = new Map<string, number>()
    for (const l of bytes.toString("latin1").split("\n")) if (l !== "") lines.set(l, (lines.get(l) ?? 0) + 1)
    return [{ c, size, lines }]
  }
  const from = went.flatMap((c) => read(c, c.path, c.before!))
  const to = came.flatMap((c) => read(c, c.path, c.after!))
  const pairs = from.flatMap((a) => to.flatMap((b) => {
    const larger = Math.max(a.size, b.size)
    // Less than half as large, it can't be half alike.
    if (2 * Math.min(a.size, b.size) < larger) return []
    sides.budget.check()
    let common = 0
    for (const [line, n] of a.lines) common += (line.length + 1) * Math.min(n, b.lines.get(line) ?? 0)
    return 2 * common < larger ? [] : [{ from: a.c, to: b.c, alike: common / larger, named: sameName(a.c, b.c) }]
  }))
  // Sorting leaves pairs that are as good in the order of the list.
  pairs.sort((p, q) => q.alike - p.alike || Number(q.named) - Number(p.named))
  const gone = new Set<FileChange>()
  for (const p of pairs) {
    if (gone.has(p.from) || gone.has(p.to)) continue
    gone.add(p.from).add(p.to)
    join(p.from, p.to)
  }
}

/** One file that can't be read only isn't joined; time and bytes running out end the look. */
function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (e) {
    if (e instanceof NotPlain) return undefined
    throw e
  }
}
