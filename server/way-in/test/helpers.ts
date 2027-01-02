/**
 * Test tools: a clock and timer that move when told, state folders (removed after), a way in
 * on loopback with a recording live core, made-up devices (keys, and the certificates they write themselves), and clients over real TLS.
 */
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { request as httpsRequest } from "node:https"
import { createConnection } from "node:net"
import { connect as tlsConnect, type TLSSocket } from "node:tls"
import { generateKeyPairSync, sign, X509Certificate, type KeyObject } from "node:crypto"
import WebSocket from "ws"
import { openServerStorage, realDisk, type ServerStorage, type OwnerNotice } from "../../storage/src/index.ts"
import { bits, explicit, oid, seq, set, smallInt, time, utf8 } from "../src/der.ts"
import { createWayIn, type WayIn, type WayInHost } from "../src/way-in.ts"
import type { AppFile, LiveEnd, LiveSocket, ServerInfo } from "../src/ports.ts"
import type { WayInNotice } from "../src/notices.ts"
import { OID, fingerprintOf } from "../src/x509.ts"
import { PLACE as SCRATCH } from "../../../test/place.ts"

export { SCRATCH }

export const T0 = 1_797_238_800_000

/** A clock and timer together: `advance` moves time and runs what fell due, in order. */
export class FakeTime {
  t: number
  #timers: { at: number; fn: () => void; id: number }[] = []
  #next = 0
  /** Told of each timer taken back. */
  onCancel: (() => void) | null = null
  constructor(t = T0) {
    this.t = t
  }
  now(): number {
    return this.t
  }
  after(ms: number, fn: () => void): () => void {
    const id = this.#next++
    this.#timers.push({ at: this.t + ms, fn, id })
    return () => {
      this.onCancel?.()
      this.#timers = this.#timers.filter((x) => x.id !== id)
    }
  }
  /** How many timers are set to go off `ms` from now: what the code waits for at the moment. */
  waiting(ms: number): number {
    return this.#timers.filter((x) => x.at - this.t === ms).length
  }
  /** Moves time without running timers (they move with it): for leaps of days or years. */
  jump(ms: number): void {
    this.t += ms
    for (const x of this.#timers) x.at += ms
  }
  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      this.#timers.sort((a, b) => a.at - b.at || a.id - b.id)
      const due = this.#timers[0]
      if (!due || due.at > end) break
      this.#timers.shift()
      this.t = due.at
      due.fn()
    }
    this.t = end
  }
}

export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  await fsp.mkdir(SCRATCH, { recursive: true })
  const dir = await fsp.mkdtemp(path.join(SCRATCH, "t-"))
  return { dir, cleanup: () => fsp.rm(dir, { recursive: true, force: true }) }
}

export async function openStorage(root: string, time: FakeTime, phoneWayIn = true): Promise<{ storage: ServerStorage; notices: OwnerNotice[] }> {
  await fsp.mkdir(root, { recursive: true, mode: 0o700 })
  await fsp.chmod(root, 0o700)
  const notices: OwnerNotice[] = []
  const o = await openServerStorage({ root, disk: realDisk, clock: time, notify: (n) => notices.push(n), settings: { projectsFolder: "/nowhere/projects", phoneWayIn } })
  if (!o.ok) throw new Error("storage refused: " + o.check.says)
  return { storage: o.storage, notices }
}

/** A live core that records what happens. */
export class LiveRecorder {
  sockets: { socket: LiveSocket; frames: (string | Uint8Array)[]; closed: number | null }[] = []
  open = (socket: LiveSocket): LiveEnd => {
    const rec = { socket, frames: [] as (string | Uint8Array)[], closed: null as number | null }
    this.sockets.push(rec)
    return {
      frame: (d) => {
        rec.frames.push(d)
        if (d === "echo") socket.send("echo:" + socket.deviceId)
      },
      closed: (code) => {
        rec.closed = code
      },
    }
  }
}

export interface Harness {
  wayIn: WayIn
  port: number
  storage: ServerStorage
  time: FakeTime
  notices: WayInNotice[]
  ownerNotices: OwnerNotice[]
  live: LiveRecorder
  root: string
  dir: string
  adminPath: string
  stop(): Promise<void>
  /** Stops this way in and starts a fresh one on the same state folder (a restart), on the same port. */
  restart(): Promise<Harness>
}

