/**
 * Whether the computer has memory for one more isolated session, and who gives way when it hasn't (DESIGN §10.34, SAFETY TS-161 to TS-163). This is the
 * one owner of that: room is looked at and taken in one step, with nothing awaited between, for every start and every picking up, whoever asks.
 *
 * One at work, one that asks or awaits something, and one with a message on its way never gives way; that is looked at once more in the very step that ends it.
 */
import { MEMORY_SIZES } from "../../../contract/ts/room.ts"
import type { IsolatedRoom, RoomSize } from "../../../contract/ts/room.ts"
import type { Machine } from "../../box/src/machine.ts"
import type { OverBecause } from "../../box/src/halves.ts"
import type { Run, Runs } from "../../box/src/run.ts"
import { SAYS } from "../../box/src/words.ts"

const GB = 1024 ** 3
/** What one that runs may still come to need, at least; what one more needs. */
export const EACH_BYTES = GB
/** Once, for one of them to build. */
export const BUILD_BYTES = 2 * GB
/** So long after its last word nobody is answered by a closed door while they read. */
export const READ_MS = 120_000

export const keptOf = (total: number): number => Math.min(2 * GB, total / 8)

export interface Reckoning {
  total: number
  /** What a new program could have without swapping; null: it can't be read. */
  free: number | null
  /** What each that runs holds; null: it isn't known, and counts as nothing held yet. */
  running: readonly (number | null)[]
  /** Those only being started: nothing of them holds anything yet. */
  starting: number
  /** Docker's machine has the numbers, and the computer around it is short itself. */
  short?: boolean
}
/** How many more could start now. Unknown is not enough for a second, and enough for one. */
export function moreFit(r: Reckoning): number {
  const there = r.running.length + r.starting
  if (r.short) return 0
  if (r.free === null) return there === 0 ? 1 : 0
  const lacks = r.running.reduce<number>((n, used) => n + Math.max(0, EACH_BYTES - (used ?? 0)), 0) + r.starting * EACH_BYTES
  const left = r.free - keptOf(r.total) - lacks
  if (there > 0) return Math.max(0, Math.floor((left - BUILD_BYTES) / EACH_BYTES))
  return left < EACH_BYTES ? 0 : 1 + Math.max(0, Math.floor((left - EACH_BYTES - BUILD_BYTES) / EACH_BYTES))
}
/** Nothing starts, and one that may gives way at once. */
export const isTight = (r: Pick<Reckoning, "total" | "free">): boolean => r.free !== null && r.free < keptOf(r.total) / 2
/** How many that fill this size fit when nothing else runs. */
export const fits = (total: number, gb: number): number => Math.max(0, Math.floor((total - keptOf(total)) / (gb * GB)))

/** How many of these, the first ones first, have to end for one more; null: all of them wouldn't be enough. */
export function haveToEnd(r: Reckoning, may: readonly (number | null)[]): number | null {
  const others = [...r.running]
  for (const used of may) others.splice(others.indexOf(used), 1)
  for (let n = 1; n <= may.length; n++) {
    const gained = may.slice(0, n).reduce<number>((sum, used) => sum + (used ?? 0), 0)
    if (moreFit({ ...r, free: r.free === null ? null : r.free + gained, running: [...others, ...may.slice(n)] }) > 0) return n
  }
  return null
}

export interface RoomDeps {
  m: Machine
  runs: Runs
  /** Ends it, as one that is done ends. */
  ends(r: Run, by: OverBecause): void
}

export class MemoryRoom {
  readonly #d: RoomDeps
  /** Those being started, from before their copy is made until they run. */
  readonly #starting = new Map<string, number>()

  constructor(d: RoomDeps) {
    this.#d = d
  }

