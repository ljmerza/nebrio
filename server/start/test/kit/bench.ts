/**
 * The clock's side of schedules alone: a clock of the test's own, the real file, and a stand-in for what sends messages and starts sessions, which
 * writes down what it was asked to do. `world.ts` has the same with everything behind it.
 */
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { ScheduleRun } from "../../../codec/src/index.ts"
import { openServerStorage, realDisk, type ServerStorage } from "../../../storage/src/index.ts"
import { refuse, type Core } from "../../src/core.ts"
import type { IsolatedFacts } from "../../src/ports.ts"
import type { Judged, Scheduled, Setter, StartWhat, WaitingFor } from "../../src/scheduled.ts"
import { SAYS } from "../../src/says.ts"
import { Schedules } from "../../src/schedules.ts"
import { TestClock } from "./clock.ts"
import { pair } from "./devices.ts"
import { removeDir, tempDir } from "./helpers.ts"

export const at = (iso: string): number => Date.parse(iso)
export const daily = (time = "08:30") => ({ kind: "daily" as const, time })
export const message = (more: object = {}) => ({ kind: "message" as const, sessionId: "s-1", text: "Water the seedlings.", attachments: [], ...more })
export const start = (more: object = {}) => ({ kind: "start" as const, folder: "/w/orchard", agent: "claude_code", caution: "ask", firstMessage: { text: "Go.", attachments: [] }, ...more })
export const isolatedStart = (more: object = {}) => start({ caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] }, ...more })

/** Plays sessions, queues and starts, as `Scheduled` finds them. */
export class FakeDoes {
  readonly #b: Bench
  constructor(b: Bench) {
    this.#b = b
  }
  /** `free`: takes a message at once. */
  sessions = new Map<string, { free: boolean; waitingFor?: WaitingFor; movedTo?: string }>([["s-1", { free: true }]])
  queue: { messageId: string; sessionId: string; scheduleId: string; text: string }[] = []
  sent: { messageId: string; sessionId: string; text: string; at: number }[] = []
  started: { what: StartWhat; facts?: IsolatedFacts; deviceId: string; scheduleId: string; messageId: string; at: number; sessionId: string }[] = []
  /** What every message or start comes to instead. */
  fails: { says: string; retry?: "later" | "no" } | undefined
  refuses: object | undefined
  waits: { for: "agent_not_ready" | "limit" | "memory"; says: string } | null = null
  /** Whether isolated sessions have the internet; and whether memory is gone by the time one is made. */
  internet = true
  noMemory = false
  /** Starts that got so far as to be made. */
  tries = 0
  limited: boolean | undefined = false
  gone: string[] = []
  facts: Partial<IsolatedFacts> = {}
  /** Every start waits for this before it looks again whether it may. */
  holds: Promise<unknown> = Promise.resolve()
  /** Called once the message is in the queue, before anybody hears of it. */
  onHand = (): void => {}
  onJudge = (): void => {}
  /** Judged for whom. */
  judged: Setter[] = []

