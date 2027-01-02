/**
 * How much disk an isolated session may take, and what the computer keeps for itself (DESIGN §10.33): the numbers, and the free room of every disk
 * they can write to. The counting is own-count.ts, what follows from it room-watch.ts.
 */
import fs from "node:fs"
import type { RoomSize } from "../../../contract/ts/room.ts"
import type { SealedFile } from "../../../contract/ts/storage.ts"
import type { Count, Sum } from "./own-count.ts"

export const GB = 1024 ** 3
const SECOND = 1000

export interface RoomNumbers {
  /** Bytes in a GB: a test's are small. */
  gb: number
  /** A disk runs out of files before it runs out of room: so many for each GB. */
  filesPerGb: number
  /** What the computer keeps free, or a tenth of a disk where that is less. */
  keptBytes: number
  keptFiles: number
  /** How often anything is looked at. */
  everyMs: number
  /** The free room, while there is plenty of it; each time once there is less than twice the kept room. */
  freeMs: number
  /** A whole count while it works; never sooner than ten times as long as the last one took, and at the latest after this. */
  countMs: number
  latestMs: number
  /** So long a count may show no sign of life: then it counts as too much. */
  stillMs: number
}
export const ROOM_NUMBERS: RoomNumbers = {
  gb: GB, filesPerGb: 60_000, keptBytes: 10 * GB, keptFiles: 100_000, everyMs: SECOND, freeMs: 5 * SECOND, countMs: 30 * SECOND, latestMs: 300 * SECOND, stillMs: 30 * SECOND,
}
export const COUNT_GAP_TIMES = 10
/** Of its size, in hundredths: when the session is told that its room gets short, the later mark first (PROTOCOL §9): time to tidy up, and the last word. */
export const ROOM_MARKS = [90, 75] as const
/** From here on its card says so, as every meter does. */
export const ROOM_NEAR = 0.75

/** Bytes and files; null: no limit but the computer's. */
export type Limit = { bytes: number; files: number } | null
export const limitOf = (size: RoomSize, n: RoomNumbers): Limit => (size.kind === "no_limit" ? null : { bytes: size.gb * n.gb, files: size.gb * n.filesPerGb })

/** What a record says of its size, where it can be read. */
export function sizeIn(v: unknown): RoomSize | undefined {
  const s = v as { kind?: unknown; gb?: unknown } | undefined
  if (s?.kind === "no_limit") return { kind: "no_limit" }
  return s?.kind === "up_to" && Number.isInteger(s.gb) && (s.gb as number) >= 1 && (s.gb as number) <= 1000 ? { kind: "up_to", gb: s.gb as number } : undefined
}

export type Before = NonNullable<SealedFile["before"]>
export interface Used {
  bytes: number
  files: number
}
/**
 * What of a count is the session's: its copy whole, of a folder that was there only what is above what lay in it (`before`), each folder by
 * itself, so that what is deleted in one gives no room beyond the size.
 */
export function usedOf(c: Count, folders: readonly string[], before: Before): Used {
  const all: Sum[] = [...c.own, ...c.also, c.held, ...c.work.map(([bytes, files], i): Sum => {
    const was = before.find((b) => b.folder === folders[i])
    return was ? [Math.max(0, bytes - was.bytes), Math.max(0, files - was.files)] : [bytes, files]
  })]
  return { bytes: all.reduce((n, s) => n + s[0], 0), files: all.reduce((n, s) => n + s[1], 0) }
}
/** The larger share of the two that it has taken. */
export const shareOf = (u: Used, l: Limit): number => (l === null ? 0 : Math.max(u.bytes / l.bytes, u.files / l.files))
export const isPast = (c: Pick<Count, "capped">, u: Used, l: Limit): boolean => l !== null && (c.capped || u.bytes > l.bytes || u.files > l.files)

/** A file system's room, as `statfs` gives it. */
export type StatFs = (p: string) => { bavail: number; bsize: number; files: number; ffree: number; /** Left out: a large one. */ blocks?: number }
export const systemStatFs: StatFs = (p) => {
  const s = fs.statfsSync(p)
  return { bavail: Number(s.bavail), bsize: Number(s.bsize), files: Number(s.files), ffree: Number(s.ffree), blocks: Number(s.blocks) }
}

