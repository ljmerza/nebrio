/**
 * The picture: what every connection is shown without asking (PROTOCOL.md §3.2, DESIGN.md §3).
 *
 * The part of the server that owns a unit puts it here whole. The picture checks it with the codec's strict writer before it changes
 * anything, so a half or wrong unit is refused with a `WriteError` and nothing is sent. An unchanged unit isn't sent again. Frequent
 * changes are joined, the latest going when its moment comes (units.ts); everything else goes at once and takes along what waited.
 *
 * What every connection holds is the *published* picture: a joined change waiting for its moment isn't in it yet, so a
 * new snapshot (taken from the published picture) and the events that follow it always add up to the same thing.
 * While a snapshot is being taken the picture is locked: a change made meanwhile waits and is published right after,
 * to every connection, the new one too.
 *
 * Worked out here, and put by nobody:
 * - `thisDevice`, for each device that reads the list;
 * - `ServerFacts.features`: a word is announced when its piece offers it, all its requests are served, its part of the snapshot and its setting are
 *   there, and the feature it stands on is announced (PROTOCOL.md §11.17). The dispatcher serves by the very same list. A part or a setting that
 *   belongs to a feature goes out only while that is announced: `server_changed` first, then the settings, then the parts;
 * - `ServerFacts.timeZone`, from the clock when that can tell it.
 */
import {
  EVENT_FEATURE, FEATURE_SETTING, featuresServed, REQUEST_FEATURE, SNAPSHOT_PARTS, writeEvent, type EventType, type Feature, type HandlerTable, type RequestType, type ServerEvent, type SessionId,
  writeWhole,
} from "../../codec/src/index.ts"
import type {
  ServerFacts, ServerSettings, DeviceListing, AppOffer, ServerUpdate, ServerLogState, SessionSummary, SessionActivity,
  AgentOnServer, CompanionStatus, Provider, RunsOn, SignIn, SessionMove, Schedule, SealedStatus, ToolServerSignIn, SealedLineState,
  AccountsOfAgent, SpeechStatus, IsolatedChoices, OwnAnswers,
} from "../../codec/src/index.ts"
import type { ServerNotice } from "../../../contract/ts/connection.ts"
import type { SnapshotEvent } from "../../../contract/ts/frames.ts"
import type { EventOut } from "./events.ts"
import { isTimeZone, type Clock, type Report, type Timer } from "./ports.ts"
import { activityPace, eachInMinutes, inMinutes, sealedPace, sessionPace, speechPace, Unit, type Beside, type Pace } from "./units.ts"

/** A device as the picture holds it: `thisDevice` is added per connection. */
export type DeviceEntry = Omit<DeviceListing, "thisDevice">

/** Why a session left the list; `moved` needs where it went. */
export type SessionGone =
  | { why: "deleted" | "ended" | "taken_off" }
  | { why: "moved"; moved: SessionMove }

/** `ServerFacts` as the server's upkeep puts them: the features are worked out here. */
export type ServerEntry = Omit<ServerFacts, "features">

/** The parts of the picture that a server may not have yet, or not at all. */
export interface PictureParts {
  serverUpdate?: ServerUpdate
  serverLog?: ServerLogState
  providers?: Provider[]
  runsOn?: RunsOn
  schedules?: Schedule[]
  sealedStatus?: SealedStatus
  toolServerSignIn?: ToolServerSignIn | null
  sealedLine?: SealedLineState
  accounts?: AccountsOfAgent[]
  speech?: SpeechStatus
  isolatedChoices?: IsolatedChoices
  isolatedAnswers?: OwnAnswers[]
  companions?: CompanionStatus[]
}

/** The picture a server starts with. The four without a default must be known before anyone can connect. */
export interface InitialPicture extends PictureParts {
  server: ServerEntry
  settings: ServerSettings
  devices: DeviceEntry[]
  appOffer: AppOffer | null
  signIn?: SignIn | null
  agents?: AgentOnServer[]
  sessions?: SessionSummary[]
  /** Activity of listed sessions, by session id. */
  activity?: Record<SessionId, SessionActivity>
  /** See `setSchedules`. */
  schedulesLost?: number
}

