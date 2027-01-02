/** A made-up maker that writes down every byte it gets and answers with bytes made beforehand, and an agent's side that writes bytes as a test wants them. */
import type net from "node:net"
import type tls from "node:tls"
import { line, type Lab } from "./lab.ts"

export const MAKER = "192.52.193.10"
export const HOST = "api.anthropic.com"
export const REAL_BETA = "claude-code-20250219,oauth-2025-04-20,interleaved-thinking-2025-05-14,context-management-2025-06-27,per-turn-control-2026-07-01,mid-conversation-tool-changes-2026-07-01,thinking-token-count-2026-05-13,advanced-tool-use-2025-11-20,effort-2025-11-24"
/** A sign-in the made-up agent has inside: the door must neither look at it nor say it anywhere. */
export const INSIDE = "Bearer inside-the-box-SECRET-7f3a"

export const OK = Buffer.from('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nSet-Cookie: a=b\r\nanthropic-organization-id: org-quince\r\nContent-Length: 8\r\n\r\n{"hi":1}')

export interface RawMaker {
  /** What each connection brought, in the order they were made. */
  got: () => Buffer[]
  connections: () => number
  /** Set by a test: what it does once a whole request is there. */
  answer: (s: tls.TLSSocket, request: Buffer) => void
  /** Called with every piece as it comes. */
  piece: ((s: tls.TLSSocket, all: Buffer) => void) | null
}
/** How long a request is by its own words; null: not whole yet. */
export function wholeOf(b: Buffer): number | null {
  const end = b.indexOf("\r\n\r\n")
  if (end < 0) return null
  const m = /\r\ncontent-length:[ \t]*(\d+)/i.exec(b.subarray(0, end).toString("latin1"))
  const n = end + 4 + (m ? Number(m[1]) : 0)
  return b.length >= n ? n : null
}
export async function rawMaker(l: Lab, o: { name?: string; address?: string; port?: number } = {}): Promise<RawMaker> {
  const conns: Buffer[][] = []
  const m: RawMaker = { got: () => conns.map((c) => Buffer.concat(c)), connections: () => 0, answer: (s) => void s.write(OK), piece: null }
  const site = await l.bytes(o.name ?? HOST, o.address ?? MAKER, (s) => {
    const mine: Buffer[] = []
    conns.push(mine)
    let open: Buffer[] = []
    let n = 0
    let head: Buffer | null = Buffer.alloc(0)
    let want: number | null = null
    s.on("error", () => {})
    s.on("data", (b: Buffer) => {
      mine.push(b)
      m.piece?.(s, Buffer.concat(mine))
      open.push(b)
      n += b.length
      if (want === null) {
        head = Buffer.concat(open)
        const end = head.indexOf("\r\n\r\n")
        if (end < 0) return
        const said = /\r\ncontent-length:[ \t]*(\d+)/i.exec(head.subarray(0, end).toString("latin1"))
        want = end + 4 + (said ? Number(said[1]) : 0)
      }
      if (n < want) return
      const all = Buffer.concat(open)
      open = []
      n = 0
      want = null
      m.answer(s, all)
    })
  }, o.port)
  m.connections = site.connections
  return m
}

export const POST = (body: string | Buffer, o: { path?: string; method?: string; host?: string; auth?: string | null; headers?: string[]; length?: string | null } = {}): Buffer => {
  const b = Buffer.from(body as string)
  return Buffer.concat([
    Buffer.from([
      `${o.method ?? "POST"} ${o.path ?? "/v1/messages?beta=true"} HTTP/1.1`, `Host: ${o.host ?? HOST}`, ...(o.auth === null ? [] : [`Authorization: ${o.auth ?? INSIDE}`]),
      "Content-Type: application/json", ...(o.headers ?? []), ...(o.length === null ? [] : [`Content-Length: ${o.length ?? b.length}`]), "", "",
    ].join("\r\n"), "latin1"), b,
  ])
}

/** An agent's connection to its maker, through the door's socket. */
export class Agent {
  readonly s: net.Socket
  readonly #got: Buffer[] = []
  over = false
  constructor(s: net.Socket) {
    this.s = s
    s.on("data", (b: Buffer) => this.#got.push(b))
    for (const e of ["end", "close"]) s.on(e, () => (this.over = true))
    s.on("error", () => (this.over = true))
    s.resume()
  }
  static async to(p: string, say: object = { t: "maker" }): Promise<Agent> {
    const { a, s } = await line(p, say)
    if (a?.ok !== true) throw new Error(`the door said ${JSON.stringify(a)}`)
    return new Agent(s)
  }
  get got(): Buffer {
    return Buffer.concat(this.#got)
  }
  write(b: Buffer): Promise<void> {
    return new Promise((done) => this.s.write(b, () => done()))
  }
  async until(ok: (got: Buffer) => boolean, ms = 30_000): Promise<Buffer> {
    const end = Date.now() + ms
    while (!ok(this.got)) {
      if (this.over && ok(this.got)) break
      if (this.over) throw new Error(`over, with ${JSON.stringify(this.got.subarray(0, 400).toString("latin1"))}`)
      if (Date.now() > end) throw new Error(`waited too long, with ${JSON.stringify(this.got.subarray(0, 400).toString("latin1"))}`)
      await new Promise((r) => setTimeout(r, 3))
    }
    return this.got
  }
  async end(ms = 30_000): Promise<Buffer> {
    const end = Date.now() + ms
    while (!this.over) {
      if (Date.now() > end) throw new Error("it never ended")
      await new Promise((r) => setTimeout(r, 3))
    }
    return this.got
  }
}
/** A refusal of the door's own: its status and words. */
export function refusalOf(b: Buffer): { status: number; says: string } {
  const t = b.toString("utf8")
  const status = Number(/^HTTP\/1\.1 (\d+) /.exec(t)?.[1] ?? 0)
  try {
    const v = JSON.parse(t.slice(t.indexOf("\r\n\r\n") + 4)) as { type: string; error: { message: string } }
    return { status, says: v.type === "error" ? v.error.message : "" }
  } catch {
    return { status, says: "" }
  }
}