/** One disk now, and what of it is the computer's own. `share`: how much of what is kept is there, 1 is all of it. */
export interface Free {
  place: string
  /** Which disk it is; places on one have the same. */
  disk: string
  bytes: number
  kept: number
  share: number
  /** It is the files that run out. */
  files: boolean
}
const devOf = (p: string): string => {
  try {
    return String(fs.statSync(p).dev)
  } catch {
    return p
  }
}
export function freeFrom(place: string, disk: string, s: { bytes: number; total: number; files: number; ffree: number }, n: RoomNumbers): Free {
  const kept = Math.min(n.keptBytes, s.total / 10)
  // Where the file system counts no files it can't run out of them.
  const files = s.files > 0 ? s.ffree / Math.max(1, Math.min(n.keptFiles, s.files / 10)) : Number.POSITIVE_INFINITY
  const bytes = kept > 0 ? s.bytes / kept : Number.POSITIVE_INFINITY
  return { place, disk, bytes: s.bytes, kept, share: Math.min(files, bytes), files: files < bytes }
}
/** Each place as it is now. One that can't be asked is passed over: it isn't there (any more). */
export function freeOf(places: readonly string[], n: RoomNumbers, statfs: StatFs = systemStatFs): Free[] {
  return places.flatMap((p) => {
    try {
      const s = statfs(p)
      return [freeFrom(p, devOf(p), { bytes: s.bavail * s.bsize, total: (s.blocks ?? Number.POSITIVE_INFINITY) * s.bsize, files: s.files, ffree: s.ffree }, n)]
    } catch {
      return []
    }
  })
}
export const least = (all: readonly Free[]): Free | null => all.reduce<Free | null>((a, b) => (a === null || b.share < a.share ? b : a), null)
/** The disk of these with less free than the computer keeps for itself; null: none. */
export const lowOf = (all: readonly Free[]): Free | null => {
  const l = least(all)
  return l && l.share < 1 ? l : null
}
/** What is gone since then on all their disks together: the most that can have been written there. */
export function goneSince(then: readonly Free[], now: readonly Free[]): number {
  const by = new Map<string, number>()
  for (const f of now) {
    const was = then.find((t) => t.place === f.place)
    if (was) by.set(f.disk, Math.max(by.get(f.disk) ?? 0, was.bytes - f.bytes))
  }
  return [...by.values()].reduce((a, b) => a + b, 0)
}

/** As many as the contract's card has. */
const MOST = 5
/** Of a folder that holds all but nothing of another, the inner one says more. */
const INNER_SHARE = 0.75
/** What takes less than this of the whole doesn't stand out. */
const STANDS_OUT = 0.05
/**
 * The folders that take the most, each as near to what fills it as says something: `build/recordings`, not `build`, where all of it lies in there; and
 * never one inside another. `named`: what a place and a name in it are called to a person; undefined: nothing to be said.
 */
export function largest(most: Count["most"], used: number, named: (place: string, where: string) => string | undefined): { where: string; bytes: number }[] {
  const by = new Map(most.map(([bytes, place, where]) => [`${place}/${where}`, { bytes, place, where }]))
  const inside = (k: string): string[] => [...by.keys()].filter((x) => {
    const { place, where } = by.get(k)!
    const y = by.get(x)!
    if (x === k || y.place !== place || (where !== "" && !y.where.startsWith(`${where}/`))) return false
    return !y.where.slice(where === "" ? 0 : where.length + 1).includes("/") && y.where !== ""
  })
  const out: { where: string; bytes: number }[] = []
  const go = (k: string): void => {
    const it = by.get(k)!
    const kids = inside(k)
    const one = kids.find((x) => by.get(x)!.bytes >= INNER_SHARE * it.bytes)
    if (one !== undefined) return go(one)
    if (it.where === "" && kids.length > 0) return kids.forEach(go)
    const where = named(it.place, it.where)
    if (where !== undefined && it.bytes >= STANDS_OUT * used) out.push({ where, bytes: it.bytes })
  }
  for (const [k, v] of by) if (v.where === "") go(k)
  const once = new Map<string, number>()
  for (const o of out) once.set(o.where, (once.get(o.where) ?? 0) + o.bytes)
  return [...once].map(([where, bytes]) => ({ where, bytes })).sort((a, b) => b.bytes - a.bytes).slice(0, MOST)
}

/** The size that holds for one that runs when the server's is made smaller: never less than what it has written and a tenth more. */
export function neverBelow(size: RoomSize, written: number, n: RoomNumbers): RoomSize {
  const gb = Math.min(1000, Math.ceil((written * 1.1) / n.gb))
  return size.kind === "up_to" && size.gb < gb ? { kind: "up_to", gb } : size
}
