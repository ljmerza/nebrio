/**
 * What isolated sessions write while they run (DESIGN §10.33; SAFETY TS-152, TS-158, TS-159). A whole count is dear, so it is made seldom and one look at the
 * free room, which costs nothing, says in between whether it could matter; and whatever the sizes say, the computer keeps room for itself.
 * Time here is the watch's own ticks: a computer that slept hasn't been writing, nor failing to count.
 */
import type { Clock } from "./ports.ts"
import { OwnCount, type AskCounter, type Count } from "./own-count.ts"
import { SIGN_IN_MOST } from "./door/containers.ts"
import { COUNT_GAP_TIMES, freeFrom, freeOf, goneSince, isPast, least, shareOf, usedOf, type Before, type Free, type Limit, type RoomNumbers, type StatFs, type Used } from "./room.ts"

/** What is watched of one session. */
export interface Watched {
  /** The run's folder, where its counter answers. */
  dir: string
  /** What it may change, as the counter was given it. */
  folders: readonly string[]
  /** What lay in its folders before it. `count`: the first one, which says it where nothing else does. */
  before(count?: Count): Before
  limit(): Limit
  /** Whether a turn goes on. */
  works(): boolean
}
export type RoomEnd = "room_used_up" | "computer_full" | "not_counted" | "sign_in_large"
export interface RoomActs {
  /** Its processes stand still; true once they do. */
  hold(id: string): Promise<boolean>
  proceedWith(id: string): Promise<void>
  end(id: string, why: RoomEnd): void
  /** It was counted. */
  counted(id: string, now: Counted): void
  /** Another counter in the place of one that gives no sign. */
  renew(id: string): void
}
export interface RoomDeps {
  numbers: RoomNumbers
  statfs: StatFs
  ask: AskCounter
  clock: Clock
  /** Docker doesn't answer. */
  away(): boolean
  /** Where all of them write: the server's own folder and Docker's storage, as far as this computer shows it. */
  shared(): readonly string[]
  acts: RoomActs
}
export interface Counted {
  used: Used
  count: Count
  at: number
}

interface Its {
  w: Watched
  own: OwnCount
  t: number
  /** The last whole count, when by its ticks, and the free room as it was when that was asked for. */
  last: (Counted & { t: number; free: Free[] }) | null
  asked: { t: number; free: Free[] } | null
  freeAt: number
  /** What is gone on its disks and none of its counts explains, since it was last counted while it stood still. */
  hidden: number
  /** Held still: past its size; since the computer's room ran out; for one count that nothing can run away from. */
  held: "size" | "computer" | "count" | null
  heldAt: number
  /** What it had taken when the computer last had plenty of room, and between its last two counts. */
  roomy: number
  grew: number
  ending: boolean
}

/** Less than this gone from a disk is what any computer does by itself. */
const QUIET_BYTES = 4 * 1024 ** 2
/** The next count that the size makes sooner still leaves the counter twice as long as it takes. */
const SOON_TIMES = 2
/** What no count explains, as a share of the size, before one is made while it stands still. */
const HIDDEN_SHARE = 0.25
/** The first count, before the session's first word, is looked for this often. */
const FIRST_LOOK_MS = 10

export class RoomWatch {
  readonly #d: RoomDeps
  readonly #its = new Map<string, Its>()
  /** Counts ticks for all of them. */
  #t = 0
  #heldNo = 0
  /** Of the computer's room: whether it ran short, and all are held. */
  #short = false

  constructor(d: RoomDeps) {
    this.#d = d
  }

  // ---- Who is watched

