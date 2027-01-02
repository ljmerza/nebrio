/**
 * Keeps the time for schedules (PROTOCOL §10.2): messages and new sessions that go later, once or again and again. Each keeps up to which moment it
 * was dealt with (`doneUntil`): the first moment after that is its next, in whatever zone the computer is by then, and none before it ever goes
 * again, whatever the clock does. A run is written down as begun before anything is done for it, so a stop in between can't make it go twice: its
 * `messageId` stands there only from the moment something may have been done.
 */
import { createHash, randomUUID } from "node:crypto"
import type { AnyRequest, Question, Schedule, ScheduleRun, ScheduleState, ScheduleWhat, ScheduleWhen } from "../../codec/src/index.ts"
import type { NewsEvent } from "../../live/src/index.ts"
import { ENDED_SCHEDULE_FOR, SETTER_REMOVED_SAYS } from "../../storage/src/index.ts"
import { isRefusal, ok, refuse, within, type Core, type Ctx, type Refusal, type Reply } from "./core.ts"
import { askAll } from "./isolated.ts"
import { agreedTo, stillAgreed } from "./agreed.ts"
import type { IsolatedFacts, Storage } from "./ports.ts"
import { SAYS } from "./says.ts"
import type { Judged, MessageWhat, Scheduled, StartWhat, WaitingFor } from "./scheduled.ts"
import { AHEAD_MOST, DAY, FAILURES_MOST, FIND_MOST, FOLLOW_EVERY, FOLLOW_PARTS, LATE_MOST, MEMORY_EVERY, LOOK_AT_LEAST_EVERY, SCHEDULES_MOST, SENTENCE_MOST } from "./values.ts"
import { atWords, latestMissed, nextMoment, repeats, zoneToGoBy, whenWords } from "./when.ts"

/** A time that came and isn't over yet, read out of what stands on disk. */
interface Run {
  /** Its moment; asked for by the person: that one. */
  at: number
  how: "asked_for" | "late" | "on_time"
  messageId: string
  /** `waiting`: nothing was done for it yet. `acting`: something may have been. `queued`: its message is in its session's queue. */
  stage: "acting" | "queued" | "waiting"
  waitingFor: WaitingFor
  sessionId?: string
}
type File = Parameters<Parameters<Storage["schedules"]["update"]>[0]>[0]
type Stored = File["schedules"][number]
/** Read as if this version knew every kind there is; what it doesn't know is told by `known`. */
type Kept = Omit<Schedule, "state" | "what" | "when"> & { what: ScheduleWhat; when: ScheduleWhen; state: ScheduleState }
type Entry = Omit<Stored, "schedule"> & { schedule: Kept }
type Put = Extract<AnyRequest, { type: "schedule.put" }>
type Came =
  | { how: "went"; sessionId: string }
  /** `uncounted`: nobody's failure. `then`: it is over for good, or stopped until somebody looks. */
  | { how: "failed"; says: string; uncounted?: true; then?: "files_gone" | "folder_gone" | "session_gone" }

/** Inside a change: leaves the file as it is, and this is the answer. */
class Instead extends Error {
  readonly reply: Reply
  constructor(reply: Reply) {
    super("instead")
    this.reply = reply
  }
}

const same = (a: unknown, b: unknown): boolean => line(a) === line(b)
/** The same content, whatever the order of the fields. */
const line = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined).sort(([p], [q]) => (p < q ? -1 : 1))) : x))
const stateOf = (e: Entry): string => e.schedule.state.kind
const known = (e: Entry): boolean => {
  const { what, when } = e.schedule
  return (what.kind === "message" || what.kind === "start") && (repeats(when) || when.kind === "at" || when.kind === "limit_lifts")
}
/** Goes when its time comes, unless it is paused. */
const live = (e: Entry): boolean => known(e) && (stateOf(e) === "waiting" || stateOf(e) === "due")

export class Schedules {
  readonly #c: Core
  readonly #does: Scheduled
  #stopped = false
  #cancel: (() => void) | undefined
  #looking = false
  #again = false
  #told = ""
  #upSince = 0
  readonly #running = new Map<string, Promise<ScheduleRun | undefined>>()
  /** Starts go one after the other: each is a program that starts, and at one time many may be due. */
  #lane: Promise<unknown> = Promise.resolve()
  /** Starts that found the memory taken although it had looked free: how often in a row, and when the next is tried. */
  readonly #taken = new Map<string, { times: number; next: number }>()
  /** Messages that came back without going, with why. */
  readonly #returned = new Map<string, string>()
  readonly #unseen = new Map<string, number>()
  /** Runs somebody asked for that still wait, by schedule: on disk such a one has no message yet. After a new start they go like any other. */
  readonly #pressed = new Map<string, { at: number; messageId: string }>()

  constructor(c: Core, does: Scheduled) {
    this.#c = c
    this.#does = does
  }

  // ---- the list

