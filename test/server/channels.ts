/** The two channels that are opened with a pass: a terminal's and a take's. */
import type { WebSocket } from "ws"
import { newContext, ReadError, registry, SPEECH_MAX_CHUNK_BYTES, writeMessage } from "../contract.ts"
import { CLOSE } from "../numbers.ts"
import type { Device, FakeServer } from "./fake-server.ts"
import type { Closed } from "./live.ts"

abstract class Channel {
  readonly device: Device
  readonly closed: Promise<Closed>
  open = true
  /** Closed from here: what was still on its way isn't taken any more (PROTOCOL §3.6). */
  #over = false
  protected readonly server: FakeServer
  protected readonly socket: WebSocket
  constructor(server: FakeServer, socket: WebSocket, device: Device) {
    this.server = server
    this.socket = socket
    this.device = device
    this.closed = new Promise((done) =>
      socket.on("close", (code, reason) => {
        this.open = false
        done({ code, reason: reason.toString() })
      }),
    )
    socket.on("error", () => {})
    socket.on("message", (data, binary) => (this.#over ? undefined : binary ? this.bytes(data as Buffer) : this.#text((data as Buffer).toString("utf8"))))
  }
  /** A frame by its sample's name, or a value. */
  send(what: string | Record<string, any>): void {
    if (!this.open) return
    if (typeof what === "string") {
      const s = this.server.player.sample(what)
      this.socket.send(s.unknown ? JSON.stringify(this.fit(JSON.parse(s.text))) : writeMessage(s.name, this.fit(JSON.parse(s.text))))
    } else this.socket.send(writeMessage(what.type, what))
  }
  close(code: number): void {
    this.#over = true
    this.socket.close(code)
  }
  cut(): void {
    this.socket.terminate()
  }
  protected fit(value: any): any {
    return value
  }
  #text(text: string): void {
    let frame: any
    try {
      const raw = JSON.parse(text)
      if (!this.takes.includes(raw?.type)) throw new ReadError("$", "not a frame of this channel", "unknown_kind")
      frame = registry[raw.type].read!(raw, "$", newContext())
    } catch {
      return this.close(CLOSE.normal)
    }
    this.frame(frame)
    this.server.note({ how: this.how, name: frame.type, value: frame, device: this.device })
  }
  protected abstract readonly how: "speech" | "terminal"
  protected abstract readonly takes: string[]
  protected abstract frame(frame: any): void
  protected abstract bytes(data: Buffer): void
}

export class TerminalChannel extends Channel {
  protected get how() {
    return "terminal" as const
  }
  protected get takes() {
    return ["terminal.input", "terminal.resize"]
  }
  /** Everything typed so far, in one piece. */
  typed = ""
  /** The size the app last took. */
  size: { cols: number; rows: number } | undefined
  protected frame(f: any): void {
    if (f.type === "terminal.input") this.typed += f.data
    else this.size = { cols: f.cols, rows: f.rows }
  }
  protected bytes(): void {
    this.close(CLOSE.normal)
  }
  /** Says why, then closes: with the code of a removed device or a stopping server, else as an ordinary end. */
  end(why: "closed_unwatched" | "device_removed" | "server_stopping" | "session_ended"): void {
    this.send({ type: "terminal.ended", why })
    this.close(why === "device_removed" ? CLOSE.removed : why === "server_stopping" ? CLOSE.restarting : CLOSE.normal)
  }
}

export class SpeechChannel extends Channel {
  protected get how() {
    return "speech" as const
  }
  protected get takes() {
    return ["speech.start", "speech.stop"]
  }
  takeId: string | undefined
  /** How long each message of sound was, in bytes. The sound itself isn't kept. */
  readonly sound: number[] = []
  /** Frames go out for this take, whatever take their sample was of. */
  protected override fit(value: any): any {
    return { ...value, takeId: this.takeId ?? value.takeId }
  }
  protected frame(f: any): void {
    if (f.type === "speech.start") {
      if (this.takeId) return this.close(CLOSE.normal)
      this.takeId = f.takeId
      if (this.server.speech.ready) this.send("speech.ready")
      return
    }
    if (f.takeId !== this.takeId) return this.close(CLOSE.normal)
    if (f.keep && this.server.speech.end) this.send(this.server.speech.end)
    if (!f.keep || this.server.speech.end) this.close(CLOSE.normal)
  }
  protected bytes(data: Buffer): void {
    if (!this.takeId || data.length > SPEECH_MAX_CHUNK_BYTES || data.length % 2) return this.close(CLOSE.normal)
    this.sound.push(data.length)
    this.server.note({ how: "speech", name: "sound", value: data.length, device: this.device })
  }
}
