/**
 * Old copies, kept until they are thrown away (DESIGN §10.18, PROTOCOL §11.13, SAFETY TS-81, TS-82):
 * `sealed.kept.read`, `sealed.kept.discard`, and the look once a day that throws old ones away when the person has said so.
 *
 * Whether a copy's work is back is the files piece's to say (`work.back`), by the contents of the files alone; `running` and
 * `pushed` are added here. A copy goes by one function only, `#throwAway`, whoever asked for it: looked at once more, and out
 * of reach before anything else is waited for. Everything that isn't plainly back stays.
 */
import { createHash } from "node:crypto"
import path from "node:path"
import type { CopyWork, KeptCopy, KeptRoom } from "../../codec/src/index.ts"
import { ok, refuse } from "../../codec/src/index.ts"
import { shortText } from "../../conversations/src/index.ts"
import type { Handlers } from "../../live/src/index.ts"
import type { CopiesLookedFile } from "../../../contract/ts/storage.ts"
import type { NoteStore } from "../../storage/src/index.ts"
import type { Copies, CopyWork as CopyJobs } from "./copies.ts"
import { sleep, type Clock, type Report } from "../../box/src/ports.ts"
import { clearToolFolders } from "./tool-folders.ts"
import { nameIn } from "../../box/src/util.ts"
import { DAY_MS, NAME_CHARS, TOOL_FOLDERS_KEPT_MS } from "../../box/src/values.ts"
import { SAYS } from "../../box/src/words.ts"

export type KeptHandlers = Required<Pick<Handlers, "sealed.kept.read" | "sealed.kept.discard">>

export interface KeptTimes {
  /** How long looking at all copies may take before the list is answered with what is known; and throwing away. */
  readMs: number
  discardMs: number
  /** How often ended copies are gone through for unpacked packages. */
  clearMs: number
}
/** An app waits for an answer about ten seconds: with the rest of the way it has to be on its way before. Folders of tools go by the hour. */
export const KEPT_TIMES: KeptTimes = { readMs: 7_000, discardMs: 7_000, clearMs: 60_000 }
/** The most copies that are listed: ten times what fits the room with a copy of 400 MB. And how many are looked at beside each other: the disk is one. */
const LISTED = 500
const AT_ONCE = 2
/** What was seen this short a while ago fills in for one the time didn't reach. Nothing is ever thrown away on it. */
const SEEN_MS = 2 * 60_000
/** Lists given out that a request may still build on: each device's last few. */
const GIVEN = 50
/** As `CopyWork.says` and a name in the list have room. */
const SAYS_CHARS = 300
/** 128 bits: two lists are never the same by chance. */
const REVISION_LETTERS = 32
/** One copy looked at and measured while nobody waits. */
const ALONE_MS = 60_000
/** The sizes for a question. */
const TOGETHER_MS = 1000
/** A start that is refused for want of room says what they would give: nobody waits longer for that. */
const COULD_MS = 2000
/** Another throwing away is over in seconds. */
const BUSY_SECONDS = 5
/** A copy whose unpacked packages couldn't be taken out is tried again after so long. */
const AGAIN_MS = 6 * 3600_000

/** The packages kept, as far as the two messages need them. */
export interface PackagesRoom {
  room(): { count: number; bytes: number; mostBytes: number }
  empty(): Promise<{ freedBytes: number; left: number }>
}

export interface KeptDeps {
  work: CopyJobs["work"]
  /** `copies/looked.json`. */
  looked: Pick<NoteStore<CopiesLookedFile>, "get" | "put">
  copies: Copies
  clock: Clock
  report: Report
  /** Its session runs, starts or is just ending. */
  runs(keep: string): boolean
  nameOf(sessionId: string): string | undefined
  tell(says: string): void
  /** After how many days old copies go by themselves; undefined: never. */
  afterDays(): number | undefined
  packages: PackagesRoom
  times?: Partial<KeptTimes> | undefined
}

const sameWork = (w: CopyWork): string => JSON.stringify(w)
const mayGo = (w: CopyWork): boolean => w.kind === "nothing_changed" || w.kind === "back"

