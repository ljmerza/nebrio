/**
 * The fake app: what the server is tried against. It pairs by a link with a key of its own, connects with the pin, asks with
 * the contract's samples, says things twice, and drops the line in the middle. It watches the server meanwhile: what a real
 * app would stumble over stands in `complaints`.
 */
import { randomBytes } from "node:crypto"
import { request as httpsRequest } from "node:https"
import type { IncomingHttpHeaders } from "node:http"
import { connect as connectTls, type ConnectionOptions, type TLSSocket } from "node:tls"
import type { LookupFunction } from "node:net"
import { WebSocket } from "ws"
import { newContext, readMessage, registry, speechFrames, terminalFrames, writeMessage, type PairAnswer } from "../contract.ts"
import { Player } from "../fixtures/player.ts"
import { certificateFrom, fingerprintOf, newKeys, selfMade, type Certificate, type Keys } from "../network/certificates.ts"
import { realClock, type Clock, type Timer } from "../clock/fake-clock.ts"
import { ANSWER_WITHIN_MS, CLOSE, PROTOCOL, SERVER_FRAME_BYTES, TICK_AFTER_MS } from "../numbers.ts"

export interface Way { host: string; port: number; fingerprint: string; lookup?: LookupFunction; localAddress?: string }
export interface AppCredential { deviceId: string; certificate: Certificate }
export interface HttpAnswer { body: Buffer; json: any; /** The line broke before the body was whole. */ broken: boolean; status: number; headers: IncomingHttpHeaders }

/** Why nothing was sent: the place isn't the paired server. */
export class NotTheServer extends Error {
  readonly why: "other_certificate" | "out_of_its_time"
  constructor(why: "other_certificate" | "out_of_its_time") {
    super(why)
    this.why = why
  }
}
/** The server refused, over HTTP or before an upgrade. */
export class Refused extends Error {
  readonly status: number
  readonly refusal: any
  constructor(status: number, refusal: any) {
    super(`${status} ${refusal?.cause ?? "without a cause"}`)
    this.status = status
    this.refusal = refusal
  }
}

export interface PairingLink { proof: string; code: string; at: { host: string; port: number }[]; name: string; speaks: number }

export function readLink(link: string): PairingLink {
  const parts = new URLSearchParams(link.slice(link.indexOf("#") + 1).replaceAll("+", "%2B"))
  const place = (a: string) => {
    const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(a)
    if (!m) throw new Error("an address that isn't one")
    return { host: m[1] ?? m[2], port: Number(m[3]) }
  }
  const proof = parts.get("proof") ?? ""
  const code = parts.get("code") ?? ""
  const at = [...(parts.get("at") ?? "").split(","), parts.get("paired") ?? ""].filter(Boolean).map(place)
  if (!/^[0-9a-f]{64}$/.test(proof) || !code || !at.length) throw new Error("not a pairing link")
  return { proof, code, at, name: parts.get("name") ?? "", speaks: Number(parts.get("speaks")) }
}

/** TLS to the pinned server and nobody else; every time the whole handshake. Nothing is sent to a stranger. */
export function secureLine(way: Way, mine?: Certificate): Promise<TLSSocket> {
  return new Promise((done, fail) => {
    const wishes: ConnectionOptions = { host: way.host, port: way.port, rejectUnauthorized: false, minVersion: "TLSv1.2", ...(way.lookup ? { lookup: way.lookup } : {}), ...(mine ? { cert: mine.pem, key: mine.keyPem } : {}), ...(way.localAddress ? { localAddress: way.localAddress } : {}) } as ConnectionOptions
    const s = connectTls(wishes)
    s.once("error", fail)
    s.once("secureConnect", () => {
      const shown = s.getPeerCertificate()
      const stop = (why: NotTheServer["why"]) => {
        s.destroy()
        fail(new NotTheServer(why))
      }
      if (fingerprintOf(shown.raw) !== way.fingerprint) return stop("other_certificate")
      if (Date.parse(shown.valid_from) > Date.now() || Date.parse(shown.valid_to) < Date.now()) return stop("out_of_its_time")
      s.off("error", fail)
      done(s)
    })
  })
}

export interface HttpWishes { headers?: Record<string, string>; body?: string | Buffer; /** The certificate the line is opened with instead of its own; none at all with `null`. */ by?: Certificate | null; /** The line is cut after so many bytes of the body went out. */ cutAfter?: number }

export class FakeApp {
  readonly way: Way
  readonly player: Player
  readonly clock: Clock
  credential: AppCredential | undefined
  /** Its key, the one thing that proves it is this app: made before it pairs, the same ever after. */
  readonly keys: Keys
  appMark = "app-" + randomBytes(8).toString("hex")

