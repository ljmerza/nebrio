/**
 * Speaking to the server (PROTOCOL §11.6, DESIGN §10.6): whether it can listen, fetching and taking away its own
 * recogniser, passes, and the takes on the channel the way in opens. A recogniser already on the computer comes first, then
 * the server's own.
 */
import type { SpeechStatus } from "../../../codec/src/index.ts"
import { ok, refuse } from "../../../codec/src/index.ts"
import { CLOSE, type Handlers, type LiveCore, type LiveEnd, type LiveSocket } from "../../../live/src/index.ts"
import type { StateFolder } from "../../../storage/src/index.ts"
import { FETCH_TOLD_EVERY_MS, FOUND_LOOK_EVERY_MS, SPEECH_TAKES_MOST } from "../numbers.ts"
import type { Clock, SpeechDoor, Timer } from "../ports.ts"
import { Channel, ALL_TAKEN, type Listener } from "./channel.ts"
import { SpeechEngine } from "./engine.ts"
import { OwnFiles } from "./own-files.ts"
import { SpeechPasses, type PassFor } from "./passes.ts"
import { releaseFor, type SpeechRelease } from "./release.ts"
import { FoundReadings, languageOf, lookFor, WYOMING_PORT, type Found } from "./wyoming.ts"

export interface SpeechOptions {
  /** What the server's release names for this computer (default: `releaseFor()`); null: nothing. */
  release?: SpeechRelease | null
  /** Where on this computer a recogniser may be; never another computer (TS-23). */
  foundPort?: number
  /** Threads for the server's own, at most half the computer's (default 4). */
  threads?: number
  /** Tests and odd machines. */
  memory?: () => number
  freeDisk?: () => number | Promise<number>
  tar?: string
  /** See `EngineOptions`. */
  withoutSwap?: string | null
}

export class Speech {
  readonly #core: LiveCore
  readonly #clock: Clock
  readonly #timer: Timer
  readonly #log: (event: string, fields?: Record<string, number | boolean>) => void
  readonly #port: number
  readonly #readings: FoundReadings
  readonly #own: OwnFiles
  readonly #engine: SpeechEngine
  readonly #channels = new Set<Channel>()
  readonly #takes = new Set<Channel>()
  #found: Found | null = null
  #looking: Promise<void> | null = null
  #checkedAt = 0
  #told = ""
  /** The last thing told was how far a download had come. */
  #downloading = false
  #removing = false
  #takenAway = false
  readonly #passes: SpeechPasses
  #door: SpeechDoor | null = null
  #started = false
  #stopped = false
  #cancelLook: (() => void) | null = null
  #cancelTell: (() => void) | null = null