export class Kept {
  readonly #d: KeptDeps
  readonly #times: KeptTimes
  /** What each copy was last seen as, and when. */
  readonly #seen = new Map<string, { at: number; work: CopyWork }>()
  /** Sizes of ended copies, with the end they were measured after: nothing changes in them. */
  readonly #sizes = new Map<string, { end: number | undefined; bytes: number }>()
  readonly #given = new Map<string, Map<string, string>>()
  readonly #asked = new Map<string, { kind: "discard_copies"; says: string }>()
  readonly #tried = new Map<string, number>()
  /** Whose unpacked packages are out, and the end they were taken out after. */
  readonly #cleared = new Map<string, number>()
  #pass = 0
  #throwing = false
  #atWork = false
  #stopped = false
  /** Also when it couldn't be written down. */
  #last: number | undefined
  #lastClear = -Infinity
  #now = false

  constructor(d: KeptDeps) {
    this.#d = d
    this.#times = { ...KEPT_TIMES, ...d.times }
  }
  stop(): void {
    this.#stopped = true
    this.#pass++
  }

  // ---- Looking ---------------------------------------------------------------------------------------------------------

  /** The copy's work as it is this moment, but for how it compares: what needs no look. */
  #without(keep: string): CopyWork | null {
    if (this.#d.runs(keep)) return { kind: "running" }
    const under = this.#d.copies.under(keep)
    if (under !== null) return { kind: "cannot_tell", says: under === "pushed" ? SAYS.kept.pushed : SAYS.kept.brought }
    // Begun and never ended: a server that has only just started doesn't know yet what still runs in it.
    return this.#d.copies.endOf(keep) === undefined ? { kind: "cannot_tell", says: SAYS.kept.noEnd } : null
  }
  /** One look, now. */
  async #back(keep: string): Promise<CopyWork> {
    const rec = this.#d.copies.sharing(keep)[0]
    if (!rec?.copy) return { kind: "cannot_tell", says: SAYS.kept.notCompared }
    let b: Awaited<ReturnType<CopyJobs["work"]["back"]>>
    try {
      b = await this.#d.work.back(this.#d.copies.where(rec))
    } catch {
      return { kind: "cannot_tell", says: SAYS.kept.notCompared }
    }
    switch (b.r) {
      case "nothing_changed":
        return { kind: "nothing_changed" }
      case "back":
        return { kind: "back", how: b.how }
      case "not_back":
        return { kind: "not_back", files: b.files, commits: b.commits, pushed: this.#d.copies.sharing(keep).some((r) => r.copy?.pushed !== undefined) }
      case "cannot_tell":
        return { kind: "cannot_tell", says: b.says.slice(0, SAYS_CHARS) }
      default:
        return { kind: "cannot_tell", says: SAYS.kept.notCompared }
    }
  }

  /**
   * These copies as they are now, as far as the time goes: a few beside each other, those not looked at for longest first.
   * The rest goes on being looked at after the answer, so that the next one has them.
   */
  async #look(keeps: string[], ms: number, beside = false): Promise<Map<string, CopyWork>> {
    const pass = beside ? this.#pass : ++this.#pass
    const out = new Map<string, CopyWork>()
    const todo = keeps.filter((k) => {
      const w = this.#without(k)
      if (w) out.set(k, w)
      return w === null
    }).sort((a, b) => (this.#seen.get(a)?.at ?? 0) - (this.#seen.get(b)?.at ?? 0))
    const next = async (): Promise<void> => {
      for (let k = todo.shift(); k !== undefined && pass === this.#pass; k = todo.shift()) {
        const w = await this.#back(k)
        // Somebody may have gone into it meanwhile.
        const is = this.#without(k) ?? w
        out.set(k, is)
        this.#seen.set(k, { at: this.#d.clock.now(), work: is })
      }
    }
    await within(Promise.all(Array.from({ length: AT_ONCE }, next)), ms)
    const now = this.#d.clock.now()
    const said = new Map<string, CopyWork>()
    for (const k of keeps) {
      const was = this.#seen.get(k)
      const w = out.get(k) ?? this.#without(k) ?? (was && was.work.kind !== "running" && now - was.at <= SEEN_MS ? was.work : { kind: "cannot_tell" as const, says: SAYS.kept.noTime })
      said.set(k, w)
    }
    return said
  }

  async #size(keep: string): Promise<number> {
    const { copies } = this.#d
    const over = !this.#d.runs(keep)
    const end = copies.endOf(keep)
    const was = this.#sizes.get(keep)
    if (over && was && was.end === end) return was.bytes
    const bytes = await copies.size(keep)
    this.#sizes.set(keep, { end: over ? end : undefined, bytes })
    return bytes
  }