export interface HarnessOptions {
  appFile?: AppFile | null
  judgeSource?: (remote: string | undefined) => boolean
  phoneWayIn?: boolean
  dir?: string
  time?: FakeTime
  port?: number
  interfaces?: () => Record<string, { address: string; family: string; internal: boolean }[]>
  admin?: boolean
  serverName?: string
  machine?: ServerInfo["machine"]
}

/** An app id for the page's hand-over; made up, as the real one is the owner's. */
export const TEST_APP_ID = "test.nebrio.app"
/** A time limit for a test that starts a server: far more than it needs, so that a hang shows as its failure. */
export const SERVER_TEST = { timeout: 20_000 } as const

export async function startWayIn(o: HarnessOptions = {}): Promise<Harness> {
  const own = o.dir === undefined ? await tempDir() : null
  const dir = o.dir ?? own!.dir
  const time = o.time ?? new FakeTime()
  const root = path.join(dir, "state")
  const { storage, notices: ownerNotices } = await openStorage(root, time, o.phoneWayIn ?? true)
  const notices: WayInNotice[] = []
  const live = new LiveRecorder()
  const adminPath = path.join(dir, "run", "admin.sock")
  const host: WayInHost = {
    clock: time,
    timer: time,
    interfaces: o.interfaces ?? (() => ({ lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }], eth0: [{ address: "192.168.6.41", family: "IPv4", internal: false }] })),
    storage,
    appFile: () => o.appFile ?? null,
    tell: (n) => notices.push(n),
    server: { name: () => o.serverName ?? "attic-box", version: "1.0.0", machine: o.machine ?? "linux" },
    port: o.port ?? 0,
    bindHost: "127.0.0.1",
    adminSocketPath: o.admin === false ? null : adminPath,
    openLive: live.open,
    androidPackage: TEST_APP_ID,
  }
  if (o.judgeSource) host.judgeSource = o.judgeSource
  const wayIn = createWayIn(host)
  const status = await wayIn.start()
  const port = status.kind === "on" ? status.port : 0
  const h: Harness = {
    wayIn, port, storage, time, notices, ownerNotices, live, root, dir, adminPath,
    async stop() {
      await wayIn.stop()
      await storage.idle()
      if (own) await own.cleanup()
    },
    async restart() {
      await wayIn.stop()
      await storage.idle()
      return startWayIn({ ...o, dir, time, port })
    },
  }
  return h
}

/** Runs a test with a way in of its own, stopped and cleared away after it whatever happened. */
export async function withWayIn(o: HarnessOptions, fn: (h: Harness) => Promise<void>): Promise<void> {
  const h = await startWayIn(o)
  try {
    await fn(h)
  } finally {
    await h.stop()
  }
}

/**
 * Damages the list of devices with its copy, and has it read again: broken (STORAGE §2.3). What is returned puts the list back as it was; each
 * goes by the owner's own command.
 */
export async function breakList(h: Harness): Promise<() => Promise<void>> {
  await h.storage.idle()
  const list = path.join(h.root, "devices.json")
  const good = await fsp.readFile(list)
  const reload = async (is: "broken" | "ok"): Promise<void> => assert.equal((await adminOnce(h.adminPath, { cmd: "reload_devices" })).deviceList, is)
  for (const file of [list, `${list}.prev`]) await fsp.writeFile(file, "{damaged", { mode: 0o600 })
  await reload("broken")
  return async () => {
    await fsp.writeFile(list, good, { mode: 0o600 })
    await reload("ok")
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Made-up devices.

export interface DeviceKeys {
  privateKey: KeyObject
  publicKey: KeyObject
  keyPem: string
  spki: Uint8Array
}

export function deviceKeys(curve = "prime256v1"): DeviceKeys {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: curve })
  return { privateKey, publicKey, keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), spki: new Uint8Array(publicKey.export({ type: "spki", format: "der" })) }
}