  get #store(): Storage["schedules"] {
    return this.#c.o.storage.schedules
  }
  #all(): readonly Entry[] {
    return this.#store.list() as unknown as readonly Entry[]
  }
  #find(id: string, f?: File): Entry | undefined {
    return ((f?.schedules ?? this.#all()) as unknown as Entry[]).find((e) => e.schedule.id === id)
  }
  #run(e: Entry): Run | undefined {
    const { run: r, schedule: s } = e
    if (!r) return undefined
    const pressed = this.#pressed.get(s.id)
    const messageId = r.messageId ?? (pressed?.at === r.moment ? pressed.messageId : idOf(OF_TIME, s.id, `${r.moment} ${s.setAt}`))
    return {
      at: r.moment, messageId, waitingFor: waitsFor(e, r.moment), ...(r.sessionId !== undefined ? { sessionId: r.sessionId } : {}),
      how: messageId.startsWith(OF_PRESS) ? "asked_for" : r.begunAt - r.moment > LOOK_AT_LEAST_EVERY ? "late" : "on_time",
      stage: r.messageId === undefined ? "waiting" : e.pendingMessageId === r.messageId ? "queued" : "acting",
    }
  }
  #now(): number {
    return this.#c.o.clock.now()
  }
  #zone(): string {
    return zoneToGoBy(this.#c.o.clock.timeZone?.())
  }

  /** One change: on disk before it is so, and before anybody hears of it. */
  async #change<R>(fn: (f: File) => R): Promise<R> {
    const r = await this.#store.update((f) => {
      const got = fn(f)
      for (const e of f.schedules as unknown as Entry[]) this.#settle(e)
      f.lastTickAt = this.#now()
      return got
    })
    this.#publish()
    return r
  }
  /** What is shown follows from what is so. */
  #settle(e: Entry): void {
    const s = e.schedule
    if (!live(e)) return
    s.state = e.run ? { kind: "due", since: e.run.moment, waitingFor: waitsFor(e, e.run.moment) } : { kind: "waiting" }
    const next = e.run ? null : this.#next(e)
    if (next === null) delete s.nextAt
    else s.nextAt = next
  }
  #done(e: Entry): number {
    return e.doneUntil ?? this.#store.store.get().lastTickAt
  }
  #next(e: Entry): number | null {
    const w = e.schedule.when
    if (repeats(w)) return nextMoment(w, this.#done(e), this.#zone())
    return w.kind === "at" ? w.at : null
  }

  #publish(lost?: number): void {
    if (this.#stopped) return
    const rank = (s: Kept): number => ({ due: 0, stopped: 3, ended: 4 } as Record<string, number>)[s.state.kind] ?? (s.paused ? 2 : 1)
    const by = (s: Kept): number => (s.state as { since?: number }).since ?? s.nextAt ?? Number.MAX_SAFE_INTEGER
    const all = this.#all().map((e) => structuredClone(e.schedule)).sort((a, b) => rank(a) - rank(b) || by(a) - by(b) || (a.id < b.id ? -1 : 1))
    const now = line(all)
    if (now === this.#told && lost === undefined) return
    this.#told = now
    this.#c.o.schedules.publish(all, lost)
  }

  // ---- the clock

  start(): void {
    this.#upSince = this.#now()
    this.#publish(this.#store.takeLost())
    this.poke()
  }
  stop(): void {
    this.#stopped = true
    this.#cancel?.()
  }
  /** Something changed that a schedule may wait for, or a device was removed: looks now. */
  poke(): void {
    if (this.#stopped) return
    this.#again = true
    if (this.#looking) return
    this.#looking = true
    this.#cancel?.()
    this.#c.background((async () => {
      try {
        while (this.#again && !this.#stopped) {
          this.#again = false
          await this.#look()
        }
      } catch {
        // Not written: nothing is done about it either, and the next look tries again.
        this.#c.report({ kind: "store_failed", what: "schedules" })
      } finally {
        this.#looking = false
        this.#arm()
      }
    })())
  }
  #arm(): void {
    if (this.#stopped) return
    const now = this.#now()
    let ms = LOOK_AT_LEAST_EVERY
    for (const e of this.#all()) {
      if (!live(e)) continue
      // Often at first, then ever less: what a run waits for is told by `poke` as well.
      if (e.run && waitsFor(e, e.run.moment) === "memory") ms = Math.min(ms, MEMORY_EVERY)
      else if (e.run) ms = Math.min(ms, Math.max(FOLLOW_EVERY, (now - e.run.moment) / FOLLOW_PARTS))
      const next = e.schedule.paused ? null : this.#next(e)
      if (next !== null && next > now) ms = Math.min(ms, next - now)
    }
    this.#cancel = this.#c.o.timer.after(ms, () => this.poke())
  }

  async #look(): Promise<void> {
    const now = this.#now()
    if (this.#came(structuredClone(this.#store.store.get()), now)) await this.#change((f) => void this.#came(f, now))
    this.#publish()
    for (const e of this.#all()) if (e.run && live(e) && !this.#running.has(e.schedule.id)) this.#c.background(this.#follow(e.schedule.id))
  }

  /** Deals with every moment that came. False: there was none, and nothing needs writing. */
  #came(f: File, now: number): boolean {
    let did = false
    const devices = this.#c.o.schedules.devices()
    for (const e of f.schedules as unknown as Entry[]) {
      const s = e.schedule
      const { when } = s
      // The store lists an ended one for its days, and drops it with the next thing written.
      if (stateOf(e) === "ended" && now - (s.state as { at: number }).at >= ENDED_SCHEDULE_FOR) did = true
      did = this.#internet(e) || did
      if (!live(e)) continue
      if (devices && !devices.includes(s.setBy.deviceId)) {
        this.#stopIt(e, "setter_removed", SETTER_REMOVED_SAYS)
        e.agreed = []
        did = true
        continue
      }
      // The clock was far ahead and was put right: what was done then is no word about today.
      if (this.#done(e) > now + DAY) {
        e.doneUntil = now
        did = true
      }
      if (when.kind === "limit_lifts") {
        if (s.paused || e.run || this.#does.limit(when.agent as never) !== false) continue
        this.#begin(e, now)
        did = true
        continue
      }
      const last = repeats(when) ? latestMissed(when, this.#done(e) + 1, now, this.#zone()) : when.at <= now && !e.run ? when.at : null
      if (last === null || (s.paused && when.kind === "at")) continue
      did = true
      e.doneUntil = last
      if (s.paused) continue
      if (now - last > LATE_MOST) {
        s.last = { at: last, result: "skipped_missed", says: SAYS.ranMissed }
        if (when.kind === "at") this.#endIt(e, "done", SAYS.ranMissed)
      } else if (e.run) s.last = { at: last, result: "skipped_previous_waiting", says: SAYS.ranWaits }
      else this.#begin(e, last)
    }
    return did
  }
  /**
   * One that needs the internet stops as soon as isolated sessions have none, and goes on by itself once they have it (SAFETY TS-154). What went by
   * meanwhile is a missed moment like any other. One whose session is being made isn't touched: that is judged where it is made.
   */
  #internet(e: Entry): boolean {
    const s = e.schedule
    const stopped = s.state.kind === "stopped" && s.state.why === "internet_off"
    if (!known(e) || s.what.kind !== "start" || (!stopped && (!live(e) || e.run?.messageId !== undefined))) return false
    const says = this.#does.noInternet(s.what as StartWhat)
    if ((says !== null) === stopped) return false
    if (says === null) s.state = { kind: "waiting" }
    else {
      const moment = e.run?.moment
      this.#stopIt(e, "internet_off", says)
      if (moment !== undefined) e.doneUntil = moment - 1
    }
    return true
  }
  #begin(e: Entry, moment: number): void {
    e.run = { moment, begunAt: this.#now() }
  }
  #stopIt(e: Entry, why: "failures" | "files_gone" | "internet_off" | "setter_removed", says: string): void {
    e.schedule.state = { kind: "stopped", why, at: this.#now(), says: clip(says) }
    delete e.schedule.nextAt
    delete e.run
    delete e.pendingMessageId
  }
  #endIt(e: Entry, why: "done" | "folder_gone" | "session_gone", says: string): void {
    e.schedule.state = { kind: "ended", why, at: this.#now(), says: clip(says) }
    delete e.schedule.nextAt
    delete e.run
    delete e.pendingMessageId
    delete e.facts
    e.agreed = []
  }

  // ---- a run

  /** Takes a schedule's run a step further. Gives how it came out, once it did. */
  #follow(id: string): Promise<ScheduleRun | undefined> {
    const going = this.#running.get(id)
    if (going) return going
    const step = async (): Promise<ScheduleRun | undefined> => {
      const e = this.#find(id)
      const run = e && this.#run(e)
      if (this.#stopped || !run || !live(e)) return undefined
      if (run.stage !== "waiting") return this.#trace(e, run)
      return e.schedule.what.kind === "start" ? this.#runStart(e, run) : this.#runMessage(e, run)
    }
    const isStart = this.#find(id)?.schedule.what.kind === "start"
    const p = (isStart ? this.#lane.then(step) : step()).catch(async (e: unknown) => {
      this.#c.report({ kind: "schedule_failed", why: e instanceof Error ? e.name : "error" })
      const run = this.#runOf(id)
      // Nothing was done for it yet: it isn't left due for good.
      return run?.stage === "waiting" && !this.#stopped ? this.#notNow(id, run, SAYS.ranBroke).catch(() => undefined) : undefined
    }).finally(() => this.#running.delete(id))
    if (isStart) this.#lane = p
    this.#running.set(id, p)
    return p
  }

  #runOf(id: string, f?: File): Run | undefined {
    const e = this.#find(id, f)
    return e && this.#run(e)
  }

  /** Whether this very run may still act: not removed, changed or stopped, and the device that set it still paired. */
  #may(id: string, revision: string, run: Run): boolean {
    const e = this.#find(id)
    const devices = this.#c.o.schedules.devices()
    return !this.#stopped && !!e && live(e) && !e.schedule.paused && e.schedule.revision === revision && this.#run(e)?.messageId === run.messageId && (!devices || devices.includes(e.schedule.setBy.deviceId))
  }
  /** Changes this run on disk. False: it isn't there any more. */
  #set(id: string, run: Run, to: Partial<Pick<Run, "sessionId" | "stage" | "waitingFor">>): Promise<boolean> {
    return this.#change((f) => {
      const e = this.#find(id, f)
      if (!e?.run || this.#run(e)?.messageId !== run.messageId) return false
      if (to.stage === "waiting") delete e.run.messageId
      else if (to.stage) e.run.messageId = run.messageId
      if (to.stage === "queued") e.pendingMessageId = run.messageId
      if (to.sessionId !== undefined) e.run.sessionId = to.sessionId
      if (to.waitingFor) e.schedule.state = { kind: "due", since: run.at, waitingFor: to.waitingFor }
      return true
    })
  }
  async #waits(id: string, run: Run, waitingFor: WaitingFor): Promise<undefined> {
    if (run.waitingFor !== waitingFor || run.stage === "acting") await this.#set(id, run, { waitingFor, ...(run.stage === "acting" ? { stage: "waiting" as const } : {}) })
    return undefined
  }
  /** It can't be now, and nothing was done for it: tried again for as long as a missed time still goes. */
  #notNow(id: string, run: Run, says: string): Promise<ScheduleRun | undefined> {
    if (run.how === "asked_for" || this.#now() - run.at > LATE_MOST) return this.#over(id, run, { how: "failed", says })
    return this.#waits(id, this.#runOf(id) ?? run, "agent_not_ready")
  }
  /** It isn't wanted any more. A server that ends isn't that: the next one looks into the run as it stands. */
  async #withdraw(id: string, run: Run): Promise<undefined> {
    if (this.#stopped) return undefined
    await this.#change((f) => {
      const e = this.#find(id, f)
      if (e && this.#run(e)?.messageId === run.messageId) delete e.run
    })
    return undefined
  }

  async #runMessage(e: Entry, run: Run): Promise<ScheduleRun | undefined> {
    const { id, revision } = e.schedule
    const what = e.schedule.what as MessageWhat
    const at = await this.#does.place(what.sessionId, e.schedule.setAt)
    if (at === undefined) return undefined
    if (at === "gone") return this.#over(id, run, { how: "failed", says: SAYS.ranGone, then: "session_gone" })
    const missing = await this.#does.missing(what)
    if (missing.length) return this.#over(id, run, { how: "failed", says: SAYS.scheduleFiles(missing), then: "files_gone" })
    if (!(await this.#acts(id, revision, run))) return this.#withdraw(id, run)
    const m = { deviceId: e.schedule.setBy.deviceId, messageId: run.messageId, text: what.text, attachments: structuredClone(what.attachments), scheduleId: id, at: run.at }
    const got = await this.#does.hand(at.sessionId, m, () => this.#may(id, revision, run)).catch(() => ({ how: "failed" as const, says: SAYS.ranUnknown, gone: undefined }))
    if (this.#stopped) return undefined
    switch (got.how) {
      case "withdrawn": return this.#withdraw(id, run)
      case "not_now": return this.#notNow(id, run, got.says)
      case "failed": return this.#over(id, run, { how: "failed", says: got.says, ...(got.gone ? { then: got.gone } : {}) })
      case "queued": {
        await this.#set(id, run, { stage: "queued", sessionId: got.sessionId })
        const now = this.#find(id)
        const as = now && this.#run(now)
        return as ? this.#trace(now, as) : undefined
      }
    }
  }

  async #runStart(e: Entry, run: Run): Promise<ScheduleRun | undefined> {
    const { id, revision, setBy } = e.schedule
    const what = e.schedule.what as StartWhat
    const waits = await this.#does.waitsFor(what)
    // It stays due for as long as it takes (PROTOCOL §11.20).
    if (waits?.for === "memory") {
      this.#taken.delete(id)
      return this.#waits(id, run, "memory")
    }
    if ((this.#taken.get(id)?.next ?? 0) > this.#now()) return undefined
    if (waits) return waits.for === "limit" && run.how !== "asked_for" ? this.#waits(id, run, "limit") : this.#notNow(id, run, waits.says)
    const missing = await this.#does.missing(what)
    if (missing.length) return this.#over(id, run, { how: "failed", says: SAYS.scheduleFiles(missing), then: "files_gone" })
    const judged = await this.#judge(e, setBy.deviceId)
    if (isRefusal(judged)) {
      const { cause, says, retry, wouldAsk } = judged.refused
      if (cause === "internet_off") {
        this.#again = true
        return undefined
      }
      if (cause === "folder_gone") return this.#over(id, run, { how: "failed", says: SAYS.ranFolderGone, then: "folder_gone" })
      if (cause === "would_ask" && wouldAsk !== "confirmation") return this.#over(id, run, { how: "failed", says: wouldAsk === "trust" ? SAYS.ranTrust : SAYS.ranOwnQuestion })
      return retry === "later" ? this.#notNow(id, run, says) : this.#over(id, run, { how: "failed", says })
    }
    // The yes to what costs is for this schedule as it was set, by whoever set it: without that nothing begins to cost.
    const pays = judged.questions.find((q) => q.kind === "paid_provider")
    if (pays && !this.#paysAgreed(e)) return this.#over(id, run, { how: "failed", says: SAYS.ranPays(this.#does.nameOf(what)) })
    const covered = judged.facts && this.#covered(e, judged)
    if (covered === null) return this.#over(id, run, { how: "failed", says: SAYS.ranChanged })
    if (!(await this.#acts(id, revision, run))) return this.#withdraw(id, run)
    const got = await this.#does.start(structuredClone(what), { ...judged, ...(covered ? { facts: covered } : {}) }, { deviceId: setBy.deviceId, scheduleId: id, messageId: run.messageId }, () => this.#may(id, revision, run))
    if (this.#stopped) return undefined
    if (got.ok) return this.#over(id, run, { how: "went", sessionId: got.sessionId })
    if (got.withdrawn) return this.#withdraw(id, run)
    if (got.waits) {
      // Each try is written down before and after. Where the look and the start don't agree for hours, that would be two writes every few seconds.
      const times = (this.#taken.get(id)?.times ?? 0) + 1
      this.#taken.set(id, { times, next: this.#now() + Math.min(LOOK_AT_LEAST_EVERY, MEMORY_EVERY * 2 ** times) })
      return this.#waits(id, { ...run, stage: "acting" }, "memory")
    }
    this.#taken.delete(id)
    const { retry, says } = got.reply.refused
    return retry === "later" ? this.#notNow(id, run, says) : this.#over(id, run, { how: "failed", says })
  }
  /** Written before anything is done for it. False: it may not any more. */
  async #acts(id: string, revision: string, run: Run): Promise<boolean> {
    return this.#may(id, revision, run) && (await this.#set(id, run, { stage: "acting" })) && this.#may(id, revision, run)
  }
  #judge(e: Entry, deviceId: string): Promise<Judged | Refusal> {
    const { when } = e.schedule
    return this.#does.judge(e.schedule.what as StartWhat, { deviceId, scheduleId: e.schedule.id, every: whenWords(when, this.#zone()), then: atWords(when, this.#zone()) })
  }
  /**
   * What it starts with: exactly what the yes was for, by the device that set it. The lists of names are as they are now, but without a name the yes
   * didn't show (TS-65). Null: it is something else by now.
   */
  #covered(e: Entry, j: Judged): IsolatedFacts | null {
    if (!e.facts || !e.agreed.length || !e.agreed.every((a) => a.deviceId === e.schedule.setBy.deviceId)) return null
    return stillAgreed(e.facts, j.facts!)
  }

  #paysAgreed(e: Entry): boolean {
    return e.agreed.some((a) => a.kind === "paid_provider" && a.deviceId === e.schedule.setBy.deviceId)
  }

  /** Something may have been done for it: finds out what came of it, and never does it again. */
  async #trace(e: Entry, run: Run): Promise<ScheduleRun | undefined> {
    const { id, what } = e.schedule
    const now = this.#now()
    if (what.kind === "start") {
      const sessionId = this.#does.startedSince(id, run.at)
      if (sessionId !== undefined) return this.#over(id, run, { how: "went", sessionId })
      // After a start of the server sessions take a moment to be found.
      return now - this.#upSince < FIND_MOST ? undefined : this.#over(id, run, { how: "failed", says: SAYS.ranUnknown })
    }
    const sessionId = run.sessionId ?? (what as MessageWhat).sessionId
    if (this.#does.went(run.messageId)) return this.#over(id, run, { how: "went", sessionId })
    const back = this.#returned.get(run.messageId)
    if (back !== undefined) {
      this.#returned.delete(run.messageId)
      return this.#over(id, run, { how: "failed", says: back })
    }
    const q = this.#does.queued(run.messageId)
    if (q) {
      this.#unseen.delete(run.messageId)
      if (run.stage !== "queued" || run.sessionId !== q.sessionId || run.waitingFor !== q.waitingFor) await this.#set(id, run, { stage: "queued", ...q })
      return undefined
    }
    // Gone from its queue, and the word that it went may come a moment later.
    const since = this.#unseen.get(run.messageId) ?? now
    this.#unseen.set(run.messageId, since)
    if (now - since < FOLLOW_EVERY) return undefined
    this.#unseen.delete(run.messageId)
    return this.#over(id, run, run.stage === "queued" ? { how: "failed", says: SAYS.ranTakenOut, uncounted: true } : { how: "failed", says: SAYS.ranUnknown })
  }

  /** Writes down how a run came out, and what becomes of its schedule. */
  #over(id: string, run: Run, came: Came): Promise<ScheduleRun | undefined> {
    return this.#change((f) => {
      const e = this.#find(id, f)
      if (!e?.run || this.#run(e)?.messageId !== run.messageId) return undefined
      const s = e.schedule
      const went = came.how === "went"
      const sessionId = went ? came.sessionId : e.run.sessionId
      const last: ScheduleRun = {
        at: run.at, result: !went ? "failed" : run.how === "late" ? "sent_late" : s.what.kind === "start" ? "started" : "sent", messageId: run.messageId,
        ...(went ? {} : { says: clip(came.says) }), ...(sessionId !== undefined ? { sessionId } : {}),
      }
      s.last = last
      delete e.run
      delete e.pendingMessageId
      if (went) s.failuresInRow = 0
      else if (!came.uncounted) s.failuresInRow++
      const then = went ? undefined : came.then
      const once = s.when.kind === "limit_lifts" || (s.when.kind === "at" && s.when.at <= this.#now())
      if (then === "session_gone" || then === "folder_gone") this.#endIt(e, then, last.says!)
      else if (then === "files_gone") this.#stopIt(e, then, last.says!)
      else if (once && (s.when.kind === "at" || run.how !== "asked_for")) this.#endIt(e, "done", went ? SAYS.ranDone : last.says!)
      else if (s.failuresInRow >= FAILURES_MOST) this.#stopIt(e, "failures", SAYS.ranFailures(FAILURES_MOST))
      return last
    })
  }

  /** `message_returned`: a message of a schedule came back without going. */
  heard(news: NewsEvent): void {
    if (news.type !== "message_returned") return
    const { messageId, says } = news as { messageId: string; says?: string }
    if (!this.#all().some((e) => e.run?.messageId === messageId)) return
    this.#returned.set(messageId, says ?? SAYS.ranReturned)
    this.poke()
  }
  /** A session changed: only what waits in its queue is looked at. */
  touched(sessionId: string): void {
    if (this.#all().some((e) => e.pendingMessageId !== undefined && e.run?.sessionId === sessionId)) this.poke()
  }
  /** Uploads a schedule still needs: they aren't tidied away. */
  uploadsInUse(): string[] {
    return this.#all().filter((e) => stateOf(e) !== "ended" && known(e)).flatMap((e) => {
      const { what } = e.schedule
      return (what.kind === "start" ? what.firstMessage.attachments : what.attachments).flatMap((a) => ("uploadId" in a ? [a.uploadId as string] : []))
    })
  }

  // ---- the requests

  /** Runs one; what can't be written down is said, and nothing is taken for kept. */
  async #answer(fn: () => Promise<Reply>): Promise<Reply> {
    try {
      return await fn()
    } catch (e) {
      if (e instanceof Instead) return e.reply
      this.#c.report({ kind: "store_failed", what: "schedules" })
      return refuse("server_broke", SAYS.scheduleSaves, "later")
    }
  }

  put(req: Put, ctx: Ctx): Promise<Reply> {
    return this.#answer(async () => {
      const { what, when } = req
      const wrong = this.#wrong(req)
      if (wrong) return wrong
      const there = this.#standing(req, ctx.deviceId)
      if ("reply" in there) return there.reply
      const missing = await this.#does.missing(what)
      if (missing.length) return refuse("file_refused", SAYS.scheduleFiles(missing), "no", { file: { why: "in_words" }, field: what.kind === "start" ? "what.firstMessage.attachments" : "what.attachments" })
      let kept: ScheduleWhat = what
      let judged: Judged | undefined
      if (what.kind === "message") {
        const at = await this.#does.place(what.sessionId)
        if (at === "gone") return refuse("gone", SAYS.scheduleNoSession, "no", { field: "what.sessionId" })
        if (at) kept = { ...what, sessionId: at.sessionId }
      } else {
        const got = await this.#does.judge(what, { deviceId: ctx.deviceId, scheduleId: req.scheduleId, every: whenWords(when, this.#zone()), then: atWords(when, this.#zone()) })
        if (isRefusal(got)) return got
        const no = this.#ask(ctx, got.questions)
        if (no) return no
        judged = got
      }
      const schedule = await this.#change((f) => {
        // As it is by now: the folders took a while to weigh.
        const now = this.#standing(req, ctx.deviceId, f)
        if ("reply" in now) throw new Instead(now.reply)
        const devices = this.#c.o.schedules.devices()
        if (devices && !devices.includes(ctx.deviceId)) throw new Instead(refuse("server_broke", SAYS.scheduleSaves))
        const old = now.was
        // A message in a queue stays there, and no other is put beside it. What only waited is set anew.
        const going = old?.run?.messageId !== undefined ? old.run : undefined
        const schedule: Kept = {
          id: req.scheduleId, revision: newRevision(), what: kept, when, paused: req.paused ?? old?.schedule.paused ?? false, state: going ? old!.schedule.state : { kind: "waiting" }, failuresInRow: 0,
          setBy: this.#setBy(ctx.deviceId), setAt: this.#now(), ...(old?.schedule.last ? { last: old.schedule.last } : {}),
        }
        const e: Entry = {
          schedule, agreed: this.#yeses(judged, ctx.deviceId), doneUntil: this.#now(), ...(judged?.facts ? { facts: agreedTo(judged.facts) } : {}),
          ...(going ? { run: going } : {}), ...(going && old!.pendingMessageId !== undefined ? { pendingMessageId: old!.pendingMessageId } : {}),
        }
        const all = f.schedules as unknown as Entry[]
        if (old) all[all.indexOf(old)] = e
        else all.push(e)
        this.#settle(e)
        return structuredClone(schedule)
      })
      this.poke()
      return ok({ schedule })
    })
  }
  #ask(ctx: Ctx, questions: readonly Question[]): Reply | null {
    return askAll(ctx, questions, (kind) => (kind === "sealed_write_folder" ? SAYS.writeFolderShort : SAYS.needsYes))
  }
  #yeses(j: Judged | undefined, deviceId: string): Stored["agreed"] {
    return (j?.questions ?? []).map(({ kind }) => ({ kind, deviceId, at: this.#now() }))
  }
  #setBy(deviceId: string): Schedule["setBy"] {
    return { deviceId, deviceName: this.#c.o.deviceName(deviceId) ?? "" }
  }

  /** The one it changes, or the answer: it stands there already, was changed or removed elsewhere, or there is no room. */
  #standing(req: Put, deviceId: string, f?: File): { was: Entry | undefined } | { reply: Reply } {
    const was = this.#find(req.scheduleId, f)
    if (!was && req.basedOn !== undefined) return { reply: refuse("stale", SAYS.scheduleGone, "now") }
    if (was && req.basedOn !== was.schedule.revision) {
      const s = was.schedule
      // Sent again after its answer was lost: it is what it was to be.
      const is = s.setBy.deviceId === deviceId && stateOf(was) !== "ended" && same([s.what, s.when, s.paused], [req.what, req.when, req.paused ?? s.paused])
      return { reply: is ? ok({ schedule: structuredClone(s) }) : refuse("stale", SAYS.scheduleStale, "now") }
    }
    if (!was || stateOf(was) === "ended") {
      const size = ((f?.schedules ?? this.#all()) as unknown as Entry[]).filter((e) => stateOf(e) !== "ended").length
      if (size >= SCHEDULES_MOST) return { reply: refuse("too_large", SAYS.tooManySchedules, "no", { limit: SCHEDULES_MOST, limitUnit: "schedules", size }) }
    }
    return { was }
  }
  #wrong({ what, when }: Put): Refusal | null {
    const no = (field: string, says: string): Refusal => refuse("invalid", says, "no", { field })
    if ((what as { kind: string }).kind !== "message" && (what as { kind: string }).kind !== "start") return no("what", SAYS.scheduleNewer)
    const now = this.#now()
    switch (when.kind) {
      case "at": return when.at <= now ? no("when.at", SAYS.timePast) : when.at > now + AHEAD_MOST ? no("when.at", SAYS.timeFar) : null
      case "limit_lifts": return what.kind === "start" && what.agent === when.agent ? null : no("when.agent", SAYS.scheduleLimitAgent)
      case "days": if (when.days.length === 0) return no("when.days", SAYS.noDay)
      // falls through
      case "daily": case "weekdays": return /^([01]\d|2[0-3]):[0-5]\d$/.test(when.time) ? null : no("when.time", SAYS.notATime)
      default: return no("when", SAYS.scheduleNewer)
    }
  }

  pause(req: Extract<AnyRequest, { type: "schedule.pause" }>, ctx: Ctx): Promise<Reply> {
    return this.#answer(async () => {
      const e = this.#find(req.scheduleId)
      if (!e || stateOf(e) === "ended") return refuse("gone", SAYS.scheduleGone)
      const stopped = stateOf(e) === "stopped"
      if (e.schedule.paused === req.paused && (req.paused || !stopped)) return ok({ done: true, already: true })
      const { revision, what, setBy } = e.schedule
      // Whoever starts a stopped one again is the one who set it from then on, so its yeses are theirs to give (NS-15).
      const setter = stopped ? ctx.deviceId : setBy.deviceId
      let judged: Judged | undefined
      if (!req.paused && known(e) && what.kind === "start") {
        const got = await this.#judge(e, setter)
        if (isRefusal(got)) return notAgain(what, got, SAYS.againNoInternet(this.#c.o.computerName()))
        const pays = got.questions.some((q) => q.kind === "paid_provider")
        if (got.questions.length && (setBy.deviceId !== setter || (pays && !this.#paysAgreed(e)) || (got.facts && !this.#covered(e, got)))) {
          const no = this.#ask(ctx, got.questions)
          if (no) return no
          judged = got
        }
      }
      await this.#change((f) => {
        const x = this.#find(req.scheduleId, f)
        if (!x || stateOf(x) === "ended") throw new Instead(refuse("gone", SAYS.scheduleGone))
        const s = x.schedule
        if (s.revision !== revision) throw new Instead(refuse("busy", SAYS.scheduleStale, "now"))
        s.paused = req.paused
        s.revision = newRevision()
        const now = this.#now()
        if (req.paused) {
          if (x.run?.messageId === undefined) delete x.run
          return
        }
        if (stopped) {
          s.state = { kind: "waiting" }
          s.failuresInRow = 0
        }
        if (stopped || judged) s.setBy = this.#setBy(ctx.deviceId)
        if (judged) {
          if (judged.facts) x.facts = agreedTo(judged.facts)
          x.agreed = this.#yeses(judged, ctx.deviceId)
        }
        // Times that went by while it was stopped don't go now.
        x.doneUntil = now
        if (s.when.kind === "at" && s.when.at <= now && !x.run) this.#endIt(x, "done", SAYS.ranPaused)
      })
      this.poke()
      return ok({ done: true, already: false })
    })
  }

  remove(req: Extract<AnyRequest, { type: "schedule.remove" }>): Promise<Reply> {
    return this.#answer(async () => {
      const already = !this.#find(req.scheduleId)
      if (!already) await this.#change((f) => void (f.schedules = f.schedules.filter((e) => e.schedule.id !== req.scheduleId)))
      return ok({ done: true, already })
    })
  }

  runNow(req: Extract<AnyRequest, { type: "schedule.run_now" }>, ctx: Ctx): Promise<Reply> {
    return this.#answer(async () => {
      const id = req.scheduleId
      // Named after the press: the same press again finds what it began.
      const messageId = idOf(OF_PRESS, id, `${ctx.deviceId} ${ctx.requestId}`)
      const e = this.#find(id)
      if (!e || stateOf(e) === "ended") return e?.schedule.last?.messageId === messageId ? ok({ run: e.schedule.last }) : refuse("gone", SAYS.scheduleGone)
      if (e.schedule.last?.messageId === messageId) return ok({ run: e.schedule.last })
      if (this.#run(e)?.messageId !== messageId) {
        if (!known(e)) return refuse("busy", SAYS.scheduleNewer)
        if (stateOf(e) === "stopped") return refuse("busy", SAYS.runNowPaused)
        const waits = () => refuse("busy", e.schedule.what.kind === "message" ? SAYS.runNowWaits : SAYS.scheduleGoing, "later")
        if (e.run) return waits()
        await this.#change((f) => {
          const x = this.#find(id, f)
          if (!x) throw new Instead(refuse("gone", SAYS.scheduleGone))
          if (x.run || !live(x)) throw new Instead(waits())
          const at = this.#now()
          this.#pressed.set(id, { at, messageId })
          this.#begin(x, at)
        })
      }
      const run = await within(this.#follow(id), this.#c.t.quickAnswerMs, undefined)
      this.poke()
      if (run) return ok({ run })
      const now = this.#runOf(id)
      if (now?.messageId === messageId && now.stage === "queued") {
        return ok({ run: { at: now.at, result: "sent", says: SAYS.runNowQueued, messageId, ...(now.sessionId ? { sessionId: now.sessionId } : {}) } })
      }
      return refuse("busy", SAYS.scheduleGoing, "now")
    })
  }
}

