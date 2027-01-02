/**
 * What a door needs in tests, all on this computer: a made-up resolver, sites with certificates of a maker's own,
 * a maker that writes down what it is asked, and a door between them. An address like 192.31.196.34 is only a name here:
 * `dial` leads it to a port of this computer that the test opened, and everything dialled is written down.
 */
import fs from "node:fs"
import path from "node:path"
import net from "node:net"
import tls from "node:tls"
import http from "node:http"
import https from "node:https"
import { Duplex } from "node:stream"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { openDoor, type Door, type DoorNet, type DoorOptions } from "../../src/door/door.ts"
import { Counter } from "../../src/door/counter.ts"
import { ANTHROPIC, type Kind } from "../../src/door/maker.ts"
import { oddName } from "../../src/door/places.ts"
import { SCRATCH } from "./work.ts"

export const WORD = "sk-ant-oat01-made-up-word-of-this-session"
export const OWNER_SIGN_IN = "sk-ant-api-own-SECRET-8888"

/** One certificate for these names, by itself its own maker. */
export function certificate(...names: string[]): { key: string; cert: string } {
  const dir = path.join(SCRATCH, `cert-${randomBytes(5).toString("hex")}`)
  fs.mkdirSync(dir, { recursive: true })
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=made-up", "-addext", `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}`, "-keyout", path.join(dir, "k"), "-out", path.join(dir, "c")], { stdio: "ignore" })
    return { key: fs.readFileSync(path.join(dir, "k"), "utf8"), cert: fs.readFileSync(path.join(dir, "c"), "utf8") }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export interface Asked {
  url: string
  method: string
  body: string
  headers: http.IncomingHttpHeaders
}
export interface Net6 extends DoorNet {
  /** Name → its addresses, or something that gives them anew each time. */
  names: Map<string, string[] | (() => string[])>
  /** `address:port` → a port of this computer. */
  at: Map<string, number>
  dialed: string[]
  looked: string[]
}
export interface Lab {
  net: Net6
  dir: string
  /** An encrypted site for one name; `asked` is what it was asked. */
  site(name: string, address: string, answer?: http.RequestListener, port?: number): Promise<{ asked: Asked[]; connections: () => number }>
  /** A plain one, of bytes. */
  plain(name: string, address: string, port: number, on: (s: net.Socket) => void): Promise<{ connections: () => number }>
  /** An encrypted one, of bytes. */
  bytes(name: string, address: string, on: (s: tls.TLSSocket) => void, port?: number): Promise<{ connections: () => number }>
  door(kind: Kind, o?: Partial<DoorOptions>): Promise<{ door: Door; path: string; counter: Counter }>
  close(): Promise<void>
}

export async function makeLab(...names: string[]): Promise<Lab> {
  const dir = path.join(SCRATCH, `d-${randomBytes(4).toString("hex")}`)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const made = certificate("api.anthropic.com", ...names)
  const nw: Net6 = {
    names: new Map(), at: new Map(), dialed: [], looked: [], ca: made.cert,
    async resolve(name) {
      nw.looked.push(name)
      const a = nw.names.get(name) ?? []
      return typeof a === "function" ? a() : [...a]
    },
    dial(address, port) {
      nw.dialed.push(`${address}:${port}`)
      const to = nw.at.get(`${address}:${port}`)
      if (to === undefined) {
        const s = new net.Socket()
        setImmediate(() => s.destroy())
        return s
      }
      return net.connect({ host: "127.0.0.1", port: to, allowHalfOpen: true })
    },
  }
  const servers: net.Server[] = []
  const doors: Door[] = []
  const socks = new Set<net.Socket>()
  const listen = async (s: net.Server, name: string, address: string, port: number): Promise<() => number> => {
    let n = 0
    s.on("connection", (c: net.Socket) => {
      n++
      socks.add(c)
      c.on("close", () => socks.delete(c))
      c.on("error", () => {})
    })
    servers.push(s)
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done))
    if (!nw.names.has(name)) nw.names.set(name, [address])
    nw.at.set(`${address}:${port}`, (s.address() as net.AddressInfo).port)
    return () => n
  }
  return {
    net: nw, dir,
    async site(name, address, answer = (_q, r) => void r.end("hello from the site"), port = 443) {
      const asked: Asked[] = []
      const s = https.createServer({ key: made.key, cert: made.cert }, (q, r) => {
        const parts: Buffer[] = []
        q.on("data", (b: Buffer) => parts.push(b))
        q.on("end", () => {
          asked.push({ method: q.method!, url: q.url!, headers: q.headers, body: Buffer.concat(parts).toString() })
          answer(q, r)
        })
      })
      s.on("tlsClientError", () => {})
      return { asked, connections: await listen(s, name, address, port) }
    },
    async plain(name, address, port, on) {
      return { connections: await listen(net.createServer({ allowHalfOpen: true }, on), name, address, port) }
    },
    async bytes(name, address, on, port = 443) {
      const s = tls.createServer({ key: made.key, cert: made.cert, allowHalfOpen: true } as tls.TlsOptions, on)
      s.on("tlsClientError", () => {})
      return { connections: await listen(s, name, address, port) }
    },
    async door(kind, o = {}) {
      const p = path.join(dir, `${randomBytes(3).toString("hex")}.sock`)
      const counter = o.counter ?? new Counter({ odd: (n) => oddName(n, (o.reach ?? []).map((r) => r.name)), before: () => false })
      const door = await openDoor({
        path: p, kind, reach: [], code: null, word: WORD, maker: ANTHROPIC, signIn: () => ({ name: "ANTHROPIC_AUTH_TOKEN", value: OWNER_SIGN_IN }),
        own: () => ({ own: ["127.0.0.0/8", "::1", "192.168.6.7", "172.17.0.0/16", "2620:4f:8000::7"], homePublic: ["192.175.48.142"] }), net: nw, counter, openingMs: 400, ...o,
      })
      doors.push(door)
      return { door, path: p, counter }
    },
    async close() {
      for (const d of doors) await d.close()
      for (const s of socks) s.destroy()
      await Promise.all(servers.map((s) => new Promise((done) => s.close(done))))
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Says a line at the door, as the porch does; what it answers, and the connection. */
export function line(p: string, say: object, first?: Buffer): Promise<{ a: Record<string, unknown> | null; s: net.Socket }> {
  return new Promise((done, fail) => {
    const s = net.connect({ path: p, allowHalfOpen: true })
    let got = Buffer.alloc(0)
    const read = (b: Buffer) => {
      got = Buffer.concat([got, b])
      const end = got.indexOf(10)
      if (end < 0) return
      s.off("data", read)
      s.pause()
      if (got.length > end + 1) s.unshift(got.subarray(end + 1))
      done({ a: JSON.parse(got.subarray(0, end).toString()) as Record<string, unknown>, s })
    }
    s.on("data", read)
    s.on("error", () => done({ a: null, s }))
    s.on("close", () => done({ a: null, s }))
    s.on("connect", () => s.write(Buffer.concat([Buffer.from(`${JSON.stringify(say)}\n`), first ?? Buffer.alloc(0)])))
    setTimeout(() => fail(new Error("the door said nothing")), 10_000).unref()
  })
}

/** Everything that comes until the connection is over. */
export function rest(s: net.Socket, ms = 30_000): Promise<string> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    const end = () => done(Buffer.concat(parts).toString("latin1"))
    s.on("data", (b: Buffer) => parts.push(b))
    s.on("close", end)
    s.on("end", end)
    setTimeout(end, ms).unref()
    if (s.destroyed) end()
    s.resume()
  })
}

