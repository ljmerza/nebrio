/**
 * The fake server: speaks the whole of the contract's wire (HTTP, `/v1/live`, `/v1/terminal`, `/v1/take`) to an app under
 * test. It decides nothing about sessions or files: what it says comes from the contract's samples or from the test. What
 * it does itself is what an app can only be tried against if it is really there: pairing, certificates, passes, repeats,
 * confirmations, `seq`, ticks, close codes, broken-off transfers.
 */
import { createHash, randomBytes, X509Certificate } from "node:crypto"
import { createServer, type Server } from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { Duplex } from "node:stream"
import type { Socket } from "node:net"
import type { TLSSocket } from "node:tls"
import { WebSocketServer } from "ws"
import { newContext, ReadError, registry, writeMessage, type Refusal, type ServerNotice } from "../contract.ts"
import { Player, sameText } from "../fixtures/player.ts"
import { realClock, type Clock } from "../clock/fake-clock.ts"
import { fingerprintOf, keyOf, makeCertificate, newKeys, type Certificate, type Keys } from "../network/certificates.ts"
import * as N from "../numbers.ts"
import { LiveConnection } from "./live.ts"
import { SpeechChannel, TerminalChannel } from "./channels.ts"
import { joinPage } from "./page.ts"
import { DONE_AGAIN, inMemoryOnly, lineOf, LOOKS } from "./remembering.ts"

export interface Device {
  id: string
  appMark: string
  name: string
  model: string
  platform: string
  /** The SHA-256 of its public key, by which it is known. */
  key: string
  /** The certificate that counts; none once a test has spoiled it. */
  certificate?: { fingerprint: string; until: number }
  certificatesAsked: number[]
  logsSent: number[]
}
export interface Credential { deviceId: string; certificate: Certificate }

/** Something an app sent. */
export interface Received {
  how: "http" | "live" | "speech" | "terminal"
  /** A frame's type, or method and path. */
  name: string
  value: any
  device?: Device
  requestId?: string
  headers?: IncomingMessage["headers"]
}

/** An answer to a request: a sample of that request's answers, or `ok`/`refused` itself. */
export type Reply = string | { ok: unknown } | { refused: Refusal }
export type Replier = Reply | ((request: any, connection: LiveConnection) => Reply | Promise<Reply>)

export interface Hold {
  /** The request came and is being held. */
  arrived: Promise<Received>
  release(): void
}
/** What goes wrong, once, with the next HTTP request to a path. */
export interface HttpFault {
  /** Answered with this: a sample of `http.refusal`, or a refusal. */
  refuse?: string | Refusal
  status?: number
  /** The body breaks off after so many bytes, and the line with it; 0 before a word was said. */
  cutAfter?: number
  /** Nothing is answered until this is done. */
  until?: Promise<unknown>
  /** What is answered instead, whatever it is. */
  raw?: { status: number; headers: Record<string, string>; body: string }
}

/** An answer kept for a repeat of its request. */
interface Remembered { device: string; name: string; digest: string; body: Record<string, any>; unknown: boolean; at: number }

export interface FakeServerOptions {
  player?: Player
  clock?: Clock
  host?: string
  port?: number
  certificate?: Certificate
}

const wordOf = () => randomBytes(32).toString("base64url")
const id = (kind: string) => `${kind}-${randomBytes(6).toString("hex")}`
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const newCode = () => [...randomBytes(25)].map((b) => BASE32[b % 32]).join("")
const plainCode = (code: string) => code.replaceAll(/[-\s]/g, "").toUpperCase()
const JSON_TYPE = "application/json"
const NO_CREDENTIAL: Record<string, string> = { "/v1/hello": "GET", "/v1/join": "POST", "/v1/certificate": "POST", "/v1/app.apk": "GET", "/join": "GET" }

export class FakeServer {
  readonly player: Player
  readonly clock: Clock
  readonly certificate: Certificate
  readonly host: string
  port = 0
  /** Everything that came, in order. */
  readonly received: Received[] = []
  readonly devices: Device[] = []
  /** What a new live connection is shown: a sample's name or a value. */
  snapshot: string | Record<string, any> = "snapshot"
  /** What `GET /v1/hello` says; `pairing` and nothing else is put in by the server. */
  hello: string | Record<string, any> = "http.hello.answer"
  /** The first screen of every terminal. */
  screen: string | Record<string, any> = "terminal.screen"
  /** Whether a take is told that the server listens, and how it ends (`undefined`: it never does, by itself). */
  speech: { ready: boolean; end: string | undefined } = { ready: true, end: "speech.done" }
  /** The app file on offer; `undefined`: none. */
  app: Buffer | undefined
  /** Files that can be downloaded, by path. */
  readonly files = new Map<string, Buffer>()
  /** What a private view shows. */
  view: { bytes: Buffer; type: string } = { bytes: Buffer.from("a picture"), type: "image/png" }
  readonly uploads = new Map<string, { name: string; bytes: Buffer; whole: boolean }>()
  readonly live: LiveConnection[] = []
  readonly terminals: TerminalChannel[] = []
  readonly takes: SpeechChannel[] = []
  bootId = "boot-1"

