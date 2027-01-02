/**
 * Helpers that become isolated sessions (DESIGN §10.30, PROTOCOL §11.3, SAFETY TS-126 to TS-136). The one owner of it: here is decided what becomes
 * of a call, here tickets are made and bound, here a session is asked for in the one way of every session a command starts, here is held for whom
 * it still runs, and here the record is written, from what the box and the copy say, and kept until it was handed over.
 *
 * Nothing here can start a plain helper, or let one go on: only the person's yes does (`outside`), and a helper that only reads.
 */
import { randomInt } from "node:crypto"
import type { InPlaceOf, TurnedOutcome, TurnedRecord, WaitsForIt } from "../../../contract/ts/turned.ts"
import type { SessionSummary, StartedBy } from "../../codec/src/index.ts"
import { HelperTypes, shortText, type HelperTypeList } from "../../conversations/src/index.ts"
import type { Decided, HeldCall, Standing, Turned } from "../../asks/src/ports.ts"
import type { TurnedCallsStore } from "../../storage/src/stores/turned-calls.ts"
import { fit, inProjects, type Asked } from "./asked.ts"
import { ANY_HELPER } from "../../box/src/helper-types.ts"
import type { Copies } from "./copies.ts"
import type { Entries, Entry } from "./entries.ts"
import type { OverBecause } from "../../box/src/halves.ts"
import { newWaitId, type Line } from "./line.ts"
import type { SealedOptions } from "./ports.ts"
import type { Records } from "../../box/src/records.ts"
import { no, type No } from "../../box/src/refused.ts"
import { FORK, markerOf, messageSaid, onlyReads, runnerIn, workflowSaid } from "./turned-gate.ts"
import { asksSays, beginsSays, endedSays, notStartedSays, refusedSays, runCommand, saysNotThere, stillRunsSays, type Told, waitsSays, watchCommand, type WhyNone } from "./turned-record.ts"
import { nameIn } from "../../box/src/util.ts"
import { ASKER_LOOK_MS, FOLLOW_ROUND_MS, HELPER_TYPES_MS, NAME_CHARS, QUESTION_KEEPS_MS, TASK_CHARS_MAX, TICKET_KINDS, TICKET_LETTERS, UNFOLLOWED_MS } from "../../box/src/values.ts"
import { SAYS } from "../../box/src/words.ts"

type Call = ReturnType<TurnedCallsStore["list"]>[number]
type Final = NonNullable<Call["record"]>

/** Between two rounds a small model writes one short line: so long the next one counts as on its way. */
const NEXT_ROUND_MS = 30_000
/** Counting what lies on the copy after the end; without it the record says that there is work, and not how much. */
const COUNT_MS = 20_000
/** Of a session's id in its commands, where no other begins like it: short enough for a small model to copy without a fault. */
const SHORT_ID = 4
const TYPE_CHARS = 120
/** What an agent may name as a model: an alias or a full id, and nothing that reads as an option. */
const MODEL = /^[a-z0-9][a-zA-Z0-9._[\]-]{0,79}$/
const AS_THE_ASKER = "inherit"
/** Sessions remembered as begun without "always". One forgotten has its helpers turned, which is what the setting says. */
const SESSIONS_KEPT = 5_000
/** From this version on Claude Code stops a helper when its gate doesn't answer (DESIGN §10.30). */
export const HOLDS_BACK_FROM = "2.1.295"

/** Whether this version is that one or a later one; undefined: the version isn't known. */
export function holdsBack(version: string | undefined): boolean | undefined {
  const parts = (v: string): number[] | null => (/^\d+\.\d+\.\d+/.test(v) ? v.split(/[.\-+ ]/).slice(0, 3).map(Number) : null)
  const [is, least] = [parts(version ?? ""), parts(HOLDS_BACK_FROM)!]
  if (!is) return undefined
  const i = is.findIndex((n, k) => n !== least[k])
  return i < 0 || is[i]! > least[i]!
}

/** Whoever typed `nebrio isolated …`: whose shell it was typed in, as the program found it by itself. */
export interface Caller {
  by: StartedBy
  /** Aborted when the command was stopped or its connection is gone. */
  signal?: AbortSignal
}
export type Followed = { ok: true; record: TurnedRecord } | No
/** What `nebrio isolated …` calls. There is none that answers a question or writes to a session. */
export interface IsolatedCommand {
  run(ticket: string, c: Caller): Promise<Followed>
  watch(id: string, c: Caller): Promise<Followed>
  report(id: string, c: Caller): Promise<Followed>
}