  add(id: string, w: Watched): void {
    this.#its.set(id, this.#its.get(id) ?? this.#new(w))
  }
  #new(w: Watched): Its {
    return { w, own: new OwnCount(w.dir, this.#d.ask), t: 0, last: null, asked: null, freeAt: 0, hidden: 0, held: null, heldAt: 0, roomy: 0, grew: 0, ending: false }
  }
  /** It is being ended, by whomever: nothing is counted any more, and what it frees isn't there yet. */
  ending(id: string): void {
    const x = this.#its.get(id)
    if (x) x.ending = true
  }
  /** It is gone. */
  drop(id: string): void {
    this.#its.delete(id)
  }
  last(id: string): Counted | null {
    return this.#its.get(id)?.last ?? null
  }
  isHeld(id: string): boolean {
    return this.#its.get(id)?.held != null
  }

  /** Counted before its first word; null: it couldn't be, by then. Whatever lies there already is no session's fault: only the counter's own end stops it. */
  async first(id: string, w: Watched, ms: number): Promise<Counted | null> {
    const x = this.#new(w)
    const free = this.#free(x)
    const until = performance.now() + ms
    // The counter's shell says by its pipe that it is there; it was started a moment ago.
    x.own.ask(0, 0)
    for (;;) {
      const got = x.own.look(performance.now(), { away: false, stillMs: 300, most: 0 })
      if ("count" in got) {
        x.last = { used: usedOf(got.count, w.folders, w.before(got.count)), count: got.count, at: this.#d.clock.now(), t: 0, free }
        x.roomy = x.last.used.bytes
        this.#its.set(id, x)
        return x.last
      }
      if (performance.now() >= until) return null
      await new Promise((r) => setTimeout(r, FIRST_LOOK_MS))
    }
  }
  // ---- The looks

  /** Every disk it writes to, as this computer shows it. */
  #free(x: Its): Free[] {
    const { numbers, statfs, shared } = this.#d
    return freeOf([x.w.dir, ...x.w.folders, ...shared()], numbers, statfs)
  }
  /** Docker's own, as the counter last saw it. */
  #dockers(x: Its): Free[] {
    const r = x.last?.count.room
    return r ? [freeFrom("docker", "docker", { bytes: r.bytes, total: r.total, files: r.files, ffree: r.ffree }, this.#d.numbers)] : []
  }

  /** One look at all of them; `everyMs` has gone by since the last. */
  look(): void {
    const { numbers: n } = this.#d
    this.#t += n.everyMs
    let shortest = Number.POSITIVE_INFINITY
    for (const [id, x] of this.#its) {
      if (x.ending) continue
      x.t += n.everyMs
      const free = this.#look(id, x)
      if (free) {
        const l = least([...free, ...this.#dockers(x)])
        shortest = Math.min(shortest, l?.share ?? Number.POSITIVE_INFINITY)
      }
    }
    if (shortest < Number.POSITIVE_INFINITY || this.#short) this.#keep(shortest)
  }
  #look(id: string, x: Its): Free[] | null {
    const { numbers: n } = this.#d
    if (x.asked) this.#answer(id, x)
    if (x.ending || x.held === "size") return null
    const near = this.#short || x.freeAt < 0
    if (x.last && !near && x.t - x.freeAt < n.freeMs) return null
    const free = this.#free(x)
    const l = least([...free, ...this.#dockers(x)])
    // Below zero: there is less than twice the kept room, and it is looked at each time.
    x.freeAt = l && l.share < 2 ? -1 : x.t
    if (!x.asked && this.#isDue(x, free)) this.#ask(x, free)
    return free
  }
  #isDue(x: Its, free: Free[]): boolean {
    const { numbers: n } = this.#d
    if (!x.last) return true
    const since = x.t - x.last.t
    const gone = goneSince(x.last.free, free)
    const limit = x.w.limit()
    if (limit && x.last.used.bytes + gone >= limit.bytes && gone > 0 && since >= Math.max(n.everyMs, SOON_TIMES * x.last.count.tookMs)) return true
    if (x.held !== null) return false
    // At rest with a quiet disk there is nothing to count.
    if (!x.w.works() && gone < QUIET_BYTES) return false
    return since >= Math.min(n.latestMs, Math.max(n.countMs, COUNT_GAP_TIMES * x.last.count.tookMs))
  }
  #most(x: Its): number {
    const limit = x.w.limit()
    return limit === null ? 0 : limit.files + x.w.before().reduce((s, b) => s + b.files, 0)
  }
  #ask(x: Its, free: Free[]): void {
    x.asked = { t: x.t, free }
    x.own.ask(x.t, this.#most(x))
  }

  #answer(id: string, x: Its): void {
    const { numbers: n, acts, clock } = this.#d
    const got = x.own.look(x.t, { away: this.#d.away(), stillMs: n.stillMs, most: this.#most(x) })
    if (!("count" in got)) {
      if (got.renew) acts.renew(id)
      if (got.stillMs >= n.stillMs) this.#end(id, x, "not_counted")
      return
    }
    const { count } = got
    const { free } = x.asked!
    x.asked = null
    if (count.signin > SIGN_IN_MOST) return this.#end(id, x, "sign_in_large")
    const used = usedOf(count, x.w.folders, x.w.before(count))
    const limit = x.w.limit()
    const was = x.last
    x.grew = Math.max(0, used.bytes - (was?.used.bytes ?? used.bytes))
    if (x.held === "count") x.hidden = 0
    else if (was) x.hidden = Math.max(0, x.hidden + goneSince(was.free, free) - x.grew)
    x.last = { used, count, at: clock.now(), t: x.t, free }
    const l = least([...free, ...this.#dockers(x)])
    if (!l || l.share >= 2) x.roomy = used.bytes
    acts.counted(id, x.last)
    if (isPast(count, used, limit)) return this.#end(id, x, "room_used_up")
    if (x.held === "count") return this.#proceedWith(id, x)
    // Something writes that it doesn't show: it is counted once more while nothing in there can move away from the count.
    if (limit && x.hidden >= HIDDEN_SHARE * limit.bytes && x.held === null) {
      x.held = "count"
      void this.#d.acts.hold(id).then((still) => {
        if (x.held !== "count" || x.ending) return
        if (still) this.#ask(x, this.#free(x))
        else x.held = null
      })
    }
  }
  /** Past the size it stands still at once, so that nothing grows while the rest is done. */
  #end(id: string, x: Its, why: RoomEnd): void {
    if (x.ending) return
    x.ending = true
    const still = x.held !== null ? Promise.resolve(true) : this.#d.acts.hold(id)
    x.held = "size"
    void still.catch(() => false).then(() => this.#d.acts.end(id, why))
  }
  #proceedWith(id: string, x: Its): void {
    x.held = null
    void this.#d.acts.proceedWith(id).catch(() => {})
  }

  // ---- The computer's own room

  /** `share`: of what is kept free, how much is there, on the disk that has the least. */
  #keep(share: number): void {
    const running = [...this.#its].filter(([, x]) => !x.ending)
    if (share < 0.5 && !this.#short) {
      this.#short = true
      for (const [id, x] of running) {
        if (x.held === "size") continue
        x.held = "computer"
        x.heldAt = ++this.#heldNo
        // What it had written up to then is counted once it stands still.
        void this.#d.acts.hold(id).then(() => {
          if (x.held === "computer" && !x.ending) this.#ask(x, this.#free(x))
        }, () => {})
      }
      return
    }
    if (!this.#short) return
    // One that is being ended gives nothing back yet; those that run on after it are looked at when it is gone.
    if ([...this.#its.values()].some((x) => x.ending)) return
    const held = running.filter(([, x]) => x.held === "computer").sort((a, b) => a[1].heldAt - b[1].heldAt)
    if (held.length === 0) {
      this.#short = false
      return
    }
    if (share >= 0.5 && share < Number.POSITIVE_INFINITY) return this.#proceedWith(...held[0]!)
    if (share >= 0.5 || held.some(([, x]) => x.asked)) return
    const by = (what: (x: Its) => number) => held.map(([id, x]) => ({ id, x, n: what(x) })).filter((o) => o.n > QUIET_BYTES / 4).sort((a, b) => b.n - a.n)[0]
    // The one that wrote the most since it was counted last; where that was a moment ago, since there was plenty of room.
    const it = by((x) => x.grew) ?? by((x) => (x.last?.used.bytes ?? 0) - x.roomy)
    if (it) this.#end(it.id, it.x, "computer_full")
  }

  share(id: string): number {
    const x = this.#its.get(id)
    return x?.last ? shareOf(x.last.used, x.w.limit()) : 0
  }
}
