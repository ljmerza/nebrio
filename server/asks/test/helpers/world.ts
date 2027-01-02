/**
 * What the tests share: a clock moved by the test, a stand-in for whoever keeps the sessions that builds summaries from
 * the parts this part hands it and puts them in the live core's picture, the real storage on a temporary folder, a
 * made-up app on the real live core, a stand-in Claude Code calling the hooks, and a stand-in Codex server.
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadSample } from "../../../codec/src/testing/index.ts"
import type { SessionMove, SessionSummary, Refusal } from "../../../codec/src/index.ts"
import { answersOnDisk, createLiveCore, type LiveCore } from "../../../live/src/index.ts"
import type { InitialPicture } from "../../../live/src/picture.ts"
import { randomUUID } from "node:crypto"
import { openServerStorage, realDisk, type ServerStorage } from "../../../storage/src/index.ts"
import type { AgentNews, Codex, CodexOutcome, Known, Parts, Sessions } from "../../src/ports.ts"
import type { Clock, Timer, LogLine } from "../../src/util.ts"
import { SWEEP_MS } from "../../src/numbers.ts"
import { PLACE as SCRATCH } from "../../../../test/place.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const WORK = path.resolve(HERE, "../..")

export function tempDir(tag: string): string {
  fs.mkdirSync(SCRATCH, { recursive: true })
  return fs.mkdtempSync(path.join(SCRATCH, `${tag.slice(0, 6)}-`))
}

export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true })
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Waits until `test` holds, looking every 10 ms. */
export async function until(test: () => boolean | Promise<boolean>, ms = 30_000, what = "a condition"): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    if (await test()) return
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await sleep(10)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Time moved by the test.

export class ManualTime implements Clock, Timer {
  t: number
  #timers: { at: number; ms: number; fn: () => void; seq: number; live: boolean }[] = []
  #seq = 0
  constructor(start = 1_797_238_760_000) {
    this.t = start
  }
  now = (): number => this.t
  after = (ms: number, fn: () => void): (() => void) => {
    const e = { at: this.t + Math.max(0, ms), ms, fn, seq: this.#seq++, live: true }
    this.#timers.push(e)
    return () => {
      e.live = false
    }
  }
  /** Moves time on, running what falls due in order, letting promises settle between. */
  async advance(ms: number): Promise<void> {
    const end = this.t + ms
    for (;;) {
      await flush(1)
      const due = this.#timers.filter((x) => x.live && x.at <= end).sort((a, b) => a.at - b.at || a.seq - b.seq)[0]
      if (!due) break
      due.live = false
      this.t = Math.max(this.t, due.at)
      due.fn()
    }
    this.t = end
    this.#timers = this.#timers.filter((x) => x.live)
    await flush()
  }
  /** Time goes on in one step, as for a computer that slept: whatever fell due meanwhile runs once, now. */
  async leap(ms: number): Promise<void> {
    await flush(1)
    this.t += ms
    const due = this.#timers.filter((x) => x.live && x.at <= this.t).sort((a, b) => a.at - b.at || a.seq - b.seq)
    this.#timers = this.#timers.filter((x) => x.live && !due.includes(x))
    for (const e of due) if (e.live) e.fn()
    await flush()
    // The look at the kept messages writes to disk and only then sets its next one: without that the next leap would pass it by, however long the disk takes.
    if (due.some((e) => e.live && e.ms === SWEEP_MS)) for (let i = 0; i < 200 && !this.#timers.some((x) => x.live && x.ms === SWEEP_MS); i++) await sleep(10)
  }
}

/** Lets promises, and the disk writes they wait on, settle (a store write is a real write and fsync). */
export async function flush(rounds = 6): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < 10; i++) await new Promise<void>((r) => setImmediate(r))
    await new Promise<void>((r) => setTimeout(r, 2))
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The sessions' stand-in.

const SAMPLE_SNAPSHOT = loadSample("snapshot").value as { sessions: SessionSummary[]; server: unknown; settings: unknown; devices: unknown[]; appOffer: unknown }

export interface SessionSetup {
  agent?: "claude_code" | "codex"
  terminalId?: string
  pid?: number
  control?: "runs" | "types" | "watches"
  place?: "background_job" | "outside_terminal" | "own_terminal" | "server"
  state?: SessionSummary["state"]
  menu?: SessionSummary["menu"]
  howToStop?: string
}

export class FakeSessions implements Sessions {
  readonly known = new Map<string, Known>()
  readonly parts = new Map<string, Partial<Parts>>()
  readonly heard: AgentNews[] = []
  readonly moves = new Map<string, SessionMove>()
  readonly partCalls: { sessionId: string; part: string; value: unknown }[] = []
  readonly #base = new Map<string, SessionSummary["state"]>()
  readonly #listeners = new Set<(id: string, k: Known | null) => void>()
  picture: { setSession(s: SessionSummary): void } | undefined
  clock: Clock = { now: () => Date.now() }

