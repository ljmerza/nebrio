/**
 * What a session talked to (PROTOCOL §11.13 "What it reached", TS-49, TS-70): counted here and nowhere else.
 * Names are the session's own words, guarded; numbers beside them; never what was sent. The unusual stands first, and
 * of both the most sent, so that thousands of made-up names can't push it out of sight.
 */
import type { SealedReached, SealedTried, ReachedPlace, ShortText } from "../../../codec/src/index.ts"
import { shortText } from "../../../conversations/src/index.ts"
import { isObj, signOf } from "../util.ts"
import { REACHED_KEPT, TRIED_KEPT, UNUSUAL_REFUSED, UNUSUAL_SENT_BYTES } from "../values.ts"

export type Why = "no_internet" | "not_on_list" | "private_address" | "this_computer" | "another_name" | "name_hidden" | "not_only_fetching" | "makers_web" | "sign_in_elsewhere"
export type PlaceKind = "maker" | "place" | "package" | "address"

interface Row {
  kind: PlaceKind
  name: string
  times: number
  refused: number
  sent: number
  got: number
  why?: Why
  odd: boolean
  listed: boolean
}

/** Names kept apart; past them only their number grows, and the count says that it isn't the whole. */
export const NAMES_MAX = 20_000
/** Rows kept on the disk while the server is away: the most telling ones, a few hundred KB. */
const ROWS_KEPT = 2_000
/** A name's letters on the card: two lines of a phone. */
const NAME_SHOWN = 120

export interface Flow {
  sent(n: number): void
  got(n: number): void
}

export interface CounterOptions {
  /** Whether a name looks like another one. */
  odd: (name: string) => boolean
  /** Whether a session in this project went there before. */
  before: (name: string) => boolean
}

/**
 * A name as it is shown: the session's own word, so nothing in it can be taken for a link or an address with a path (TS-49), nor one of its letters
 * for another: whatever isn't plain ASCII stands there as its sign.
 */
