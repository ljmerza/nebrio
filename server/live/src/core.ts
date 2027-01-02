/**
 * The live core: everything inside a `/v1/live` connection (PROTOCOL.md §3, §4), whatever the messages are about.
 *
 *   const core = createLiveCore({ clock, timer, newId, memory: answersOnDisk(storage.remembered), notices: () => storage.notices(), report, initial })
 *   core.openLive                                            // for the way in: one call for each let-in connection
 *   core.serve({ "session.stop": async (req, ctx) => … })    // each piece serves its requests
 *   core.picture.setSession(summary)                         // and puts the units it owns
 *
 * Here the pieces of it are joined: a connection (connection.ts), what all of them are shown (picture.ts), a request (requests.ts), what ends with a
 * device (removals.ts, sign-ins.ts) and what each device is told once (told.ts).
 *
 * The snapshot (`seq` 1) is taken from the published picture with the picture locked, and the connection is live, and so is sent changes, in the same step:
 * no change falls between. An answer carries the `seq` of the last event sent before it, and comes after the events its request caused.
 */
import { randomBytes } from "node:crypto"
import { createDispatcher, emptyHandlers, writeEvent, WriteError, type Feature, type Handler, type RequestType, type ServerEvent } from "../../codec/src/index.ts"
import type { Call } from "./call.ts"
import { Connection, isTooLarge, type Host } from "./connection.ts"
import { checkNews, NEWS_TYPES, numbered, type EventOut, type NewsEvent, type Numbered } from "./events.ts"
import type { Handlers, RequestContext } from "./handlers.ts"
import { CLOSE, handlerDeadlineMs, TIME_ZONE_CHECK_MS } from "./limits.ts"
import { Picture, type Change, type FeatureState, type InitialPicture } from "./picture.ts"
import { errorName, fromDispatch, plainPlace, type AnswerMemory, type Clock, type NewSecretId, type Notices, type OpenLive, type Report, type Timer } from "./ports.ts"
import { RepeatsByDevice } from "./remembered.ts"
import { Removals } from "./removals.ts"
import { Requests } from "./requests.ts"
import { SignIns } from "./sign-ins.ts"
import { Told } from "./told.ts"
import { createAsking } from "./yeses.ts"

export type { Channel, Handlers, RequestContext } from "./handlers.ts"

export interface LiveCoreOptions {
  clock: Clock
  timer: Timer
  /** Makes ids nobody can guess, for the yeses. */
  newId: NewSecretId
  /** Remembered answers: `answersOnDisk(storage.remembered)`. */
  memory: AnswerMemory
  /** What the server found in its own files: `() => storage.notices()`. Call `noticesFound` when there is a new one. */
  notices: Notices
  /** For the owner's log; never a message's content. */
  report?: Report
  initial: InitialPicture
  handlers?: Handlers
  /** Changes each time the server starts; made here if not given. */
  bootId?: string
  /** For tests: called between units while a snapshot is taken. */
  hooks?: { snapshotStep?(unit: string, deviceId: string): void }
}

