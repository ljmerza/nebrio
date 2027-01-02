/**
 * The listener (PROTOCOL.md §1.1, SAFETY.md CS-19 to CS-24). A connection is judged by where it comes from, and counted, before a byte of TLS is
 * spoken; only then it is handed to the HTTPS server. Whoever is silent or slow is cut at each step: the handshake, the head of a request, its
 * body, the taking of the answer. Who has a place is counted in `places.ts`. It can be opened, closed and moved to another port while it runs.
 */
import { constants } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https"
import { createServer as createNetServer, type Server as NetServer, type Socket } from "node:net"
import type { Door } from "./door.ts"
import { refuseUpgrade } from "./http.ts"
import { isAllowedSource, sourceKey } from "./net-ranges.ts"
import { Places } from "./places.ts"
import type { Clock, Timer } from "./ports.ts"
import { invalid, tooLarge } from "../../codec/src/index.ts"
import {
  ANSWER_STANDS_STILL_MS, BODY_STANDS_STILL_MS, MOVEMENT_LOOK_MS, REQUEST_HEAD_MAX_BYTES, REQUEST_HEAD_WITHIN_MS,
  TCP_ASKS_AFTER_MS, TLS_HANDSHAKE_WITHIN_MS,
} from "./values.ts"

export type ListenFailure = "no_permission" | "port_in_use" | "other"
export type Listening = { ok: true; port: number } | { ok: false; why: ListenFailure }

export interface ListenerOptions {
  /** The address to bind (`::` for every address, both families). */
  host: string
  key: string
  cert: string
  clock: Clock
  timer: Timer
  door: Door
  /** Lets a source in or not: by the ranges of PROTOCOL §1.1, or as a test wishes. */
  judgeSource?: (remote: string | undefined) => boolean
}

/** What is said to TLS, for the first certificate and for the one that follows it alike. */
const tls = (key: string, cert: string) => ({
  key,
  cert,
  minVersion: "TLSv1.2",
  // Nobody's session is taken up again: that would skip the look at the certificates' dates (PROTOCOL §1.1).
  secureOptions: constants.SSL_OP_NO_TICKET,
} as const)

/** One end of a connection as the other side of a TLS socket has it: the only thing a TCP socket and the TLS socket on it both know. */
const endOf = (s: Socket): string => `${s.remoteAddress} ${s.remotePort}`

export class Listener {
  readonly #o: ListenerOptions
  readonly #https: HttpsServer
  #net: NetServer | null = null
  #port: number | null = null
  /** Every connection by its other end. */
  readonly #sockets = new Map<string, Socket>()
  readonly #places = new Places<string>((end) => this.#asking.has(end))
  /** Those with a request under way. */
  readonly #asking = new Set<string>()
  /** Connections still in their handshake: how to take their deadline back. */
  readonly #shaking = new Map<string, () => void>()
  /** Of each TLS connection: the deadline of the next head, and how many requests are under way. */
  readonly #waiting = new WeakMap<Socket, () => void>()
  readonly #underWay = new WeakMap<Socket, number>()
  #refused = 0

  constructor(o: ListenerOptions) {
    this.#o = o
    const https = createHttpsServer({
      ...tls(o.key, o.cert),
      // Always asked for, never demanded here: who it is is judged once the request is there (§1.3).
      requestCert: true,
      rejectUnauthorized: false,
      ALPNProtocols: ["http/1.1"],
      maxHeaderSize: REQUEST_HEAD_MAX_BYTES,
    })
    this.#https = https
    // Node keeps its own times only for sockets it accepted itself; every one of ours is kept below, so its are off.
    https.headersTimeout = https.requestTimeout = https.keepAliveTimeout = 0
    https.on("secureConnection", (s: Socket) => {
      this.#shaken(s)
      this.#awaitHead(s)
    })
    const request = (req: IncomingMessage, res: ServerResponse): void => {
      this.#follow(req, res)
      o.door.request(req, res, this.#provedOn(req.socket))
    }
    https.on("request", request)
    https.on("checkExpectation", request)
    https.on("upgrade", (req, socket, head: Buffer) => {
      this.#gotHead(req.socket)
      o.door.upgrade(req, socket, head, this.#provedOn(req.socket))
    })
    https.on("clientError", (e: NodeJS.ErrnoException, socket) => {
      // A body that can't be read any further, or an answer half sent: nothing can be said there any more.
      if ((this.#underWay.get(socket as Socket) ?? 0) > 0 || !socket.writable || e.code === "ECONNRESET") return void socket.destroy()
      const refusal = e.code === "HPE_HEADER_OVERFLOW" ? tooLarge(REQUEST_HEAD_MAX_BYTES, "bytes") : invalid()
      this.#gotHead(socket as Socket)
      refuseUpgrade(socket, refusal)
    })
    https.on("tlsClientError", (_e, socket) => socket.destroy())
  }

  #shaken(s: Socket): void {
    this.#shaking.get(endOf(s))?.()
    this.#shaking.delete(endOf(s))
  }

  /** What the door calls once the request on this connection was judged a device's. */
  #provedOn(s: Socket): (deviceId: string) => void {
    const end = endOf(s)
    return (deviceId) => this.#places.prove(end, deviceId)
  }

  /** From here the next request's head must be whole in time. */
  #awaitHead(s: Socket): void {
    this.#gotHead(s)
    this.#waiting.set(s, this.#o.timer.after(REQUEST_HEAD_WITHIN_MS, () => s.destroy()))
    s.once("close", () => this.#gotHead(s))
  }

  #gotHead(s: Socket): void {
    this.#waiting.get(s)?.()
    this.#waiting.delete(s)
  }

  /** Watches a request until it is answered: its body, and then the taking of the answer, must not stand still. */
  #follow(req: IncomingMessage, res: ServerResponse): void {
    const { clock, timer } = this.#o
    const s = req.socket
    this.#gotHead(s)
    this.#underWay.set(s, (this.#underWay.get(s) ?? 0) + 1)
    const end = endOf(s)
    this.#asking.add(end)
    let moved = { bytes: s.bytesRead + s.bytesWritten, at: clock.now() }
    let cancel = (): void => undefined
    const look = (): void => {
      const bytes = s.bytesRead + s.bytesWritten
      // What has come and lies here unread is ours to take: then it isn't the other side that stands still.
      if (bytes !== moved.bytes || req.readableLength > 0) moved = { bytes, at: clock.now() }
      if (clock.now() - moved.at >= (req.complete ? ANSWER_STANDS_STILL_MS : BODY_STANDS_STILL_MS)) return void s.destroy()
      cancel = timer.after(MOVEMENT_LOOK_MS, look)
    }
    cancel = timer.after(MOVEMENT_LOOK_MS, look)
    res.once("close", () => {
      cancel()
      const left = this.#underWay.get(s)! - 1
      this.#underWay.set(s, left)
      if (left > 0) return
      this.#asking.delete(end)
      if (!s.destroyed) this.#awaitHead(s)
    })
  }