  constructor(way: Way, credential?: AppCredential, options: { player?: Player; clock?: Clock } = {}) {
    this.way = way
    this.credential = credential
    this.keys = credential?.certificate.keys ?? newKeys()
    this.player = options.player ?? new Player()
    this.clock = options.clock ?? realClock
  }

  /** The whole of the pairing (PROTOCOL §2.2) with a link: hello at every address at once, then the code. */
  static async pair(link: string, options: { player?: Player; clock?: Clock; appMark?: string } = {}): Promise<FakeApp> {
    const l = readLink(link)
    if (l.speaks !== PROTOCOL) throw new Error("versions don't fit")
    const apps = l.at.map((a) => new FakeApp({ ...a, fingerprint: l.proof }, undefined, options))
    const app = await Promise.any(apps.map(async (a) => {
      const hello = await a.hello()
      if (!hello.pairing) throw new Error("no code on display")
      return a
    }))
    if (options.appMark) app.appMark = options.appMark
    await app.sendCode(l.code)
    return app
  }

  async hello(): Promise<any> {
    const r = await this.http("GET", "/v1/hello", { by: null })
    if (r.status !== 200) throw new Refused(r.status, r.json)
    return readMessage("http.hello.answer", r.body.toString("utf8"))
  }
  async sendCode(code: string): Promise<PairAnswer> {
    const sample = this.player.value("http.pair.request")
    const body = writeMessage("http.pair.request", { ...sample, code, device: { ...sample.device, appMark: this.appMark } })
    const r = await this.http("POST", "/v1/join", { headers: { "content-type": "application/json" }, body })
    if (r.status !== 200) throw new Refused(r.status, r.json)
    const answer = readMessage("http.pair.answer", r.body.toString("utf8")) as PairAnswer
    this.#take(answer.deviceId, answer)
    return answer
  }
  async renewCertificate(): Promise<{ notAfter: number; renewFrom: number }> {
    const r = await this.http("POST", "/v1/certificate")
    if (r.status !== 200) throw new Refused(r.status, r.json)
    const answer = readMessage("http.certificate.answer", r.body.toString("utf8")) as { certificate: string; notAfter: number; renewFrom: number }
    this.#take(this.credential!.deviceId, answer)
    return answer
  }
  #take(deviceId: string, answer: { certificate: string }): void {
    const pem = `-----BEGIN CERTIFICATE-----\n${answer.certificate.match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`
    this.credential = { deviceId, certificate: certificateFrom(pem, this.keys.privateKey.export({ type: "pkcs8", format: "pem" }) as string) }
  }

  /** One HTTP request on a line of its own. An answer that breaks off is given as far as it came. */
  async http(method: string, path: string, w: HttpWishes = {}): Promise<HttpAnswer> {
    const socket = await secureLine(this.way, w.by === null ? undefined : (w.by ?? this.credential?.certificate ?? selfMade(this.keys)))
    return new Promise((done, fail) => {
      const headers: Record<string, string | number> = { ...w.headers }
      const body = Buffer.from(w.body ?? "")
      if (w.body !== undefined) headers["content-length"] ??= body.length
      const q = httpsRequest({ method, path, headers, createConnection: () => socket, host: this.way.host, port: this.way.port, setHost: true }, (r) => {
        const parts: Buffer[] = []
        let over = false
        const end = (broken: boolean) => {
          if (over) return
          over = true
          const all = Buffer.concat(parts)
          let json: any
          try {
            json = JSON.parse(all.toString("utf8"))
          } catch {
            json = undefined
          }
          socket.destroy()
          done({ status: r.statusCode ?? 0, headers: r.headers, body: all, json, broken })
        }
        r.on("data", (d) => parts.push(d))
        r.on("end", () => end(!r.complete))
        r.on("error", () => end(true))
      })
      q.on("error", fail)
      if (w.cutAfter === undefined) q.end(body)
      else q.write(body.subarray(0, w.cutAfter), () => setImmediate(() => socket.destroy()))
    })
  }

  async #upgrade(path: string): Promise<WebSocket> {
    const socket = await secureLine(this.way, this.credential?.certificate)
    return new Promise((done, fail) => {
      const ws = new WebSocket(`wss://${this.way.host.includes(":") ? `[${this.way.host}]` : this.way.host}:${this.way.port}${path}`, {
        createConnection: () => socket,
        maxPayload: SERVER_FRAME_BYTES,
        followRedirects: false,
      } as object)
      ws.once("open", () => done(ws))
      ws.once("error", fail)
      ws.once("unexpected-response", (_q, r) => {
        const parts: Buffer[] = []
        r.on("data", (d: Buffer) => parts.push(d))
        r.on("close", () => {
          let refusal: any
          try {
            refusal = readMessage("http.refusal", Buffer.concat(parts).toString("utf8"))
          } catch {
            refusal = undefined
          }
          socket.destroy()
          fail(new Refused(r.statusCode ?? 0, refusal))
        })
      })
    })
  }

  /** Opens `/v1/live`; without `hello: false` it says hello and waits for the snapshot. */
  async connect(o: { hello?: false | Record<string, unknown> } = {}): Promise<AppLive> {
    const live = new AppLive(this, await this.#upgrade("/v1/live"))
    if (o.hello === false) return live
    live.send(o.hello ?? this.player.value("hello"))
    await Promise.race([live.snapshotCame, live.closed])
    return live
  }
  /** A session's terminal, with so many of the lines before its screen; or that of a sign-in going on. */
  async terminal(which: { session: string; earlier?: number } | { signin: string }): Promise<AppChannel> {
    const said = new URLSearchParams(Object.entries(which).map(([k, v]): [string, string] => [k, String(v)]))
    return new AppChannel(await this.#upgrade(`/v1/terminal?${said}`), "terminal")
  }
  async speech(pass: string): Promise<AppChannel> {
    return new AppChannel(await this.#upgrade(`/v1/take?pass=${encodeURIComponent(pass)}`), "speech")
  }
}

export type Outcome = { answer: any; ok?: any; refused?: any } | { unknown: "dropped" | "late" }

/** Frames of a kind, one after another, for a test to wait for. */
class Frames<T> {
  readonly all: T[] = []
  #given = 0
  #waiting: ((t: T) => void)[] = []
  add(t: T): void {
    this.all.push(t)
    if (this.#waiting.length) {
      this.#given++
      this.#waiting.shift()!(t)
    }
  }
  next(): Promise<T> {
    if (this.#given < this.all.length) return Promise.resolve(this.all[this.#given++])
    return new Promise((done) => this.#waiting.push(done))
  }
}

export class AppLive {
  readonly app: FakeApp
  /** The last snapshot; what came after it stands in `events`. */
  snapshot: any
  readonly events: any[] = []
  readonly ticks: any[] = []
  /** What a real app would stumble over: a gap, a frame it can't read, an answer nobody asked for or that says less than the picture. */
  readonly complaints: string[] = []
  /** What was met and not known, by the reader's own notes. */
  readonly unknown: string[] = []
  seq = 0
  open = true
  readonly closed: Promise<{ code: number; reason: string }>
  readonly snapshotCame: Promise<void>
  readonly #socket: WebSocket
  readonly #events = new Frames<any>()
  readonly #asked = new Map<string, { name: string; done: (o: Outcome) => void; timer: Timer }>()
  readonly #sent = new Map<string, any>()
  #tick: Timer | undefined
  #count = 0

  constructor(app: FakeApp, socket: WebSocket) {
    this.app = app
    this.#socket = socket
    let came!: () => void
    this.snapshotCame = new Promise((done) => (came = done))
    socket.on("message", (data, binary) => {
      if (binary) return void this.complaints.push("a binary frame")
      this.#read((data as Buffer).toString("utf8"))
      if (this.snapshot) came()
    })
    socket.on("error", () => {})
    this.closed = new Promise((done) =>
      socket.on("close", (code, reason) => {
        this.open = false
        app.clock.clear(this.#tick)
        for (const a of this.#asked.values()) {
          app.clock.clear(a.timer)
          a.done({ unknown: "dropped" })
        }
        this.#asked.clear()
        done({ code, reason: reason.toString() })
      }),
    )
  }

  #read(text: string): void {
    let raw: any
    try {
      raw = JSON.parse(text)
    } catch {
      return void this.complaints.push("a frame that isn't JSON")
    }
    const ctx = newContext()
    const isAnswer = raw?.type === "answer"
    const entry = isAnswer ? registry[raw.to] : Object.hasOwn(registry, raw?.type) ? registry[raw.type] : undefined
    const counted = !isAnswer && raw?.type !== "tick"
    if (counted) {
      if (this.seq === 0 && raw?.type !== "snapshot") this.complaints.push("the first frame isn't the snapshot")
      if (raw?.type === "snapshot" ? raw.seq !== 1 : raw?.seq !== this.seq + 1) this.complaints.push(`seq ${raw?.seq} after ${this.seq}`)
      if (typeof raw?.seq === "number") this.seq = raw.seq
    }
    const reader = isAnswer ? entry?.answer : entry?.read
    if (!reader && isAnswer && raw.refused?.cause === "server_too_old") return this.#answered(raw)
    if (!reader) return void this.unknown.push(String(raw?.type))
    let value: any
    try {
      value = reader(raw, "$", ctx)
    } catch (e) {
      return void this.complaints.push(`${isAnswer ? `the answer to ${raw.to}` : raw.type}: ${(e as Error).message}`)
    }
    this.unknown.push(...ctx.extras, ...ctx.unknownWords, ...ctx.unknownKinds)
    if (raw.type === "tick") this.ticks.push(value)
    else if (isAnswer) this.#answered(value)
    else if (raw.type === "snapshot") {
      this.snapshot = value
      this.#sayTickLater()
    } else {
      this.events.push(value)
      this.#events.add(value)
    }
  }
  #answered(value: any): void {
    const asked = this.#asked.get(value.requestId)
    if (!asked || asked.name !== value.to) return void this.complaints.push(`an answer to ${value.to} that nobody waits for`)
    if (value.seq !== this.seq) this.complaints.push(`the answer to ${value.to} says seq ${value.seq}, the last event had ${this.seq}`)
    this.#asked.delete(value.requestId)
    this.app.clock.clear(asked.timer)
    asked.done({ answer: value, ...("ok" in value ? { ok: value.ok } : {}), ...(value.refused ? { refused: value.refused } : {}) })
  }
  #sayTickLater(): void {
    this.app.clock.clear(this.#tick)
    this.#tick = this.app.clock.setTimeout(() => this.tick(), TICK_AFTER_MS)
  }

  /** The next event that wasn't handed out yet. */
  nextEvent(): Promise<any> {
    return this.#events.next()
  }

  /** Any frame as it stands, checked by nobody. */
  send(frame: unknown): void {
    this.sendText(JSON.stringify(frame))
  }
  sendText(text: string | Buffer): void {
    this.#socket.send(text)
    if (this.snapshot) this.#sayTickLater()
  }
  tick(): void {
    this.send({ type: "tick", at: this.app.clock.now() })
  }

  /**
   * Asks: with a sample by its file name, or a value. A requestId of its own is put in unless `asItIs`. The outcome is the answer, or
   * that it isn't known (the line broke, or it took too long).
   */
  ask(what: string | Record<string, any>, o: { asItIs?: boolean; change?: Record<string, unknown>; within?: number } = {}): Promise<Outcome> & { requestId: string } {
    const frame = { ...(typeof what === "string" ? this.app.player.value(what) : what), ...o.change }
    if (!o.asItIs) frame.requestId = `r-${this.app.appMark.slice(-6)}-${randomBytes(3).toString("hex")}-${++this.#count}`
    return this.#ask(frame, o.within)
  }
  /** The very same frame again, on this connection or (with the outcome's `requestId`) on a later one. */
  again(requestId: string, from: AppLive = this): Promise<Outcome> & { requestId: string } {
    const frame = from.#sent.get(requestId)
    if (!frame) throw new Error("never asked")
    return this.#ask(frame)
  }
  #ask(frame: any, within = ANSWER_WITHIN_MS): Promise<Outcome> & { requestId: string } {
    if (!this.#sent.has(frame.requestId)) this.#sent.set(frame.requestId, frame)
    const p = new Promise<Outcome>((done) => {
      const timer = this.app.clock.setTimeout(() => {
        this.#asked.delete(frame.requestId)
        done({ unknown: "late" })
      }, within)
      this.#asked.set(frame.requestId, { name: frame.type, done, timer })
      this.send(frame)
    })
    return Object.assign(p, { requestId: frame.requestId as string })
  }

  close(): Promise<{ code: number; reason: string }> {
    this.#socket.close(CLOSE.normal)
    return this.closed
  }
  /** The line is gone, in the middle of whatever was going on. */
  drop(): void {
    this.#socket.terminate()
  }
  /** Nothing is read any more; what the server sends piles up there. */
  stopReading(): void {
    this.#socket.pause()
  }
}

/** A terminal's or a take's channel, from the app's side. */
export class AppChannel {
  readonly complaints: string[] = []
  readonly closed: Promise<{ code: number; reason: string }>
  readonly #socket: WebSocket
  readonly #frames = new Frames<any>()
  constructor(socket: WebSocket, kind: "speech" | "terminal") {
    const readers = kind === "terminal" ? terminalFrames : speechFrames
    this.#socket = socket
    socket.on("error", () => {})
    this.closed = new Promise((done) => socket.on("close", (code, reason) => done({ code, reason: reason.toString() })))
    socket.on("message", (data, binary) => {
      try {
        if (binary) throw new Error("a binary frame")
        const raw = JSON.parse((data as Buffer).toString("utf8"))
        if (!Object.hasOwn(readers, raw.type)) throw new Error("a frame of another channel")
        this.#frames.add(readers[raw.type](raw, "$", newContext()))
      } catch (e) {
        this.complaints.push((e as Error).message)
      }
    })
  }
  get frames(): any[] {
    return this.#frames.all
  }
  next(): Promise<any> {
    return this.#frames.next()
  }
  send(frame: unknown): void {
    this.#socket.send(JSON.stringify(frame))
  }
  sound(bytes: Buffer): void {
    this.#socket.send(bytes, { binary: true })
  }
  close(): void {
    this.#socket.close(CLOSE.normal)
  }
  drop(): void {
    this.#socket.terminate()
  }
}