export interface LiveCore {
  /** The entry for the way in. */
  readonly openLive: OpenLive
  /** Where every piece puts the units it owns. */
  readonly picture: Picture
  readonly bootId: string
  /** Serves request types. A type served twice is a mistake: it throws, and nothing of this call is taken. */
  serve(handlers: Handlers): void
  /** News for every connection, numbered in its place. Throws `WriteError` for a bad event. */
  tell(news: NewsEvent): void
  /**
   * The server found something in its own files while it runs (the storage's `notify`): each device that is connected hears it now, the others right
   * after their next snapshot, each device once (PROTOCOL.md §3.3).
   */
  noticesFound(): void
  /**
   * A device was removed: its yeses and remembered answers go, what it follows ends, the sign-in it began is ended, and every piece that asked
   * (`onDeviceRemoved`) is told, once per removal, to stop what it set (SAFETY.md NS-15, NS-18), all in this very call. The way in closes its
   * connections; until it has, what comes on them, and what waited its turn, isn't done and isn't answered. A device that leaves the published device list is removed the same way, so nobody can forget it.
   */
  forgetDevice(deviceId: string): void
  /** Tells `fn` of every removed device. Returns a function that stops telling it. */
  onDeviceRemoved(fn: (deviceId: string) => void): () => void
  /**
   * For what a device has open or has set for as long as it is paired: a terminal, a speech pass or take, a ticket, `always`, no
   * limit (SAFETY.md TS-6, TS-24). `end` is called once, in the moment the device is removed and before `onDeviceRemoved` tells anybody, so a
   * terminal's last frame (`terminal.ended`, PROTOCOL.md §3.6) is there when the way in closes it; at once if the device has been removed
   * already, so what a request makes while its device is being removed doesn't outlive it. The function returned takes it
   * back: call it when the thing ended by itself. Memory only: after a restart, register again what is kept on disk.
   * Not needed for an agent's sign-in: the core itself has the one a removed device began ended (sign-ins.ts).
   */
  openUntilRemoved(deviceId: string, end: () => void): () => void
  /**
   * A piece says that this computer and this installation have what these features need. Each is announced in `ServerFacts.features`, and
   * served, once its requests have handlers, its part of the snapshot and its setting are there, and the feature it stands on is announced.
   */
  offer(...features: Feature[]): void
  /** What they need went. */
  withdraw(...features: Feature[]): void
  /** The features announced now, and those offered that still wait, with what they miss. */
  features(): FeatureState
  /** Live connections open now (snapshot sent). */
  connections(): number
  /** Resolves when no request is being handled. */
  idle(): Promise<void>
  /** The server is stopping: every connection is closed, and new ones at once. */
  stop(): void
}