/** The published picture, as every connection holds it (`thisDevice` aside). Frozen copies. */
export interface PictureView extends PictureParts {
  server: ServerFacts
  settings: ServerSettings
  devices: DeviceEntry[]
  appOffer: AppOffer | null
  signIn: SignIn | null
  agents: AgentOnServer[]
  sessions: SessionSummary[]
  activity: Record<SessionId, SessionActivity>
}

/** A published change, to be numbered and sent to every live connection: one event for all, or for each device its own. */
export type Change = EventOut | ((deviceId: string) => EventOut)

/** What the picture needs to know from the core, and tells it. */
export interface PictureLinks {
  /** The handlers there are. */
  handlers: Readonly<HandlerTable<never>>
  /** Each time the device list is published: who left it (removed), and who came onto it or was paired just now. */
  devicesChanged(gone: string[], came: string[]): void
  /** The features published in `ServerFacts.features`, each time they are published. */
  published(features: readonly string[]): void
  /** Schedules were lost, and the list is out: whoever is connected is to hear it. */
  schedulesLost(): void
  report: Report
}

export type PartName = keyof PictureParts

/** How each part goes out, in the order of the snapshot. */
const PARTS: { readonly [P in PartName]-?: { type: EventType; field: string; pace?: Pace<NonNullable<PictureParts[P]>> } } = {
  accounts: { type: "accounts_changed", field: "accounts" },
  companions: { type: "companions_changed", field: "companions" },
  isolatedAnswers: { type: "isolated_answers_changed", field: "answers" },
  isolatedChoices: { type: "isolated_choices_changed", field: "choices" },
  providers: { type: "providers_changed", field: "providers" },
  runsOn: { type: "runs_on_changed", field: "runsOn" },
  schedules: { type: "schedules_changed", field: "schedules" },
  sealedLine: { type: "sealed_line_changed", field: "line" },
  sealedStatus: { type: "sealed_status_changed", field: "status", pace: sealedPace },
  serverLog: { type: "server_log_changed", field: "serverLog" },
  serverUpdate: { type: "server_update_changed", field: "serverUpdate" },
  speech: { type: "speech_changed", field: "speech", pace: speechPace },
  toolServerSignIn: { type: "toolserver_signin_changed", field: "signIn" },
}
const PART_NAMES = Object.keys(PARTS) as PartName[]

/** The feature that isn't announced without this part (PROTOCOL.md §11.17). */
const neededBy = (part: PartName): Feature | undefined =>
  (Object.keys(SNAPSHOT_PARTS) as (keyof typeof SNAPSHOT_PARTS)[]).find((f) => (SNAPSHOT_PARTS[f] as readonly string[]).includes(part))
  ?? (EVENT_FEATURE as Partial<Record<EventType, Feature>>)[PARTS[part].type]

/** The feature a part goes out with; undefined: every server's. The agents' own questions go with isolated sessions, which don't wait for them. */
const featureOf = (part: PartName): Feature | undefined => (part === "isolatedAnswers" ? "sealed" : neededBy(part))

/** The settings that go out only with their feature. */
const SETTING_FEATURES = Object.entries(FEATURE_SETTING) as [Feature, keyof ServerSettings][]

/** The features announced now, and those offered that still wait, with what they miss (`request:<type>`, `part:<name>`, `setting:<name>`, or `feature` for the one it stands on). */
export interface FeatureState {
  announced: Feature[]
  waiting: { feature: Feature; missing: string[] }[]
}

/** `v` and all in it, never to be changed again: what is held is handed out as it is. */
function frozen<T>(v: T): T {
  if (typeof v === "object" && v !== null) for (const inner of Object.values(Object.freeze(v))) frozen(inner)
  return v
}

