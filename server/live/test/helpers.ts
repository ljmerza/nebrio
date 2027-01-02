/**
 * Test tools: a clock and a timer that move only when told, a made-up socket and a made-up app that keeps the picture the way an app
 * does (PROTOCOL.md §3.2) and checks every `seq`, stand-ins for the parts that serve requests, and storage in a folder of the test's own.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, rm, chmod } from "node:fs/promises"
import { join } from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { ok, REQUEST_TYPES, SNAPSHOT_PARTS, type Feature, type Question, type RememberedEntry, type RequestType } from "../../codec/src/index.ts"
import { FEATURES, type ServerNotice } from "../../../contract/ts/connection.ts"
import { openServerStorage, realDisk, type Disk, type ServerStorage } from "../../storage/src/index.ts"
import {
  createLiveCore, type AnswerMemory, type Handlers, type InitialPicture, type LiveCore, type LiveCoreOptions, type LiveEnd, type LiveProblem, type LiveSocket,
  type RequestContext,
} from "../src/index.ts"
import { PLACE } from "../../../test/place.ts"

export type Json = Record<string, unknown>

/** The three made-up devices of the samples. */
export const PHONE = "dev-91c4e2"
export const OWNER = "dev-3e0a77"
export const THIEF = "dev-d4f102"
export const SESSION = "6b1f0e2a-choirbook"

// ---- time --------------------------------------------------------------------------------------------------------------

/** `advance` runs what is due, in order, letting promises settle between. */
export class FakeTime {
  #now = 1_797_238_800_000
  #ids = 0
  #timers = new Map<number, { at: number; fn: () => void }>()
  now = () => this.#now
  after = (ms: number, fn: () => void) => {
    const id = ++this.#ids
    this.#timers.set(id, { at: this.#now + Math.max(0, ms), fn })
    return () => void this.#timers.delete(id)
  }
  /** Somebody sets the computer's clock back. What a timer waits for comes no later for it. */
  setBack(ms: number): void {
    this.#now -= ms
    for (const t of this.#timers.values()) t.at -= ms
  }
  get pending(): number {
    return this.#timers.size
  }
  async advance(ms: number): Promise<void> {
    const end = this.#now + ms
    for (;;) {
      await settle()
      let next: [number, { at: number; fn: () => void }] | undefined
      for (const e of this.#timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e
      if (!next) break
      this.#timers.delete(next[0])
      this.#now = Math.max(this.#now, next[1].at)
      next[1].fn()
    }
    this.#now = end
    await settle()
  }
}

/** Lets every promise chain that can move, move. */
export async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((r) => setImmediate(r))
}

/** Something a test lets go when it wants. */
export function gate() {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}

// ---- the made-up socket and app ----------------------------------------------------------------------------------------

let connections = 0

export class FakeSocket implements LiveSocket {
  readonly connectionId = `c${++connections}`
  readonly deviceId: string
  sent: string[] = []
  closedWith: number | undefined
  queued = 0
  end!: LiveEnd
  heard: (text: string) => void = () => {}
  constructor(deviceId: string) {
    this.deviceId = deviceId
  }
  send(text: string): void {
    if (this.closedWith !== undefined) return
    this.sent.push(text)
    this.heard(text)
  }
  unsentBytes(): number {
    return this.queued
  }
  close(code: number): void {
    if (this.closedWith !== undefined) return
    this.closedWith = code
    // The way in tells the core, exactly once.
    queueMicrotask(() => this.end.closed(code))
  }
  /** The other side went away (the network, the way in). */
  drop(code = 1006): void {
    if (this.closedWith !== undefined) return
    this.closedWith = code
    this.end.closed(code)
  }
}

/** Each unit's event: the field of the snapshot it replaces, and the event's own. */
const UNITS: Record<string, [string, string]> = {
  server_changed: ["server", "server"], settings_changed: ["settings", "settings"], devices_changed: ["devices", "devices"], app_offer_changed: ["appOffer", "appOffer"],
  signin_changed: ["signIn", "signIn"], server_update_changed: ["serverUpdate", "serverUpdate"], server_log_changed: ["serverLog", "serverLog"],
  providers_changed: ["providers", "providers"], schedules_changed: ["schedules", "schedules"], sealed_status_changed: ["sealedStatus", "status"],
  toolserver_signin_changed: ["toolServerSignIn", "signIn"], sealed_line_changed: ["sealedLine", "line"], accounts_changed: ["accounts", "accounts"],
  speech_changed: ["speech", "speech"], isolated_choices_changed: ["isolatedChoices", "choices"], isolated_answers_changed: ["isolatedAnswers", "answers"],
  companions_changed: ["companions", "companions"], runs_on_changed: ["runsOn", "runsOn"],
}

/** The feature each part of the picture goes with (PROTOCOL.md §11.17); the others are every server's. */
export const PART_FEATURE: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SNAPSHOT_PARTS).flatMap(([feature, parts]) => parts.map((p) => [p, feature]))), toolServerSignIn: "agent_setup", isolatedAnswers: "sealed",
}