  add(id: string, o: SessionSetup = {}): Known {
    const s = structuredClone(SAMPLE_SNAPSHOT.sessions[0]!)
    s.id = id
    s.shortId = id.slice(0, 4)
    s.agent = o.agent ?? "claude_code"
    s.place = o.place ?? (o.terminalId ? "own_terminal" : "outside_terminal")
    s.control = o.control ?? (o.terminalId ? "types" : "watches")
    s.asks = []
    s.queue = []
    delete s.menu
    if (o.menu) s.menu = o.menu
    s.refusedCalls = 0
    delete s.canEditQueued
    delete s.stop
    delete s.turn
    s.canStop = s.control === "types"
    if (o.howToStop) s.howToStop = o.howToStop
    else delete s.howToStop
    const state = o.state ?? { kind: "at_rest", outcome: "done" }
    this.#base.set(id, state)
    s.state = state
    const k: Known = { id, summary: s }
    if (o.terminalId) k.terminalId = o.terminalId
    if (o.pid) k.pid = o.pid
    this.known.set(id, k)
    this.#apply(id)
    return k
  }

  /** Changes what the sessions' piece knows (state, terminal, menu) and tells. */
  set(id: string, fn: (k: Known, s: SessionSummary) => void): void {
    const k = this.known.get(id)
    if (!k) throw new Error(`no session ${id}`)
    fn(k, k.summary)
    if (k.summary.state !== this.#base.get(id) && !(k.summary.state as { kind: string; by?: string }).by) this.#base.set(id, k.summary.state)
    this.#apply(id)
  }

  setState(id: string, state: SessionSummary["state"]): void {
    this.#base.set(id, state)
    this.#apply(id)
  }

  /** A restart of the whole server: the sessions' piece starts again without anyone's parts. */
  forgetParts(): void {
    this.parts.clear()
    for (const id of this.known.keys()) this.#apply(id)
  }

  remove(id: string): void {
    this.known.delete(id)
    for (const l of this.#listeners) l(id, null)
  }

  #apply(id: string): void {
    const k = this.known.get(id)
    if (!k) return
    const p = this.parts.get(id) ?? {}
    const s = k.summary
    s.asks = p.asks ?? []
    s.queue = p.queue ?? []
    s.refusedCalls = p.refusedCalls ?? 0
    if (p.canEditQueued !== undefined) s.canEditQueued = p.canEditQueued
    else delete s.canEditQueued
    const base = this.#base.get(id)!
    s.state = s.asks.length > 0 ? { kind: "asks_you", by: "ask" } : s.menu ? { kind: "asks_you", by: "menu" } : base
    this.picture?.setSession(structuredClone(s))
    for (const l of this.#listeners) l(id, k)
  }

  hear(news: AgentNews): void {
    this.heard.push(news)
  }
  get(id: string): Known | undefined {
    return this.known.get(id)
  }
  list(): Known[] {
    return [...this.known.values()]
  }
  onChange(told: (id: string, k: Known | null) => void): () => void {
    this.#listeners.add(told)
    return () => this.#listeners.delete(told)
  }
  part<K extends keyof Parts>(sessionId: string, part: K, value: Parts[K] | null): void {
    this.partCalls.push({ sessionId, part, value: structuredClone(value) })
    const p = this.parts.get(sessionId) ?? {}
    if (value === null) delete p[part]
    else p[part] = value
    this.parts.set(sessionId, p)
    this.#apply(sessionId)
  }
  clearedFrom(id: string): { from: string; at: number } | null {
    for (const [from, m] of this.moves) if (m.how === "cleared" && m.to === id) return { from, at: m.at }
    return null
  }
  movedTo(id: string): SessionMove | null {
    let m = this.moves.get(id) ?? null
    for (let i = 0; m && i < 20; i++) {
      const next = this.moves.get(m.to)
      if (!next) break
      m = { ...next }
    }
    return m
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The real storage on a temporary folder.

export async function openStorage(root: string, clock: Clock = { now: () => Date.now() }): Promise<ServerStorage> {
  const r = await openServerStorage({ root, disk: realDisk, clock, notify: () => {}, settings: { projectsFolder: root, phoneWayIn: false } })
  if (!r.ok) throw new Error(`storage refused: ${r.check.why}`)
  return r.storage
}

// ---------------------------------------------------------------------------------------------------------------------
// The real live core with made-up apps.

export const DEVICES = { pixel: "dev-91c4e2", pixel2: "dev-3e0a77", laptop: "dev-d4f102" } as const
export const DEVICE_NAMES: Record<string, string> = { "dev-91c4e2": "Priya's phone", "dev-3e0a77": "Old phone", "dev-d4f102": "work-laptop" }
export const deviceName = (id: string) => DEVICE_NAMES[id] ?? "a device"

export function makeCore(storage: ServerStorage, clock: Clock & Timer): LiveCore {
  const initial: InitialPicture = {
    server: SAMPLE_SNAPSHOT.server as InitialPicture["server"],
    settings: SAMPLE_SNAPSHOT.settings as InitialPicture["settings"],
    devices: (SAMPLE_SNAPSHOT.devices as Record<string, unknown>[]).map(({ thisDevice: _t, ...d }) => d) as unknown as InitialPicture["devices"],
    appOffer: null,
    // The schedules' piece is there: without its part no message is taken for later.
    schedules: [],
  }
  return createLiveCore({ clock, timer: clock, newId: () => randomUUID(), memory: answersOnDisk(storage.remembered as unknown as Parameters<typeof answersOnDisk>[0]), notices: () => storage.notices(), initial })
}

/** An app as it holds the picture: snapshot, then numbered changes; requests answered by id. */
export class FakeApp {
  readonly frames: Record<string, any>[] = []
  readonly sessions = new Map<string, SessionSummary>()
  closed: number | undefined
  static #n = 0
  #waiters: (() => void)[] = []
  readonly end: { frame(d: string | Uint8Array): void; closed(code: number): void }

  readonly deviceId: string
  constructor(core: LiveCore, deviceId: string) {
    this.deviceId = deviceId
    this.end = core.openLive({
      connectionId: `c-${deviceId}-${Math.random().toString(36).slice(2, 8)}`,
      deviceId,
      send: (text) => this.#take(JSON.parse(text)),
      unsentBytes: () => 0,
      close: (code) => {
        this.closed = code
      },
    })
    this.end.frame(JSON.stringify(loadSample("hello").value))
  }

  /** It is still there: said in time, the server keeps the connection. */
  tick(): void {
    this.end.frame(JSON.stringify(loadSample("tick").value))
  }

  #take(f: Record<string, any>): void {
    this.frames.push(f)
    if (f.type === "snapshot") for (const s of f.sessions as SessionSummary[]) this.sessions.set(s.id, s)
    if (f.type === "session_changed") this.sessions.set(f.session.id, f.session)
    for (const w of this.#waiters.splice(0)) w()
  }

  async waitFor(test: (f: Record<string, any>) => boolean, ms = 30_000): Promise<Record<string, any>> {
    const end = Date.now() + ms
    for (;;) {
      const f = this.frames.find(test)
      if (f) return f
      if (Date.now() > end) throw new Error(`the app didn't get it in time (types: ${this.frames.map((x) => x.type).join(",")})`)
      await new Promise<void>((r) => {
        const t = setTimeout(r, 20)
        this.#waiters.push(() => {
          clearTimeout(t)
          r()
        })
      })
    }
  }

  /** Sends a request; resolves with its answer frame. */
  async request(type: string, fields: Record<string, unknown>, requestId = `r-${this.deviceId.slice(-4)}-${++FakeApp.#n}`): Promise<Record<string, any>> {
    const from = this.frames.length
    this.end.frame(JSON.stringify({ type, requestId, ...fields }))
    return this.waitFor((f) => f.type === "answer" && f.requestId === requestId && this.frames.indexOf(f) >= from, 30_000)
  }

  events(type: string): Record<string, any>[] {
    return this.frames.filter((f) => f.type === type)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Claude Code's stand-in: calls the hooks as the settings tell it (hook-events.ts has what it says).

export interface HookCall {
  /** Resolves with the answer (status and JSON), or rejects when the connection was cut. */
  answer: Promise<{ status: number; json: any }>
  /** Cuts the connection as Claude Code does on a no or Esc at its terminal. */
  cut(): void
}

export class FakeClaude {
  /** Up to the event's name. */
  readonly url: string
  readonly key: string
  constructor(at: { url: string; key: string }) {
    this.url = at.url
    this.key = at.key
  }

  /** Where the hook of this event goes. */
  at(body: unknown): string {
    return `${this.url}/${(body as { hook_event_name?: string } | null)?.hook_event_name ?? "Stop"}`
  }

  call(body: unknown, headers: Record<string, string> = {}, url = this.at(body)): HookCall {
    const u = new URL(url)
    let req!: http.ClientRequest
    const answer = new Promise<{ status: number; json: any }>((resolve, reject) => {
      req = http.request(
        { host: u.hostname, port: u.port, path: u.pathname, method: "POST", agent: false, headers: { "content-type": "application/json", authorization: `Bearer ${this.key}`, ...headers } },
        (res) => {
          const chunks: Buffer[] = []
          res.on("data", (c) => chunks.push(c))
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8")
            let json: any
            try {
              json = JSON.parse(text)
            } catch {
              json = text
            }
            resolve({ status: res.statusCode ?? 0, json })
          })
          res.on("error", reject)
        },
      )
      req.on("error", reject)
      req.end(JSON.stringify(body))
    })
    answer.catch(() => {})
    return { answer, cut: () => req.destroy() }
  }

  /** Calls and waits for the answer. */
  async send(body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any }> {
    return this.call(body, headers).answer
  }
  /** Asks the gate, at its own address. */
  async gate(body: unknown): Promise<{ status: number; json: any }> {
    return this.call(body, {}, `${this.url}/PreToolUse/gate`).answer
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Codex's server.

export class CodexStandIn implements Codex {
  readonly driven = new Set<string>()
  readonly sent: { sessionId: string; words: string; files: string[] }[] = []
  readonly stopped: string[] = []
  working = new Set<string>()
  sendOutcome: CodexOutcome = { outcome: "done" }
  drives(sessionId: string): boolean {
    return this.driven.has(sessionId)
  }
  async send(sessionId: string, words: string, files: string[]) {
    this.sent.push({ sessionId, words, files })
    return { ...this.sendOutcome, ...(this.working.has(sessionId) ? { queued: true } : {}) }
  }
  async stop(sessionId: string): Promise<CodexOutcome> {
    this.stopped.push(sessionId)
    this.working.delete(sessionId)
    return { outcome: "done" }
  }
}

/** Everything a log was given, as text: to show that none of the words ever went there. */
export class LogSpy {
  readonly lines: LogLine[] = []
  log = (l: LogLine): void => {
    this.lines.push(l)
  }
  text(): string {
    return this.lines.map((l) => JSON.stringify(l)).join("\n")
  }
}

export function refusal(answer: Record<string, any>): Refusal {
  if (!answer.refused) throw new Error(`expected a refusal, got ${JSON.stringify(answer).slice(0, 300)}`)
  return answer.refused
}