/** A certificate a device writes for its key itself, as the app does before it has one from a server (PROTOCOL §2.2). It vouches for nothing. */
export function selfMade(k: DeviceKeys, { spki = k.spki, signer = k.privateKey, from = Date.UTC(2020, 0, 1), until = Date.UTC(2049, 0, 1) }: { spki?: Uint8Array; signer?: KeyObject; from?: number; until?: number } = {}): X509Certificate {
  const signedWith = seq(oid(OID.ecdsaWithSha256))
  const nobody = seq(set(seq(oid(OID.commonName), utf8("a device"))))
  const body = seq(explicit(0, smallInt(2)), smallInt(1), signedWith, nobody, seq(time(from), time(until)), nobody, spki)
  return new X509Certificate(seq(body, signedWith, bits(sign("sha256", body, signer))))
}

/** What a connection is opened with by a device that has only its key. */
export const byKey = (k: DeviceKeys): { key: string; cert: string } => ({ key: k.keyPem, cert: selfMade(k).toString() })

// ---------------------------------------------------------------------------------------------------------------------
// Clients over real TLS.

export interface Answer {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
  text: string
  json(): any
  serverFingerprint: string
}

export interface Ask {
  method?: string
  path: string
  headers?: Record<string, string>
  body?: string | Buffer
  key?: string
  cert?: string
}

export function ask(port: number, a: Ask): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(a.headers ?? {}) }
    if (a.body !== undefined) headers["content-type"] ??= "application/json"
    const req = httpsRequest({
      host: "127.0.0.1", port, method: a.method ?? "GET", path: a.path, headers, rejectUnauthorized: false, agent: false,
      ...(a.key ? { key: a.key } : {}), ...(a.cert ? { cert: a.cert } : {}),
    }, (res) => {
      const parts: Buffer[] = []
      res.on("data", (c: Buffer) => parts.push(c))
      res.on("end", () => {
        const body = Buffer.concat(parts)
        const sock = res.socket as TLSSocket
        const pc = sock.getPeerCertificate?.(true)
        resolve({
          status: res.statusCode ?? 0, headers: res.headers, body, text: body.toString("utf8"),
          json: () => JSON.parse(body.toString("utf8")),
          serverFingerprint: pc && pc.raw ? fingerprintOf(pc.raw) : "",
        })
      })
      res.on("error", reject)
    })
    req.on("error", reject)
    if (a.body !== undefined) req.end(a.body)
    else req.end()
  })
}

export interface MadeUpDevice {
  appMark: string
  name: string
  model: string
  platform: string
}

export function pairBody(code: string, { protocol = 1, ...device }: Partial<MadeUpDevice & { protocol: number }> = {}): string {
  const { appMark = "app-5d2e9a41c7f0", name = "Pantry phone", model = "Larkspur L2", platform = "android" } = device
  // An app's mark has 20 characters; the tests' short ones are filled up.
  return JSON.stringify({ protocol, code, device: { appMark: appMark.slice(0, 20).padEnd(20, "0"), name, model, platform } })
}

export interface PairedDevice {
  deviceId: string
  keys: DeviceKeys
  certificateText: string
  certDer: Buffer
  fingerprint: string
  notAfter: number
}

const paired = (deviceId: string, keys: DeviceKeys, answer: { certificate: string; notAfter: number }): PairedDevice => {
  const certDer = Buffer.from(answer.certificate, "base64")
  return { deviceId, keys, certDer, certificateText: new X509Certificate(certDer).toString(), fingerprint: fingerprintOf(certDer), notAfter: answer.notAfter }
}

/** One question with a code, asked with this key. */
export const join = (h: Pick<Harness, "port">, code: string, keys: DeviceKeys, o: Partial<MadeUpDevice & { protocol: number }> = {}): Promise<Answer> =>
  ask(h.port, { method: "POST", path: "/v1/join", body: pairBody(code, o), ...byKey(keys) })

/** Pairs a made-up device: shows a code and brings it. */
export async function pairDevice(h: Harness, { keys = deviceKeys(), ...o }: Partial<MadeUpDevice & { keys: DeviceKeys }> = {}): Promise<PairedDevice> {
  const shown = h.wayIn.showPairing()
  if (!shown.ok) throw new Error("no code")
  const p = await join(h, shown.shown.code, keys, o)
  if (p.status !== 200) throw new Error("pair " + p.status + " " + p.text)
  return paired(p.json().deviceId, keys, p.json())
}