function shownName(name: string): ShortText {
  const seen = name.replace(/[^\u0000-\u007f]/gu, signOf)
  const t = shortText(seen.replace(/[/?#\\]+/g, " ").replace(/:(?=\s)/g, "").trim() || "?", NAME_SHOWN)
  return { ...t, cleaned: t.cleaned || seen !== name }
}

export class Counter {
  #rows = new Map<string, Row>()
  /** What a session without internet tried, by kind and name. */
  #tried = new Map<string, { kind: "address" | "makers_web"; name: string; times: number }>()
  #triedTimes = 0
  #beyond = 0
  #beyondRefused = 0
  #sent = 0
  #complete = true
  readonly #o: CounterOptions
  /** Goes up with every change. */
  version = 0

  constructor(o: CounterOptions, was?: unknown) {
    this.#o = o
    if (was !== undefined) this.#read(was)
  }

  /** Something may have gone past the count. */
  incomplete(): void {
    if (this.#complete) this.version++
    this.#complete = false
  }

  #row(kind: PlaceKind, name: string, listed = false): Row | null {
    this.version++
    const key = `${kind} ${name}`
    let r = this.#rows.get(key)
    if (!r) {
      if (this.#rows.size >= NAMES_MAX) return null
      r = { kind, name, times: 0, refused: 0, sent: 0, got: 0, odd: kind === "place" && this.#o.odd(name), listed }
      this.#rows.set(key, r)
    }
    if (listed) r.listed = true
    return r
  }

  /** One let through; what flows is counted by what comes back. */
  through(kind: PlaceKind, name: string, listed = false): Flow {
    const r = this.#row(kind, name, listed)
    if (r) r.times++
    else {
      this.#beyond++
      this.#complete = false
    }
    return {
      sent: (n) => {
        this.#sent += n
        if (r) r.sent += n
        this.version++
      },
      got: (n) => {
        if (r) r.got += n
        this.version++
      },
    }
  }

  /** Packages kept on this computer that were given to it, all so far: one row for each registry. */
  given(from: string, count: number, bytes: number): void {
    const r = this.#row("package", from)
    if (!r) return
    r.times = count
    r.got = bytes
  }

  refused(kind: PlaceKind, name: string, why: Why): void {
    const r = this.#row(kind, name)
    if (!r) {
      this.#beyond++
      this.#beyondRefused++
      this.#complete = false
      return
    }
    r.refused++
    r.why = why
  }

  /** For a session without internet: something it tried and couldn't (`SealedTried`). */
  tried(kind: "address" | "makers_web", name: string): void {
    this.version++
    this.#triedTimes++
    const key = `${kind} ${name}`
    const t = this.#tried.get(key)
    if (t) t.times++
    else if (this.#tried.size < NAMES_MAX) this.#tried.set(key, { kind, name, times: 1 })
  }

  #unusual(r: Row): ReachedPlace["unusual"] {
    const u: ReachedPlace["unusual"] = []
    // The maker is sent the whole conversation each time: much of it is what a session does.
    if (r.kind !== "maker" && r.sent > UNUSUAL_SENT_BYTES && r.sent > r.got) u.push("much_sent")
    if (r.kind === "place" && r.times > 0 && !r.listed && !this.#o.before(r.name)) u.push("never_before")
    if (r.refused >= UNUSUAL_REFUSED) u.push("often_refused")
    if (r.odd) u.push("odd_name")
    if (r.kind === "address") u.push("by_address")
    return u
  }

  reached(at: number): SealedReached {
    const rows = [...this.#rows.values()].map((r) => ({ r, unusual: this.#unusual(r) }))
    rows.sort((a, b) => Number(b.unusual.length > 0) - Number(a.unusual.length > 0) || b.r.sent - a.r.sent || b.r.refused - a.r.refused || b.r.times - a.r.times)
    let refusedTimes = this.#beyondRefused
    for (const r of this.#rows.values()) refusedTimes += r.refused
    return {
      places: rows.slice(0, REACHED_KEPT).map(({ r, unusual }) => ({
        kind: r.kind, name: r.kind === "package" ? shortText(`${r.name}: ${r.times.toLocaleString("en-US")} kept package${r.times === 1 ? "" : "s"}`, NAME_SHOWN) : shownName(r.name), times: r.times, refused: r.refused, sentBytes: r.sent, gotBytes: r.got,
        ...(r.refused > 0 && r.why ? { why: r.why } : {}), unusual,
      })),
      placesTotal: this.#rows.size + this.#beyond,
      sentBytes: this.#sent,
      refusedTimes,
      complete: this.#complete,
      at,
    }
  }

  triedNow(): SealedTried {
    const all = [...this.#tried.values()].sort((a, b) => b.times - a.times)
    return { times: this.#triedTimes, places: all.slice(0, TRIED_KEPT).map((t) => ({ kind: t.kind, name: shownName(t.name), times: t.times })) }
  }

  /** The names it got through to, for the sessions after it in this project. */
  names(): string[] {
    return [...this.#rows.values()].filter((r) => r.kind === "place" && r.times > 0).map((r) => r.name)
  }

  // ---- Kept while the server is away (in the run's own folder) ----

  save(): object {
    // The most telling ones only: a session can't make the file grow without end.
    const rows = [...this.#rows.values()].sort((a, b) => b.sent - a.sent || b.refused - a.refused).slice(0, ROWS_KEPT)
    const rest = this.#rows.size - rows.length
    return {
      rows, beyond: this.#beyond + rest, beyondRefused: this.#beyondRefused + [...this.#rows.values()].reduce((n, r) => n + r.refused, 0) - rows.reduce((n, r) => n + r.refused, 0),
      sent: this.#sent, complete: this.#complete && rest === 0, tried: [...this.#tried.values()].sort((a, b) => b.times - a.times).slice(0, ROWS_KEPT), triedTimes: this.#triedTimes,
    }
  }

  #read(v: unknown): void {
    const n = (x: unknown): number => (typeof x === "number" && Number.isSafeInteger(x) && x >= 0 ? x : 0)
    if (!isObj(v) || !Array.isArray(v.rows) || !Array.isArray(v.tried)) {
      this.#complete = false
      return
    }
    for (const r of v.rows) {
      if (!isObj(r) || typeof r.name !== "string" || !["maker", "place", "package", "address"].includes(r.kind as string)) continue
      this.#rows.set(`${r.kind} ${r.name}`, { kind: r.kind as PlaceKind, name: r.name, times: n(r.times), refused: n(r.refused), sent: n(r.sent), got: n(r.got), ...(typeof r.why === "string" ? { why: r.why as Why } : {}), odd: r.odd === true, listed: r.listed === true })
    }
    for (const t of v.tried) if (isObj(t) && typeof t.name === "string" && (t.kind === "address" || t.kind === "makers_web")) this.#tried.set(`${t.kind} ${t.name}`, { kind: t.kind, name: t.name, times: n(t.times) })
    this.#beyond = n(v.beyond)
    this.#beyondRefused = n(v.beyondRefused)
    this.#sent = n(v.sent)
    this.#triedTimes = n(v.triedTimes)
    this.#complete = v.complete === true
  }
}