  /** The port listened on now, or null. */
  get port(): number | null {
    return this.#port
  }

  /** Connections open now, those of them still in their handshake, and those that since the start were turned away or gave up their place to another. */
  counts(): { open: number; shaking: number; refused: number } {
    return { open: this.#sockets.size, shaking: this.#shaking.size, refused: this.#refused }
  }

  #accept(s: Socket): void {
    s.on("error", () => s.destroy())
    const heldBack = (which: Socket): void => {
      this.#refused++
      which.resetAndDestroy()
    }
    if (!(this.#o.judgeSource ?? isAllowedSource)(s.remoteAddress)) return heldBack(s)
    const end = endOf(s)
    const gives = this.#places.enter(end, sourceKey(s.remoteAddress))
    if (gives !== null) heldBack(this.#sockets.get(gives)!)
    this.#sockets.set(end, s)
    s.setKeepAlive(true, TCP_ASKS_AFTER_MS)
    this.#shaking.set(end, this.#o.timer.after(TLS_HANDSHAKE_WITHIN_MS, () => s.destroy()))
    s.once("close", () => {
      this.#shaking.get(end)?.()
      this.#shaking.delete(end)
      // Its port may have been taken up again before this was heard: then the end is another's by now.
      if (this.#sockets.get(end) !== s) return
      this.#sockets.delete(end)
      this.#asking.delete(end)
      this.#places.leave(end)
    })
    this.#https.emit("connection", s)
  }

  #bind(port: number): Promise<{ ok: true; server: NetServer; port: number } | { ok: false; why: ListenFailure }> {
    return new Promise((resolve) => {
      const server = createNetServer((s) => this.#accept(s))
      server.once("error", (e: NodeJS.ErrnoException) => {
        resolve({ ok: false, why: e.code === "EADDRINUSE" ? "port_in_use" : e.code === "EACCES" ? "no_permission" : "other" })
      })
      server.listen({ host: this.#o.host, port, exclusive: true }, () => {
        server.on("error", () => undefined)
        const a = server.address()
        resolve({ ok: true, server, port: typeof a === "object" && a ? a.port : port })
      })
    })
  }

  /** Starts listening (port 0: one the system picks). */
  async listen(port: number): Promise<Listening> {
    if (this.#net) return { ok: true, port: this.#port! }
    return this.move(port)
  }

  /**
   * Listens on another port: the new one is opened first and only then the old one closed, so a port that can't be had leaves the way in where it
   * was. Connections already open stay.
   */
  async move(port: number): Promise<Listening> {
    const b = await this.#bind(port)
    if (!b.ok) return b
    this.#net?.close()
    this.#net = b.server
    this.#port = b.port
    return { ok: true, port: b.port }
  }

  /** Uses another key and certificate for connections from now on (the next one took over). */
  setIdentity(key: string, cert: string): void {
    this.#https.setSecureContext(tls(key, cert))
  }

  /** Lets nobody new in; whoever is connected stays. */
  stopAccepting(): void {
    this.#net?.close()
    this.#net = null
    this.#port = null
  }

  /** Lets nobody new in and cuts every connection at once. It can listen again. */
  close(): void {
    this.stopAccepting()
    for (const s of this.#sockets.values()) s.destroy()
  }
}