export class FakeApp {
  readonly socket: FakeSocket
  readonly end: LiveEnd
  lastSeq = 0
  /** A `seq` was missing: its picture may be wrong, and an app comes again (PROTOCOL.md §3.2). */
  gap = false
  /** Frames this app doesn't get (a test's way to make a gap). */
  lose: (frame: Json) => boolean = () => false
  snapshot: Json | undefined
  events: Json[] = []
  answers = new Map<string, Json[]>()
  ticks: Json[] = []
  #units: Json = {}
  #agents = new Map<string, unknown>()
  #sessions = new Map<string, unknown>()
  #activity = new Map<string, unknown>()
  #requests = 0

  constructor(core: LiveCore, deviceId: string) {
    this.socket = new FakeSocket(deviceId)
    this.end = this.socket.end = core.openLive(this.socket)
    this.socket.heard = (text) => {
      const f = JSON.parse(text) as Json
      if (!this.lose(f)) this.#take(f)
    }
  }

  get deviceId() {
    return this.socket.deviceId
  }
  get open() {
    return this.socket.closedWith === undefined
  }

  hello(protocol: unknown = 1): this {
    this.send({ type: "hello", protocol, app: { version: "1.0.0", versionCode: 1000000, platform: "android" } })
    return this
  }

  /** Sends a tick every 40 s while open, as an app does. */
  alive(time: FakeTime): this {
    const beat = () => {
      if (!this.open) return
      this.send({ type: "tick", at: time.now() })
      time.after(40_000, beat)
    }
    time.after(40_000, beat)
    return this
  }

  send(frame: Json | string): void {
    this.end.frame(typeof frame === "string" ? frame : JSON.stringify(frame))
  }

  request(type: string, fields: Json, requestId = `r-${this.socket.connectionId}-${++this.#requests}`, confirmed?: string[]): string {
    this.send({ type, requestId, ...(confirmed ? { confirmed } : {}), ...fields })
    return requestId
  }

  answerTo(requestId: string): Json | undefined {
    return this.answers.get(requestId)?.at(-1)
  }

  /** The disk of the real storage takes real time. */
  async waitAnswer(requestId: string): Promise<Json> {
    for (let i = 0; i < 2_000; i++) {
      const a = this.answerTo(requestId)
      if (a) return a
      await new Promise<void>((r) => (i < 100 ? setImmediate(r) : setTimeout(r, 1)))
    }
    throw new Error(`no answer to ${requestId}`)
  }

  /** Sends a request and waits for its answer. */
  ask(type: string, fields: Json, confirmed?: string[], requestId?: string): Promise<Json> {
    return this.waitAnswer(this.request(type, fields, requestId, confirmed))
  }

  /** The events of one type. */
  of(type: string): Json[] {
    return this.events.filter((e) => e.type === type)
  }

