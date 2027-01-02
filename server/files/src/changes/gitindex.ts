/**
 * The index (versions 2, 3 and 4): what git took for the next commit, with each file's size and times when it did. Only
 * read, never brought up to date, and never locked (NS-2): git puts a new one in place whole, so there is none half
 * written, whoever holds `index.lock`.
 */
import { createHash } from "node:crypto"
import { REPO } from "../values.ts"
import { Stop, type Budget } from "./disk.ts"

export interface IndexEntry {
  /** Raw. */
  path: string
  mode: number
  id: string
  size: number
  mtimeS: number
  mtimeNs: number
  ctimeS: number
  ctimeNs: number
  /** Not on disk on purpose (a sparse checkout). */
  skip: boolean
  /** In a conflict: listed once, with whichever stage came first. */
  conflict: boolean
}

export interface Index {
  /** In git's order: by bytes. */
  entries: IndexEntry[]
  /** Folder (raw, "" the root) to the tree it is the same as. */
  trees: Map<string, string>
}

export function readIndex(b: Buffer, budget: Budget): Index {
  const bad = (): Stop => new Stop("index_unreadable")
  if (b.length < 32 || b.toString("latin1", 0, 4) !== "DIRC") throw bad()
  const version = b.readUInt32BE(4)
  const count = b.readUInt32BE(8)
  if (version < 2 || version > 4) throw new Stop("repository_unsupported")
  const end = b.length - 20
  // All zeros: git was told to leave the sum out.
  const sum = b.subarray(end)
  if (!sum.every((x) => x === 0) && !createHash("sha1").update(b.subarray(0, end)).digest().equals(sum)) throw bad()
  if (count > (end - 12) / 62) throw bad()
  const entries: IndexEntry[] = []
  let i = 12
  let before = ""
  let last = ""
  for (let n = 0; n < count; n++) {
    budget.tick()
    const start = i
    if (i + 63 > end) throw bad()
    const flags = b.readUInt16BE(i + 60)
    const mode = b.readUInt32BE(i + 24)
    let at = i + 62
    let more = 0
    if (flags & 0x4000) {
      if (version < 3) throw bad()
      more = b.readUInt16BE(at)
      at += 2
    }
    let name: string
    if (version === 4) {
      let c = b[at++]!
      let strip = c & 0x7f
      while (c & 0x80 && at < end) {
        c = b[at++]!
        strip = (strip + 1) * 128 + (c & 0x7f)
      }
      const nul = b.indexOf(0, at)
      if (nul < 0 || nul >= end || strip > before.length) throw bad()
      name = before.slice(0, before.length - strip) + b.toString("latin1", at, nul)
      before = name
      i = nul + 1
    } else {
      const nul = b.indexOf(0, at)
      if (nul < 0 || nul >= end) throw bad()
      name = b.toString("latin1", at, nul)
      i = start + ((nul - start + 8) & ~7)
    }
    // A folder as one entry: a sparse index.
    if ((mode & 0o170000) === 0o40000) throw new Stop("repository_unsupported")
    if (!goodPath(name)) throw bad()
    if (name < last) throw bad()
    if (name === last && n > 0) {
      const had = entries[entries.length - 1]!
      if (!had.conflict) throw bad()
      continue
    }
    last = name
    entries.push({
      path: name, mode, id: b.toString("hex", start + 40, start + 60), size: b.readUInt32BE(start + 36),
      ctimeS: b.readUInt32BE(start), ctimeNs: b.readUInt32BE(start + 4), mtimeS: b.readUInt32BE(start + 8), mtimeNs: b.readUInt32BE(start + 12),
      skip: (more & 0x4000) !== 0, conflict: ((flags >> 12) & 3) !== 0,
    })
  }
  const trees = new Map<string, string>()
  while (i + 8 <= end) {
    const name = b.toString("latin1", i, i + 4)
    const size = b.readUInt32BE(i + 4)
    i += 8
    if (i + size > end) throw bad()
    if (name === "TREE") readTrees(b.subarray(i, i + size), trees)
    // Small letters: whoever doesn't know it mustn't go on (`link`, a split index; `sdir`, a sparse one).
    else if (!/^[A-Z]/.test(name)) throw new Stop("repository_unsupported")
    i += size
  }
  return { entries, trees }
}

/** A path git could have written: relative, no `.`, `..` or `.git` in it. */
export function goodPath(p: string): boolean {
  if (p === "" || p.startsWith("/") || p.endsWith("/")) return false
  if (!/(^|\/)(\.{0,2}|\.git)(\/|$)/i.test(p)) return true
  return false
}

function readTrees(b: Buffer, out: Map<string, string>): void {
  let i = 0
  const row = (dir: string, depth: number): boolean => {
    const nul = b.indexOf(0, i)
    const nl = b.indexOf(0x0a, nul)
    if (nul < 0 || nl < 0 || depth > REPO.folders) return false
    const name = b.toString("latin1", i, nul)
    const m = /^(-?\d{1,10}) (\d{1,10})$/.exec(b.toString("latin1", nul + 1, nl))
    if (!m) return false
    i = nl + 1
    const here = dir === "" ? name : `${dir}/${name}`
    if (Number(m[1]) >= 0) {
      if (i + 20 > b.length) return false
      out.set(here, b.toString("hex", i, i + 20))
      i += 20
    }
    for (let k = Number(m[2]); k > 0; k--) if (!row(here, depth + 1)) return false
    return true
  }
  // Damaged, it is only a help that isn't there.
  if (!row("", 0)) out.clear()
}