  constructor(o: { core: LiveCore; folder: StateFolder; clock: Clock; timer: Timer; serverName(): string; log(event: string, fields?: Record<string, number | boolean>): void } & SpeechOptions) {
    this.#core = o.core
    this.#clock = o.clock
    this.#timer = o.timer
    this.#log = o.log
    this.#port = o.foundPort ?? WYOMING_PORT
    this.#passes = new SpeechPasses(o.clock, (deviceId, end) => o.core.openUntilRemoved(deviceId, end))
    this.#readings = new FoundReadings(this.#port, o.timer)
    this.#engine = new SpeechEngine({
      timer: o.timer,
      ...(o.threads !== undefined ? { threads: o.threads } : {}),
      ...(o.withoutSwap !== undefined ? { withoutSwap: o.withoutSwap } : {}),
      ended: (why) => {
        this.#log(`speech_engine_ended.${why}`)
        if (why === "wrong_file" || why === "did_not_start") void this.#own.startFailed(why)
      },
    })
    this.#own = new OwnFiles({
      folder: o.folder,
      clock: o.clock,
      timer: o.timer,
      serverName: o.serverName,
      release: o.release !== undefined ? o.release : releaseFor(),
      ...(o.memory ? { memory: o.memory } : {}),
      ...(o.freeDisk ? { freeDisk: o.freeDisk } : {}),
      ...(o.tar !== undefined ? { tar: o.tar } : {}),
      tryIt: (files) => {
        // One of an older release may still be running.
        this.#engine.stop()
        return this.#engine.warm(files)
      },
      changed: () => this.#tell(),
      log: this.#log,
    })
  }

  readonly handlers: Handlers = {
    "speech.check": async () => {
      await Promise.all([this.#look(), this.#own.look()])
      this.#tell(true)
      return ok(this.status())
    },

    "speech.fetch": async (req) => {
      const r = await this.#own.fetch(req.bytes)
      if (r === "stale") return refuse("stale", "It is another size now than the one you saw. Refresh and try again.")
      if (typeof r === "object") return refuse("machine_cannot", r.cannot)
      if (r === "begun") this.#takenAway = false
      return ok({ done: true, already: r === "already" })
    },

    "speech.fetch.stop": async () => {
      const stopping = this.#own.stopFetching()
      if (this.#own.fetching) this.#engine.stop()
      const stopped = await stopping
      this.#tell()
      return ok({ done: true, already: !stopped })
    },

    "speech.remove": async () => {
      if ([...this.#takes].some((c) => c.usesOwn())) return refuse("busy", "Somebody is speaking to it right now.", "later")
      if (this.#own.fetching) return ok({ done: true, already: true })
      this.#removing = true
      try {
        this.#engine.stop()
        const was = await this.#own.remove()
        this.#takenAway ||= was
        return ok({ done: true, already: !was })
      } finally {
        this.#removing = false
        this.#tell()
      }
    },

    "speech.pass": async (_req, ctx) => {
      const l = await this.#pick()
      if (!l || !this.#door) return refuse("feature_off", this.#cannotSays())
      if (this.#takes.size >= SPEECH_TAKES_MOST) return refuse("busy", ALL_TAKEN, "later")
      const on = this.#door.connections.openOn(ctx.connectionId)
      if (!on) return refuse("server_broke", "That connection is closing. Try again.", "now")
      // It loads while the person begins to speak.
      l.ready().catch(() => {})
      return ok(this.passFor({ deviceId: ctx.deviceId, certificateFingerprint: on.fingerprint }))
    },
  }

  /** Whether the server can listen now (`snapshot.speech`; also for `nebrio doctor`). */
  status(): SpeechStatus {
    const own = this.#own.state()
    const state = this.#found && own.kind !== "fetching" ? ({ kind: "ready", by: "found" } as const) : own
    const languages = state.kind !== "ready" ? [] : this.#found ? this.#found.languages : (this.#own.release?.languages ?? [])
    const onDisk = this.#own.onDisk()
    // Its makers are named wherever it can be had, is on its way or can be taken away.
    const credit = onDisk !== undefined || (state.kind !== "cannot" && !(state.kind === "ready" && state.by === "found")) ? this.#own.release?.credit : undefined
    return { state, languages: [...languages], checkedAt: this.#checkedAt, ...(onDisk !== undefined ? { ownBytes: onDisk } : {}), ...(credit !== undefined ? { credit } : {}) }
  }

  /** A pass for one channel (`speech.pass`). */
  passFor(by: PassFor): { pass: string; expiresAt: number } {
    return this.#passes.make(by)
  }

  /** Joins the way in, once: it asks here about every pass that is brought. */
  listenOn(door: SpeechDoor): void {
    if (this.#door) throw new Error("speech has its channel already")
    this.#door = door
    door.openSpeech((pass, by) => (this.#passes.use(pass, by) ? (socket) => this.#open(socket) : null))
  }

  async start(): Promise<void> {
    await this.#own.start()
    this.#checkedAt = this.#clock.now()
    this.#started = true
    this.#tell(true)
    // Not waited for: something that takes a connection and says nothing would hold the server's start up.
    void this.#look().then(() => this.#tell())
    this.#lookLater()
  }

  stop(): void {
    this.#stopped = true
    this.#cancelLook?.()
    this.#cancelLook = null
    this.#cancelTell?.()
    this.#cancelTell = null
    this.#passes.clear()
    for (const c of [...this.#channels]) c.end(CLOSE.stopping)
    this.#own.stop()
    this.#engine.stop()
  }

  /** Whether the server's own recogniser has a process now. */
  running(): boolean {
    return this.#engine.running()
  }

  /** When the look under way for a recogniser on the computer has ended. */
  async looked(): Promise<void> {
    await this.#looking
  }

  /** When the fetching under way has ended. */
  settled(): Promise<void> {
    return this.#own.settled()
  }

  // -------------------------------------------------------------------------------------------------------------------

  #open(socket: LiveSocket): LiveEnd {
    const c = new Channel(
      {
        clock: this.#clock,
        timer: this.#timer,
        takes: this.#takes,
        pick: (language) => this.#pick(language),
        untilRemoved: (deviceId, end) => this.#core.openUntilRemoved(deviceId, end),
        // One that was found may be gone for good; the engine tells of its own end.
        troubled: (by) => {
          if (by !== "own") void this.#look().then(() => this.#tell())
        },
        closed: (x) => this.#channels.delete(x),
        log: this.#log,
      },
      socket,
    )
    this.#channels.add(c)
    if (this.#stopped) c.end(CLOSE.stopping)
    else c.open()
    return c
  }

  /** Whoever listens now. One found on the computer is looked at again first: it isn't the server's, and may have gone. */
  async #pick(language?: string): Promise<Listener | null> {
    if (this.#found || !this.#own.usable()) {
      await this.#look()
      this.#tell()
    }
    if (this.#stopped) return null
    if (this.#found) {
      const passed = languageOf(language, this.#found.languages)
      return { by: "found", ready: () => Promise.resolve(), read: (pcm, signal) => this.#readings.read(pcm, signal, passed) }
    }
    const files = this.#removing ? null : this.#own.usable()
    if (!files) return null
    return { by: "own", ready: () => this.#engine.warm(files), read: (pcm, signal) => this.#engine.read(files, pcm, signal) }
  }

  #look(): Promise<void> {
    this.#looking ??= lookFor(this.#port, this.#timer)
      .then((f) => {
        this.#found = f
        this.#checkedAt = this.#clock.now()
      })
      .finally(() => (this.#looking = null))
    return this.#looking
  }

  #lookLater(): void {
    this.#cancelLook = this.#timer.after(FOUND_LOOK_EVERY_MS, () => {
      void this.#look().then(() => this.#tell())
      this.#lookLater()
    })
  }

  /** Puts the state in the picture when it is another one (or somebody asked); how far a download has come, once a second. */
  #tell(always = false): void {
    if (this.#stopped || !this.#started) return
    const s = this.status()
    const text = JSON.stringify([s.state, s.languages, s.ownBytes])
    if (!always && text === this.#told) return
    const on = (s.state as { step?: string }).step === "downloading"
    if (!always && on && this.#downloading) {
      this.#cancelTell ??= this.#timer.after(FETCH_TOLD_EVERY_MS, () => {
        this.#cancelTell = null
        this.#downloading = false
        this.#tell()
      })
      return
    }
    this.#cancelTell?.()
    this.#cancelTell = null
    this.#downloading = on
    this.#told = text
    this.#core.picture.setSpeech(s)
  }

  #cannotSays(): string {
    const s = this.#own.state()
    if (s.kind === "fetching") return "This server can't listen yet: its recogniser is still being fetched."
    if (s.kind === "failed" || s.kind === "cannot") return `This server can't listen: ${s.says}`
    return this.#takenAway ? "This server can't listen: its recogniser was taken away." : "This server can't listen: it has no recogniser yet."
  }
}