  /** What these take, for a question: as far as a second goes. They were mostly measured when the list was read. */
  async #together(keeps: string[]): Promise<number> {
    const until = performance.now() + TOGETHER_MS
    let bytes = 0
    for (const k of keeps) bytes += (await within(this.#size(k), until - performance.now())) ?? this.#sizes.get(k)?.bytes ?? 0
    return bytes
  }

  /** The session a copy is shown by: the one it was made for, as long as its record is there. */
  #sessionOf(keep: string): string {
    const all = this.#d.copies.sharing(keep)
    return all.find((r) => r.sessionId === keep)?.sessionId ?? all[0]?.sessionId ?? keep
  }
  #name(keep: string): string {
    const named = this.#d.copies.sharing(keep).map((r) => r.sessionId).sort((a, b) => Number(b === keep) - Number(a === keep))
    for (const id of named) {
      const n = nameIn(this.#d.nameOf(id))
      if (n) return n
    }
    return SAYS.kept.noName(path.basename(this.#real(keep)) || "a folder")
  }
  #real(keep: string): string {
    return this.#d.copies.sharing(keep)[0]?.copy?.real ?? ""
  }
  /** Copies with a record: one without isn't one yet, or was cut off while it was made. */
  #all(): string[] {
    const { copies } = this.#d
    return copies.keeps().filter((k) => copies.sharing(k).length > 0)
  }