  #take(f: Json): void {
    if (f.type === "tick") return void this.ticks.push(f)
    if (f.type === "answer") {
      if (!this.gap) assert.equal(f.seq, this.lastSeq, "an answer carries the seq of the last event sent before it")
      this.answers.set(f.requestId as string, [...(this.answers.get(f.requestId as string) ?? []), f])
      return
    }
    if (f.seq !== (f.type === "snapshot" ? 1 : this.lastSeq + 1)) this.gap = true
    this.lastSeq = f.seq as number
    this.events.push(f)
    this.#apply(f)
  }

  #apply(f: Json): void {
    const unit = UNITS[f.type as string]
    if (unit) {
      this.#units[unit[0]] = f[unit[1]]
      // What belongs to a feature that is no longer announced is shown no more.
      if (f.type === "server_changed") for (const [part, feature] of Object.entries(PART_FEATURE)) if (!((f.server as Json).features as string[]).includes(feature)) delete this.#units[part]
      return
    }
    switch (f.type) {
      case "snapshot": {
        this.snapshot = f
        this.#units = Object.fromEntries(Object.values(UNITS).map(([field]) => [field, f[field]]))
        this.#agents = new Map((f.agents as Json[]).map((a) => [a.agent as string, a]))
        this.#sessions = new Map((f.sessions as Json[]).map((s) => [s.id as string, s]))
        this.#activity = new Map(Object.entries(f.activity as Json))
        return
      }
      case "agent_changed": return void this.#agents.set((f.agent as Json).agent as string, f.agent)
      case "session_changed": return void this.#sessions.set((f.session as Json).id as string, f.session)
      case "session_activity": return void this.#activity.set(f.sessionId as string, f.activity)
      case "session_gone": {
        this.#sessions.delete(f.sessionId as string)
        this.#activity.delete(f.sessionId as string)
      }
    }
  }

  /** What the app holds, in the shape of the server's `view()`. */
  view(): Json {
    const units = Object.fromEntries(Object.entries(this.#units).filter(([, v]) => v !== undefined))
    return { ...units, agents: [...this.#agents.values()], sessions: [...this.#sessions.values()], activity: Object.fromEntries(this.#activity) }
  }
}

/** The server's picture as one device should hold it. */
export function expectedFor(core: LiveCore, deviceId: string): Json {
  const v = JSON.parse(JSON.stringify(core.picture.view())) as Json
  v.devices = (v.devices as Json[]).map((d) => ({ ...d, thisDevice: d.deviceId === deviceId }))
  return v
}

export const assertSamePicture = (s: { core: LiveCore }, app: FakeApp, why?: string) => assert.deepEqual(app.view(), expectedFor(s.core, app.deviceId), why ?? "the app holds the picture of the server")

// ---- samples -----------------------------------------------------------------------------------------------------------

export const sample = (name: string) => structuredClone(loadSample(name).value) as Json

/** An event or a unit without what each reader gets of its own. */
export function without(o: Json, ...fields: string[]): Json {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !fields.includes(k)))
}

/** A request sample's fields, without the sample's own ids and yeses: a test gives its own. */
export const fieldsOf = (name: string): Json => without(sample(name), "type", "requestId", "confirmed")

/** A snapshot sample as the picture a server starts with. */
export function pictureOf(name: string): InitialPicture {
  const s = without(sample(name), "type", "seq", "serverTime", "bootId", "deviceId")
  return { ...s, server: without(s.server as Json, "features"), devices: (s.devices as Json[]).map((d) => without(d, "thisDevice")) } as unknown as InitialPicture
}

/** A session from the sample, with another id. */
export const session = (id: string, patch: Json = {}): never => ({ ...(sample("session_changed").session as Json), id, shortId: id.slice(-4), ...patch }) as never

/** Every unit there is. */
export function wholePicture(): InitialPicture {
  const first = pictureOf("snapshot")
  const all = pictureOf("snapshot~change-four")
  const settings = { ...first.settings, ...(sample("settings_changed~isolated-by-itself").settings as Json), ...(sample("settings_changed~agents-no-internet").settings as Json), isolatedNote: "always", isolatedWorkflows: "ask", isolatedInternet: true, isolatedRoom: (sample("snapshot~change-seven").settings as Json).isolatedRoom } as never
  return { ...first, ...all, runsOn: sample("runs_on_changed").runsOn as never, sessions: first.sessions, activity: first.activity, agents: first.agents, settings }
}

// ---- answers and yeses -------------------------------------------------------------------------------------------------

export const refusedOf = (a: Json | undefined) => (a?.refused ?? {}) as Json
/** The cause of a refusal, "ok", or "none" when there is no answer. */
export const causeOf = (a: Json | undefined) => (a === undefined ? "none" : a.refused ? refusedOf(a).cause : "ok")
export const confirmationOf = (a: Json) => refusedOf(a).confirmation as Json
export const tokenOf = (a: Json) => confirmationOf(a).id as string

// ---- stand-ins for the parts that serve requests ----------------------------------------------------------------------

/** How many times each stand-in ran. */
export class Calls {
  #n = new Map<string, number>()
  of(type: string): number {
    return this.#n.get(type) ?? 0
  }
  add(type: string): void {
    this.#n.set(type, this.of(type) + 1)
  }
}

/** Stand-ins answering each type with its sample's `ok`. `changes.follow` follows through the core, as the files piece does. */
export function handlersThatRecord(types: readonly RequestType[] = REQUEST_TYPES, calls = new Calls()): Handlers {
  return Object.fromEntries(types.map((type) => [type, async (req: Json, ctx: RequestContext) => {
    calls.add(type)
    const answer = structuredClone(sample(`${type}.answer`).ok) as Json
    if (type === "changes.follow") {
      const view = { ...answer, target: req.target } as never
      return ctx.followChanges(req.target as never, view) ? ok(view) : { refused: { cause: "wait_first", says: "Four are followed already.", retry: "later" } }
    }
    if (type === "changes.unfollow") return ok({ done: true, already: !ctx.unfollowChanges(req.target as never) })
    return { ok: answer }
  }])) as unknown as Handlers
}

/** Serves `type` by one function, whatever it answers. */
export const serves = (type: string, fn: (req: Json, ctx: RequestContext) => unknown): Handlers => ({ [type]: fn }) as unknown as Handlers

/** Does its thing only with a yes to `questions`, and counts how often it did. */
export function asks(type: RequestType, questions: Question[] | ((req: Json) => Question[]), done: { n: number }): Handlers {
  return serves(type, async (req, ctx) => {
    const refused = ctx.ask(...(typeof questions === "function" ? questions(req) : questions))
    if (refused) return refused
    done.n++
    return { ok: structuredClone(sample(`${type}.answer`).ok) }
  })
}

// ---- remembered answers ------------------------------------------------------------------------------------------------

/** A disk in memory, that can be full or slow. */
export class MemoryAnswers implements AnswerMemory {
  rows: RememberedEntry[] = []
  full = false
  hold: Promise<void> | undefined
  known = () => this.rows
  async add(entry: RememberedEntry, dropBefore: number): Promise<void> {
    if (this.hold) await this.hold
    if (this.full) throw Object.assign(new Error("ENOSPC: no space left on /home/priya/secret"), { why: "full" })
    this.rows = [...this.rows.filter((r) => r.answeredAt > dropBefore), entry]
  }
  async forget(deviceId: string): Promise<void> {
    if (this.full) throw Object.assign(new Error("ENOSPC: no space left on /home/priya/secret"), { why: "full" })
    this.rows = this.rows.filter((r) => r.deviceId !== deviceId)
  }
}

export interface TempStorage {
  root: string
  storage: ServerStorage
  reopen(): Promise<ServerStorage>
  remove(): Promise<void>
}

/** The real storage, in a folder of its own. */
export async function tempStorage(time: { now(): number }, disk: Disk = realDisk, notify: () => void = () => {}): Promise<TempStorage> {
  const root = await mkdtemp(join(PLACE, "state-"))
  await chmod(root, 0o700)
  const reopen = async () => {
    const r = await openServerStorage({ root, disk, clock: time, notify, settings: { projectsFolder: "/nowhere", phoneWayIn: true } })
    if (!r.ok) throw new Error(`storage refused: ${r.check.says}`)
    return r.storage
  }
  const remove = async () => {
    await rm(root, { recursive: true, force: true })
    // The last one takes the folders along; while another test uses them, they stay.
  }
  return { root, storage: await reopen(), reopen, remove }
}

// ---- servers -----------------------------------------------------------------------------------------------------------

export interface TestServer {
  time: FakeTime
  core: LiveCore
  problems: LiveProblem[]
  memory: AnswerMemory
  /** What this server found in its own files, as the storage gives it. */
  notices: ServerNotice[]
  app(deviceId?: string): FakeApp
}

let ids = 0

/** A server with the units of the first sample and no feature. */
export function testServer(o: Partial<LiveCoreOptions> & { time?: FakeTime } = {}): TestServer {
  const time = o.time ?? new FakeTime()
  const problems: LiveProblem[] = []
  const memory = o.memory ?? new MemoryAnswers()
  const notices: ServerNotice[] = []
  const core = createLiveCore({ clock: time, timer: time, memory, notices: () => notices, newId: () => `cf-made-up-${++ids}`, report: (p) => problems.push(p), initial: pictureOf("snapshot"), ...o })
  return { time, core, problems, memory, notices, app: (deviceId = PHONE) => new FakeApp(core, deviceId) }
}

/** A server with every unit, every request served (by `handlers`, else a stand-in) and every feature offered but those of `withhold`. */
export function builtServer(o: Partial<LiveCoreOptions> & { time?: FakeTime; calls?: Calls; withhold?: readonly Feature[] } = {}): TestServer {
  const s = testServer({ initial: wholePicture(), ...o, handlers: { ...handlersThatRecord(REQUEST_TYPES, o.calls), ...o.handlers } })
  s.core.offer(...FEATURES.filter((f) => !o.withhold?.includes(f)))
  return s
}

/** The core's reports that say a piece or the core itself did wrong. */
export const mistakes = (s: TestServer) => s.problems.filter((p) => p.kind !== "connection_closed" && p.kind !== "frame_dropped" && p.kind !== "request_id_reused")

/**
 * Chance that comes again with the same seed: the n-th number is the hash of the seed and n (SHA-256, FIPS 180-4), its first six bytes, as much as
 * a number holds whole.
 */
export function chance(seed: number): () => number {
  let drawn = 0
  return () => createHash("sha256").update(`${seed}/${drawn++}`).digest().readUIntBE(0, 6) / 2 ** 48
}