  #here(): Run[] {
    return this.#d.runs.all().filter((r) => r.st.phase === "running" && !this.#starting.has(r.st.sessionId))
  }
  #now(): Reckoning | null {
    const m = this.#d.m.memory()
    return m && { total: m.totalBytes, free: m.freeBytes, running: this.#here().map((r) => r.memory.used ?? null), starting: this.#starting.size, ...(m.computerShort ? { short: true } : {}) }
  }
  more(): number {
    const r = this.#now()
    if (r === null) return this.#here().length + this.#starting.size === 0 ? 1 : 0
    return isTight(r) ? 0 : moreFit(r)
  }
  /** Room for one more, taken now; null: there isn't enough. `free` is called once it runs, or won't. */
  take(sessionId: string): { free(): void } | null {
    const n = this.#starting.get(sessionId) ?? 0
    if (n === 0 && this.more() < 1) return null
    this.#starting.set(sessionId, n + 1)
    let held = true
    return {
      free: () => {
        if (!held) return
        held = false
        const left = (this.#starting.get(sessionId) ?? 1) - 1
        if (left > 0) this.#starting.set(sessionId, left)
        else this.#starting.delete(sessionId)
      },
    }
  }

  // ---- Giving way

  /** Those whose work is over and that are only kept for a further word, the one that finished first before the others. */
  #mayGo(among: (r: Run) => boolean = () => true): Run[] {
    return this.#here().filter((r) => !r.ending && among(r) && r.finish?.restsFor(READ_MS) === true).sort((a, b) => (a.finish!.restsSince ?? 0) - (b.finish!.restsSince ?? 0))
  }
  #goes(r: Run): boolean {
    // Looked at once more, in the step that ends it (SAFETY TS-162).
    if (r.ending || r.finish?.restsFor(READ_MS) !== true) return false
    this.#d.ends(r, "gave_way")
    return true
  }
  /** Something waits for memory: as many as that takes, and none when all of them wouldn't be enough. Whether any goes. */
  makeRoom(): boolean {
    const now = this.#now()
    // What is ending gives its room back first.
    if (now === null || this.#d.runs.all().some((r) => r.ending)) return false
    const may = this.#mayGo()
    const n = isTight(now) ? Math.min(1, may.length) : haveToEnd(now, may.map((r) => r.memory.used ?? null)) ?? 0
    return may.slice(0, n).map((r) => this.#goes(r)).includes(true)
  }
  /** Something waits for one of the places these hold. */
  makePlace(holds: (r: Run) => boolean): boolean {
    if (this.#d.runs.all().some((r) => r.ending && holds(r))) return false
    const [first] = this.#mayGo(holds)
    return first !== undefined && this.#goes(first)
  }
  /** Looked at while any runs: under half of what is kept free one gives way at once, whether another waits or not. */
  look(): void {
    if (this.#here().length === 0) return
    const m = this.#d.m.memory()
    if (m && isTight({ total: m.totalBytes, free: m.freeBytes })) this.makeRoom()
  }

  // ---- What the person sees

  /** Whether one session with this size leaves the computer what it keeps. */
  canBe(size: RoomSize): { ok: true } | { ok: false; says: string } {
    const m = this.#d.m.memory()
    if (size.kind === "no_limit" || m === null || fits(m.totalBytes, size.gb) > 0) return { ok: true }
    return { ok: false, says: SAYS.room.sizeTooLarge(this.#d.m.o.serverName(), m.totalBytes, size.gb) }
  }
  async read(takenBytes: number | undefined): Promise<IsolatedRoom> {
    const { m } = this.#d
    const mem = m.memory()
    const all = m.free()
    const disk = all.reduce((a, b) => (b.share < a.share ? b : a))
    const now = this.#now()
    const more = this.more()
    const low = await m.noRoom()
    const total = mem?.totalBytes ?? 0
    const short = mem === null || mem.freeBytes === null ? SAYS.room.memoryNotRead : mem.ownMachine ? SAYS.room.shortInMachine(mem.freeBytes, mem.totalBytes) : SAYS.room.short(mem.freeBytes)
    return {
      readAt: m.o.clock.now(),
      disk: { freeBytes: Math.max(0, Math.floor(disk.bytes)), keptFreeBytes: Math.floor(disk.kept), ...(takenBytes !== undefined ? { takenBytes } : {}) },
      memory: {
        totalBytes: total, freeBytes: Math.max(0, Math.floor(mem?.freeBytes ?? 0)), takenBytes: Math.floor(now?.running.reduce<number>((n, x) => n + (x ?? 0), 0) ?? 0), ownMachine: mem?.ownMachine ?? false,
        sizes: MEMORY_SIZES.map((gb) => ({ gb, fits: fits(total, gb) })),
      },
      roomForOne: low === null && more > 0,
      says: low !== null ? SAYS.room.nothingStarts(low) : more < 1 ? short : SAYS.room.more(more),
    }
  }
}