  async judge(what: StartWhat, by: Setter): Promise<Judged> {
    this.judged.push(by)
    this.onJudge()
    if (this.refuses) return { refused: { retry: "no", ...this.refuses } } as never
    if (!what.sealed) return { folder: what.folder, agent: "claude_code", questions: [] }
    const facts = { agent: "claude_code", folder: what.folder, readFolders: [], writeFolders: [], onCopy: false, network: "internet_only", ownNames: [], browser: false, signIn: "box", ...this.facts } as IsolatedFacts
    return { folder: what.folder, agent: "claude_code", facts, questions: [{ kind: "sealed_start", says: `${by.every} it starts in ${what.folder}.` }] as never }
  }
  nameOf = (what: StartWhat): string => what.runsOn ?? ""
  noInternet = (what: StartWhat) => (this.internet || !what.sealed || (what.sealed.less as { network?: string } | undefined)?.network === "maker_only" ? null : SAYS.againNoInternet("attic-box"))
  waitsFor = async () => this.waits
  limit = () => this.limited
  missing = async () => this.gone
  async start(what: StartWhat, j: Judged, by: { deviceId: string; scheduleId: string; messageId: string }, may: () => boolean) {
    await this.holds
    if (!may()) return { ok: false as const, withdrawn: true as const }
    this.tries++
    if (this.noMemory) return { ok: false as const, reply: refuse("busy", SAYS.noMemory, "later"), waits: "memory" as const }
    if (this.fails) return { ok: false as const, reply: refuse("busy", this.fails.says, this.fails.retry ?? "no") }
    const sessionId = `new-${this.started.length + 1}`
    this.started.push({ what, ...by, ...(j.facts ? { facts: j.facts } : {}), at: this.#b.time.t, sessionId })
    return { ok: true as const, sessionId }
  }
  startedSince = (scheduleId: string, since: number) => this.started.find((s) => s.scheduleId === scheduleId && s.at >= since)?.sessionId
  async place(sessionId: string) {
    const s = this.sessions.get(sessionId)
    return s ? { sessionId: s.movedTo ?? sessionId } : ("gone" as const)
  }
  async hand(sessionId: string, m: { messageId: string; text: string; scheduleId: string }, may: () => boolean) {
    if (!may()) return { how: "withdrawn" as const }
    if (this.fails) return this.fails.retry === "later" ? { how: "not_now" as const, says: this.fails.says } : { how: "failed" as const, says: this.fails.says }
    this.queue.push({ messageId: m.messageId, sessionId, scheduleId: m.scheduleId, text: m.text })
    this.pump()
    this.onHand()
    return { how: "queued" as const, sessionId }
  }
  /** Sends what can go. */
  pump(): void {
    for (const m of this.queue.filter((x) => this.sessions.get(x.sessionId)?.free)) {
      this.queue.splice(this.queue.indexOf(m), 1)
      this.sent.push({ messageId: m.messageId, sessionId: m.sessionId, text: m.text, at: this.#b.time.t })
    }
  }
  queued(messageId: string) {
    const m = this.queue.find((x) => x.messageId === messageId)
    return m && { sessionId: m.sessionId, waitingFor: this.sessions.get(m.sessionId)?.waitingFor ?? ("session_busy" as const) }
  }
  went = (messageId: string) => this.sent.some((s) => s.messageId === messageId)
}

export class Bench {
  readonly dir = tempDir("b")
  readonly time: TestClock
  readonly does = new FakeDoes(this)
  storage!: ServerStorage
  s!: Schedules
  shown: any[] = []
  lost: number[] = []
  log: any[] = []
  devices = ["d-phone", "d-tablet"]
  readonly #ops = new Set<Promise<unknown>>()

  constructor(now: string, zone?: string) {
    this.time = new TestClock(now, zone)
  }
  async open(): Promise<this> {
    const opened = await openServerStorage({ root: this.dir, disk: realDisk, clock: this.time.clock, notify: () => {}, settings: { projectsFolder: this.dir, phoneWayIn: true } })
    if (!opened.ok) throw new Error("no storage")
    this.storage = opened.storage
    await pair(this.storage, ["d-phone", "d-tablet"])
    const core = {
      t: { quickAnswerMs: 150 }, report: (p: unknown) => this.log.push(p),
      background: (p: Promise<unknown>) => {
        const q = p.then(() => {}, () => {})
        this.#ops.add(q)
        void q.then(() => this.#ops.delete(q))
      },
      o: {
        computerName: () => "attic-box",
        clock: this.time.clock, timer: this.time.timer, storage: this.storage, deviceName: (id: string) => (id === "d-phone" ? "Priya's phone" : "The tablet"),
        schedules: { devices: () => this.devices, publish: (all: any[], lost?: number) => { this.shown = all; if (lost !== undefined) this.lost.push(lost) } },
      },
    } as unknown as Core
    this.s = new Schedules(core, this.does as unknown as Scheduled)
    this.s.start()
    await this.idle()
    return this
  }
  idle = async (): Promise<void> => {
    while (this.#ops.size > 0) await Promise.all([...this.#ops])
    await this.storage.idle()
  }
  /** Time goes on, with every timer at its own moment. */
  to(iso: string): Promise<void> {
    return this.time.to(iso, this.idle)
  }
  /** Something changed that a schedule may wait for. */
  async look(): Promise<void> {
    this.s.poke()
    await this.idle()
  }
  /** The server ends, and is there again at that moment. */
  async stop(): Promise<void> {
    this.s.stop()
    await this.idle()
  }
  async restart(iso: string): Promise<void> {
    await this.stop()
    this.time.jump(iso)
    await this.open()
  }
  get file(): string {
    return path.join(this.dir, "schedules.json")
  }
  onDisk(): any {
    return JSON.parse(fs.readFileSync(this.file, "utf8"))
  }
  /** Somebody, or a newer server, changed the file while the server was off. */
  edit(change: (d: any) => void): void {
    const d = this.onDisk()
    change(d)
    fs.writeFileSync(this.file, JSON.stringify(d))
  }
  one(id: string): any {
    const s = this.shown.find((x) => x.id === id)
    if (!s) throw new Error(`${id} isn't shown`)
    return s
  }
  last(id: string): ScheduleRun | undefined {
    return this.one(id).last
  }

  /** A person who says yes to `yes`, or to nothing. */
  #ctx(yes: boolean, deviceId: string, requestId = "r-1"): never {
    return { deviceId, requestId, ask: (...q: any[]) => (yes ? null : { refused: { cause: "needs_confirmation", says: q[0].says, retry: "no", confirmation: { id: "cf-1", ...q[0] } } }) } as never
  }
  async put(id: string, what: object, when: object, o: { basedOn?: string; paused?: boolean; yes?: boolean; by?: string } = {}): Promise<any> {
    const { yes = true, by = "d-phone", ...more } = o
    const r = await this.s.put({ type: "schedule.put", requestId: "r-1", scheduleId: id, what, when, ...more } as never, this.#ctx(yes, by))
    await this.idle()
    return r
  }
  async pause(id: string, paused: boolean, o: { yes?: boolean; by?: string } = {}): Promise<any> {
    const r = await this.s.pause({ type: "schedule.pause", requestId: "r-1", scheduleId: id, paused } as never, this.#ctx(o.yes ?? true, o.by ?? "d-phone"))
    await this.idle()
    return r
  }
  async remove(id: string): Promise<any> {
    return this.s.remove({ type: "schedule.remove", requestId: "r-1", scheduleId: id } as never)
  }
  async now(id: string, requestId = "r-now"): Promise<any> {
    return this.s.runNow({ type: "schedule.run_now", requestId, scheduleId: id } as never, this.#ctx(true, "d-phone", requestId))
  }
  async close(): Promise<void> {
    this.does.holds = Promise.resolve()
    await this.stop()
    removeDir(this.dir)
  }
}

export async function bench(t: TestContext, now = "2026-12-18T00:00Z", zone = "UTC"): Promise<Bench> {
  const b = new Bench(now, zone)
  t.after(() => b.close())
  return b.open()
}
