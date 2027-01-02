/**
 * One connection (PROTOCOL.md §3.1, §3.2): its hello, its numbers, its ticks, how it ends, and what is followed on it. What the frames are about,
 * and what is sent, is the core's.
 */
import { writeTick, WriteError, type Inbound } from "../../codec/src/index.ts"
import { checkNews, FOLLOWED_TYPES, numbered, type EventOut, type FollowedEvent, type Numbered } from "./events.ts"
import type { ChangesFollowImpl } from "./follows.ts"
import type { Channel } from "./handlers.ts"
import { BACKLOG_MAX_BYTES, BEAT_MS, CLOSE, HELLO_DEADLINE_MS, SILENCE_MS, TICK_ANSWER_MS } from "./limits.ts"
import { errorName, type Clock, type CloseWhy, type LiveEnd, type LiveSocket, type Report, type Timer } from "./ports.ts"

/** Whether a frame couldn't be written for its size alone (PROTOCOL.md §1.7). */
export const isTooLarge = (e: unknown): boolean => e instanceof WriteError && e.path === "$" && e.reason.startsWith("larger than ")

/** What an app may ask of the core on a connection that is live. */
export type Asked = Extract<Inbound, { kind: "refused" | "request" }>

/** What a connection needs of the core. */
export interface Host {
  readonly clock: Clock
  readonly timer: Timer
  readonly report: Report
  read(data: string | Uint8Array): Inbound
  /** Its app said hello: `begin` it with a snapshot, or close it. */
  greeted(connection: Connection): void
  asked(connection: Connection, what: Asked): void
  /** It is closed, by whomever. */
  ended(connection: Connection): void
  /** Runs what isn't the core's own; what it throws goes to the log. */
  safely(fn: () => void, where: string): void
}

/** What goes on under a key until it ends, and leaves by itself then. */
export class Ongoing<T extends { readonly open: boolean; end(): void; onEnd(fn: () => void): void }> {
  readonly #all = new Map<string, T>()

