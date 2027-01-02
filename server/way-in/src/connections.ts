/**
 * Every WebSocket the way in let in (live, terminals, speech), by device and by the certificate it was made with, so that a removed device, a
 * replaced or lapsed certificate and the way in turning off close them at once, each with its code (PROTOCOL §3.6).
 */
import { randomBytes } from "node:crypto"
import type { WebSocket } from "ws"
import { CLOSE, closeWords } from "./close-codes.ts"
import { Listeners } from "./listeners.ts"
import type { LiveEnd, LiveSocket, Timer } from "./ports.ts"
import { GOODBYE_WITHIN_MS } from "./values.ts"

/** Whose a connection is and what it is for. */
export interface Admitted {
  deviceId: string
  /** The certificate it was made with, and when that ends. */
  fingerprint: string
  countsUntil: number
  kind: "live" | "other"
}

/** Runs what another part does with something: its trouble isn't ours. */
function quietly<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

/**
 * One of them, as its other end has it. It is `open`, then `closing` from the moment the server says goodbye, then `gone`. Only while it is open
 * does anything pass, in or out: a removed device is no longer heard, however long it goes on sending.
 */
class Connection implements LiveSocket {
  readonly connectionId = "c-" + randomBytes(9).toString("hex")
  readonly by: Admitted
  readonly #ws: WebSocket
  readonly #timer: Timer
  #state: "closing" | "gone" | "open" = "open"
  #end: LiveEnd | null = null
  /** The code it is being closed with from here. */
  #ourCode: number | undefined
  #cut = (): void => undefined

  constructor(ws: WebSocket, by: Admitted, timer: Timer) {
    this.#ws = ws
    this.by = by
    this.#timer = timer
  }

  get deviceId(): string {
    return this.by.deviceId
  }
  get open(): boolean {
    return this.#state === "open"
  }

  /** Passes on what comes; `gone` is called once, before its other end hears of it. */
  begin(open: (s: LiveSocket) => LiveEnd, gone: () => void): void {
    const ws = this.#ws
    ws.on("error", () => undefined) // the close that follows says it
    ws.on("close", (code: number) => {
      this.#state = "gone"
      this.#cut()
      gone()
      quietly(() => this.#end?.closed(this.#ourCode ?? code))
    })
    ws.on("message", (data: Buffer, isBinary: boolean) => {
      if (!this.open || !this.#end) return
      try {
        this.#end.frame(isBinary ? new Uint8Array(data.buffer, data.byteOffset, data.length) : data.toString("utf8"))
      } catch {
        this.close(CLOSE.broke)
      }
    })
    try {
      this.#end = open(this)
    } catch {
      this.close(CLOSE.broke)
    }
  }

  send(text: string): void {
    if (this.open && this.#ws.readyState === this.#ws.OPEN) quietly(() => this.#ws.send(text))
  }

  unsentBytes(): number {
    return this.#state === "gone" ? 0 : this.#ws.bufferedAmount
  }

  close(code: number): void {
    if (!this.open) return
    this.#state = "closing"
    this.#ourCode = code
    this.#cut = this.#timer.after(GOODBYE_WITHIN_MS, () => this.#ws.terminate())
    try {
      this.#ws.close(code, closeWords(code))
    } catch {
      this.#ws.terminate() // no code a socket can be closed with
    }
  }

  /** Closes it from here: its other end is asked for a last frame first. */
  endBy(code: number): void {
    if (!this.open) return
    const last = quietly(() => this.#end?.lastFrame?.(code))
    if (typeof last === "string") this.send(last)
    this.close(code)
  }
}

export class Connections {
  readonly #timer: Timer
  readonly #all = new Map<string, Connection>()
  readonly #listeners = new Listeners<{ deviceId: string; connected: number }>()

  constructor(timer: Timer) {
    this.#timer = timer
  }

  /** Takes an upgraded socket and asks `open` for its other end; that one throwing closes it as broken. */
  add(ws: WebSocket, by: Admitted, open: (s: LiveSocket) => LiveEnd): void {
    const one = new Connection(ws, by, this.#timer)
    const told = (): void => {
      if (by.kind === "live") this.#listeners.tell({ deviceId: by.deviceId, connected: this.connected(by.deviceId) })
    }
    this.#all.set(one.connectionId, one)
    told()
    one.begin(open, () => {
      this.#all.delete(one.connectionId)
      told()
    })
  }

  #end(code: number, which: (by: Admitted) => boolean): void {
    for (const one of [...this.#all.values()]) if (which(one.by)) one.endBy(code)
  }

  closeDevice(deviceId: string, code: number): void {
    this.#end(code, (by) => by.deviceId === deviceId)
  }

  /** Closes a device's connections made with any certificate other than `keep` (a new one was issued). */
  closeOtherCertificates(deviceId: string, keep: string, code: number): void {
    this.#end(code, (by) => by.deviceId === deviceId && by.fingerprint !== keep)
  }

  /** Closes what was made with a certificate that has run out since: it counts as replaced (PROTOCOL §1.3). */
  closeLapsed(now: number): void {
    this.#end(CLOSE.certificateNeeded, (by) => now >= by.countsUntil)
  }

  closeAll(code: number): void {
    this.#end(code, () => true)
  }

  /** How many live connections a device has. */
  connected(deviceId: string): number {
    return [...this.#all.values()].filter(({ by }) => by.kind === "live" && by.deviceId === deviceId).length
  }

  /** Told whenever a live connection came or went, with how many its device has now. */
  onChange(fn: (c: { deviceId: string; connected: number }) => void): () => void {
    return this.#listeners.add(fn)
  }

  /** Whose an open connection is and the certificate it was made with; null once it is gone or being closed. */
  openOn(connectionId: string): { deviceId: string; fingerprint: string } | null {
    const one = this.#all.get(connectionId)
    return one?.open ? { deviceId: one.by.deviceId, fingerprint: one.by.fingerprint } : null
  }

  /** Connections there still are, of a kind or all. */
  count(kind?: Admitted["kind"]): number {
    return kind === undefined ? this.#all.size : [...this.#all.values()].filter(({ by }) => by.kind === kind).length
  }
}