  #https!: Server
  readonly #ws = new WebSocketServer({ noServer: true, maxPayload: N.APP_FRAME_BYTES })
  readonly #sockets = new Set<Socket>()
  /** Which of them haven't proved to be a device's, by the port at the other end, the one here longest first. */
  readonly #unproved = new Map<string, Socket>()
  #code: { code: string; until: number } | undefined
  readonly #spent = new Map<string, number>()
  /** Whose key used a code, until when the code would have lasted. */
  readonly #usedBy = new Map<string, { key: string; until: number }>()
  /** Wrong codes of each source since the code on display was shown. */
  readonly #wrong = new Map<string, number>()
  readonly #passes = new Map<string, { kind: "speech" | "view"; device: string; until: number }>()
  readonly #remembered = new Map<string, Remembered>()
  /** The last request in each line (`lineOf`), done when it is. */
  readonly #lines = new Map<string, Promise<void>>()
  readonly #notices: ServerNotice[] = []
  /** How many of them each device has heard. */
  readonly #told = new Map<string, number>()
  readonly #yes = new Map<string, { device: string; digest: string; until: number }>()
  readonly #once = new Map<string, Replier[]>()
  readonly #always = new Map<string, Replier>()
  readonly #holds = new Map<string, { arrived: (r: Received) => void; released: Promise<void> }[]>()
  readonly #cuts = new Map<string, "after" | "before">()
  readonly #faults: { path: string; fault: HttpFault }[] = []
  readonly #uploading = new Set<string>()
  readonly #waiting: { match: (r: Received) => boolean; done: (r: Received) => void }[] = []
  readonly #taken = new Set<Received>()

  private constructor(o: FakeServerOptions) {
    this.player = o.player ?? new Player()
    this.clock = o.clock ?? realClock
    this.host = o.host ?? "127.0.0.1"
    this.port = o.port ?? 0
    // Its dates hold by the computer's clock as well as by the test's: whoever connects looks at them with its own.
    const now = this.clock.now()
    this.certificate = o.certificate ?? makeCertificate({ name: "Nebrio", from: Math.min(now, Date.now()) - N.DAY_MS, until: Math.max(now, Date.now()) + N.SERVER_CERTIFICATE_YEARS * 365 * N.DAY_MS, use: "server" })
  }

  static async start(options: FakeServerOptions = {}): Promise<FakeServer> {
    const s = new FakeServer(options)
    await s.listen()
    return s
  }

  // --- its life ------------------------------------------------------------------------------------------------------

  get address(): string {
    return `${this.host.includes(":") ? `[${this.host}]` : this.host}:${this.port}`
  }
  get fingerprint(): string {
    return this.certificate.fingerprint
  }

