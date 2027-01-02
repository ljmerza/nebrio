/**
 * A made-up phone for the tests: pins the server's certificate from the pairing link, pairs with the code over a line it
 * opened with its own key, then opens the live connection with the certificate it was given for that key, says hello, and
 * sends requests and waits for their answers.
 */
import { createHash, randomBytes } from "node:crypto"
import https from "node:https"
import { WebSocket } from "ws"
import { newKeys, selfMade } from "../../../../test/network/certificates.ts"

export interface Link {
  name: string
  code: string
  fingerprint: string
  addresses: string[]
}

/** Reads a pairing link's fragment (PROTOCOL §2.1). */
export function readLink(link: string): Link {
  const frag = new URLSearchParams(link.slice(link.indexOf("#") + 1))
  return { name: frag.get("name") ?? "", code: frag.get("code") ?? "", fingerprint: frag.get("proof") ?? "", addresses: (frag.get("at") ?? "").split(",").filter(Boolean) }
}

function pem(der: Uint8Array, label: string): string {
  const b = Buffer.from(der).toString("base64").replace(/.{64}/g, "$&\n")
  return `-----BEGIN ${label}-----\n${b}${b.endsWith("\n") ? "" : "\n"}-----END ${label}-----\n`
}

export interface Reply {
  body: Buffer
  json(): any
  status: number
  headers: Record<string, string | string[] | undefined>
}

/** One HTTPS request with the server's certificate pinned by fingerprint (and the device's own when it has one). */
export function request(o: { port: number; fingerprint: string; method: string; path: string; body?: Buffer | string; headers?: Record<string, string>; cert?: { keyPem: string; certificateText: string } }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: "127.0.0.1",
        port: o.port,
        method: o.method,
        path: o.path,
        agent: false,
        rejectUnauthorized: false,
        headers: { ...(o.body !== undefined ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(o.body)) } : {}), ...(o.headers ?? {}) },
        ...(o.cert ? { key: o.cert.keyPem, cert: o.cert.certificateText } : {}),
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (c: Buffer) => chunks.push(c))
        res.on("end", () => {
          const body = Buffer.concat(chunks)
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body.toString("utf8")) })
        })
        res.on("error", reject)
      },
    )
    req.on("socket", (s) => {
      s.on("secureConnect", () => {
        const peer = (s as import("node:tls").TLSSocket).getPeerCertificate(false)
        const fp = createHash("sha256").update(peer.raw).digest("hex")
        if (fp !== o.fingerprint) req.destroy(new Error("pin mismatch"))
      })
    })
    req.on("error", reject)
    if (o.body !== undefined) req.write(o.body)
    req.end()
  })
}

/** The two halves of what a device opens a connection with. */
export interface Own { keyPem: string; certificateText: string }

/** A key, and the certificate a device writes for it itself. */
export function ownKey(): Own {
  const { keyPem, pem } = selfMade(newKeys())
  return { keyPem, certificateText: pem }
}

export interface Paired extends Own {
  port: number
  fingerprint: string
  deviceId: string
}

/** Hello, then the code over a line opened with the device's key (PROTOCOL §2.2). With `own` it is a device that has a key already. */
export async function pair(port: number, link: string, name = "Rehearsal Phone", { appMark = `app-${randomBytes(8).toString("hex")}`, own = ownKey() }: { appMark?: string; own?: Own } = {}): Promise<Paired> {
  const l = readLink(link)
  const hello = await request({ port, fingerprint: l.fingerprint, method: "GET", path: "/v1/hello" })
  if (hello.status !== 200) throw new Error(`hello ${hello.status}`)
  const p = await request({
    port, fingerprint: l.fingerprint, method: "POST", path: "/v1/join", cert: own,
    body: JSON.stringify({ protocol: 1, code: l.code, device: { appMark, name, model: "Larkspur L2", platform: "android" } }),
  })
  if (p.status !== 200) throw new Error(`pair ${p.status} ${p.body.toString()}`)
  const a = p.json() as { deviceId: string; certificate: string }
  return { port, fingerprint: l.fingerprint, deviceId: a.deviceId, keyPem: own.keyPem, certificateText: pem(Buffer.from(a.certificate, "base64"), "CERTIFICATE") }
}

export function authed(d: Paired, method: string, path: string, body?: Buffer | string, headers: Record<string, string> = {}): Promise<Reply> {
  return request({ port: d.port, fingerprint: d.fingerprint, method, path, ...(body !== undefined ? { body } : {}), headers, cert: { keyPem: d.keyPem, certificateText: d.certificateText } })
}

/** The live connection, as a phone holds it. */
export class Live {
  readonly ws: WebSocket
  readonly frames: any[] = []
  snapshot: any = null
  closedWith: number | null = null
  #n = 0
  #waiters = new Set<{ test: (f: any) => boolean; resolve: (f: any) => void }>()
  readonly opened: Promise<void>
  readonly closed: Promise<number>

  constructor(d: Paired) {
    this.ws = new WebSocket(`wss://127.0.0.1:${d.port}/v1/live`, {
      rejectUnauthorized: false,
      key: d.keyPem,
      cert: d.certificateText,
    })
    this.ws.on("upgrade", (res) => {
      const s = res.socket as import("node:tls").TLSSocket
      const fp = createHash("sha256").update(s.getPeerCertificate(false).raw).digest("hex")
      if (fp !== d.fingerprint) this.ws.terminate()
    })
    this.opened = new Promise((resolve, reject) => {
      this.ws.once("open", () => {
        this.ws.send(JSON.stringify({ type: "hello", protocol: 1, app: { version: "1.0.0", versionCode: 1000000, platform: "android" } }))
        resolve()
      })
      this.ws.once("error", reject)
    })
    this.closed = new Promise((resolve) => this.ws.once("close", (code) => {
      this.closedWith = code
      resolve(code)
    }))
    this.ws.on("error", () => {})
    this.ws.on("message", (data) => {
      const f = JSON.parse(data.toString())
      this.frames.push(f)
      if (f.type === "snapshot") this.snapshot = f
      for (const w of [...this.#waiters]) if (w.test(f)) {
        this.#waiters.delete(w)
        w.resolve(f)
      }
    })
  }

  /** The next frame (or one already seen, when `seen` is true) that passes the test. */
  wait(test: (f: any) => boolean, ms = 20_000, seen = false): Promise<any> {
    if (seen) {
      const f = this.frames.find(test)
      if (f) return Promise.resolve(f)
    }
    return new Promise((resolve, reject) => {
      const w = { test, resolve: (f: any) => (clearTimeout(t), resolve(f)) }
      const t = setTimeout(() => {
        this.#waiters.delete(w)
        reject(new Error(`no such frame within ${ms} ms; last: ${JSON.stringify(this.frames.slice(-3)).slice(0, 600)}`))
      }, ms)
      this.#waiters.add(w)
    })
  }

  async ask(type: string, fields: Record<string, unknown> = {}, ms = 30_000): Promise<any> {
    const requestId = `r-t${++this.#n}-${Math.random().toString(16).slice(2, 6)}`
    const p = this.wait((f) => f.type === "answer" && f.requestId === requestId, ms)
    this.ws.send(JSON.stringify({ type, requestId, ...fields }))
    return p
  }

  close(): void {
    this.ws.close()
  }
}

export async function connect(d: Paired): Promise<Live> {
  const l = new Live(d)
  await l.opened
  await l.wait((f) => f.type === "snapshot", 10_000, true)
  return l
}