/** Of a used ticket, only while the server runs. */
interface Live {
  followers: number
  /** When somebody last followed it, or this server began. */
  last: number
  /** Its go-between has ended. */
  gone: boolean
  /** It is the person's since then. */
  person?: number
  /** A question of it has been open since then. */
  asks?: number
  starting?: Promise<void>
  /** That it still runs was said to the agent that asked, whose go-between gave up. */
  toldSo: boolean
  ending: boolean
  /** The process of the agent that asked, as it was last known: whoever watches sessions forgets it with its end. */
  asker?: number
  shown: string
  wake: Set<() => void>
}

export interface TurningDeps {
  o: SealedOptions
  records: Records
  entries: Entries
  line: Line
  copies: Pick<Copies, "where">
  /** The most minutes agents may have. */
  most(): number
  /** What a session's card shows of it changed. */
  shown(sessionId: string): void
}

export class Turning implements Turned, IsolatedCommand {
  readonly #d: TurningDeps
  readonly #store: TurnedCallsStore
  readonly #types: HelperTypes
  /** Whether "always" was on when a session began. */
  readonly #began = new Map<string, boolean>()
  readonly #conversations = new Map<string, string>()
  readonly #folders = new Map<string, string>()
  readonly #live = new Map<string, Live>()
  readonly #stop: () => void
  #closed = false