/** The next certificate, asked for with the one it has or, `by`, with another for its key. */
export async function renew(h: Pick<Harness, "port">, d: PairedDevice, by: { key: string; cert: string } = asDevice(d)): Promise<PairedDevice> {
  const c = await ask(h.port, { method: "POST", path: "/v1/certificate", ...by })
  if (c.status !== 200) throw new Error("certificate " + c.status + " " + c.text)
  return paired(d.deviceId, d.keys, c.json())
}

export function asDevice(d: PairedDevice): { key: string; cert: string } {
  return { key: d.keys.keyPem, cert: d.certificateText }
}

/** Opens a WebSocket; resolves with it open, or with how it was refused or closed. */
export function openSocket(port: number, p: string, o: { key?: string; cert?: string } = {}): Promise<{ ws: WebSocket; refused?: { status: number; body: string } }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}${p}`, { rejectUnauthorized: false, ...(o.key ? { key: o.key } : {}), ...(o.cert ? { cert: o.cert } : {}), perMessageDeflate: false })
    ws.on("unexpected-response", (_req, res) => {
      const parts: Buffer[] = []
      res.on("data", (c: Buffer) => parts.push(c))
      res.on("end", () => resolve({ ws, refused: { status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8") } }))
    })
    ws.on("open", () => resolve({ ws }))
    ws.on("error", (e) => reject(e))
  })
}

export function closedWith(ws: WebSocket): Promise<number> {
  if (ws.readyState === ws.CLOSED) return Promise.resolve(-1)
  return new Promise((resolve) => ws.once("close", (code: number) => resolve(code)))
}

/** Raw TLS to the way in: for sending bytes by hand. */
export function rawTls(port: number, o: { key?: string; cert?: string } = {}): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const s = tlsConnect({ host: "127.0.0.1", port, rejectUnauthorized: false, ...(o.key ? { key: o.key } : {}), ...(o.cert ? { cert: o.cert } : {}) }, () => resolve(s))
    s.on("error", reject)
  })
}

/** What arrives on a socket until it closes (or `ms` passes), and whether it closed. */
export function untilClosed(s: { on(e: string, f: (...a: any[]) => void): unknown; destroy(): void }, ms: number): Promise<{ data: Buffer; closed: boolean; afterMs: number }> {
  const start = Date.now()
  return new Promise((resolve) => {
    const parts: Buffer[] = []
    let done = false
    const finish = (closed: boolean): void => {
      if (done) return
      done = true
      clearTimeout(t)
      resolve({ data: Buffer.concat(parts), closed, afterMs: Date.now() - start })
    }
    const t = setTimeout(() => {
      finish(false)
      s.destroy()
    }, ms)
    s.on("data", (c: Buffer) => parts.push(Buffer.from(c)))
    s.on("close", () => finish(true))
    s.on("error", () => finish(true))
  })
}

/** Sends one line to the owner's socket and collects answer lines until `count` arrived. */
export function admin(pathName: string, command: Record<string, unknown>, count = 1): Promise<{ lines: any[]; socket: ReturnType<typeof createConnection> }> {
  return new Promise((resolve, reject) => {
    const s = createConnection({ path: pathName })
    let buf = ""
    const lines: any[] = []
    s.setEncoding("utf8")
    s.on("error", reject)
    s.on("data", (c: string) => {
      buf += c
      let nl: number
      while ((nl = buf.indexOf("\n")) >= 0) {
        lines.push(JSON.parse(buf.slice(0, nl)))
        buf = buf.slice(nl + 1)
        if (lines.length === count) resolve({ lines, socket: s })
      }
    })
    s.on("connect", () => s.write(JSON.stringify(command) + "\n"))
  })
}

export async function adminOnce(pathName: string, command: Record<string, unknown>): Promise<any> {
  const r = await admin(pathName, command)
  r.socket.destroy()
  return r.lines[0]
}

/** Waits for something that comes over a socket; a hang is the test's failure. */
export async function until(what: () => boolean, name = "what was waited for"): Promise<void> {
  const end = Date.now() + 5000
  while (!what()) {
    if (Date.now() > end) throw new Error(`${name} didn't come`)
    await sleep(2)
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
