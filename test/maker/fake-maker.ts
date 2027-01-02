/**
 * Plays the service behind an agent, its maker's or another provider's. It keeps each byte it was sent and answers with
 * bytes laid ready. The connection is bare: any library in between might have put something right before the test could
 * see that it was wrong.
 *
 * How an agent speaks to it was measured: `HEAD /api/hello` once at the start, then
 * `POST /v1/messages?beta=true` with `stream: true`.
 */
import { createServer as createTcp, type AddressInfo, type Server, type Socket } from "node:net"
import { createServer as createTls } from "node:tls"
import { gzipSync } from "node:zlib"
import { makeCertificate, type Certificate } from "../network/certificates.ts"

export interface Taken {
  /** Which connection it came on, from 1. */
  connection: number
  /** All of its bytes, head and body, as they came. */
  bytes: Buffer
  method: string
  path: string
  /** The head's lines as written, without the first. */
  lines: string[]
  /** By name in lower case; of several the last. */
  headers: Record<string, string>
  body: Buffer
}

export interface Answer {
  bytes: Buffer
  /** Sizes of the pieces it is sent in, one after the other; the last size again and again. Left out: in one. */
  pieces?: number[]
  /** The connection breaks after so many bytes. */
  cutAt?: number
  /** The connection breaks as soon as so many bytes of the *request* have come. */
  breakIn?: number
  /** Nothing is sent before this. */
  after?: Promise<unknown>
  /** Between the pieces it waits for this. */
  between?: () => Promise<unknown>
  /** While it waits between the pieces it sends this again and again, as the maker keeps a long answer alive. */
  meanwhile?: { bytes: Buffer; everyMs: number }
  /** It answers with bytes and then hangs up, as a service that is restarted does. */
  close?: boolean
}

export class FakeMaker {
  /** Whole requests, in the order they were complete. */
  readonly taken: Taken[] = []
  /** Every byte of each connection, also of requests that never became whole. */
  readonly connections: Buffer[][] = []
  /** Names asked for in the TLS opening. */
  readonly names: string[] = []
  readonly certificate: Certificate
  readonly #answers: Answer[] = []
  readonly #server: Server
  readonly #open = new Set<Socket>()
  readonly #waiting: ((t: Taken) => void)[] = []
  #handed = 0
  port = 0
  /** What is said when nothing was prepared. */
  otherwise: (t: Taken) => Answer = (t) => (t.method === "HEAD" ? plain(404, "") : { bytes: streamed("Done.") })

