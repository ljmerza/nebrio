/** One live connection of the fake server, and what a test can do to it. */
import type { WebSocket } from "ws"
import { newContext, readMessage, ReadError, registry, writeMessage } from "../contract.ts"
import type { Timer } from "../clock/fake-clock.ts"
import { TICK_HEARD_WITHIN_MS, CLOSE, HELLO_WITHIN_MS, LIVE_BACKLOG_BYTES, PROTOCOL, SERVER_FRAME_BYTES, SILENT_AFTER_MS, TICK_AFTER_MS } from "../numbers.ts"
import type { Device, FakeServer } from "./fake-server.ts"

export interface Closed { code: number; reason: string }

export class LiveConnection {
  readonly device: Device
  /** The `hello` the app opened with. */
  hello: any
  /** The `seq` of the last event sent; 0 before the snapshot. */
  seq = 0
  /** While true nothing goes out, no tick either, as over a dead line. What comes in is still read. */
  mute = false
  readonly closed: Promise<Closed>
  /** Resolves when the snapshot was sent. */
  readonly ready: Promise<void>
  open = true
  /** The code this side closed it with, from the moment it did; the app may be too far behind to have seen it. */
  gaveUp: number | undefined
  readonly #server: FakeServer
  readonly #socket: WebSocket
  #isReady!: () => void
  #lastSent: number
  #tick: Timer | undefined
  #silence: Timer | undefined
  /** Says a tick when nothing else went out in time after one of the app's. */
  #heardOf: Timer | undefined

  constructor(server: FakeServer, socket: WebSocket, device: Device) {
    this.#server = server
    this.#socket = socket
    this.device = device
    this.#lastSent = server.clock.monotonic()
    this.ready = new Promise((done) => (this.#isReady = done))
    this.closed = new Promise((done) =>
      socket.on("close", (code, reason) => {
        this.open = false
        server.clock.clear(this.#tick)
        server.clock.clear(this.#silence)
        server.clock.clear(this.#heardOf)
        done({ code, reason: reason.toString() })
      }),
    )
    socket.on("error", () => {}) // a frame over the limit closes with 1009 by itself; a cut line has nothing more to say
    socket.on("message", (data, binary) => this.#read(data as Buffer, binary))
    this.#silence = server.clock.setTimeout(() => this.close(CLOSE.silent), HELLO_WITHIN_MS)
  }

  // --- what a test does with it -------------------------------------------------------------------------------------

  /** Sends an event: a sample by its file name, or a value (`asItStands`: whatever the contract says of it). `seq` is put in. */
  event(what: string | Record<string, any>, asItStands = false): void {
    const { value, unknown } = typeof what === "string" ? { value: this.#server.player.value(what), unknown: this.#server.player.sample(what).unknown } : { value: structuredClone(what), unknown: asItStands }
    value.seq = ++this.seq
    // The shared writer refuses what the contract hasn't got; samples of a newer server are meant to have just that.
    this.raw(unknown ? JSON.stringify(value) : writeMessage(value.type, value))
  }
  /** The next event leaves a gap in `seq`, as if so many had been lost. */
  skip(events = 1): void {
    this.seq += events
  }
  /** Any text or bytes, whole and unlooked at. */
  raw(data: string | Buffer): void {
    if (!this.open || this.mute || this.gaveUp) return
    if (typeof data === "string" && Buffer.byteLength(data) > SERVER_FRAME_BYTES) return this.close(CLOSE.broke)
    this.#lastSent = this.#server.clock.monotonic()
    this.#server.clock.clear(this.#heardOf)
    this.#heardOf = undefined
    this.#socket.send(data)
    if (this.#socket.bufferedAmount > LIVE_BACKLOG_BYTES) this.close(CLOSE.behind)
  }
  tick(): void {
    this.raw(writeMessage("tick", { type: "tick", at: this.#server.clock.now() }))
  }
  close(code: number, reason = ""): void {
    this.gaveUp ??= code
    this.#socket.close(code, reason)
  }
  /** The line is cut: no close frame, nothing. */
  cut(): void {
    this.#socket.terminate()
  }
  /** The app's end isn't read any more, so that what is sent to it, and by it, piles up. */
  stopReading(): void {
    this.#socket.pause()
  }

  // --- what comes in ------------------------------------------------------------------------------------------------

  #read(data: Buffer, binary: boolean): void {
    if (this.gaveUp) return // closed from here: what was still on its way isn't taken any more
    this.#heard()
    let frame: any
    try {
      frame = JSON.parse(data.toString("utf8"))
    } catch {
      frame = undefined
    }
    const isFrame = !binary && typeof frame === "object" && frame !== null && !Array.isArray(frame)
    if (!isFrame && !this.hello) return this.close(CLOSE.broke) // PROTOCOL §3.1: anything but `hello`
    if (!isFrame) return void this.#server.note({ how: "live", name: "not a frame", value: undefined, device: this.device })
    if (!this.hello) return this.#opening(frame)
    if (frame.type === "tick") {
      this.#server.note({ how: "live", name: "tick", value: readMessage("tick", data.toString("utf8")), device: this.device })
      const { clock } = this.#server
      if (clock.monotonic() - this.#lastSent >= TICK_HEARD_WITHIN_MS) this.tick()
      // Else it takes the whole second, unless something goes out before: an app must bear with the latest that is allowed.
      else this.#heardOf ??= clock.setTimeout(() => this.tick(), TICK_HEARD_WITHIN_MS)
      return
    }
    void this.#server.request(this, frame)
  }

  #opening(frame: any): void {
    if (frame.type === "hello" && frame.protocol !== PROTOCOL) return this.close(CLOSE.versions)
    try {
      this.hello = registry["hello"].read!(frame, "$", newContext())
    } catch (e) {
      if (!(e instanceof ReadError)) throw e
      return this.close(CLOSE.broke) // PROTOCOL §3.1
    }
    this.#server.note({ how: "live", name: "hello", value: this.hello, device: this.device })
    this.#heard()
    this.seq = 1
    this.raw(this.#server.picture(this.device))
    this.#server.tellNotices(this)
    this.#tick = this.#server.clock.setTimeout(() => this.#sayTick(), TICK_AFTER_MS)
    this.#isReady()
  }
  #heard(): void {
    const { clock } = this.#server
    if (this.hello) {
      clock.clear(this.#silence)
      this.#silence = clock.setTimeout(() => this.close(CLOSE.silent), SILENT_AFTER_MS)
    }
  }
  #sayTick(): void {
    const { clock } = this.#server
    const quiet = clock.monotonic() - this.#lastSent
    if (quiet >= TICK_AFTER_MS) this.tick()
    // Muted, it said nothing, and looks again after a whole stretch.
    this.#tick = clock.setTimeout(() => this.#sayTick(), quiet >= TICK_AFTER_MS ? TICK_AFTER_MS : TICK_AFTER_MS - quiet)
  }
}