  get size(): number {
    return this.#all.size
  }
  get(key: string): T | undefined {
    return this.#all.get(key)
  }
  /** What went on under this key before ends. */
  put(key: string, it: T): void {
    this.end(key)
    if (!it.open) return
    this.#all.set(key, it)
    it.onEnd(() => void (this.#all.get(key) === it && this.#all.delete(key)))
  }
  end(key: string): boolean {
    const it = this.#all.get(key)
    it?.end()
    return it !== undefined
  }
  endAll(): void {
    for (const it of [...this.#all.values()]) it.end()
  }
}

export class ConnectionChannel implements Channel {
  readonly key: string
  readonly #connection: Connection
  readonly #safely: Host["safely"]
  /** What waits for the answer of the request that opened it; undefined once that has gone. */
  #held: Numbered[] | undefined
  /** Whom to tell of the end; undefined once it has ended. */
  #told: (() => void)[] | undefined = []

  constructor(connection: Connection, key: string, held: boolean, safely: Host["safely"]) {
    this.#connection = connection
    this.key = key
    this.#held = held ? [] : undefined
    this.#safely = safely
  }

  get connectionId(): string {
    return this.#connection.connectionId
  }
  get deviceId(): string {
    return this.#connection.deviceId
  }
  get open(): boolean {
    return this.#told !== undefined
  }

  send(event: FollowedEvent): void {
    const e = event as unknown as EventOut
    checkNews(e, FOLLOWED_TYPES)
    try {
      this.sendWriter(numbered(e))
    } catch (err) {
      // The app would miss it without knowing: it comes again and asks anew.
      if (this.open && isTooLarge(err)) this.#connection.close(CLOSE.broke, "too_large")
      throw err
    }
  }

  /** Sends an event already checked and written (a changes follow's), in its place. */
  sendWriter(write: Numbered): void {
    if (!this.open) return
    if (this.#held) this.#held.push(write)
    else this.#connection.sendEvent(write)
  }

  /** The request that opened it was answered. With an `ok`, what waited goes now, in order; refused, it ends unused. */
  answered(given: boolean): void {
    const held = this.#held ?? []
    this.#held = undefined
    if (!given) return this.end()
    for (const write of held) this.sendWriter(write)
  }

  end(): void {
    const told = this.#told
    this.#told = this.#held = undefined
    for (const fn of told ?? []) this.#safely(fn, "channel_end")
  }

  onEnd(fn: () => void): void {
    if (this.#told) this.#told.push(fn)
    else this.#safely(fn, "channel_end")
  }
}

export class Connection implements LiveEnd {
  readonly connectionId: string
  readonly deviceId: string
  /** What is followed on it: conversations by the key their piece gave, targets' changes by the target's. */
  readonly channels = new Ongoing<ConnectionChannel>()
  readonly changes = new Ongoing<ChangesFollowImpl>()
  /** Its device was removed while it was open: until the way in closes it, nothing more is done for it. */
  cutOff = false

  readonly #socket: LiveSocket
  readonly #host: Host
  #state: "closed" | "hello" | "live" = "hello"
  /** The number of the last event sent. */
  #seq = 0
  #heardAt: number
  #sentAt: number
  /** The app sent a `tick` and has heard nothing since. */
  #asked = false
  #cancel: () => void = () => {}

  constructor(socket: LiveSocket, host: Host) {
    this.#socket = socket
    this.#host = host
    this.connectionId = socket.connectionId
    this.deviceId = socket.deviceId
    this.#heardAt = this.#sentAt = host.clock.now()
    this.#cancel = host.timer.after(HELLO_DEADLINE_MS, () => this.close(CLOSE.silent, "no_hello"))
  }

  get live(): boolean {
    return this.#state === "live"
  }
  get seq(): number {
    return this.#seq
  }

  // ---- what comes ----------------------------------------------------------------------------------------------------

  frame(data: string | Uint8Array): void {
    if (this.#state === "closed") return
    try {
      this.#heardAt = this.#host.clock.now()
      const inbound = this.#host.read(data)
      if (inbound.kind === "dropped" && inbound.why === "too_large") this.close(CLOSE.moreThanAFrame, "too_large")
      else if (this.#state === "hello") this.#first(inbound)
      else this.#next(inbound)
    } catch (e) {
      this.#host.report({ kind: "core_broke", where: "frame", errorName: errorName(e) })
      this.close(CLOSE.broke, "broke")
    }
  }

  /** The first frame: `hello`, or nothing comes of this connection. */
  #first(inbound: Inbound): void {
    if (inbound.kind === "hello") return this.#host.greeted(this)
    if (inbound.kind === "version_mismatch") return this.close(CLOSE.versions, "versions")
    this.#host.report({ kind: "frame_dropped", why: inbound.kind === "dropped" ? inbound.why : `${inbound.kind}_before_hello`, beforeHello: true })
    this.close(CLOSE.broke, "not_hello")
  }

  #next(inbound: Inbound): void {
    switch (inbound.kind) {
      case "request":
      case "refused":
        return this.#host.asked(this, inbound)
      case "tick":
        // Whether the connection still lives (the app was asleep, or has just come to the front). It hears something within `TICK_ANSWER_MS`: what
        // goes to it anyway, else a tick. So an app that ticks at every turn costs no more than one short frame a second.
        this.#asked = true
        return this.#look()
      default:
        return this.#host.report({ kind: "frame_dropped", why: inbound.kind === "dropped" ? inbound.why : "hello_again", beforeHello: false })
    }
  }

  closed(code: number): void {
    this.#end(code, "by_way_in")
  }

  // ---- what goes -----------------------------------------------------------------------------------------------------

  /** The snapshot, its first event: from here on it is live. */
  begin(snapshot: string): void {
    this.#state = "live"
    this.#seq = 1
    this.sendText(snapshot)
    this.#look()
  }

  /** Sends one event with the next `seq`. The number is taken only when the frame is handed over, so there is never a gap. */
  sendEvent(write: Numbered): void {
    if (!this.live) return
    let text: string
    try {
      text = write(this.#seq + 1)
    } catch (e) {
      this.#host.report({ kind: "core_broke", where: "event", errorName: errorName(e) })
      return this.close(CLOSE.broke, "broke")
    }
    this.#seq += 1
    this.sendText(text)
  }

  sendText(text: string): void {
    if (!this.live) return
    this.#socket.send(text)
    this.#sentAt = this.#host.clock.now()
    this.#asked = false
    if (this.#socket.unsentBytes() > BACKLOG_MAX_BYTES) this.close(CLOSE.tooFarBehind, "too_far_behind")
  }

  /** Looks how long nobody has said anything, does what is due, and looks again when the next thing is. */
  #look(): void {
    this.#cancel()
    if (!this.live) return
    const now = this.#host.clock.now()
    // The clock was set back: what was said is counted from now on, or nothing would be due until the old time comes round again.
    this.#heardAt = Math.min(this.#heardAt, now)
    this.#sentAt = Math.min(this.#sentAt, now)
    if (now >= this.#heardAt + SILENCE_MS) return this.close(CLOSE.silent, "silent")
    const speakAt = () => this.#sentAt + (this.#asked ? TICK_ANSWER_MS : BEAT_MS)
    if (now >= speakAt()) this.sendText(writeTick(now))
    if (!this.live) return
    this.#cancel = this.#host.timer.after(Math.min(speakAt(), this.#heardAt + SILENCE_MS) - now, () => this.#look())
  }

  // ---- what is followed, and the end ---------------------------------------------------------------------------------

  /** A channel of this connection, ended already if the connection is. `held`: what is sent on it waits until it is `answered`. */
  channel(key: string, held: boolean): ConnectionChannel {
    const channel = new ConnectionChannel(this, key, held, this.#host.safely)
    if (this.#state === "closed") channel.end()
    return channel
  }

  endFollows(): void {
    this.channels.endAll()
    this.changes.endAll()
  }

  close(code: number, why: CloseWhy): void {
    if (this.#end(code, why)) this.#socket.close(code)
  }

  /** False if it had ended already. */
  #end(code: number, why: CloseWhy): boolean {
    if (this.#state === "closed") return false
    this.#state = "closed"
    this.#cancel()
    this.#host.report({ kind: "connection_closed", code, why, seq: this.#seq })
    this.#host.ended(this)
    this.endFollows()
    return true
  }
}