  async #read(): Promise<KeptRoom> {
    const { copies, clock } = this.#d
    const all = this.#all()
    const until = performance.now() + this.#times.readMs
    const sizes = new Map<string, number>()
    const measured = (async () => {
      for (const k of all) sizes.set(k, await this.#size(k))
    })()
    const seen = await this.#look(all, this.#times.readMs)
    await within(measured, until - performance.now())
    // One thrown away meanwhile isn't there any more.
    const rows = this.#all().filter((k) => seen.has(k)).map((keep): KeptCopy & { keep: string } => {
      const work = seen.get(keep)!
      const endedAt = work.kind === "running" ? undefined : copies.endOf(keep)
      return {
        keep, sessionId: this.#sessionOf(keep), name: shortText(this.#name(keep), NAME_CHARS), real: this.#real(keep),
        bytes: sizes.get(keep) ?? this.#sizes.get(keep)?.bytes ?? 0, ...(endedAt !== undefined ? { endedAt } : {}), work,
      }
    }).sort((a, b) => b.bytes - a.bytes || (a.keep < b.keep ? -1 : 1))
    const given = new Map(rows.map((r) => [r.keep, sameWork(r.work as CopyWork)]))
    const revision = `kr-${createHash("sha256").update(JSON.stringify([...given].sort(([a], [b]) => (a < b ? -1 : 1)))).digest("hex").slice(0, REVISION_LETTERS)}`
    this.#given.delete(revision)
    this.#given.set(revision, given)
    for (const k of this.#given.keys()) {
      if (this.#given.size <= GIVEN) break
      this.#given.delete(k)
    }
    return {
      readAt: clock.now(), revision, copies: rows.slice(0, LISTED).map(({ keep: _k, ...c }) => c), copiesTotal: rows.length, copiesBytes: rows.reduce((n, r) => n + r.bytes, 0),
      packages: this.#d.packages.room(),
    }
  }

  /** What would come of the copies whose work is in the person's folders, for a sentence: as far as is known in a moment. Nothing is thrown away for it. */
  async could(): Promise<number> {
    const all = this.#all()
    const seen = await this.#look(all, COULD_MS, true)
    return this.#together(all.filter((k) => mayGo(seen.get(k)!)))
  }
  /** What all copies take, and what else their sessions wrote, which lies with Docker; undefined: not measured in that time. */
  async taken(ms: number): Promise<number | undefined> {
    return within((async () => {
      let n = 0
      for (const k of this.#all()) n += Math.max(await this.#size(k), ...this.#d.copies.sharing(k).map((r) => r.written?.bytes ?? 0))
      return n
    })(), ms)
  }

  // ---- Throwing away ------------------------------------------------------------------------------------------------------

  /** Looked at once more, and gone if its work is back in this very moment. What it freed; null: it stays. */
  async #throwAway(keep: string, ms = ALONE_MS): Promise<number | null> {
    const { copies, report } = this.#d
    let bytes = 0
    const done = await copies.throwAway(keep, async () => {
      const until = performance.now() + ms
      const size = await within(this.#size(keep), ms)
      // What is looked at last is whether its work is back.
      const w = await within(this.#back(keep), until - performance.now())
      if (size === undefined || w === undefined) return false
      this.#seen.set(keep, { at: this.#d.clock.now(), work: w })
      bytes = size
      return !this.#stopped && mayGo(w)
    })
    if (done === "failed") report({ kind: "copy_failed", step: "remove" })
    if (done !== "done") return null
    this.#seen.delete(keep)
    this.#sizes.delete(keep)
    return bytes
  }

  readonly handlers: KeptHandlers = {
    "sealed.kept.read": async () => ok(await this.#read()),

    "sealed.kept.discard": async (req, ctx) => {
      const { what } = req
      if (what.kind === "packages") return ok(await this.#d.packages.empty())
      if (what.kind !== "copies") return refuse("invalid", SAYS.kept.unknownWhat, "no", { field: "what" })
      const busy = () => refuse("busy", SAYS.kept.busy, "later", { retryAfterSeconds: BUSY_SECONDS })
      if (this.#throwing) return busy()
      const { copies } = this.#d
      const of = new Map(this.#all().flatMap((k) => copies.sharing(k).map((r): [string, string] => [r.sessionId, k])))
      const keeps = [...new Set(what.sessionIds.map((id) => of.get(id)))]
      // What was asked about these copies on this list: a yes to it goes on, whatever became of one of them since.
      const about = `${req.basedOn} ${[...what.sessionIds].sort().join(" ")}`
      const asked = this.#asked.get(about)
      if (!asked || !req.confirmed?.length || ctx.ask(asked)) {
        const stale = () => refuse("stale", SAYS.kept.stale, "now")
        const given = this.#given.get(req.basedOn)
        if (!given || keeps.some((k) => k === undefined)) return stale()
        const named = keeps as string[]
        const now = await this.#look(named, this.#times.discardMs)
        const all = this.#all()
        if (all.length !== given.size || all.some((k) => !given.has(k))) return stale()
        // Of the others it counts whether they still run or not; what is thrown away is looked at as it is now.
        const running = sameWork({ kind: "running" })
        if (all.some((k) => this.#d.runs(k) !== (given.get(k) === running))) return stale()
        const noTime = (w: CopyWork): boolean => w.kind === "cannot_tell" && w.says === SAYS.kept.noTime
        if (named.some((k) => !noTime(now.get(k)!) && sameWork(now.get(k)!) !== given.get(k))) return stale()
        const not = named.find((k) => !mayGo(now.get(k)!))
        if (not !== undefined) {
          const { kind } = now.get(not)!
          const says = kind === "running" ? SAYS.kept.runs : kind === "not_back" ? SAYS.kept.notBack : SAYS.kept.cantTell
          return refuse("forbidden", says(this.#name(not)), "no", { field: "what.sessionIds" })
        }
        if (named.length === 0) return ok({ freedBytes: 0, left: 0 })
        const bytes = await this.#together(named)
        const question = { kind: "discard_copies" as const, says: SAYS.kept.question(named.map((k) => this.#name(k)), bytes) }
        this.#asked.delete(about)
        this.#asked.set(about, question)
        if (this.#asked.size > GIVEN) this.#asked.delete(this.#asked.keys().next().value!)
        const no = ctx.ask(question)
        if (no) return no
      }
      // The yes was for these copies. What changed since is seen at each one's own look, just before it goes.
      this.#throwing = true
      let [freedBytes, left, went] = [0, 0, 0]
      try {
        const until = performance.now() + this.#times.discardMs
        for (const k of keeps) {
          if (k === undefined) continue
          const rest = until - performance.now()
          const freed = rest > 0 ? await this.#throwAway(k, rest) : null
          if (freed === null) left++
          else {
            freedBytes += freed
            went++
          }
        }
      } finally {
        this.#throwing = false
      }
      this.#d.report({ kind: "copies_thrown_away", went, left, bytes: freedBytes })
      return ok({ freedBytes, left })
    },
  }

  // ---- By itself ------------------------------------------------------------------------------------------------------------

  /** Copies that ended at least so many days ago. One whose end isn't known never goes by itself. */
  #old(days: number): string[] {
    const { copies, clock } = this.#d
    return this.#all().filter((k) => {
      const end = copies.endOf(k)
      return end !== undefined && end <= clock.now() - days * DAY_MS && this.#without(k) === null
    })
  }
  /** What would go today after so many days, for the question that turns it on. */
  async wouldGo(days: number): Promise<{ count: number; kept: number }> {
    const seen = await this.#look(this.#old(days), this.#times.readMs)
    return { count: [...seen].filter(([, w]) => mayGo(w)).length, kept: this.#all().length }
  }

  /** From the server's ticks: the look that is due, once a day, and what else is done with ended copies. Never two at once. */
  async chores(): Promise<void> {
    if (this.#atWork || this.#stopped) return
    this.#atWork = true
    try {
      const days = this.#d.afterDays()
      const now = this.#d.clock.now()
      if (days !== undefined && !this.#throwing && this.#due(now)) await this.#daily(days, now)
      if (performance.now() - this.#lastClear >= this.#times.clearMs) {
        this.#lastClear = performance.now()
        await this.#clear()
      }
    } finally {
      this.#atWork = false
    }
  }
  /** The person has just said after how many days they go: those that are old enough go at once. */
  lookNow(): void {
    this.#now = true
  }
  #due(now: number): boolean {
    if (this.#now) return true
    const last = this.#last ?? this.#d.looked.get()?.lookedAt
    return last === undefined || now >= last + DAY_MS || now < last
  }
  async #daily(days: number, now: number): Promise<void> {
    this.#last = now
    this.#now = false
    // Not on the disk: looked at again after the next start.
    await this.#d.looked.put({ format: 1, lookedAt: now }).catch(() => {})
    let [looked, went, bytes] = [0, 0, 0]
    this.#throwing = true
    try {
      for (const k of this.#old(days)) {
        // The person may have changed their mind while it went on.
        if (this.#stopped || this.#d.afterDays() !== days) break
        looked++
        const freed = await this.#throwAway(k)
        if (freed !== null) {
          went++
          bytes += freed
        }
        await sleep(0)
      }
    } finally {
      this.#throwing = false
    }
    this.#d.report({ kind: "old_copies", looked, went, bytes })
    if (went > 0) this.#d.tell(SAYS.kept.went(went, bytes, days))
  }

  /** A day after the end, what a package tool unpacked in a copy goes: it comes again from the lock file. */
  async #clear(): Promise<void> {
    const { copies, clock } = this.#d
    for (const keep of this.#all()) {
      if (this.#stopped) return
      const end = copies.endOf(keep)
      const now = clock.now()
      if (end === undefined || now < end + TOOL_FOLDERS_KEPT_MS || this.#cleared.get(keep) === end || now < (this.#tried.get(keep) ?? 0) + AGAIN_MS || this.#without(keep) !== null) continue
      this.#tried.set(keep, now)
      const went = await copies.alone(keep, () => clearToolFolders({ work: this.#d.work, copies, keep }))
      if (went === undefined) continue
      this.#cleared.set(keep, end)
      this.#tried.delete(keep)
      if (went === 0) continue
      this.#sizes.delete(keep)
      this.#d.report({ kind: "tool_folders", went })
    }
  }
}

/**
 * What comes of it within that time, else undefined; it goes on alone then. The time is really over at the end: a timer may ring
 * a little early, and the next copy would then be looked at in what is left, and go or stay by luck.
 */
async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  if (ms <= 0) return undefined
  const until = performance.now() + ms
  let late: NodeJS.Timeout | undefined
  const over = new Promise<undefined>((r) => {
    const ring = (): void => {
      const rest = until - performance.now()
      if (rest <= 0) r(undefined)
      else late = setTimeout(ring, Math.ceil(rest))
    }
    ring()
  })
  try {
    return await Promise.race([p, over])
  } finally {
    clearTimeout(late)
  }
}
