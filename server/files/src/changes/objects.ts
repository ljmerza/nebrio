/**
 * A repository's objects: loose ones and packs (DESIGN §9.1), checked against their own ids. Limits (NS-3):
 * `LOOK.objectBytes` an object, `LOOK.lookBytes` inflated a look, and every size is known before anything is inflated: what says less than it holds stops at
 * what it said.
 */
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as zlib from "node:zlib"
import { LOOK, MB, REPO } from "../values.ts"
import { Budget, NotPlain, Place, readAt, Stop } from "./disk.ts"

export type ObjectKind = "blob" | "commit" | "tag" | "tree"
export interface GitObject {
  kind: ObjectKind
  data: Buffer
}
const KINDS: Record<number, ObjectKind> = { 1: "commit", 2: "tree", 3: "blob", 4: "tag" }
export const ID = /^[0-9a-f]{40}$/

export function blobId(data: Uint8Array): string {
  return createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex")
}

/** Small, often read objects (folders, commits, bases of deltas), kept between looks. Named by where they are from. */
export class ObjectCache {
  #by = new Map<string, GitObject>()
  #bytes = 0
  readonly #max: number
  constructor(max: number = REPO.cacheBytes) {
    this.#max = max
  }
  get(key: string): GitObject | undefined {
    const o = this.#by.get(key)
    if (o) {
      this.#by.delete(key)
      this.#by.set(key, o)
    }
    return o
  }
  put(key: string, o: GitObject): void {
    if (o.data.length > this.#max / 8 || this.#by.has(key)) return
    this.#by.set(key, o)
    this.#bytes += o.data.length + REPO.objectRest
    for (const [k, v] of this.#by) {
      if (this.#bytes <= this.#max) break
      this.#by.delete(k)
      this.#bytes -= v.data.length + REPO.objectRest
    }
  }
}

interface Pack {
  place: Place
  name: string
  fan: Buffer
  count: number
  list: Buffer
}

/** Inflates what is known to become `size` bytes; anything else is broken. */
function inflate(from: Buffer, size: number, budget: Budget, max: number): Buffer {
  if (size > max || size > budget.inflate) throw new Stop("too_large")
  budget.inflate -= size
  budget.check()
  let out: Buffer
  try {
    out = zlib.inflateSync(from, { maxOutputLength: Math.max(1, size) })
  } catch {
    throw new Stop("repository_unsupported")
  }
  if (out.length !== size) throw new Stop("repository_unsupported")
  return out
}

export class Objects {
  readonly #places: Place[]
  readonly #cache: ObjectCache
  #packs: Pack[] | undefined
  readonly budget: Budget
  /** The largest object it reads; more than a look's where whole files are carried over. */
  readonly #max: number

  /** `places`: the `objects` folders, the repository's own first, all judged already. */
  constructor(places: Place[], budget: Budget, cache: ObjectCache, max: number = LOOK.objectBytes) {
    this.#max = max
    this.#places = places
    this.budget = budget
    this.#cache = cache
  }

  /** An object by its id; `undefined` when the repository hasn't got it. */
  get(id: string): GitObject | undefined {
    if (!ID.test(id)) return undefined
    const key = `${this.#places[0]!.raw}\0${id}`
    const had = this.#cache.get(key)
    if (had) return had
    let o: GitObject | undefined
    try {
      o = this.#loose(id) ?? this.#packed(id)
    } catch (e) {
      if (e instanceof NotPlain) throw new Stop("repository_unsupported")
      throw e
    }
    if (!o) return undefined
    if (createHash("sha1").update(`${o.kind} ${o.data.length}\0`).update(o.data).digest("hex") !== id) throw new Stop("repository_unsupported")
    this.#cache.put(key, o)
    return o
  }

  /** Like `get`, of the kind asked; missing or another kind: the repository can't be read here. */
  need(id: string, kind: ObjectKind): Buffer {
    const o = this.get(id)
    if (!o || o.kind !== kind) throw new Stop("repository_unsupported")
    return o.data
  }

  /** How large an object is, without reading it whole. `undefined` when it isn't there. */
  size(id: string): number | undefined {
    if (!ID.test(id)) return undefined
    const had = this.#cache.get(`${this.#places[0]!.raw}\0${id}`)
    if (had) return had.data.length
    for (const p of this.#places) {
      const n = p.open(`${id.slice(0, 2)}/${id.slice(2)}`, (fd) => looseHead(readAt(fd, 0, 128)).size)
      if (n !== undefined) return n
    }
    const found = this.#find(id)
    if (!found) return undefined
    return found.pack.place.open(`${found.pack.name}.pack`, (fd) => {
      const raw = readAt(fd, found.at, 320)
      const h = entryHead(raw)
      if (h.type !== 6 && h.type !== 7) return h.size
      // A delta says its result's size at its beginning, after what it says of its base.
      let skip = h.length + (h.type === 7 ? 20 : 1)
      if (h.type === 6) while (raw[skip - 1]! & 0x80 && skip < 60) skip++
      const d = beginning(raw.subarray(skip))
      return varint(d, varint(d, 0).next).value
    })
  }

  #loose(id: string): GitObject | undefined {
    for (const p of this.#places) {
      const o = p.open(`${id.slice(0, 2)}/${id.slice(2)}`, (fd, st) => {
        const head = looseHead(readAt(fd, 0, 128))
        if (head.size > this.#max || st.size > this.#max + MB) throw new Stop("too_large")
        const all = inflate(readAt(fd, 0, st.size), head.length + head.size, this.budget, this.#max + 128)
        return { kind: head.kind, data: all.subarray(head.length) }
      })
      if (o) return o
    }
    return undefined
  }

  // ---- packs ----

  #openPacks(): Pack[] {
    if (this.#packs) return this.#packs
    const out: Pack[] = []
    for (const p of this.#places) {
      const dir = p.sub("pack")
      for (const e of dir.list("") ?? []) {
        if (!/^pack-[0-9a-f]+\.idx$/.test(e.name)) continue
        this.budget.check()
        const pack = dir.open(e.name, (fd, st) => {
          const head = readAt(fd, 0, 8 + 1024)
          if (head.length < 1032 || head.readUInt32BE(0) !== 0xff744f63 || head.readUInt32BE(4) !== 2) throw new Stop("repository_unsupported")
          const fan = head.subarray(8)
          const count = fan.readUInt32BE(1020)
          if (st.size < 1032 + count * 28 + 40) throw new Stop("repository_unsupported")
          return { place: dir, name: e.name.slice(0, -4), fan, count, list: Buffer.alloc(0) }
        })
        if (pack) out.push(pack)
      }
    }
    return (this.#packs = out)
  }

  /** Which pack has it, and where. Reads only the ids that begin with the same byte. */
  #find(id: string): { pack: Pack; at: number } | undefined {
    const want = Buffer.from(id, "hex")
    for (const pack of this.#openPacks()) {
      const lo = want[0] === 0 ? 0 : pack.fan.readUInt32BE((want[0]! - 1) * 4)
      const hi = pack.fan.readUInt32BE(want[0]! * 4)
      if (hi <= lo) continue
      if (hi > pack.count) throw new Stop("repository_unsupported")
      const at = pack.place.open(`${pack.name}.idx`, (fd) => {
        let a = lo
        let b = hi - 1
        while (a <= b) {
          const m = (a + b) >> 1
          const c = Buffer.compare(readAt(fd, 1032 + m * 20, 20), want)
          if (c === 0) {
            const o = readAt(fd, 1032 + pack.count * 24 + m * 4, 4).readUInt32BE(0)
            if (o < 0x80000000) return o
            return Number(readAt(fd, 1032 + pack.count * 28 + (o - 0x80000000) * 8, 8).readBigUInt64BE(0))
          }
          if (c < 0) a = m + 1
          else b = m - 1
        }
        return undefined
      })
      if (at !== undefined) return { pack, at }
    }
    return undefined
  }

  #packed(id: string): GitObject | undefined {
    const found = this.#find(id)
    if (!found) return undefined
    const o = found.pack.place.open(`${found.pack.name}.pack`, (fd, st) => this.#fromPack(fd, st, found.pack, found.at))
    if (!o) throw new Stop("repository_unsupported")
    return o
  }

  #fromPack(fd: number, st: fs.Stats, pack: Pack, start: number): GitObject {
    const deltas: Buffer[] = []
    const seen = new Set<number>()
    let at = start
    let base: GitObject | undefined
    for (;;) {
      if (seen.has(at) || seen.size >= REPO.chain || at < 12 || at >= st.size - 20) throw new Stop("repository_unsupported")
      seen.add(at)
      const had = this.#cache.get(`${pack.place.raw}/${pack.name}\0${at}`)
      if (had) {
        base = had
        break
      }
      const raw = readAt(fd, at, 64)
      const h = entryHead(raw)
      if (h.size > this.#max) throw new Stop("too_large")
      let skip = h.length
      let next: number | undefined
      let ref: string | undefined
      if (h.type === 6) {
        let b = raw[skip++]!
        let off = b & 0x7f
        while (b & 0x80 && skip < 60) {
          b = raw[skip++]!
          off = (off + 1) * 128 + (b & 0x7f)
        }
        next = at - off
      } else if (h.type === 7) {
        ref = raw.subarray(skip, skip + 20).toString("hex")
        skip += 20
      }
      // Deflate adds five bytes to every stretch it can't press, and its own ends.
      const packed = readAt(fd, at + skip, Math.min(st.size - at - skip, h.size + Math.ceil(h.size / 1000) + 1024))
      const data = inflate(packed, h.size, this.budget, this.#max)
      const kind = KINDS[h.type]
      if (kind) {
        base = { kind, data }
        this.#cache.put(`${pack.place.raw}/${pack.name}\0${at}`, base)
        break
      }
      deltas.push(data)
      if (next !== undefined) {
        at = next
        continue
      }
      if (ref === undefined) throw new Stop("repository_unsupported")
      const same = this.#find(ref)
      if (same && same.pack === pack) {
        at = same.at
        continue
      }
      // Its base is in another pack or loose; that one can't lead back here for ever, the budget sees to it.
      base = this.get(ref)
      if (!base) throw new Stop("repository_unsupported")
      break
    }
    let data = base.data
    for (let i = deltas.length - 1; i >= 0; i--) {
      this.budget.check()
      data = applyDelta(data, deltas[i]!, this.budget, this.#max)
    }
    return { kind: base.kind, data }
  }
}

function looseHead(packed: Buffer): { kind: ObjectKind; size: number; length: number } {
  const b = beginning(packed)
  const nul = b.indexOf(0)
  const m = nul < 0 ? null : /^(blob|commit|tag|tree) (0|[1-9][0-9]{0,14})$/.exec(b.toString("latin1", 0, nul))
  if (!m) throw new Stop("repository_unsupported")
  return { kind: m[1] as ObjectKind, size: Number(m[2]), length: nul + 1 }
}

/** The first bytes something inflates to, from its first pressed bytes: at most what 256 bytes can become. */
function beginning(packed: Buffer): Buffer {
  try {
    return zlib.inflateSync(packed, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 512 * 1024 })
  } catch {
    throw new Stop("repository_unsupported")
  }
}

function entryHead(b: Buffer): { type: number; size: number; length: number } {
  let i = 0
  let c = b[i++]
  if (c === undefined) throw new Stop("repository_unsupported")
  const type = (c >> 4) & 7
  let size = c & 15
  let mul = 16
  while (c & 0x80) {
    c = b[i++]
    if (c === undefined || i > 9) throw new Stop("repository_unsupported")
    size += (c & 0x7f) * mul
    mul *= 128
  }
  return { type, size, length: i }
}

function varint(b: Buffer, at: number): { value: number; next: number } {
  let value = 0
  let mul = 1
  for (let i = at; i < at + 9; i++) {
    const c = b[i]
    if (c === undefined) break
    value += (c & 0x7f) * mul
    mul *= 128
    if (!(c & 0x80)) return { value, next: i + 1 }
  }
  throw new Stop("repository_unsupported")
}

function applyDelta(base: Buffer, d: Buffer, budget: Budget, max: number = LOOK.objectBytes): Buffer {
  const from = varint(d, 0)
  const to = varint(d, from.next)
  if (from.value !== base.length) throw new Stop("repository_unsupported")
  if (to.value > max || to.value > budget.inflate) throw new Stop("too_large")
  budget.inflate -= to.value
  const out = Buffer.allocUnsafe(to.value)
  let o = 0
  let i = to.next
  while (i < d.length) {
    const c = d[i++]!
    if (c & 0x80) {
      let off = 0
      let len = 0
      for (let k = 0; k < 4; k++) if (c & (1 << k)) off += (d[i++] ?? 0) * 2 ** (8 * k)
      for (let k = 0; k < 3; k++) if (c & (0x10 << k)) len += (d[i++] ?? 0) * 2 ** (8 * k)
      if (len === 0) len = 0x10000
      if (off + len > base.length || o + len > out.length) throw new Stop("repository_unsupported")
      base.copy(out, o, off, off + len)
      o += len
    } else {
      if (c === 0 || i + c > d.length || o + c > out.length) throw new Stop("repository_unsupported")
      d.copy(out, o, i, i + c)
      o += c
      i += c
    }
  }
  if (o !== out.length) throw new Stop("repository_unsupported")
  return out
}

// ---- what trees and commits say ----

export interface TreeEntry {
  mode: number
  /** Raw. */
  name: string
  id: string
}
export const FOLDER = 0o40000
export const LINK = 0o120000
export const SUBMODULE = 0o160000

export function readTree(b: Buffer): TreeEntry[] {
  const out: TreeEntry[] = []
  let i = 0
  while (i < b.length) {
    const sp = b.indexOf(0x20, i)
    const nul = b.indexOf(0, sp)
    if (sp < 0 || nul < 0 || nul + 21 > b.length) throw new Stop("repository_unsupported")
    const mode = parseInt(b.toString("latin1", i, sp), 8)
    const name = b.toString("latin1", sp + 1, nul)
    // Never git's own: such a name could only be there to lead a reader astray.
    if (name === "" || name === "." || name === ".." || name.includes("/") || name.toLowerCase() === ".git") throw new Stop("repository_unsupported")
    out.push({ mode, name, id: b.toString("hex", nul + 1, nul + 21) })
    i = nul + 21
  }
  return out
}

export interface Commit {
  tree: string
  parents: string[]
  /** Seconds, as the commit says. */
  at: number
  firstLine: string
}

export function readCommit(b: Buffer): Commit {
  const end = b.indexOf("\n\n")
  const head = b.toString("latin1", 0, end < 0 ? b.length : end)
  let tree = ""
  let at = 0
  const parents: string[] = []
  for (const l of head.split("\n")) {
    if (l.startsWith("tree ")) tree = l.slice(5)
    else if (l.startsWith("parent ")) parents.push(l.slice(7))
    else if (l.startsWith("committer ")) at = Number(/> (\d{1,12}) [+-]\d{4}$/.exec(l)?.[1] ?? 0)
  }
  if (!ID.test(tree) || parents.some((p) => !ID.test(p)) || parents.length > REPO.parents) throw new Stop("repository_unsupported")
  // The message's first line that says anything; no more than a line's worth is made words.
  let i = end < 0 ? b.length : end + 2
  while (i < b.length && (b[i] === 0x0a || b[i] === 0x20)) i++
  let z = b.indexOf(0x0a, i)
  if (z < 0) z = b.length
  return { tree, parents, at, firstLine: b.toString("utf8", i, Math.min(z, i + REPO.firstLineBytes)) }
}

/** One tree, asked for single paths: each folder of it is read once. */
export class InTree {
  readonly #objects: Objects
  readonly #top: string | undefined
  readonly #folders = new Map<string, ReadonlyMap<string, TreeEntry>>()

  /** `top`: undefined for a tree with nothing in it. */
  constructor(objects: Objects, top: string | undefined) {
    this.#objects = objects
    this.#top = top
  }

  /** What is at a path, a folder counting as nothing. */
  at(p: string): { mode: number; id: string } | null {
    let folder = this.#top
    let e: TreeEntry | undefined
    for (const step of p.split("/")) {
      if (folder === undefined) return null
      e = this.#in(folder).get(step)
      folder = e?.mode === FOLDER ? e.id : undefined
    }
    return e === undefined || folder !== undefined ? null : { mode: e.mode, id: e.id }
  }

  #in(id: string): ReadonlyMap<string, TreeEntry> {
    const had = this.#folders.get(id)
    if (had) return had
    const rows = new Map(readTree(this.#objects.need(id, "tree")).map((e) => [e.name, e]))
    this.#folders.set(id, rows)
    return rows
  }
}