/** Why what couldn't be set any more isn't started again: `schedule.put`'s cause, in words for one that stands already (samples of `schedule.pause`). */
function notAgain(what: StartWhat, r: Refusal, again: string): Refusal {
  const { field, ...no } = r.refused
  switch (no.cause) {
    case "internet_off": return refuse("internet_off", again)
    case "folder_gone": return refuse("folder_gone", SAYS.againNoFolder(what.folder))
    case "forbidden": return field === "what.caution" ? refuse("forbidden", SAYS.againAsks) : { refused: no }
    case "would_ask": return no.wouldAsk === "trust" ? { refused: { ...no, says: SAYS.againTrust(what.agent === "codex" ? "codex" : "claude_code") } } : { refused: no }
    default: return { refused: no }
  }
}

/** What its run waits for, as last seen; before anything was: the likeliest. */
function waitsFor({ schedule: { state, what } }: Entry, moment: number): WaitingFor {
  return state.kind === "due" && state.since === moment ? state.waitingFor as WaitingFor : what.kind === "start" ? "agent_not_ready" : "session_busy"
}

/** Of a time that came, and of a press on "run now": told apart by the id, also after a new start of the server. */
const OF_TIME = "m-sch-"
const OF_PRESS = "m-now-"
/** Made from the schedule and its moment, so that whoever is handed it twice knows it. */
const idOf = (of: string, scheduleId: string, moment: string): string => `${of}${createHash("sha256").update(`${scheduleId}\n${moment}`).digest("hex").slice(0, 40)}`
const newRevision = (): string => `sr-${randomUUID()}`
const clip = (s: string): string => (s.length <= SENTENCE_MOST ? s : `${s.slice(0, SENTENCE_MOST - 1)}…`)