/** An event as an app would read it: written by the codec's strict writer, which refuses what the contract lacks, and read again. */
const checked = <E>(event: EventOut): E => frozen(JSON.parse(writeWhole({ seq: 1, ...event } as unknown as ServerEvent, writeEvent)) as E)

/** Whose change it was, where a device's person made it. */
const by = (changedBy: string | undefined): Beside => (changedBy === undefined ? {} : { changedBy })

/** The list as the device that reads it is shown it. */
const readBy = (deviceId: string, d: DeviceEntry): DeviceListing => ({ ...d, thisDevice: d.deviceId === deviceId })

/** A session on the list: its summary, and what it is doing once that was said. */
interface Listed {
  summary: Unit<SessionSummary>
  activity?: Unit<SessionActivity>
}

export class Picture {
  readonly #clock: Clock
  readonly #timer: Timer
  readonly #sink: (change: Change) => void
  readonly #links: PictureLinks
  /** While a snapshot is taken: what was asked for meanwhile, in its order. */
  #later: (() => void)[] | undefined

  readonly #server: Unit<ServerFacts>
  readonly #settings: Unit<ServerSettings>
  readonly #devices: Unit<DeviceEntry[]>
  readonly #appOffer: Unit<AppOffer | null>
  readonly #signIn: Unit<SignIn | null>
  /** Both in the order in which they were first put. */
  readonly #agents = new Map<string, Unit<AgentOnServer>>()
  readonly #sessions = new Map<SessionId, Listed>()
  /** The parts that are out: those there are, but for what waits for its feature. */
  readonly #parts = new Map<PartName, Unit<unknown>>()

  /** What was put, features or not: the facts without them, every switch, every part. */
  #factsPut: ServerEntry | undefined
  #settingsPut: ServerSettings | undefined
  readonly #partsPut = new Map<PartName, unknown>()

  readonly #offered = new Set<Feature>()
  #features: FeatureState = { announced: [], waiting: [] }
  /** How many schedules were lost, once that was said. */
  #lost: number | undefined
  #zoneReported = false