  /** Listens (again), at the port it had. */
  async listen(): Promise<void> {
    // No session tickets: each connection makes the whole handshake (PROTOCOL §1.1).
    const server = createServer({ cert: this.certificate.pem, key: this.certificate.keyPem, minVersion: "TLSv1.2", requestCert: true, rejectUnauthorized: false, secureOptions: 0x4000 }, (q, r) => void this.#http(q, r).catch((e) => this.#broke(r, e)))
    server.on("upgrade", (q, s, head) => this.#upgrade(q, s, head))
    server.on("connection", (s: Socket) => {
      this.#sockets.add(s)
      s.on("error", () => {})
      this.#makeRoom(s.remoteAddress)
      const end = endOf(s)
      this.#unproved.set(end, s)
      s.on("close", () => {
        this.#sockets.delete(s)
        if (this.#unproved.get(end) === s) this.#unproved.delete(end)
      })
    })
    server.on("tlsClientError", () => {})
    await new Promise<void>((done, fail) => server.once("error", fail).listen(this.port, this.host, done))
    this.port = (server.address() as AddressInfo).port
    this.#https = server
  }

  /** Whoever comes gets a place; with none left it is the longest here of the unproved who goes: of its own source, or of any (PROTOCOL §3.1). */
  #makeRoom(source: string | undefined): void {
    const all = [...this.#unproved.values()].filter((s) => !s.destroyed)
    const same = all.filter((s) => s.remoteAddress === source)
    if (same.length >= N.UNPROVED_PER_SOURCE) same[0]!.destroy()
    else if (all.length >= N.UNPROVED_ALL) all[0]!.destroy()
  }

  /** Nothing listens any more, and every line is cut. */
  async stop(): Promise<void> {
    const gone = new Promise<void>((done) => this.#https.close(() => done()))
    for (const c of [...this.live, ...this.terminals, ...this.takes]) c.cut()
    for (const s of this.#sockets) s.destroy()
    await gone
  }

  /**
   * Says that it restarts, is gone, and is there again: another `bootId`, the same devices, and of the remembered answers those a
   * real server has on disk (PROTOCOL §4.2). What it found in its files it tells each device anew.
   */
  async restart(): Promise<void> {
    await this.closeAll(N.CLOSE.restarting)
    await this.stop()
    for (const [key, r] of this.#remembered) if (inMemoryOnly(r.name, r.body.refused)) this.#remembered.delete(key)
    this.#told.clear()
    this.bootId = `boot-${Number(this.bootId.split("-")[1]) + 1}`
    await this.listen()
  }

  /** The person turns off the way in for apps. */
  async turnOffWayIn(): Promise<void> {
    await this.closeAll(N.CLOSE.wayInOff)
    await this.stop()
  }

  async closeAll(code: number, device?: string): Promise<void> {
    const mine = <T extends { device: Device; open: boolean }>(list: T[]) => list.filter((c) => c.open && (!device || c.device.id === device))
    const closing = mine(this.live).map((c) => (c.close(code), c.closed))
    for (const t of mine(this.terminals)) {
      if (code === N.CLOSE.removed) t.end("device_removed")
      else if (code === N.CLOSE.restarting) t.end("server_stopping")
      else t.close(code)
      closing.push(t.closed)
    }
    for (const t of mine(this.takes)) closing.push((t.close(code), t.closed))
    await Promise.all(closing)
  }

  // --- pairing -------------------------------------------------------------------------------------------------------

  /** Puts a code on display (an earlier one is spent) and gives the link. */
  showCode(): { code: string; link: string } {
    this.hideCode()
    const code = newCode()
    this.#code = { code, until: this.clock.now() + N.CODE_LIFE_MS }
    return { code, link: this.linkFor(code) }
  }
  hideCode(): void {
    if (this.#code) this.#spent.set(this.#code.code, this.clock.now())
    this.#code = undefined
    this.#wrong.clear() // the count belongs to the code that was on display
  }
  linkFor(code: string, o: { at?: string[]; paired?: string; name?: string; proof?: string; scheme?: "https" | "nebrio" } = {}): string {
    const name = o.name ?? this.#value(this.hello).name
    const at = o.at ?? [this.address]
    const fragment = `speaks=${N.PROTOCOL}&proof=${o.proof ?? this.fingerprint}&code=${code}&at=${at.join(",")}${o.paired ? `&paired=${o.paired}` : ""}&name=${encodeURIComponent(name)}`
    return o.scheme === "nebrio" ? `nebrio://join#${fragment}` : `https://${at[0]}/join#${fragment}`
  }
  get pairing(): boolean {
    if (this.#code && this.#code.until <= this.clock.now()) this.hideCode()
    return this.#code !== undefined
  }

  /** A device that is paired already, for tests about anything else. */
  addDevice(name = "a phone"): Credential {
    const keys = newKeys()
    const device: Device = { id: id("dev"), appMark: `app-${randomBytes(8).toString("hex")}`, name, model: "made up", platform: "android", key: keyOf(keys.publicKey), certificatesAsked: [], logsSent: [] }
    this.devices.push(device)
    return { deviceId: device.id, certificate: this.#certify(device, { keys }) }
  }
  /** Certificates a device's key; one that came over the line has its private half with the app alone. */
  #certify(device: Device, of: { keys: Keys } | { publicKey: Keys["publicKey"] }): Certificate {
    const until = this.clock.now() + N.DEVICE_CERTIFICATE_DAYS * N.DAY_MS
    const made = makeCertificate({ name: device.id, from: Math.min(this.clock.now(), Date.now()) - N.HOUR_MS, until, by: this.certificate, use: "client", ...of })
    device.certificate = { fingerprint: made.fingerprint, until }
    return made
  }
  /** The owner removes a device: known no more, everything it has open is closed. */
  async removeDevice(deviceId: string): Promise<void> {
    const at = this.devices.findIndex((d) => d.id === deviceId)
    if (at < 0) throw new Error("no such device")
    this.devices.splice(at, 1)
    await this.closeAll(N.CLOSE.removed, deviceId)
  }
  /** Its certificate counts no more; its key still does. */
  async spoilCertificate(deviceId: string): Promise<void> {
    const device = this.devices.find((d) => d.id === deviceId)!
    delete device.certificate
    await this.closeAll(N.CLOSE.certificateNeeded, deviceId)
  }

  // --- what a test scripts -------------------------------------------------------------------------------------------

  /** The next requests of this name are answered so, one each; then it is as before. */
  once(request: string, ...replies: Replier[]): this {
    this.#known(request)
    this.#once.set(request, [...(this.#once.get(request) ?? []), ...replies])
    return this
  }
  /** Every request of this name is answered so. Without it: with the request's plain answer sample. */
  always(request: string, reply: Replier): this {
    this.#known(request)
    this.#always.set(request, reply)
    return this
  }
  /** Asks for a yes first: refuses with this sample, and does the thing once the yes comes with the very same fields. */
  asksFirst(request: string, sample: string): this {
    return this.always(request, (q) => (q.confirmed?.length ? `${request}.answer` : sample))
  }
  /** The next request of this name isn't answered until released; others are meanwhile, so that answers change places. */
  hold(request: string): Hold {
    this.#known(request)
    let release!: () => void
    let arrived!: (r: Received) => void
    const released = new Promise<void>((done) => (release = done))
    const came = new Promise<Received>((done) => (arrived = done))
    this.#holds.set(request, [...(this.#holds.get(request) ?? []), { arrived, released }])
    return { arrived: came, release }
  }
  /** The line is cut at the next request of this name: before the server took it, or after it did it and before it said so. */
  cutAt(request: string, when: "after" | "before"): this {
    this.#known(request)
    this.#cuts.set(request, when)
    return this
  }
  /** Something goes wrong with the next HTTP request whose path begins so (an upgrade too). */
  fail(path: string, fault: HttpFault): this {
    this.#faults.push({ path, fault })
    return this
  }
  /** Sends an event to every live connection. */
  event(what: string | Record<string, any>): void {
    for (const c of this.live) if (c.open && c.hello) c.event(what)
  }
  /**
   * What the server found in its own files, beside what it found before: goes to each device once while the server runs, at once to one
   * that is connected, to any other right after its next snapshot (PROTOCOL §3.3).
   */
  finds(notices: ServerNotice[]): void {
    for (const notice of notices) writeMessage("server_changed", { ...this.player.value<object>("server_changed"), notices: [notice] }) // refuses what the contract hasn't got
    this.#notices.push(...structuredClone(notices))
    for (const c of this.live) if (c.open && c.hello) this.tellNotices(c)
  }
  #known(request: string): void {
    if (registry[request]?.kind !== "request") throw new Error(`the contract has no request "${request}"`)
  }

  /** The first thing of this name that came and wasn't taken by an earlier call, or the next that comes. */
  next(name: string): Promise<Received> {
    const match = (r: Received) => r.name === name
    const there = this.received.find((r) => match(r) && !this.#taken.has(r))
    if (there) {
      this.#taken.add(there)
      return Promise.resolve(there)
    }
    return new Promise((done) => this.#waiting.push({ match, done }))
  }
  note(r: Received): void {
    this.received.push(r)
    const at = this.#waiting.findIndex((w) => w.match(r))
    if (at < 0) return
    this.#taken.add(r)
    this.#waiting.splice(at, 1)[0].done(r)
  }

  // --- live ----------------------------------------------------------------------------------------------------------

  /** The first frame of a live connection. */
  picture(device: Device): string {
    const value = this.#value(this.snapshot)
    Object.assign(value, { seq: 1, serverTime: this.clock.now(), bootId: this.bootId, deviceId: device.id, server: this.#facts() })
    return this.#newer() ? JSON.stringify(value) : writeMessage("snapshot", value)
  }
  #facts(): any {
    const { server } = this.#value(this.snapshot)
    server.identity.fingerprint = this.fingerprint
    return server
  }
  /** The snapshot on show is one of a newer server, with things the writer refuses. */
  #newer(): boolean {
    return typeof this.snapshot === "string" && this.player.sample(this.snapshot).unknown
  }
  /** @internal What this device hasn't heard yet, the oldest first, in as many events as it takes. */
  tellNotices(to: LiveConnection): void {
    const from = this.#told.get(to.device.id) ?? 0
    this.#told.set(to.device.id, this.#notices.length)
    for (let i = from; i < this.#notices.length; i += N.NOTICES_PER_EVENT) to.event({ type: "server_changed", server: this.#facts(), notices: this.#notices.slice(i, i + N.NOTICES_PER_EVENT) }, this.#newer())
  }

  /** @internal A frame on a live connection that isn't `hello` or `tick`. */
  async request(from: LiveConnection, frame: any): Promise<void> {
    const name = String(frame.type)
    const requestId = typeof frame.requestId === "string" ? frame.requestId : undefined
    if (!requestId) return this.note({ how: "live", name: "not a frame", value: undefined, device: from.device })
    const received: Received = { how: "live", name, value: frame, device: from.device, requestId }
    const answer = (body: Record<string, unknown>, repeat: boolean, asItIs: boolean) => {
      const value = { type: "answer", requestId, to: name, seq: from.seq, repeat, ...body }
      from.raw(asItIs ? JSON.stringify(value) : writeMessage(name, value, "answer"))
    }
    const entry = Object.hasOwn(registry, name) ? registry[name] : undefined
    if (entry?.kind !== "request") {
      this.note(received)
      return answer({ refused: { ...this.refusal("server_too_old"), update: "server" } }, false, true)
    }
    try {
      received.value = entry.request!(frame, "$", newContext("request"))
    } catch (e) {
      if (!(e instanceof ReadError)) throw e
      this.note({ ...received, value: undefined })
      const field = e.path.replace(/^\$\.?/, "")
      if (e.problem === "too_long" && e.limit !== undefined) return answer({ refused: { ...this.refusal("too_large"), limit: e.limit, ...(e.size === undefined ? {} : { size: e.size }), limitUnit: "characters", field } }, false, false)
      return answer({ refused: { ...this.refusal("invalid"), ...(field ? { field } : {}) } }, false, false)
    }
    if (this.#cuts.get(name) === "before") {
      this.#cuts.delete(name)
      return from.cut()
    }
    this.note(received)
    const digest = sameText({ ...received.value, requestId: undefined })
    const key = `${from.device.id} ${requestId}`
    const { body, unknown, repeat } = await this.#inLine(lineOf(from.device.id, received.value), async () => {
      const before = this.#remembered.get(key)
      if (before && before.at + N.ANSWERS_KEPT_MS > this.clock.now()) {
        if (before.digest !== digest) return { body: { refused: { ...this.refusal("invalid"), field: "requestId" } }, unknown: false, repeat: undefined }
        return { ...before, repeat: true }
      }
      const decided = await this.#decide(name, received.value, from)
      this.#remember(key, { device: from.device.id, name, digest, ...decided, at: this.clock.now() })
      return { ...decided, repeat: false }
    })
    if (repeat !== false) return answer(body, repeat ?? false, unknown)
    const holds = this.#holds.get(name)
    const hold = holds?.shift()
    if (hold) {
      hold.arrived(received)
      await hold.released
    }
    if (this.#cuts.get(name) === "after") {
      this.#cuts.delete(name)
      return from.cut()
    }
    answer(body, false, unknown)
  }

  /** One after the other in each line, in the order they came; answers may still change places (PROTOCOL §4.5). */
  async #inLine<R>(line: string, run: () => Promise<R>): Promise<R> {
    const before = this.#lines.get(line)
    let done!: () => void
    const mine = new Promise<void>((d) => (done = d))
    this.#lines.set(line, mine)
    try {
      if (before) await before
      return await run()
    } finally {
      if (this.#lines.get(line) === mine) this.#lines.delete(line)
      done()
    }
  }
  /** Only outcomes are, and of the looks as many as fit, the oldest going first (PROTOCOL §4.2). */
  #remember(key: string, r: Remembered): void {
    const cause = r.body.refused?.cause
    if (cause === "server_broke" || cause === "busy" || DONE_AGAIN.has(r.name)) return
    this.#remembered.delete(key)
    this.#remembered.set(key, r)
    if (!LOOKS.has(r.name)) return
    const looks = [...this.#remembered].filter(([, x]) => x.device === r.device && LOOKS.has(x.name))
    let bytes = 0
    for (const [k, x] of looks.reverse()) if ((bytes += Buffer.byteLength(JSON.stringify(x.body))) > N.LOOKS_KEPT_BYTES) this.#remembered.delete(k)
  }

  async #decide(name: string, request: any, from: LiveConnection): Promise<{ body: Record<string, any>; unknown: boolean }> {
    // A yes is good once, for this device and for exactly these fields; any other is as if none had been given (PROTOCOL §4.4).
    const fields = fieldsOf(request)
    const good = ((request.confirmed as string[] | undefined) ?? []).filter((given) => {
      const yes = this.#yes.get(given)
      this.#yes.delete(given)
      return yes && yes.device === from.device.id && yes.digest === fields && yes.until > this.clock.now()
    })
    request = { ...request, confirmed: good }
    const once = this.#once.get(name)
    let reply: Replier = once?.length ? once.shift()! : (this.#always.get(name) ?? `${name}.answer`)
    if (typeof reply === "function") reply = await reply(request, from)
    let body: Record<string, any>
    let unknown = false
    if (typeof reply === "string") {
      const s = this.player.sample(reply)
      if (s.name !== name || s.role !== "answer") throw new Error(`${reply} is no answer to ${name}`)
      body = JSON.parse(s.text)
      for (const put of ["repeat", "requestId", "seq", "to", "type"]) delete body[put]
      unknown = s.unknown
    } else body = structuredClone(reply)
    // What only holds if this server made it: a pass, a ticket, a yes to be given back.
    if (body.ok && name === "speech.pass") Object.assign(body.ok, this.#pass("speech", from.device))
    if (body.ok && name === "files.view_private" && body.ok.ticket) body.ok.ticket = this.#pass("view", from.device).pass
    if (body.refused?.cause === "needs_confirmation" && body.refused.confirmation) {
      const until = this.clock.now() + N.CONFIRMATION_LIFE_MS
      const made = id("cf")
      Object.assign(body.refused.confirmation, { id: made, expiresAt: until })
      this.#yes.set(made, { device: from.device.id, digest: fields, until })
    }
    return { body, unknown }
  }
  #pass(kind: "speech" | "view", device: Device): { pass: string; expiresAt: number } {
    const pass = wordOf()
    const until = this.clock.now() + N.PASS_LIFE_MS
    this.#passes.set(pass, { kind, device: device.id, until })
    return { pass, expiresAt: until }
  }
  #takePass(kind: string, pass: string | null, device: Device): boolean {
    const p = this.#passes.get(pass ?? "")
    this.#passes.delete(pass ?? "")
    return p !== undefined && p.kind === kind && p.device === device.id && p.until > this.clock.now()
  }

  // --- http ----------------------------------------------------------------------------------------------------------

  /** The server's sentence for a cause: the one of the first sample that refuses with it. */
  refusal(cause: string): Refusal {
    for (const s of this.player.all) {
      if (s.unknown || (s.name !== "http.refusal" && s.role !== "answer")) continue
      const v = JSON.parse(s.text)
      const r: Refusal | undefined = s.name === "http.refusal" ? v : v.refused
      if (r?.cause === cause) return { cause, says: r.says, retry: r.retry }
    }
    if (cause === "server_too_old") return { cause, says: "Update the server: what the app asks for came later than it.", retry: "no", update: "server" }
    return { cause, says: `The fake server has no sentence for ${cause}.`, retry: "no" }
  }

  #headers(more: Record<string, string | number> = {}): Record<string, string | number> {
    return { "x-content-type-options": "nosniff", "cache-control": "no-store", ...more }
  }
  #refuse(res: ServerResponse, refusal: Refusal, more: Record<string, string | number> = {}, status = statusOf(refusal)): void {
    const text = this.#isListed(refusal) ? writeMessage("http.refusal", refusal) : JSON.stringify(refusal)
    const after = refusal.retryAfterSeconds
    res.writeHead(status, this.#headers({ "content-type": JSON_TYPE, "content-length": Buffer.byteLength(text), ...(after === undefined ? {} : { "retry-after": after }), ...more }))
    res.end(res.req.method === "HEAD" ? undefined : text)
  }
  #isListed(refusal: Refusal): boolean {
    try {
      writeMessage("http.refusal", refusal)
      return true
    } catch {
      return false
    }
  }
  #say(res: ServerResponse, name: string, value: unknown): void {
    const text = writeMessage(name, value)
    res.writeHead(200, this.#headers({ "content-type": JSON_TYPE, "content-length": Buffer.byteLength(text) })).end(text)
  }
  #broke(res: ServerResponse, e: unknown): void {
    if (res.destroyed) return
    if (res.headersSent) return void res.destroy()
    this.#refuse(res, { cause: "server_broke", says: `The fake server broke: ${e instanceof Error ? e.message : "?"}`, retry: "now" })
  }

  /** What a request is refused with before it is read; nothing when its credential is good (PROTOCOL §1.3). */
  #judge(req: IncomingMessage): { refused: Refusal } | { device: Device } {
    const shown = shownBy(req)
    if (!shown) return { refused: this.refusal("certificate_needed") }
    const device = this.devices.find((d) => d.key === shown.key)
    if (!device) return { refused: this.refusal("device_unknown") }
    if (device.certificate?.fingerprint !== shown.fingerprint || device.certificate.until <= this.clock.now()) return { refused: this.refusal("certificate_needed") }
    this.#unproved.delete(endOf(req.socket))
    return { device }
  }

  async #http(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.on("error", () => {})
    const target = req.url ?? "/"
    const path = target.split("?")[0]
    const query = new URLSearchParams(target.split("?")[1] ?? "")
    const received: Received = { how: "http", name: `${req.method} ${path}`, value: undefined, headers: req.headers }
    const at = this.#faults.findIndex((f) => path.startsWith(f.path))
    const fault = at < 0 ? undefined : this.#faults.splice(at, 1)[0].fault
    if (fault?.until) {
      this.note({ ...received })
      await fault.until
    }
    if (fault?.raw) {
      if (!fault.until) this.note(received)
      return void res.writeHead(fault.raw.status, fault.raw.headers).end(fault.raw.body)
    }
    if (fault?.cutAfter !== undefined) cutAfter(res, fault.cutAfter)
    if (fault?.refuse) {
      if (!fault.until) this.note(received)
      const refusal = typeof fault.refuse === "string" ? this.player.value<Refusal>(fault.refuse) : fault.refuse
      return this.#refuse(res, refusal, {}, fault.status)
    }

    const open = NO_CREDENTIAL[path]
    let device: Device | undefined
    if (!open) {
      const judged = this.#judge(req)
      if ("refused" in judged) {
        this.note(received)
        return this.#refuse(res, judged.refused)
      }
      device = received.device = judged.device
    }
    const invalid = (field?: string) => this.#refuse(res, { ...this.refusal("invalid"), ...(field ? { field } : {}) })
    if (!open && (path.includes("//") || /(^|\/)\.\.?(\/|$)/.test(path) || /%2f|%5c/i.test(path))) return (this.note(received), invalid())
    const method = req.method ?? ""
    const upload = /^\/v1\/uploads\/([\w-]{1,128})$/.exec(path)
    const ticket = /^\/v1\/view\/([\w-]+)$/.exec(path)
    const takes = open ? [open] : upload ? ["PUT", "HEAD"] : ticket || path === "/v1/files/content" || path === "/v1/live" || path === "/v1/terminal" || path === "/v1/take" ? ["GET"] : path === "/v1/app-logs" ? ["POST"] : undefined
    if (!takes) {
      this.note(received)
      return path.startsWith("/v1/") ? this.#refuse(res, this.refusal("server_too_old")) : this.#refuse(res, this.refusal("gone"))
    }
    if (!takes.includes(method)) return (this.note(received), invalid())

    if (upload) return this.#upload(req, res, upload[1], received)
    if (path === "/v1/app-logs") return this.#appLog(req, res, device!, received)
    if (method === "POST") {
      const body = await bodyOf(req, N.HTTP_BODY_BYTES)
      if (body === undefined) return (this.note(received), this.#refuse(res, { ...this.refusal("too_large"), limit: N.HTTP_BODY_BYTES, limitUnit: "bytes" }))
      return path === "/v1/join" ? this.#pair(req, res, body, received) : this.#newCertificate(req, res, body, received)
    }
    this.note(received)
    if (path === "/v1/hello") return this.#sayHello(res)
    if (path === "/join") return this.#join(req, res)
    if (path === "/v1/app.apk") {
      if (!this.app) return this.#refuse(res, this.refusal("gone"))
      return this.#bytes(req, res, this.app, { "content-type": "application/vnd.android.package-archive", etag: `"${createHash("sha256").update(this.app).digest("hex")}"` })
    }
    if (path === "/v1/files/content") {
      const file = this.files.get(query.get("path") ?? "")
      if (!file) return this.#refuse(res, this.refusal("gone"))
      const etag = `"${createHash("sha256").update(file).digest("hex").slice(0, 32)}"`
      const name = (query.get("path") ?? "").split("/").at(-1)!
      return this.#bytes(req, res, file, { "content-type": "application/octet-stream", etag, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` })
    }
    if (ticket) {
      if (!this.#takePass("view", ticket[1], device!)) return this.#refuse(res, this.refusal("gone"))
      return void res.writeHead(200, this.#headers({ "content-type": this.view.type, "content-length": this.view.bytes.length, "content-disposition": "inline" })).end(this.view.bytes)
    }
    return invalid() // a channel asked for without an upgrade
  }

  #sayHello(res: ServerResponse): void {
    const value = { ...this.#value(this.hello), pairing: this.pairing }
    if (typeof this.hello !== "string" || !this.player.sample(this.hello).unknown) return this.#say(res, "http.hello.answer", value)
    res.writeHead(200, this.#headers({ "content-type": JSON_TYPE })).end(JSON.stringify(value))
  }

  #join(req: IncomingMessage, res: ServerResponse): void {
    if (!this.pairing) return this.#refuse(res, this.refusal("gone"))
    const { headers, body } = joinPage(`${req.socket.localAddress}:${req.socket.localPort}`)
    res.writeHead(200, this.#headers(headers)).end(body)
  }

  #pair(req: IncomingMessage, res: ServerResponse, body: Buffer, received: Received): void {
    let sent: any
    try {
      sent = JSON.parse(body.toString("utf8"))
    } catch {
      sent = undefined
    }
    if (typeof sent?.protocol === "number" && sent.protocol !== N.PROTOCOL) {
      this.note(received)
      return this.#refuse(res, { ...this.player.value<Refusal>("http.refusal~version"), update: sent.protocol < N.PROTOCOL ? "app" : "server" })
    }
    try {
      received.value = registry["http.pair.request"].read!(sent, "$", newContext("request"))
    } catch {
      this.note(received)
      return this.#refuse(res, this.refusal("invalid"))
    }
    this.note(received)
    const shown = shownBy(req)
    if (!shown) return this.#refuse(res, this.refusal("certificate_needed"))
    const now = this.clock.now()
    const source = req.socket.remoteAddress ?? ""
    const wrong = this.pairing ? (this.#wrong.get(source) ?? 0) : 0
    if (wrong >= N.WRONG_CODES) return this.#refuse(res, { ...this.refusal("too_many_codes"), retryAfterSeconds: Math.ceil((this.#code!.until - now) / 1000) })
    for (const [code, t] of this.#spent) if (t + N.SPENT_CODES_KEPT_MS <= now) this.#spent.delete(code)
    const code = plainCode(received.value.code)
    // The key that used a code and never heard the yes gets it again, as long as the code would have lasted.
    const before = this.#usedBy.get(code)
    const again = before?.key === shown.key && before.until > now ? this.devices.find((d) => d.key === shown.key) : undefined
    if (again) return this.#toldToWait(res, again) ? undefined : this.#letIn(res, shown, received.value.device)
    if (!this.pairing) return this.#refuse(res, this.refusal(this.#spent.has(code) ? "code_spent" : "no_code_showing"))
    if (this.#spent.has(code)) return this.#refuse(res, this.refusal("code_spent"))
    if (code !== this.#code!.code) {
      this.#wrong.set(source, wrong + 1)
      return this.#refuse(res, this.refusal("code_wrong"))
    }
    this.#usedBy.set(code, { key: shown.key, until: this.#code!.until })
    this.hideCode()
    this.#letIn(res, shown, received.value.device)
  }
  /** The yes: one device for each key, and the entry of an installation that lost its key goes. */
  #letIn(res: ServerResponse, shown: Shown, said: { appMark: string; name: string; model: string; platform: string }): void {
    const { appMark, name, model, platform } = said
    const old = this.devices.find((d) => d.appMark === appMark && d.key !== shown.key)
    if (old) this.devices.splice(this.devices.indexOf(old), 1)
    let device = this.devices.find((d) => d.key === shown.key)
    if (device) Object.assign(device, { appMark, name, model, platform })
    else this.devices.push((device = { id: id("dev"), appMark, name, model, platform, key: shown.key, certificatesAsked: [], logsSent: [] }))
    const { serverId, name: serverName } = this.#value(this.hello)
    this.#say(res, "http.pair.answer", { serverId, name: serverName, deviceId: device.id, ...this.#certificateFor(device, shown), ...(old ? { replaced: old.id } : {}) })
    for (const d of old ? [old, device] : [device]) void this.closeAll(N.CLOSE.replaced, d.id)
  }
  /** Counts one more certificate; one too many in the hour is refused here. */
  #toldToWait(res: ServerResponse, device: Device): boolean {
    const now = this.clock.now()
    device.certificatesAsked = device.certificatesAsked.filter((t) => t + N.HOUR_MS > now)
    const over = device.certificatesAsked.length >= N.CERTIFICATES_PER_HOUR
    if (over) this.#refuse(res, { ...this.refusal("wait_first"), retryAfterSeconds: Math.ceil((device.certificatesAsked[0] + N.HOUR_MS - now) / 1000) })
    else device.certificatesAsked.push(now)
    return over
  }
  #certificateFor(device: Device, shown: Shown): { certificate: string; notAfter: number; renewFrom: number } {
    const made = this.#certify(device, { publicKey: shown.publicKey })
    const { until } = device.certificate!
    return { certificate: made.der.toString("base64"), notAfter: until, renewFrom: until - N.DEVICE_CERTIFICATE_RENEW_DAYS * N.DAY_MS }
  }

  #newCertificate(req: IncomingMessage, res: ServerResponse, body: Buffer, received: Received): void {
    const shown = shownBy(req)
    const device = shown && this.devices.find((d) => d.key === shown.key)
    received.device = device
    this.note(received)
    if (body.length) return this.#refuse(res, this.refusal("invalid"))
    if (!shown || !device) return this.#refuse(res, this.refusal(shown ? "device_unknown" : "certificate_needed"))
    if (this.#toldToWait(res, device)) return
    this.#say(res, "http.certificate.answer", this.#certificateFor(device, shown))
    void this.closeAll(N.CLOSE.replaced, device.id)
  }

  /** Whole, or from where an earlier try broke off if it is still the same thing (`Range` with `If-Range`). */
  #bytes(req: IncomingMessage, res: ServerResponse, bytes: Buffer, headers: Record<string, string>): void {
    if (bytes.length > N.DOWNLOAD_BYTES) return this.#refuse(res, { ...this.refusal("too_large"), limit: N.DOWNLOAD_BYTES, limitUnit: "bytes", size: bytes.length })
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "")
    const same = req.headers["if-range"] === undefined || req.headers["if-range"] === headers.etag
    if (range && same) {
      const from = Number(range[1])
      const to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1)
      if (from >= bytes.length || to < from) return this.#refuse(res, this.refusal("invalid"), { "content-range": `bytes */${bytes.length}` }, 416)
      return void res.writeHead(206, this.#headers({ ...headers, "accept-ranges": "bytes", "content-length": to - from + 1, "content-range": `bytes ${from}-${to}/${bytes.length}` })).end(bytes.subarray(from, to + 1))
    }
    res.writeHead(200, this.#headers({ ...headers, "accept-ranges": "bytes", "content-length": bytes.length })).end(bytes)
  }

  async #upload(req: IncomingMessage, res: ServerResponse, uploadId: string, received: Received): Promise<void> {
    this.note(received)
    const had = this.uploads.get(uploadId)
    if (req.method === "HEAD") return void res.writeHead(200, this.#headers({ "x-received": had?.bytes.length ?? 0 })).end()
    if (this.#uploading.has(uploadId)) return this.#refuse(res, this.refusal("busy"))
    let name: string
    try {
      name = decodeURIComponent(String(req.headers["x-file-name"] ?? "")).split(/[/\\]/).at(-1)!.replaceAll(/[\p{Cc}\p{Cf}]/gu, "")
    } catch {
      name = ""
    }
    if (!name) return this.#refuse(res, { ...this.refusal("invalid"), field: "x-file-name" })
    const range = req.headers["content-range"]
    const part = range === undefined ? undefined : /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)
    if (part === null) return this.#refuse(res, { ...this.refusal("invalid"), field: "content-range" }, {}, 400)
    const from = part ? Number(part[1]) : 0
    const total = part ? Number(part[3]) : Number(req.headers["content-length"] ?? NaN)
    if (total > N.UPLOAD_BYTES) return this.#refuse(res, { ...this.refusal("too_large"), limit: N.UPLOAD_BYTES, limitUnit: "bytes", size: total })
    const before = had?.bytes ?? Buffer.alloc(0)
    if (from > before.length) return this.#refuse(res, { ...this.refusal("invalid"), field: "content-range" }, { "x-received": before.length }, 409)
    if (!had?.whole) {
      this.#uploading.add(uploadId)
      const parts = [before.subarray(0, from)]
      let size = from
      try {
        for await (const chunk of req) {
          size += (chunk as Buffer).length
          if (size > N.UPLOAD_BYTES) return this.#refuse(res, { ...this.refusal("too_large"), limit: N.UPLOAD_BYTES, limitUnit: "bytes" })
          parts.push(chunk as Buffer)
        }
      } catch {
        // The line broke: what came stays, and the app asks with HEAD how much that is.
      } finally {
        this.#uploading.delete(uploadId)
        const bytes = Buffer.concat(parts)
        this.uploads.set(uploadId, { name, bytes, whole: bytes.length > 0 && bytes.length === (Number.isNaN(total) ? bytes.length : total) && !req.errored })
      }
    } else req.resume()
    const now = this.uploads.get(uploadId)!
    if (req.errored || res.destroyed) return
    if (!now.bytes.length) return this.#refuse(res, this.refusal("invalid"))
    if (!now.whole) return void res.writeHead(202, this.#headers({ "x-received": now.bytes.length })).end()
    this.#say(res, "http.upload.answer", { ...this.player.value<any>("http.upload.answer"), uploadId, name: now.name, size: now.bytes.length })
  }

  async #appLog(req: IncomingMessage, res: ServerResponse, device: Device, received: Received): Promise<void> {
    const now = this.clock.now()
    device.logsSent = device.logsSent.filter((t) => t + N.HOUR_MS > now)
    const body = await bodyOf(req, N.APP_LOG_BYTES)
    this.note({ ...received, value: body?.length })
    if (body === undefined) return this.#refuse(res, { ...this.refusal("too_large"), limit: N.APP_LOG_BYTES, limitUnit: "bytes" })
    if (device.logsSent.length >= N.APP_LOGS_PER_HOUR) return this.#refuse(res, { ...this.refusal("wait_first"), retryAfterSeconds: Math.ceil((device.logsSent[0] + N.HOUR_MS - now) / 1000) })
    device.logsSent.push(now)
    this.#say(res, "http.app_log.answer", { ...this.player.value<any>("http.app_log.answer"), size: body.length })
  }

  // --- upgrades ------------------------------------------------------------------------------------------------------

  #upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on("error", () => {})
    const target = req.url ?? "/"
    const path = target.split("?")[0]
    const refuse = (r: Refusal) => {
      const text = JSON.stringify(r)
      const lines = Object.entries(this.#headers({ "content-type": JSON_TYPE, "content-length": Buffer.byteLength(text), connection: "close" })).map(([k, v]) => `${k}: ${v}\r\n`)
      socket.end(`HTTP/1.1 ${statusOf(r)} Refused\r\n${lines.join("")}\r\n${text}`)
    }
    const received: Received = { how: "http", name: `GET ${path}`, value: undefined, headers: req.headers }
    this.note(received)
    const at = this.#faults.findIndex((f) => path.startsWith(f.path))
    const fault = at < 0 ? undefined : this.#faults.splice(at, 1)[0].fault
    if (fault?.cutAfter !== undefined) return void socket.destroy()
    if (fault?.refuse) return refuse(typeof fault.refuse === "string" ? this.player.value(fault.refuse) : fault.refuse)
    const judged = this.#judge(req)
    if ("refused" in judged) return refuse(judged.refused)
    const device = (received.device = judged.device)
    const kind = { "/v1/live": "live", "/v1/terminal": "terminal", "/v1/take": "speech" }[path]
    if (!kind) return refuse(this.refusal(path.startsWith("/v1/") ? "server_too_old" : "gone"))
    const query = new URLSearchParams(target.split("?")[1])
    if (kind === "terminal" && query.has("session") === query.has("signin")) return refuse(this.refusal("invalid"))
    if (kind === "speech" && !this.#takePass(kind, query.get("pass"), device)) return refuse(this.refusal("gone"))
    this.#ws.handleUpgrade(req, socket, head, (ws) => {
      if (kind === "terminal") {
        const t = new TerminalChannel(this, ws, device)
        this.terminals.push(t)
        t.send(this.screen)
        return
      }
      if (kind === "speech") return void this.takes.push(new SpeechChannel(this, ws, device))
      const itsOwn = this.live.filter((c) => c.open && c.device === device).length
      const c = new LiveConnection(this, ws, device)
      this.live.push(c)
      if (itsOwn >= N.LIVE_PER_DEVICE) c.close(N.CLOSE.connectionsAtMost)
    })
  }

  #value(what: string | Record<string, any>): any {
    return typeof what === "string" ? this.player.value(what) : structuredClone(what)
  }
}

/** What a yes was given for: everything but the request's own id and the yes itself. */
const fieldsOf = (request: object): string => sameText({ ...request, requestId: undefined, confirmed: undefined })

/** What a connection was opened with: the handshake has proved that the other end holds the key. */
interface Shown { fingerprint: string; key: string; publicKey: Keys["publicKey"] }
function shownBy(req: IncomingMessage): Shown | undefined {
  const raw = (req.socket as TLSSocket).getPeerCertificate(true)?.raw
  if (!raw) return undefined
  const { publicKey } = new X509Certificate(raw)
  return { fingerprint: fingerprintOf(raw), key: keyOf(publicKey), publicKey }
}

/** The other end of a connection, the same for the bare socket and for TLS on it. */
const endOf = (s: Socket): string => `${s.remoteAddress} ${s.remotePort}`

/** A cause's status; "later" from a broken server is one that comes back by itself (503). */
function statusOf(r: Refusal): number {
  return r.cause === "server_broke" && r.retry === "later" ? 503 : (N.STATUS[r.cause] ?? 400)
}

/** A body up to a limit; `undefined` when it is longer (the rest is read and dropped, so that the answer gets through). */
async function bodyOf(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size <= limit) parts.push(chunk as Buffer)
  }
  return size > limit ? undefined : Buffer.concat(parts)
}

/** The answer breaks off after so many bytes of its body, and the line with it. */
function cutAfter(res: ServerResponse, bytes: number): void {
  const end = res.end.bind(res)
  if (bytes === 0) {
    res.writeHead = () => res
    res.end = () => res.destroy() as ServerResponse
    return
  }
  res.end = ((body?: Buffer | string) => {
    const all = Buffer.from(body ?? "")
    if (all.length <= bytes) return end(all)
    res.write(all.subarray(0, bytes), () => res.destroy())
    return res
  }) as ServerResponse["end"]
}