  private constructor(certificate: Certificate, tls: boolean) {
    this.certificate = certificate
    const take = (s: Socket) => this.#take(s)
    this.#server = tls
      ? createTls({ cert: certificate.pem, key: certificate.keyPem, SNICallback: (name, done) => (this.names.push(name), done(null)) }, take)
      : createTcp(take)
  }
  /** `name`: what its certificate says it is. Whoever connects is to trust `certificate` and nobody else's. */
  static async start(o: { name?: string; host?: string; tls?: boolean; certificate?: Certificate; port?: number } = {}): Promise<FakeMaker> {
    const now = Date.now()
    const certificate = o.certificate ?? makeCertificate({ name: o.name ?? "api.anthropic.com", from: now - 86_400_000, until: now + 86_400_000, use: "server", hosts: [o.name ?? "api.anthropic.com"] })
    const m = new FakeMaker(certificate, o.tls !== false)
    await new Promise<void>((d) => m.#server.listen(o.port ?? 0, o.host ?? "127.0.0.1", d))
    m.port = (m.#server.address() as AddressInfo).port
    return m
  }
  /** Prepares answers, taken one after the other. */
  answer(...answers: (Answer | Buffer)[]): this {
    this.#answers.push(...answers.map((a) => (Buffer.isBuffer(a) ? { bytes: a } : a)))
    return this
  }
  /** The next request that wasn't handed out yet. */
  next(): Promise<Taken> {
    const n = this.#handed++
    return this.taken[n] ? Promise.resolve(this.taken[n]) : new Promise((d) => this.#waiting.push(d))
  }
  /** How many bytes it ever got; none, when a request was refused before it. */
  get bytes(): number {
    return this.connections.flat().reduce((n, b) => n + b.length, 0)
  }
  async stop(): Promise<void> {
    for (const s of this.#open) s.destroy()
    await new Promise<void>((d) => this.#server.close(() => d()))
  }

  #take(s: Socket): void {
    this.#open.add(s)
    s.setNoDelay(true) // a small piece goes out at once, by itself
    const all: Buffer[] = []
    const n = this.connections.push(all)
    s.on("close", () => this.#open.delete(s))
    s.on("error", () => {})
    let parts: Buffer[] = []
    let size = 0
    /** Where the request now coming ends, once its head is whole. */
    let end = Infinity
    let sent = Promise.resolve()
    s.on("data", (d: Buffer) => {
      all.push(d)
      parts.push(d)
      size += d.length
      for (;;) {
        const next = this.#answers[0]
        if (next?.breakIn !== undefined && size >= next.breakIn) {
          this.#answers.shift()
          return void s.destroy()
        }
        if (end === Infinity) {
          if (size > 1 && parts.length > 1) parts = [Buffer.concat(parts)]
          const at = parts[0]?.indexOf("\r\n\r\n") ?? -1
          if (at < 0) return
          const said = /\r\ncontent-length:[ \t]*(\d+)/i.exec(parts[0].subarray(0, at + 2).toString("latin1"))
          end = at + 4 + Number(said?.[1] ?? 0)
        }
        if (size < end) return
        const whole = Buffer.concat(parts)
        const t = read(whole.subarray(0, end), n)
        parts = whole.length > end ? [whole.subarray(end)] : []
        size -= end
        end = Infinity
        this.taken.push(t)
        this.#waiting.shift()?.(t)
        const answer = this.#answers.shift() ?? this.otherwise(t)
        sent = sent.then(() => send(s, answer))
        if (!size) return
      }
    })
  }
}

function read(bytes: Buffer, connection: number): Taken {
  const at = bytes.indexOf("\r\n\r\n")
  const [first, ...lines] = bytes.subarray(0, at).toString("latin1").split("\r\n")
  const [method, path] = first.split(" ")
  return { connection, bytes, method, path, lines, headers: Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()])), body: bytes.subarray(at + 4) }
}
async function send(s: Socket, a: Answer): Promise<void> {
  await a.after
  const all = a.cutAt === undefined ? a.bytes : a.bytes.subarray(0, a.cutAt)
  const sizes = a.pieces ?? [all.length || 1]
  for (let at = 0, i = 0; at < all.length; i++) {
    const n = sizes[Math.min(i, sizes.length - 1)]
    if (i) {
      const m = a.meanwhile
      const again = m && setInterval(() => void (s.destroyed || s.write(m.bytes)), m.everyMs)
      await a.between?.()
      clearInterval(again)
    }
    if (s.destroyed) return
    const piece = all.subarray(at, at + n)
    // Each piece is on its way before the next is written; else they would travel as one.
    if (!s.write(piece)) await new Promise((d) => s.once("drain", d).once("close", d))
    else if (a.pieces) await new Promise((d) => setImmediate(d))
    at += n
  }
  // Half an answer ends in a break, not in a goodbye, once what was written is out.
  if (a.cutAt !== undefined) s.end(() => s.destroy())
  else if (a.close) s.end()
}

// --- prepared answers ------------------------------------------------------------------------------------------------

const REASON: Record<number, string> = { 200: "OK", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 429: "Too Many Requests", 500: "Internal Server Error", 529: "" }

/** An answer in one piece, its length said. */
export function plain(status: number, body: string | Buffer, headers: Record<string, string> = {}): Answer {
  const b = Buffer.from(body as string)
  return { bytes: Buffer.concat([Buffer.from(`HTTP/1.1 ${status} ${REASON[status] ?? "Made up"}\r\n${Object.entries({ "content-type": "application/json", "content-length": String(b.length), ...headers }).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`), b]) }
}
/** The maker's error in its shape; `overloaded_error`, `rate_limit_error`, `authentication_error`, `api_error`… */
export const failure = (status: number, type: string, message: string, headers: Record<string, string> = {}): Answer => plain(status, JSON.stringify({ type: "error", error: { type, message } }), headers)

export interface Said { text?: string; tool?: { id: string; name: string; input: unknown } }

let messages = 0
/** Every message has an id of its own, as the maker gives them: Claude Code takes two with the same one for one, and drops the later words. */
export const messageId = (): string => `msg_01MadeUp${String(++messages).padStart(16, "0")}`

/** The events of a streamed answer, one string for each. */
export function events(said: string | Said[], model = "claude-opus-5-5"): string[] {
  const parts = typeof said === "string" ? [{ text: said }] : said
  const e = (type: string, rest: Record<string, unknown> = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`
  return [
    e("message_start", { message: { id: messageId(), type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 21, output_tokens: 1 } } }),
    ...parts.flatMap((p, index) => {
      const pieces = (p.tool ? JSON.stringify(p.tool.input) : (p as { text: string }).text).match(/[\s\S]{1,12}/gu) ?? []
      return [
        e("content_block_start", { index, content_block: p.tool ? { type: "tool_use", id: p.tool.id, name: p.tool.name, input: {} } : { type: "text", text: "" } }),
        ...pieces.map((x) => e("content_block_delta", { index, delta: p.tool ? { type: "input_json_delta", partial_json: x } : { type: "text_delta", text: x } })),
        e("content_block_stop", { index }),
      ]
    }),
    e("message_delta", { delta: { stop_reason: parts.some((p) => p.tool) ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 42 } }),
    e("message_stop"),
  ]
}
const chunk = (c: Buffer): Buffer => Buffer.concat([Buffer.from(`${c.length.toString(16)}\r\n`), c, Buffer.from("\r\n")])
/** What the maker sends while an answer takes its time; without a byte for a minute Claude Code takes the connection for dead. */
export const PING = chunk(Buffer.from('event: ping\ndata: {"type": "ping"}\n\n'))
/** A streamed answer that stands still after so many of its events until `until`, kept alive meanwhile. */
export function standing(said: string | Said[], after: number, until: Promise<unknown>, o: { model?: string; everyMs?: number } = {}): Answer {
  const bytes = streamed(said, o)
  let at = bytes.indexOf("\r\n\r\n") + 4
  for (let i = 0; i < after; i++) {
    const size = bytes.indexOf("\r\n", at)
    at = size + 2 + Number.parseInt(bytes.toString("latin1", at, size), 16) + 2
  }
  return { bytes, pieces: [at, bytes.length], between: () => until, meanwhile: { bytes: PING, everyMs: o.everyMs ?? 5_000 } }
}
/** A streamed answer as bytes: chunked, one chunk for each event; packed, if wished. */
export function streamed(said: string | Said[], o: { packed?: boolean; headers?: Record<string, string>; model?: string } = {}): Buffer {
  const chunks = o.packed ? [gzipSync(events(said, o.model).join(""))] : events(said, o.model).map((x) => Buffer.from(x))
  const head = `HTTP/1.1 200 OK\r\n${Object.entries({ "content-type": "text/event-stream; charset=utf-8", ...(o.packed ? { "content-encoding": "gzip" } : {}), "transfer-encoding": "chunked", "request-id": "req_made_up", ...o.headers }).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`
  return Buffer.concat([Buffer.from(head), ...chunks.map(chunk), Buffer.from("0\r\n\r\n")])
}

/** The agent's request as it was seen, for sending by hand. `body` replaces its fields; `lines` come after the known ones. */
export function agentRequest(o: { body?: Record<string, unknown> | Buffer; lines?: string[]; path?: string; signIn?: string; host?: string; packed?: boolean } = {}): Buffer {
  const raw = Buffer.isBuffer(o.body) ? o.body : Buffer.from(JSON.stringify({ model: "claude-opus-5-5", max_tokens: 32000, stream: true, system: [{ type: "text", text: "You are a made-up agent." }], messages: [{ role: "user", content: [{ type: "text", text: "thin out the pears" }] }], tools: [], metadata: {}, ...o.body }))
  const body = o.packed ? gzipSync(raw) : raw
  const head = [
    `POST ${o.path ?? "/v1/messages?beta=true"} HTTP/1.1`,
    "Accept: application/json",
    `Authorization: Bearer ${o.signIn ?? "sk-ant-oat01-MADEUP"}`,
    "Content-Type: application/json",
    "User-Agent: claude-cli/2.1.354 (external, sdk-cli)",
    "anthropic-version: 2023-06-01",
    "anthropic-beta: claude-code-20250219,oauth-2025-04-20",
    "x-app: cli",
    "Connection: keep-alive",
    `Host: ${o.host ?? "api.anthropic.com"}`,
    ...(o.packed ? ["Content-Encoding: gzip"] : []),
    ...(o.lines ?? []),
    `Content-Length: ${body.length}`,
  ]
  return Buffer.concat([Buffer.from(head.join("\r\n") + "\r\n\r\n"), body])
}