export function createLiveCore(o: LiveCoreOptions): LiveCore {
  const { clock, timer } = o
  const bootId = o.bootId ?? `boot-${randomBytes(9).toString("base64url")}`
  const report: Report = (p) => {
    try {
      o.report?.(p)
    } catch {
      // A broken log must not break the connection.
    }
  }
  const safely = (fn: () => void, where: string): void => {
    try {
      fn()
    } catch (e) {
      report({ kind: "core_broke", where, errorName: errorName(e) })
    }
  }

  /** What `idle` waits for. */
  const working = new Set<Promise<unknown>>()
  const atWork = (work: Promise<unknown>): void => {
    working.add(work)
    void work.finally(() => working.delete(work))
  }

  // ---- everyone who is connected -------------------------------------------------------------------------------------

  /** Every connection not yet closed, live or waiting for its hello, in the order they came. */
  const connections = new Set<Connection>()
  /** Those that are shown the picture; a copy, for sending may close one. */
  const live = () => [...connections].filter((c) => c.live)

  /** Written once for all who are to have the same. */
  const publish = (change: Change): void => {
    const written = new Map<string, Numbered>()
    for (const c of live()) {
      const reader = typeof change === "function" ? c.deviceId : ""
      const write = written.get(reader) ?? numbered(typeof change === "function" ? change(reader) : change)
      written.set(reader, write)
      c.sendEvent(write)
    }
  }

  // ---- the picture, and what serves its features ---------------------------------------------------------------------

  const table = emptyHandlers<Call>()
  /** The features published in `ServerFacts`: the dispatcher serves by this very list (kept in place). */
  const announced: string[] = []
  const removals = new Removals(safely)
  const repeats = new RepeatsByDevice({ clock, memory: o.memory, report })
  const askings = createAsking({ clock, newId: o.newId, isRemoved: (deviceId) => removals.has(deviceId), report })

  // While it is put together nobody is connected, so what it calls here has nobody to tell.
  const picture = new Picture(o.initial, {
    clock,
    timer,
    sink: publish,
    links: {
      handlers: table,
      devicesChanged(gone, came) {
        for (const d of came) if (removals.paired(d)) repeats.begin(d)
        for (const d of gone) forgetDevice(d)
      },
      published: (features) => void announced.splice(0, announced.length, ...features),
      schedulesLost: () => live().forEach((c) => told.tellLost(c)),
      report,
    },
  })
  const told = new Told({ picture, notices: o.notices, report })

  function forgetDevice(deviceId: string): void {
    removals.remove(deviceId, (news) => {
      askings.forget(deviceId)
      told.forget(deviceId)
      if (news) atWork(repeats.forget(deviceId))
      for (const c of connections) {
        if (c.deviceId !== deviceId) continue
        c.cutOff = true
        c.endFollows()
      }
    })
  }

  // ---- requests ------------------------------------------------------------------------------------------------------

  function serve(handlers: Handlers): void {
    const entries = Object.entries(handlers).filter(([, h]) => h) as [RequestType, Handler<RequestType, RequestContext>][]
    // All of them first: of a call with a mistake in it nothing is taken.
    for (const [type] of entries) {
      if (!Object.hasOwn(table, type)) throw new Error(`not a request type of this protocol: ${type}`)
      if (table[type] !== null) throw new Error(`already served: ${type}`)
    }
    for (const [type, handler] of entries) {
      const kept: Handler<RequestType, Call> = (request, call) => {
        const real = (async () => handler(request, call.ctx))()
        call.real = real
        real.then((value) => (call.value = value), () => {})
        return real
      }
      Object.assign(table, { [type]: kept })
    }
    if (entries.length > 0) picture.servedChanged()
  }
  if (o.handlers) serve(o.handlers)

  const dispatcher = createDispatcher<Call>(table, { timer, deadlineMs: handlerDeadlineMs, onProblem: (p) => report(fromDispatch(p)), announced })
  const signIns = new SignIns({ dispatcher, removals, timer, report, atWork, safely })
  const requests = new Requests({ askings, clock, dispatcher, picture, repeats, report, safely, signIns, timer })

  // ---- connections ---------------------------------------------------------------------------------------------------

  const host: Host = {
    clock,
    timer,
    report,
    safely,
    read: (data) => dispatcher.read(data),
    greeted: (c) => picture.locked(() => {
      let snapshot: string
      try {
        const step = o.hooks?.snapshotStep
        const body = picture.snapshotFor(c.deviceId, clock.now(), bootId, step && ((unit) => step(unit, c.deviceId)))
        snapshot = writeEvent({ ...body, seq: 1 } as ServerEvent)
      } catch (e) {
        const wrong = e instanceof WriteError ? e : new WriteError("$", "could not be written")
        report({ kind: "snapshot_unwritable", path: plainPlace(wrong), reason: wrong.reason })
        return c.close(CLOSE.broke, isTooLarge(e) ? "too_large" : "broke")
      }
      c.begin(snapshot)
      safely(() => told.tellNotices(c), "notices")
      told.tellLost(c)
    }),
    asked: (c, what) => atWork(requests.take(c, what).catch((e) => report({ kind: "core_broke", where: "request", errorName: errorName(e) }))),
    ended: (c) => void connections.delete(c),
  }

  let stopped = false
  const openLive: OpenLive = (socket) => {
    const c = new Connection(socket, host)
    connections.add(c)
    c.cutOff = removals.has(c.deviceId)
    if (stopped) c.close(CLOSE.stopping, "stopping")
    return c
  }

  // ---- the clock's time zone -----------------------------------------------------------------------------------------

  let cancelZone = (): void => {}
  /** Whoever travels: a change reaches every device as `server_changed`. */
  const nextZone = (): void => {
    cancelZone = timer.after(TIME_ZONE_CHECK_MS, () => {
      safely(() => picture.recheckTimeZone(), "time_zone")
      if (!stopped) nextZone()
    })
  }
  if (clock.timeZone) nextZone()

  return {
    openLive,
    picture,
    bootId,
    serve,
    tell(news) {
      const event = news as unknown as EventOut
      checkNews(event, NEWS_TYPES)
      // Written now, whoever is there: a bad event is its sender's mistake also when nobody is.
      const write = numbered(event)
      picture.whenUnlocked(() => live().forEach((c) => c.sendEvent(write)))
    },
    noticesFound: () => picture.whenUnlocked(() => live().forEach((c) => safely(() => told.tellNotices(c), "notices"))),
    forgetDevice,
    openUntilRemoved: (deviceId, end) => removals.openUntilRemoved(deviceId, end),
    onDeviceRemoved: (fn) => removals.onRemoved(fn),
    offer: (...features) => picture.offer(features),
    withdraw: (...features) => picture.withdraw(features),
    features: () => picture.features(),
    connections: () => live().length,
    async idle() {
      while (working.size > 0) await Promise.allSettled(working)
    },
    stop() {
      stopped = true
      cancelZone()
      picture.close()
      for (const c of connections) c.close(CLOSE.stopping, "stopping")
    },
  }
}