  constructor(d: TurningDeps) {
    this.#d = d
    this.#store = d.o.storage.turnedCalls
    this.#types = new HelperTypes({ timer: d.o.timer })
    this.#stop = d.o.timer.every(ASKER_LOOK_MS, () => this.#look())
  }
  get #now(): number {
    return this.#d.o.clock.now()
  }

  // ---- Whether it holds

  /** The setting, wherever the agent can hold a helper back. A version nobody could read isn't taken for an old one: the setting was given for one that can. */
  on(): boolean {
    return this.#d.o.storage.settings.note() === "always" && holdsBack(this.#d.o.claudeVersion?.()) !== false
  }
  workflowsOff(): boolean {
    return this.on() && this.#d.o.storage.settings.workflows() === "off"
  }
  begins(sessionId: string, how: "new" | "picked_up" | "cleared" | "condensed"): void {
    if (how === "condensed" && this.#began.has(sessionId)) return
    this.#began.delete(sessionId)
    this.#began.set(sessionId, this.on())
    if (this.#began.size > SESSIONS_KEPT) this.#began.delete(this.#began.keys().next().value!)
  }
  /** One this server didn't see begin has the gate because it was given it: "always" was on then. */
  holds(sessionId: string): boolean {
    return this.on() && this.#began.get(sessionId) !== false && this.#d.records.get(sessionId) === undefined
  }

  // ---- The gate

  async decide(call: HeldCall): Promise<Decided> {
    if (call.conversation !== undefined) keep(this.#conversations, call.sessionId, call.conversation)
    if (!this.holds(call.sessionId)) return { kind: "goes_on" }
    if (call.askedBy !== undefined && this.known(call.sessionId, call.askedBy)?.kind === "go_between") return { kind: "denied", says: SAYS.turned.oneTask }
    const { input } = call
    if (call.tool === "SendMessage") return call.to === "go_between" || call.to === "only_reads" ? { kind: "goes_on" } : { kind: "outside", what: "more_work", task: messageSaid(input) }
    if (call.tool === "Workflow") return this.workflowsOff() ? { kind: "denied", says: SAYS.turned.noWorkflows } : { kind: "outside", what: "workflow", task: workflowSaid(input) }

    const task = typeof input.prompt === "string" ? input.prompt : ""
    const type = typeof input.subagent_type === "string" && input.subagent_type !== "" ? input.subagent_type : undefined
    const marker = markerOf(task)
    if (marker) return { kind: "outside", what: "helper", need: marker.need, reason: marker.reason, ...(type !== undefined ? { helperType: type } : {}), task }
    const list = await this.#typesOf(call.sessionId)
    // One with a name of its own is a teammate, whatever its type.
    if (type !== undefined && input.name === undefined && input.team_name === undefined && onlyReads(type, list)) return { kind: "only_reads" }
    const runner = runnerIn(list)
    if (runner === null) return { kind: "denied", says: SAYS.turned.noRunner }
    const askedAs = shortText(typeof input.description === "string" && input.description.trim() !== "" ? input.description : task, NAME_CHARS).text
    // On disk before anybody hears of it. A rejection is a no: nothing runs in its place.
    const made = await this.#store.make({
      ticket: newTicket(), toolUseId: call.callId, askedIn: call.sessionId, ...(call.askedBy !== undefined ? { askedBy: call.askedBy } : {}), askedAs: askedAs || "work for a sub-agent", ...(type !== undefined ? { helperType: fit(type, TYPE_CHARS) } : {}),
      ...(typeof input.model === "string" && MODEL.test(input.model) && input.model !== AS_THE_ASKER ? { model: input.model } : {}), task,
    })
    if (made.kind === "full") return { kind: "denied", says: SAYS.turned.full }
    if (call.folder !== undefined) keep(this.#folders, made.call.ticket, call.folder)
    const provider = this.#d.o.sessions.get(call.sessionId)?.summary.provider
    return { kind: "turned", ticket: made.call.ticket, runner, model: provider === undefined || provider.id === "subscription" }
  }
  async #typesOf(sessionId: string): Promise<HelperTypeList> {
    const file = this.#conversations.get(sessionId) ?? this.#d.o.sessions.get(sessionId)?.at?.path
    return file === undefined ? { known: false } : this.#types.of({ agent: "claude_code", path: file } as Parameters<HelperTypes["of"]>[0], HELPER_TYPES_MS).catch(() => ({ known: false as const }))
  }
  async onlyReads(sessionId: string, type: string): Promise<boolean> {
    return onlyReads(type, await this.#typesOf(sessionId))
  }

  // ---- Whose a ticket is

  /** A session that went on under a new id is the same one. */
  #newest(sessionId: string): string {
    return this.#d.o.sessions.movedTo(sessionId)?.to ?? sessionId
  }
  #same(a: string, b: string): boolean {
    return a === b || this.#newest(a) === this.#newest(b)
  }
  async bind(ticket: string, helper: { sessionId: string; helperId: string }): Promise<boolean> {
    const c = this.#store.get(ticket)
    return c !== undefined && this.#same(c.askedIn, helper.sessionId) && this.#store.bind(ticket, c.askedIn, helper.helperId)
  }
  known(sessionId: string, helperId: string): ReturnType<Turned["known"]> {
    const c = this.#store.list().find((x) => x.goBetween === helperId && this.#same(x.askedIn, sessionId))
    if (c) return { kind: "go_between", ticket: c.ticket }
    return this.#store.wasLetOut(sessionId, helperId) || this.#store.wasLetOut(this.#newest(sessionId), helperId) ? { kind: "let_out" } : undefined
  }
  letOut(sessionId: string, helperId: string, name?: string): Promise<void> {
    return this.#store.letOut({ askedIn: sessionId, helper: helperId, ...(name !== undefined ? { name } : {}), at: this.#now })
  }
  #liveOf(ticket: string): Live {
    let l = this.#live.get(ticket)
    if (!l) this.#live.set(ticket, (l = { followers: 0, last: this.#now, gone: false, toldSo: false, ending: false, shown: "", wake: new Set() }))
    return l
  }
  #wake(ticket: string): void {
    for (const f of [...(this.#live.get(ticket)?.wake ?? [])]) f()
  }
  #ofSession(sessionId: string | undefined): Call | undefined {
    if (sessionId === undefined) return undefined
    const ids = this.#d.entries.of(sessionId)?.ids ?? [sessionId]
    return this.#store.list().find((c) => c.sessionId !== undefined && ids.includes(c.sessionId))
  }
  /** Whether this session, or this entry of the line, stands in a helper's place. */
  inHelpersPlace(e: Pick<Entry, "ids" | "waitId">): boolean {
    return this.#ofSession(e.ids.at(-1)) !== undefined || (e.waitId !== undefined && this.#store.list().some((c) => c.waitId === e.waitId))
  }

  // ---- `nebrio isolated …`

  async run(ticket: string, c: Caller): Promise<Followed> {
    const call = typeof ticket === "string" ? this.#store.get(ticket) : undefined
    if (!call) return no(75, SAYS.turned.lapsed, "ticket_lapsed")
    // Bound by the hook that saw the go-between run this very command; nobody else is told anything of it.
    if (c.by?.kind !== "session" || !this.#same(call.askedIn, c.by.sessionId) || call.goBetween === undefined) return no(77, SAYS.turned.notYours, "not_your_ticket")
    try {
      const use = await this.#store.use(ticket, call.askedIn, call.goBetween)
      if (use === "lapsed") return no(75, SAYS.turned.lapsed, "ticket_lapsed")
      if (use === "not_yours") return no(77, SAYS.turned.notYours, "not_your_ticket")
    } catch {
      return no(1, SAYS.startFailed)
    }
    return this.#follow(ticket, c.signal, () => this.#ensure(ticket))
  }
  async watch(id: string, c: Caller): Promise<Followed> {
    const call = this.#byShortId(id)
    if (!call || c.by?.kind !== "session" || !this.#same(call.askedIn, c.by.sessionId)) return no(77, SAYS.turned.notYoursToSee, "not_your_ticket")
    return this.#follow(call.ticket, c.signal)
  }
  async report(id: string, c: Caller): Promise<Followed> {
    const call = this.#byShortId(id)
    const theirs = call !== undefined && c.by?.kind === "session" && this.#same(call.askedIn, c.by.sessionId)
    if (c.by?.kind !== "computer" && call && !theirs) return no(77, SAYS.turned.notYoursToSee, "not_your_ticket")
    if (!call) return no(1, SAYS.turned.noReport, "not_found")
    const r = this.#recordOf(call)
    const final = finalOf(call)
    if (!final || call.sessionId === undefined) return { ok: true, record: r }
    const { sessionId } = call
    const words = await this.#wordsOf(sessionId)
    return { ok: true, record: { ...r, says: this.#says(final.outcome, call, { tookMs: await this.#tookOf(call, final), words, files: await this.#files(sessionId), ...(call.helperType !== undefined && saysNotThere(final.says, call.helperType) ? { notThere: call.helperType } : {}) }, true) ?? final.says } }
  }

  /** What its commands name it by: the first letters of its id, as many as tell it from the others. */
  #shortId(c: Call): string {
    const id = c.sessionId!
    const others = this.#store.list().filter((x) => x !== c && x.sessionId !== undefined && x.sessionId !== id).map((x) => x.sessionId!)
    let n = SHORT_ID
    while (n < id.length && others.some((o) => o.startsWith(id.slice(0, n)))) n++
    return id.slice(0, n)
  }
  #byShortId(id: unknown): Call | undefined {
    if (typeof id !== "string" || id.length < SHORT_ID) return undefined
    const all = this.#store.list().filter((c) => c.sessionId !== undefined)
    const whole = all.find((c) => c.sessionId === id)
    const some = all.filter((c) => c.sessionId!.startsWith(id))
    return whole ?? (some.length === 1 ? some[0] : undefined)
  }

  /** Follows it for a round, or until it is over. `first`: what is to be done before, by whoever comes first. */
  async #follow(ticket: string, signal: AbortSignal | undefined, first?: () => Promise<void>): Promise<Followed> {
    const l = this.#liveOf(ticket)
    const { timer } = this.#d.o
    l.followers++
    l.gone = false
    l.last = this.#now
    let left = signal?.aborted === true
    let late = false
    let wake = (): void => {}
    let news = false
    const hear = (): void => {
      news = true
      wake()
    }
    const leave = (): void => {
      left = true
      hear()
    }
    l.wake.add(hear)
    signal?.addEventListener("abort", leave)
    const cancel = timer.after(FOLLOW_ROUND_MS, () => {
      late = true
      hear()
    })
    void this.#store.change(ticket, (c) => void (c.followedAt = this.#now)).catch(() => {})
    const call = this.#store.get(ticket)
    if (call) this.#askerOf(call, l)
    this.#show(ticket)
    try {
      void first?.().catch(() => {}).then(hear)
      for (;;) {
        const c = this.#store.get(ticket)
        if (!c) return no(75, SAYS.turned.lapsed, "ticket_lapsed")
        if (left || late || this.#closed || this.#recordOf(c).over) break
        if (!news) await new Promise<void>((done) => (wake = done))
        news = false
      }
    } finally {
      cancel()
      signal?.removeEventListener("abort", leave)
      l.wake.delete(hear)
      l.followers--
      l.last = this.#now
    }
    // Its command was stopped, or the agent program is gone and took it along: nobody waits any more (TS-129).
    if (left && !this.#closed) await this.#nobodyWaits(ticket)
    this.#show(ticket)
    const c = this.#store.get(ticket)
    return c ? { ok: true, record: this.#recordOf(c) } : no(75, SAYS.turned.lapsed, "ticket_lapsed")
  }

  // ---- Starting it

  /** Asks for its session, once. Whoever comes again while that goes on waits for the same. */
  async #ensure(ticket: string): Promise<void> {
    const l = this.#liveOf(ticket)
    const c = this.#store.get(ticket)
    if (!c || c.sessionId !== undefined || c.record !== undefined || (c.waitId !== undefined && this.#d.line.has(c.waitId))) return
    l.starting ??= this.#start(ticket, c).finally(() => delete l.starting)
    return l.starting
  }
  async #start(ticket: string, c: Call): Promise<void> {
    const { o, line } = this.#d
    const { settings } = o.storage
    const { projectsFolder } = settings.get()
    const asked = this.#folders.get(ticket) ?? o.sessions.get(this.#newest(c.askedIn))?.summary.project.folder ?? ""
    const folder = inProjects(asked, projectsFolder)
    if (folder === null) return this.#write(ticket, "refused", refusedSays("other", SAYS.command.notInProject(asked, projectsFolder)))
    const task = [c.task, ...(c.helperType === FORK ? [SAYS.turned.forked] : [])].join("\n\n")
    if (task.length > TASK_CHARS_MAX) return this.#write(ticket, "refused", refusedSays("other", SAYS.command.longTask))
    const a: Asked = {
      task, folder, wait: true, noWait: false, yes: false, startedBy: { kind: "session", sessionId: this.#newest(c.askedIn) },
      said: { onCopy: true, minutes: this.#d.most(), ...(settings.agentsNoInternet() ? { reach: "maker_only" as const } : {}) },
    }
    // Where it waits is on disk before it does: a server that starts again looks for it there and starts no second one (TS-128).
    const waitId = newWaitId()
    await this.#store.change(ticket, (x) => void (x.waitId = waitId))
    const r = await line.start(a, { ticket, waitId, ...(c.model !== undefined ? { model: c.model } : {}), ...(c.helperType !== undefined && c.helperType !== FORK && c.helperType !== ANY_HELPER ? { helperType: c.helperType } : {}) })
    if (!r.ok) await this.#write(ticket, "refused", refusedSays(whyOf(r), r.says))
  }

  /** Its session has an id: on disk before anything of it is made. */
  async named(waitId: string | undefined, sessionId: string): Promise<void> {
    const c = waitId === undefined ? undefined : this.#store.list().find((x) => x.waitId === waitId)
    if (!c) return
    await this.#store.change(c.ticket, (x) => void (x.sessionId = sessionId))
  }
  /** It runs now, or never will. */
  async settled(ticket: string | undefined, failed: { why: string; says: string } | null, unwanted: boolean, sessionId?: string): Promise<void> {
    if (ticket === undefined || !this.#store.get(ticket)) return
    if (failed) {
      await this.#store.change(ticket, (x) => void delete x.sessionId)
      return unwanted ? this.#write(ticket, "nobody_waited", SAYS.turned.withdrawn) : this.#write(ticket, "refused", refusedSays(whyOfLine(failed.why, failed.says), failed.says))
    }
    if (sessionId !== undefined) await this.#d.records.update(sessionId, (d) => void (d.turnedTicket = ticket)).catch(() => false)
    this.#show(ticket)
    this.#wake(ticket)
  }

  // ---- For whom it runs

  #waits(c: Call): WaitsForIt {
    const l = this.#liveOf(c.ticket)
    const since = l.person ?? l.asks
    if (since !== undefined) return { kind: "person", since }
    if (l.followers > 0 || (!l.gone && this.#now - l.last < NEXT_ROUND_MS)) return { kind: "asker" }
    return { kind: "nobody", endsAt: l.last + UNFOLLOWED_MS }
  }
  /** A person wrote to it, or answered it: from now on it is theirs, and ends with its time like any other. */
  personWrote(sessionId: string): void {
    const c = this.#ofSession(sessionId)
    if (!c || finalOf(c)) return
    const l = this.#liveOf(c.ticket)
    l.person ??= this.#now
    // Kept, so that a server that starts again doesn't end it for having no follower.
    if (c.record === undefined) void this.#store.change(c.ticket, (x) => void (x.record ??= { outcome: "still_runs", says: this.#recordOf(c).says, at: this.#now })).catch(() => {})
    this.#show(c.ticket)
  }
  /** Something of an entry changed: a question came or was settled. */
  changed(e: Entry): void {
    const c = this.#ofSession(e.ids.at(-1))
    if (!c || finalOf(c)) return
    const l = this.#liveOf(c.ticket)
    if (this.#d.entries.asks(e.ids.at(-1)!)) l.asks ??= this.#now
    else if (l.asks !== undefined) {
      delete l.asks
      // Only a person can have settled it. While its go-between still follows, that one has it back.
      if (l.followers === 0 || c.record?.outcome === "asks") l.person ??= this.#now
    }
    this.#show(c.ticket)
  }
  #look(): void {
    if (this.#closed) return
    for (const c of this.#store.list()) {
      if (c.usedAt === undefined || finalOf(c)) continue
      const l = this.#liveOf(c.ticket)
      if (l.asks !== undefined && c.record?.outcome !== "asks" && c.sessionId !== undefined && this.#now - l.asks >= QUESTION_KEEPS_MS) {
        void this.#write(c.ticket, "asks", asksSays(this.#shortId(c))).catch(() => {})
        continue
      }
      const w = this.#waits(c)
      const asker = this.#askerOf(c, l)
      const askerGone = asker !== undefined && !(this.#d.o.alive ?? alive)(asker)
      if (w.kind !== "person" && (askerGone || (w.kind === "nobody" && this.#now >= w.endsAt))) void this.#nobodyWaits(c.ticket, askerGone).catch(() => {})
      else this.#show(c.ticket)
    }
  }
  #askerOf(c: Call, l: Live): number | undefined {
    return (l.asker = this.#d.o.sessions.get(this.#newest(c.askedIn))?.pid ?? l.asker)
  }
  /**
   * Ended at once, unless a person has it. What it did is kept. `askerGone`: then a command that still follows waits for nobody: one of a
   * killed program lives on, and what it hears reaches no agent.
   */
  async #nobodyWaits(ticket: string, askerGone = false): Promise<void> {
    const c = this.#store.get(ticket)
    const l = this.#liveOf(ticket)
    if (!c || finalOf(c) || l.ending || (l.followers > 0 && !askerGone) || this.#waits(c).kind === "person") return
    l.ending = true
    try {
      const e = c.sessionId === undefined ? undefined : this.#d.entries.of(c.sessionId)
      if (e?.state === "running") await this.#d.entries.stop(e, "nobody_waited")
      else if (c.waitId !== undefined && this.#d.line.has(c.waitId)) {
        await this.#d.line.withdraw(c.waitId)
        const now = this.#store.get(ticket)
        // One that waited only: whatever was being started tells of itself.
        if (now && !finalOf(now) && now.sessionId === undefined && this.#d.line.view(c.waitId) === null) await this.#write(ticket, "nobody_waited", SAYS.turned.withdrawn)
      } else if (!l.starting && !e) await this.#write(ticket, c.sessionId === undefined ? "not_started" : "not_known", c.sessionId === undefined ? notStartedSays : this.#says("not_known", c, { tookMs: 0, words: undefined, files: undefined })!)
    } finally {
      l.ending = false
    }
  }
  /** Tells its card when for whom it runs is other than was said. */
  #show(ticket: string): void {
    const c = this.#store.get(ticket)
    if (!c?.sessionId) return
    const l = this.#liveOf(ticket)
    const text = JSON.stringify(this.#shownOf(c))
    if (text === l.shown) return
    l.shown = text
    this.#d.shown(this.#d.entries.of(c.sessionId)?.ids.at(-1) ?? c.sessionId)
  }
  #shownOf(c: Call): InPlaceOf {
    const f = c.record && (finalOf(c) || c.record.outcome === "asks") ? c.record : undefined
    return {
      askedAs: shortText(c.askedAs, NAME_CHARS), ...(c.helperType !== undefined ? { helperType: c.helperType } : {}), ...(c.askedBy !== undefined ? { askedBy: c.askedBy } : {}), ...(finalOf(c) ? {} : { waits: this.#waits(c) }),
      ...(f ? { given: { outcome: f.outcome, at: c.given?.at ?? f.at, how: c.given?.how ?? "to_come" } } : {}),
    }
  }
  /** For its card (`sealed.inPlaceOf`). */
  inPlaceOf(sessionId: string): NonNullable<SessionSummary["sealed"]>["inPlaceOf"] {
    const c = this.#ofSession(sessionId)
    return c && this.#shownOf(c)
  }

  // ---- The record

  /** How it stands at this moment, as `run` and `watch` print it. */
  #recordOf(c: Call): TurnedRecord {
    const { sessionId } = c
    const its = sessionId !== undefined ? { sessionId } : {}
    const r = c.record
    if (r && (finalOf(c) || (r.outcome === "asks" && this.#live.get(c.ticket)?.asks !== undefined))) return { outcome: r.outcome, over: true, says: r.says, ...its }
    const e = sessionId === undefined ? undefined : this.#d.entries.of(sessionId)
    if (sessionId !== undefined && e && e.state !== "starting") {
      const id = this.#shortId(c)
      return { outcome: "still_runs", over: false, says: stillRunsSays(id, this.#now - e.startedAt), sessionId, next: watchCommand(id) }
    }
    const place = c.waitId === undefined ? undefined : this.#d.line.view(c.waitId)
    const waits = place?.state === "waiting" && place.place !== undefined
    return { outcome: "still_runs", over: false, says: waits ? waitsSays(place.place!, c.ticket) : beginsSays(c.ticket), next: runCommand(c.ticket) }
  }
  standing(ticket: string): Standing | undefined {
    const c = this.#store.get(ticket)
    if (!c) return undefined
    const r = this.#recordOf(c)
    const e = c.sessionId === undefined ? undefined : this.#d.entries.of(c.sessionId)
    return { ...(c.sessionId !== undefined && e?.state !== "starting" ? { isolatedId: this.#shortId(c) } : {}), over: r.over, record: r.says, sentBack: { ...c.sentBack } }
  }
  async countSentBack(ticket: string, counts: Standing["sentBack"]): Promise<void> {
    await this.#store.change(ticket, (c) => void (c.sentBack = { ...counts }))
  }
  async goBetweenEnded(ticket: string): Promise<void> {
    const c = this.#store.get(ticket)
    if (!c) return
    const l = this.#liveOf(ticket)
    l.gone = true
    if (c.usedAt === undefined && c.record === undefined) await this.#write(ticket, "not_started", notStartedSays)
    this.#show(ticket)
  }
  toHandOver(sessionId: string, askedBy?: string): string[] {
    return this.#store.list().filter((c) => {
      if (c.askedBy !== askedBy || !this.#same(c.askedIn, sessionId)) return false
      const l = this.#live.get(c.ticket)
      if (c.record && (finalOf(c) || c.record.outcome === "asks")) return c.given === undefined && (l?.gone === true || (l?.followers ?? 0) === 0 && this.#now - Math.max(l?.last ?? 0, c.record.at) >= UNFOLLOWED_MS)
      // It gave up while the session runs: that is said once, and the end when it comes.
      return l?.gone === true && c.usedAt !== undefined && !l.toldSo
    }).map((c) => c.ticket)
  }
  async given(ticket: string, how: "in_place" | "beside"): Promise<void> {
    const c = this.#store.get(ticket)
    if (!c) return
    if (!c.record || !(finalOf(c) || c.record.outcome === "asks")) return void (this.#liveOf(ticket).toldSo = true)
    await this.#store.change(ticket, (x) => void (x.given ??= { how, at: this.#now }))
    this.#show(ticket)
  }

  #says(outcome: TurnedOutcome, c: Call, t: Omit<Told, "id">, whole = false): string | undefined {
    return c.sessionId === undefined ? undefined : endedSays(outcome, { ...t, id: this.#shortId(c) }, whole)
  }
  /** `endedAt`: when its session ended; from then on the record is kept for its days. */
  async #write(ticket: string, outcome: TurnedOutcome, says: string, endedAt?: number): Promise<void> {
    await this.#store.change(ticket, (c) => {
      if (finalOf(c)) return
      // What was handed over before was how it stood then: the agent gets the end too.
      if (c.record && OVER(outcome)) delete c.given
      c.record = { outcome, says, at: this.#now }
      if (endedAt !== undefined) c.endedAt = endedAt
    })
    this.#show(ticket)
    this.#wake(ticket)
  }
  /** Its session's end is finished. The record is made from that and from the copy, whatever anybody said of it (TS-127). */
  async ended(e: Entry, by: OverBecause | undefined, notThere?: string): Promise<void> {
    const c = this.#ofSession(e.ids.at(-1))
    if (!c || finalOf(c)) return
    const id = e.ids.at(-1)!
    const outcome = outcomeOf(e.how, by ?? this.#d.records.get(id)?.overBecause)
    const endedAt = e.endedAt ?? this.#now
    const tookMs = endedAt - e.startedAt
    const [words, files] = await Promise.all([this.#wordsOf(id), this.#files(id)])
    await this.#write(c.ticket, outcome, this.#says(outcome, c, { tookMs, words, files, ...(notThere !== undefined ? { notThere } : {}) })!, endedAt)
    if (outcome === "nobody_waited") this.#d.o.tellOwner(SAYS.turned.nobodyWaited(nameIn(c.askedAs) ?? "?"))
  }
  async #tookOf(c: Call, r: Final): Promise<number> {
    const e = this.#d.entries.of(c.sessionId!)
    return e ? r.at - e.startedAt : r.at - (c.usedAt ?? r.at)
  }
  async #wordsOf(sessionId: string): Promise<string | undefined> {
    const said = this.#d.entries.of(sessionId)?.lines.findLast((l) => l.kind === "said")
    return (await this.#d.o.lastSaid(sessionId).catch(() => undefined)) ?? (said?.kind === "said" ? said.text : undefined)
  }
  async #files(sessionId: string): Promise<number | undefined> {
    const rec = this.#d.records.get(sessionId)
    if (!rec?.copy) return undefined
    let stop = (): void => {}
    try {
      const w = await Promise.race([this.#d.o.files.work.read(this.#d.copies.where(rec)), new Promise<null>((done) => (stop = this.#d.o.timer.after(COUNT_MS, () => done(null))))])
      return w?.r === "read" && !w.incomplete ? w.filesTotal : undefined
    } catch {
      return undefined
    } finally {
      stop()
    }
  }

  // ---- The server starts, and stops

  /** What still runs was taken up again, and the line knows its entries: for each that is used the time without a follower begins anew. */
  async recover(): Promise<void> {
    for (const c of this.#store.list()) {
      if (c.usedAt === undefined || finalOf(c)) continue
      const l = this.#liveOf(c.ticket)
      l.last = this.#now
      if (c.record?.outcome === "still_runs") l.person = c.record.at
      const e = c.sessionId === undefined ? undefined : this.#d.entries.of(c.sessionId)
      // Back in the line: the id it had never became a session, and its turn comes again.
      if (c.waitId !== undefined && this.#d.line.has(c.waitId)) this.#show(c.ticket)
      else if (e?.state === "ended") await this.ended(e, undefined).catch(() => {})
      else if (c.sessionId !== undefined && !e) await this.#write(c.ticket, "not_known", this.#says("not_known", c, { tookMs: 0, words: undefined, files: undefined })!).catch(() => {})
      else this.#show(c.ticket)
    }
  }
  close(): void {
    this.#closed = true
    this.#stop()
    for (const t of this.#live.keys()) this.#wake(t)
  }
}

const OVER = (o: TurnedOutcome | string): boolean => o !== "asks" && o !== "still_runs"
const finalOf = (c: Pick<Call, "record">): Final | undefined => (c.record && OVER(c.record.outcome) ? c.record : undefined)

function outcomeOf(how: Entry["how"], by: OverBecause | string | undefined): TurnedOutcome {
  if (by === "nobody_waited") return "nobody_waited"
  return how === "finished" || how === "done" || how === "gave_way" ? "finished" : how === "failed" || how === "computer_full" || how === "room_used_up" || how === "memory_used_up" ? "failed" : how === "timed_out" ? "out_of_time" : how === "stopped" ? "stopped" : "not_known"
}
function whyOf(r: No): WhyNone {
  const { cause } = r
  if (cause === "line_full") return "line_full"
  return whyOfLine(typeof cause === "string" ? cause : "", r.says)
}
function whyOfLine(why: string, says: string): WhyNone {
  if (why === "answer_in_app" || why === "not_shut" || why === "turned_off") return why
  if (says === SAYS.copy.nothingToCopy) return "no_repository"
  return says.startsWith("Docker") || says === SAYS.line.notReady || says === SAYS.noContainerTool ? "docker" : "other"
}
function newTicket(): string {
  return Array.from({ length: TICKET_LETTERS }, () => TICKET_KINDS[randomInt(TICKET_KINDS.length)]).join("")
}
function keep(m: Map<string, string>, k: string, v: string): void {
  m.delete(k)
  m.set(k, v)
  if (m.size > SESSIONS_KEPT) m.delete(m.keys().next().value!)
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === "EPERM"
  }
}