export interface Answer {
  body: string
  status: number
  headers: http.IncomingHttpHeaders
}
/** One plain request over a connection the door has. */
export async function plainAsk(p: string, say: object, o: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer }): Promise<Answer> {
  const { a, s } = await line(p, say)
  if (a?.ok !== true) return { status: 0, headers: {}, body: JSON.stringify(a) }
  return new Promise((done) => {
    const r = http.request({ createConnection: () => s, method: o.method ?? "GET", path: o.path, headers: { connection: "close", ...(o.body !== undefined ? { "content-length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers } }, (m) => {
      const parts: Buffer[] = []
      m.on("data", (b: Buffer) => parts.push(b))
      m.on("end", () => done({ status: m.statusCode!, headers: m.headers, body: Buffer.concat(parts).toString() }))
      m.on("error", () => done({ status: -1, headers: {}, body: "" }))
    })
    r.on("error", () => done({ status: -1, headers: {}, body: "" }))
    r.on("socket", () => setImmediate(() => s.resume()))
    r.end(o.body)
  })
}
/** A request to the maker, as the agent inside makes it. */
export const toMaker = (p: string, body: unknown, o: { path?: string; method?: string; headers?: Record<string, string>; word?: string; /** What the agent was told its maker is called. */ host?: string } = {}): Promise<Answer> =>
  plainAsk(p, { t: "maker" }, {
    method: o.method ?? "POST", path: o.path ?? "/v1/messages?beta=true", ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    headers: { host: o.host ?? "api.anthropic.com", authorization: `Bearer ${o.word ?? WORD}`, "content-type": "application/json", ...o.headers },
  })
export const ASK = { model: "claude-x", max_tokens: 10, messages: [{ role: "user", content: "hello" }] }

/** The first message a real program sends for this name. */
export function opening(name: string | null): Promise<Buffer> {
  return new Promise((done) => {
    const parts: Buffer[] = []
    const d = new Duplex({
      read() {},
      write(b: Buffer, _e, next) {
        parts.push(b)
        next()
        setImmediate(() => done(Buffer.concat(parts)))
      },
    })
    const s = tls.connect({ socket: d, ...(name === null ? {} : { servername: name }), rejectUnauthorized: false })
    s.on("error", () => {})
  })
}
/** The same first message with one more extension in it. */
export function withExtension(hello: Buffer, type: number, body: Buffer): Buffer {
  const b = hello
  let at = 9 + 2 + 32
  at += 1 + b[at]!
  at += 2 + b.readUInt16BE(at)
  at += 1 + b[at]!
  const ext = Buffer.alloc(4)
  ext.writeUInt16BE(type, 0)
  ext.writeUInt16BE(body.length, 2)
  const all = Buffer.concat([b.subarray(at + 2), ext, body])
  const len = Buffer.alloc(2)
  len.writeUInt16BE(all.length, 0)
  const out = Buffer.concat([b.subarray(0, at), len, all])
  out.writeUInt16BE(out.length - 5, 3)
  out.writeUIntBE(out.length - 9, 6, 3)
  return out
}
/** What the extension that names the site holds. */
export function namesBody(...names: string[]): Buffer {
  const items = names.map((n) => Buffer.concat([Buffer.from([0, 0, n.length]), Buffer.from(n)]))
  const all = Buffer.concat(items)
  const len = Buffer.alloc(2)
  len.writeUInt16BE(all.length, 0)
  return Buffer.concat([len, all])
}

/** An encrypted request through the door to a place, as a program inside makes it. */
export async function siteAsk(p: string, name: string, o: { servername?: string; host?: string; port?: number; path?: string } = {}): Promise<Answer | null> {
  const { a, s } = await line(p, { t: "connect", to: name, port: o.port ?? 443 })
  if (a?.ok !== true) return null
  return new Promise((done) => {
    const t = tls.connect({ socket: s, servername: o.servername ?? name, rejectUnauthorized: false })
    t.on("error", () => done(null))
    s.on("close", () => done(null))
    t.on("secureConnect", () => {
      const r = http.request({ createConnection: () => t, path: o.path ?? "/", headers: { host: o.host ?? name, connection: "close" } }, (m) => {
        const parts: Buffer[] = []
        m.on("data", (b: Buffer) => parts.push(b))
        m.on("end", () => done({ status: m.statusCode!, headers: m.headers, body: Buffer.concat(parts).toString() }))
      })
      r.on("error", () => done(null))
      r.end()
    })
  })
}
export const until = async (ok: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error("it never came to be")
    await new Promise((r) => setTimeout(r, 5))
  }
}