  constructor(initial: InitialPicture, o: { clock: Clock; timer: Timer; sink: (change: Change) => void; links: PictureLinks }) {
    this.#clock = o.clock
    this.#timer = o.timer
    this.#sink = o.sink
    this.#links = o.links
    this.#server = this.#unit((server) => {
      // The dispatcher first: whoever hears the word may use it.
      this.#links.published(server.features)
      this.#sink({ type: "server_changed", server })
    }, inMinutes<ServerFacts>("battery"))
    this.#settings = this.#plain("settings_changed", "settings")
    this.#devices = this.#unit((devices, beside, before = []) => {
      const paired = beside.paired as DeviceEntry | undefined
      this.#sink((reader) => ({ type: "devices_changed", devices: devices.map((d) => readBy(reader, d)), ...(paired && { paired: readBy(reader, paired) }) }))
      const [was, are] = [before, devices].map((list) => new Set(list.map((d) => d.deviceId)))
      const came = [...are].filter((id) => !was.has(id) || id === paired?.deviceId)
      this.#links.devicesChanged([...was].filter((id) => !are.has(id)), came)
    }, eachInMinutes<DeviceEntry>("deviceId", "connectedNow", "lastConnectedAt"))
    this.#appOffer = this.#plain("app_offer_changed", "appOffer")
    this.#signIn = this.#plain("signin_changed", "signIn")

    this.setServer(initial.server)
    this.setSettings(initial.settings)
    this.setDevices(initial.devices)
    this.setAppOffer(initial.appOffer)
    this.setSignIn(initial.signIn ?? null)
    for (const a of initial.agents ?? []) this.setAgent(a)
    for (const s of initial.sessions ?? []) this.setSession(s)
    for (const [id, a] of Object.entries(initial.activity ?? {})) {
      if (!this.setActivity(id, a)) throw new Error("activity for a session that isn't listed")
    }
    for (const part of PART_NAMES) if (part !== "schedules" && initial[part] !== undefined) this.#setPart(part, initial[part])
    if (initial.schedules !== undefined) this.setSchedules(initial.schedules, initial.schedulesLost)
  }

  #unit<T>(send: (value: T, beside: Beside, before: T | undefined) => void, pace?: Pace<T>): Unit<T> {
    return new Unit({ clock: this.#clock, timer: this.#timer, whenUnlocked: (op) => this.whenUnlocked(op) }, send, pace)
  }

  /** A unit whose event has it in `field`, the same for every reader. `named`: what else the event says each time. */
  #plain<T>(type: EventType, field: string, pace?: Pace<T>, named: Record<string, unknown> = {}): Unit<T> {
    return this.#unit((value, beside) => this.#sink({ type, ...named, [field]: value, ...beside }), pace)
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Putting units. Each throws `WriteError` (nothing changed, nothing sent) for a unit the contract wouldn't carry.

  /** The server's facts. A change of `battery` alone is sent at most once a minute. */
  setServer(server: ServerEntry): void {
    const { features: _worked, ...facts } = checked<{ server: ServerFacts }>({ type: "server_changed", server: { ...server, features: [] } }).server
    this.whenUnlocked(() => {
      this.#factsPut = facts
      this.#putServer()
    })
  }

  /** Reads the clock's time zone again; a change goes out as `server_changed`. */
  recheckTimeZone(): void {
    this.whenUnlocked(() => this.#putServer())
  }

  // ---- features ------------------------------------------------------------------------------------------------------

  /** A piece says that this computer and this installation have what these need; each is announced once the rest of it is there too. */
  offer(features: readonly Feature[]): void {
    this.whenUnlocked(() => {
      for (const f of features) this.#offered.add(f)
      this.#refresh()
    })
  }

  /** What they need went (a program was taken off the computer). */
  withdraw(features: readonly Feature[]): void {
    this.whenUnlocked(() => {
      for (const f of features) this.#offered.delete(f)
      this.#refresh()
    })
  }

  /** Handlers were added: a feature may now be complete. */
  servedChanged(): void {
    this.whenUnlocked(() => this.#refresh())
  }

  features(): FeatureState {
    return structuredClone(this.#features)
  }

  // ---- the parts -----------------------------------------------------------------------------------------------------

  /**
   * Every schedule, in the order they will go. `lost`: the list was damaged when the server began, and so many are gone (0: it can't
   * tell). Give it once, with the first list, though nobody is connected yet: each device hears it once, with the list as it is then,
   * right after its next snapshot (STORAGE.md §2.8).
   */
  setSchedules(schedules: Schedule[], lost?: number): void {
    if (lost !== undefined) checked({ type: "schedules_changed", schedules, lost })
    this.#setPart("schedules", schedules)
    if (lost === undefined) return
    this.whenUnlocked(() => {
      this.#lost ??= lost
      this.#links.schedulesLost()
    })
  }

  /** The event that says how many schedules were lost, with the list as published; undefined when there is nothing to say, or not yet (its feature isn't announced). */
  lostSchedules(): EventOut | undefined {
    const schedules = this.#parts.get("schedules")?.held
    return this.#lost === undefined || schedules === undefined ? undefined : { type: "schedules_changed", schedules, lost: this.#lost }
  }

  /** The event that tells what the server found in its own files, beside the facts as published: they stay as they are. */
  withNotices(notices: readonly ServerNotice[]): EventOut {
    return { type: "server_changed", server: this.#server.held, notices }
  }

  /** What isolated sessions need here and how it stands. How far an image has come goes at most once a second. */
  setSealedStatus(status: SealedStatus): void {
    this.#setPart("sealedStatus", status)
  }

  /** The MCP server's sign-in under way, or `null`. */
  setToolServerSignIn(signIn: ToolServerSignIn | null): void {
    this.#setPart("toolServerSignIn", signIn)
  }

  /** The whole line of isolated sessions that wait, and how many run, after any change to either. */
  setSealedLine(line: SealedLineState): void {
    this.#setPart("sealedLine", line)
  }

  /**
   * Every agent's accounts, how each stands, which is in use and the sign-in under way, one entry per agent, after any change, one made at
   * the computer too. `changedBy` names the device whose person did it (SAFETY.md TS-19); left out when nobody's did, or at the computer.
   */
  setAccounts(accounts: AccountsOfAgent[], changedBy?: string): void {
    this.#setPart("accounts", accounts, by(changedBy))
  }

  /** Whether the server listens. While it fetches, at most once a second. */
  setSpeech(speech: SpeechStatus): void {
    this.#setPart("speech", speech)
  }

  /** All the person keeps for isolated sessions: presets, lists of places, what agents may at most, old copies. `changedBy` as in `setAccounts`. */
  setIsolatedChoices(choices: IsolatedChoices, changedBy?: string): void {
    this.#setPart("isolatedChoices", choices, by(changedBy))
  }

  /** The agents' own questions for isolated sessions, what was answered and the folders trusted there, one entry per agent. `changedBy` as in `setAccounts`. */
  setIsolatedAnswers(answers: OwnAnswers[], changedBy?: string): void {
    this.#setPart("isolatedAnswers", answers, by(changedBy))
  }

  /** The programs that are only kept current. Empty: none is installed. */
  setCompanions(companions: CompanionStatus[]): void {
    this.#setPart("companions", companions)
  }

  setServerUpdate(serverUpdate: ServerUpdate): void {
    this.#setPart("serverUpdate", serverUpdate)
  }

  setServerLog(serverLog: ServerLogState): void {
    this.#setPart("serverLog", serverLog)
  }

  /** Claude Code's providers. A key is no part of one: the writer refuses a field the contract lacks. */
  setProviders(providers: Provider[]): void {
    this.#setPart("providers", providers)
  }

  /** What Claude Code runs on, whole. `changedBy` as in `setAccounts`. */
  setRunsOn(runsOn: RunsOn, changedBy?: string): void {
    this.#setPart("runsOn", runsOn, by(changedBy))
  }

  // ---- what every server has -----------------------------------------------------------------------------------------

  /**
   * The server-wide switches, all this server has; `changedBy` names the device when a device changed one. One that belongs to a feature is kept
   * here until that is announced: `view` has only what every connection holds.
   */
  setSettings(settings: ServerSettings, changedBy?: string): void {
    const e = checked<{ settings: ServerSettings; changedBy?: string }>({ type: "settings_changed", settings, ...by(changedBy) })
    this.whenUnlocked(() => {
      this.#settingsPut = e.settings
      this.#refresh(by(e.changedBy))
    })
  }

  /**
   * The whole device list. `paired`: a device paired just now (sent once, at once, so the others show the notice).
   * A change of `connectedNow`/`lastConnectedAt` alone is sent at most once a minute.
   */
  setDevices(devices: DeviceEntry[], paired?: DeviceEntry): void {
    // Checked as somebody would read it; who that is, is said as it goes out.
    const e = checked<{ devices: DeviceListing[]; paired?: DeviceListing }>({ type: "devices_changed", devices: devices.map((d) => readBy("", d)), ...(paired && { paired: readBy("", paired) }) })
    const entry = ({ thisDevice: _reader, ...d }: DeviceListing): DeviceEntry => frozen(d)
    const list = frozen(e.devices.map(entry))
    this.whenUnlocked(() => this.#devices.put(list, e.paired && { paired: entry(e.paired) }, e.paired !== undefined))
  }

  setAppOffer(appOffer: AppOffer | null): void {
    const e = checked<{ appOffer: AppOffer | null }>({ type: "app_offer_changed", appOffer })
    this.whenUnlocked(() => this.#appOffer.put(e.appOffer))
  }

  /** The sign-in of an agent under way, or `null`. */
  setSignIn(signIn: SignIn | null): void {
    const e = checked<{ signIn: SignIn | null }>({ type: "signin_changed", signIn })
    this.whenUnlocked(() => this.#signIn.put(e.signIn))
  }

  /**
   * One agent's whole status. There is no event for an agent leaving, so an agent once listed stays listed until the
   * server restarts (PROTOCOL.md §3.3: an agent never installed isn't listed at all).
   */
  setAgent(agent: AgentOnServer): void {
    const e = checked<{ agent: AgentOnServer }>({ type: "agent_changed", agent })
    this.whenUnlocked(() => {
      const unit = this.#agents.get(e.agent.agent) ?? this.#plain<AgentOnServer>("agent_changed", "agent")
      this.#agents.set(e.agent.agent, unit)
      unit.put(e.agent)
    })
  }

  /**
   * A session began or changed: its whole summary. Its turn, last activity, working word, running calls and what it waits for alone go at most once a second
   * (a fall to no running call, or to nothing waited for, at once), its repository facts alone every 30 s, its working time alone once a minute.
   * `callsOut` or `awaited` left out: not known, never 0 for that. State and `awaited` come from one look and in one call: at rest while something
   * counts is refused. After a start whoever owns the sessions leaves one that was at work so until it knows what it waits for (PROTOCOL.md §11.18).
   */
  setSession(session: SessionSummary): void {
    const e = checked<{ session: SessionSummary }>({ type: "session_changed", session })
    this.whenUnlocked(() => {
      const listed = this.#sessions.get(e.session.id) ?? { summary: this.#plain("session_changed", "session", sessionPace) }
      this.#sessions.set(e.session.id, listed)
      listed.summary.put(e.session)
    })
  }

  /**
   * A session left the list. Its activity goes with it, and anything about it not yet sent is dropped.
   * Returns false if it wasn't listed (nothing sent).
   */
  removeSession(sessionId: SessionId, gone: SessionGone): boolean {
    const { seq: _first, ...event } = checked<EventOut>({ type: "session_gone", sessionId, why: gone.why, ...(gone.why === "moved" && { moved: gone.moved }) })
    if (!this.listed(sessionId)) return false
    this.whenUnlocked(() => {
      const listed = this.#sessions.get(sessionId)
      if (!listed) return
      listed.summary.drop()
      listed.activity?.drop()
      this.#sessions.delete(sessionId)
      this.#sink(event as EventOut)
    })
    return true
  }

  /**
   * Makes the list exactly `sessions`: each is put, and every listed session not among them is taken off with
   * `gone(id)`. For a piece that rebuilds its view and must not forget what went.
   */
  syncSessions(sessions: SessionSummary[], gone: (sessionId: SessionId) => SessionGone): void {
    // All of them first: one bad one, and none is put or taken off.
    for (const session of sessions) checked({ type: "session_changed", session })
    const stay = new Set(sessions.map((s) => s.id))
    for (const id of [...this.#sessions.keys()]) if (!stay.has(id)) this.removeSession(id, gone(id))
    for (const s of sessions) this.setSession(s)
  }

  /**
   * What a listed session is doing; at most once a second, a newer replacing an older. It stays until the session
   * leaves the list. Returns false (nothing kept) for a session that isn't listed.
   */
  setActivity(sessionId: SessionId, activity: SessionActivity): boolean {
    const e = checked<{ activity: SessionActivity }>({ type: "session_activity", sessionId, activity })
    if (!this.listed(sessionId)) return false
    this.whenUnlocked(() => {
      const listed = this.#sessions.get(sessionId)
      if (!listed) return
      const doing = (listed.activity ??= this.#plain<SessionActivity>("session_activity", "activity", activityPace, { sessionId }))
      doing.put(e.activity)
    })
    return true
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Reading.

  /** Whether a session is on the published list. */
  listed(sessionId: SessionId): boolean {
    return this.#sessions.has(sessionId)
  }

  /**
   * The attempts of every sign-in shown now, those over but still shown included: the accounts' and the isolated sessions'
   * (from the list last put), and the one of `setSignIn`.
   */
  signInAttempts(): Set<string> {
    const accounts = (this.#partsPut.get("accounts") ?? []) as AccountsOfAgent[]
    const shown = [this.#signIn.held, ...accounts.flatMap((a) => [...a.accounts, a.isolated]).map((x) => x?.signingIn)]
    return new Set(shown.flatMap((s) => (s ? [s.attemptId] : [])))
  }

  /** The published picture: what every connection holds now. */
  view(): PictureView {
    const units = {
      server: this.#server.held!,
      settings: this.#settings.held!,
      devices: this.#devices.held!,
      appOffer: this.#appOffer.held!,
      signIn: this.#signIn.held!,
      agents: [...this.#agents.values()].map((a) => a.held!),
      sessions: [...this.#sessions.values()].map((s) => s.summary.held!),
      activity: Object.fromEntries([...this.#sessions].flatMap(([id, s]) => (s.activity ? [[id, s.activity.held!]] : []))),
      ...Object.fromEntries([...this.#parts].map(([part, unit]) => [part, unit.held])),
    }
    for (const list of [units.agents, units.sessions, units.activity]) Object.freeze(list)
    return Object.freeze(units)
  }

  /** Changes waiting for their moment (joined); for tests and the owner's status. */
  waiting(): number {
    return [...this.#units()].filter((u) => u.waits).length
  }

  *#units(): Generator<Unit<never>> {
    const all: Iterable<unknown>[] = [[this.#server, this.#settings, this.#devices, this.#appOffer, this.#signIn], this.#agents.values(), this.#parts.values()]
    for (const some of all) yield* some as Iterable<Unit<never>>
    for (const { summary, activity } of this.#sessions.values()) yield* (activity ? [summary, activity] : [summary]) as unknown as Unit<never>[]
  }

  /**
   * Runs `fn` with the picture locked: changes made meanwhile (by anyone) wait and are published as soon as `fn`
   * returns. The core takes and sends a snapshot inside this.
   */
  locked<T>(fn: () => T): T {
    if (this.#later) return fn()
    const later: (() => void)[] = (this.#later = [])
    try {
      return fn()
    } finally {
      this.#later = undefined
      for (const op of later) op()
    }
  }

  /** Runs `op` now, or right after the snapshot being taken (news keeps its place behind it). */
  whenUnlocked(op: () => void): void {
    if (this.#later) this.#later.push(op)
    else op()
  }

  /**
   * The snapshot's body for one device, from the published picture. `step` is called between units (tests use it to
   * make changes at every point of taking it).
   */
  snapshotFor(deviceId: string, now: number, bootId: string, step: (unit: string) => void = () => {}): Omit<SnapshotEvent, "seq"> {
    const snapshot: Record<string, unknown> = { type: "snapshot", serverTime: now, bootId, deviceId }
    const take = (unit: string, value: () => unknown) => {
      step(unit)
      const v = value()
      if (v !== undefined) snapshot[unit] = v
    }
    take("server", () => this.#server.held)
    take("settings", () => this.#settings.held)
    take("devices", () => this.#devices.held!.map((d) => readBy(deviceId, d)))
    take("appOffer", () => this.#appOffer.held)
    const activity: Record<SessionId, SessionActivity> = {}
    take("sessions", () => [...this.#sessions].map(([id, s]) => {
      step(`session:${id}`)
      if (s.activity) activity[id] = s.activity.held!
      return s.summary.held
    }))
    snapshot.activity = activity
    take("agents", () => [...this.#agents.values()].map((a) => a.held))
    take("signIn", () => this.#signIn.held)
    for (const part of PART_NAMES) take(part, () => this.#parts.get(part)?.held)
    return snapshot as unknown as Omit<SnapshotEvent, "seq">
  }

  /** Nothing waits any more (the core is stopping). */
  close(): void {
    for (const unit of this.#units()) unit.drop()
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What is worked out here.

  /** The clock's own time zone; else, said once in the log, the one that was put. */
  #zone(): string | undefined {
    const put = this.#factsPut!.timeZone
    if (this.#clock.timeZone) {
      const told = this.#clock.timeZone()
      const known = isTimeZone(told)
      if (!known && !this.#zoneReported) this.#links.report({ kind: "time_zone_unknown" })
      this.#zoneReported = !known
      if (known) return told
    }
    return isTimeZone(put) ? put : undefined
  }

  #putServer(): void {
    const { timeZone: _put, ...facts } = this.#factsPut!
    const timeZone = this.#zone()
    const server = { ...facts, features: this.#features.announced, ...(timeZone !== undefined && { timeZone }) }
    this.#server.put(checked<{ server: ServerFacts }>({ type: "server_changed", server }).server)
  }

  /** The switches as an app may have them now: without those of features that aren't announced. */
  #putSettings(beside?: Beside): void {
    const settings: Partial<ServerSettings> = { ...this.#settingsPut! }
    for (const [feature, setting] of SETTING_FEATURES) if (!this.#features.announced.includes(feature)) delete settings[setting]
    this.#settings.put(frozen(settings as ServerSettings), beside)
  }

  #setPart(part: PartName, value: unknown, beside?: Beside): void {
    const { type, field } = PARTS[part]
    const e = checked<Record<string, unknown>>({ type, [field]: value, ...beside })
    this.whenUnlocked(() => {
      this.#partsPut.set(part, e[field])
      this.#refresh()
      this.#putPart(part, beside)
    })
  }

  /** Whether a part's feature is announced. */
  #partOn(part: PartName): boolean {
    const feature = featureOf(part)
    return feature === undefined || this.#features.announced.includes(feature)
  }

  /** Sends a part as it was put last. One whose feature isn't announced is held by nobody. */
  #putPart(part: PartName, beside?: Beside): void {
    if (!this.#partOn(part)) {
      this.#parts.get(part)?.drop()
      this.#parts.delete(part)
    } else if (this.#partsPut.has(part)) {
      const { type, field, pace } = PARTS[part]
      const unit = this.#parts.get(part) ?? this.#plain(type, field, pace as Pace<unknown> | undefined)
      this.#parts.set(part, unit)
      unit.put(this.#partsPut.get(part), beside)
    }
  }

  /** What a feature lacks of what only the picture knows. */
  #lacks(feature: Feature): string[] {
    const lacks = PART_NAMES.filter((p) => neededBy(p) === feature && !this.#partsPut.has(p)).map((p) => `part:${p}`)
    const setting = SETTING_FEATURES.find(([f]) => f === feature)?.[1]
    if (setting === undefined || this.#settingsPut?.[setting] !== undefined) return lacks
    // What workflows do is said only while "always" is on (PROTOCOL.md §11.17): without that the feature lacks nothing.
    if (setting === "isolatedWorkflows" && this.#settingsPut?.isolatedNote !== "always") return lacks
    return [...lacks, `setting:${setting}`]
  }

  #work(): FeatureState {
    const { handlers } = this.#links
    const announced = featuresServed(handlers, (f) => this.#offered.has(f) && this.#lacks(f).length === 0)
    const waiting = [...this.#offered].filter((f) => !announced.includes(f)).map((feature) => {
      const requests = (Object.entries(REQUEST_FEATURE) as [RequestType, Feature][]).filter(([type, f]) => f === feature && handlers[type] === null).map(([type]) => `request:${type}`)
      const missing = [...requests, ...this.#lacks(feature)]
      return { feature, missing: missing.length > 0 ? missing : ["feature"] }
    })
    return { announced, waiting }
  }

  /** Works out the announced words again. On a change `server_changed` goes first, then the settings, then each part that is on now. `settingsBy`: the settings were put, by whom. */
  #refresh(settingsBy?: Beside): void {
    const before = this.#features.announced
    this.#features = this.#work()
    const changed = this.#features.announced.join() !== before.join()
    if (changed) this.#putServer()
    if (changed || settingsBy) this.#putSettings(settingsBy)
    if (!changed) return
    for (const part of PART_NAMES) this.#putPart(part)
    if (this.#lost !== undefined && this.#partOn("schedules")) this.#links.schedulesLost()
  }
}
