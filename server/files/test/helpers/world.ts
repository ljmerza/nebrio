/**
 * The test world: a home and a state folder of its own in `test/place.ts` (removed after), the real storage, and this part
 * joined to stand-ins for what other parts give: a way in that takes requests over plain HTTP on a port of the system's choice, a
 * live core that reads and writes every frame with the given codec, sessions, isolated sessions, and the cleaner of `guard.ts`.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as http from "node:http"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import {
  createDispatcher, emptyHandlers, httpStatusOf, writeAnswer, writeEvent, writeHttp, type ChangesTarget, type ChangesView, type Refusal, type SealedCopy, type ServerNotice, type SessionMove,
} from "../../../codec/src/index.ts"
import { openServerStorage, realDisk, systemClock as storageClock, type ServerStorage } from "../../../storage/src/index.ts"
import { createFilesAndWeb, type FilesAndWeb, type FilesAndWebOptions } from "../../src/piece.ts"
import { targetKey, type ChangesFollow, type ConversationAt, type FilesProblem, type HttpReply, type HttpRoute, type IsolatedSession, type JudgedRequest, type RequestContext, type SessionsView } from "../../src/ports.ts"
import type { FolderPlace } from "../../src/folders.ts"
import { useGuard } from "../../src/guard.ts"
import { LOOK } from "../../src/values.ts"
import { certificate, type MadeCertificate } from "./certificate.ts"
import * as guard from "./guard.ts"
import { PLACE } from "../../../../test/place.ts"

// For whatever a test calls straight.
useGuard(guard)
export const THREADS: FilesAndWebOptions["threads"] = { changes: new URL("./changes-thread.ts", import.meta.url), work: new URL("./work-thread.ts", import.meta.url) }

const here = path.dirname(fileURLToPath(import.meta.url))
export const WORK = path.resolve(here, "..", "..")
export const FIXTURES = fileURLToPath(new URL("../../../../contract/fixtures", import.meta.url))

export function sample<T = any>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), "utf8")) as T
}

/** A fresh folder; the caller removes it. */
export async function scratch(): Promise<string> {
  return fsp.mkdtemp(path.join(PLACE, "t-"))
}

export async function removeScratch(dir: string): Promise<void> {
  const walk = async (p: string) => {
    // Folders a test closed (chmod 000) are opened again so they can be removed.
    try {
      const st = await fsp.lstat(p)
      if (st.isDirectory()) {
        await fsp.chmod(p, 0o755).catch(() => {})
        for (const n of await fsp.readdir(p)) await walk(path.join(p, n))
      }
    } catch {
      // gone
    }
  }
  await walk(dir)
  await fsp.rm(dir, { recursive: true, force: true })
}

/** A clock tests can move. */
export class TestClock {
  t: number
  constructor(t = Date.now()) {
    this.t = t
  }
  now = () => this.t
  advance(ms: number) {
    this.t += ms
  }
}

export interface Device extends MadeCertificate {
  deviceId: string
  /** Stands for its certificate in this made-up way in. */
  word: string
}

export interface HttpAnswer {
  body: Buffer
  json(): any
  status: number
  headers: Record<string, string | string[] | undefined>
}

export interface World {
  root: string
  home: string
  projects: string
  stateRoot: string
  claude: string
  codex: string
  storage: ServerStorage
  port: number
  piece: FilesAndWeb
  clock: TestClock
  problems: FilesProblem[]
  /** What every device would be told of the server's own files. */
  notices: ServerNotice[]
  places: FolderPlace[]
  sessions: Map<string, { folder: string; jobId?: string; at?: ConversationAt | null; moved?: SessionMove }>
  /** What the isolated sessions say, and what they were told of their copies. */
  isolated: Map<string, IsolatedSession>
  copies: { sessionId: string; copy: SealedCopy }[]
  /** Under whose id each session's copy lies: only what stands here is known. */
  lies: Map<string, string>
  devices: Device[]
  /** What went wrong while answering, by the codec's own check: a test looks that there is nothing. */
  badReplies: unknown[]
  addDevice(name?: string): Promise<Device>
  /** These folders, and no others, have a yes, as if each had been asked for. */
  allow(...folders: string[]): Promise<void>
  /** By which device the settings were changed, each time every device was told. */
  told: string[]
  http(method: string, p: string, o?: { device?: Device; headers?: Record<string, string>; body?: Buffer | string }): Promise<HttpAnswer>
  live(device?: Device): Promise<LiveClient>
  /** Stops the piece and makes a new one over the same folders, as after a restart. */
  restart(): Promise<void>
  close(): Promise<void>
}

export interface WorldOptions {
  web?: boolean
  platform?: string
  test?: FilesAndWebOptions["test"]
  /** Threads that do as a test says, in place of the usual ones. */
  threads?: Partial<FilesAndWebOptions["threads"]>
  fs?: FilesAndWebOptions["fs"]
  ownPorts?: number[]
  conversations?: FilesAndWebOptions["conversations"]
  tools?: FilesAndWebOptions["tools"]
  runner?: FilesAndWebOptions["runner"]
  environment?: FilesAndWebOptions["environment"]
}

export async function makeWorld(o: WorldOptions = {}): Promise<World> {
  const root = await fsp.realpath(await scratch())
  try {
    return await build(root, o)
  } catch (e) {
    await removeScratch(root)
    throw e
  }
}

async function build(root: string, o: WorldOptions): Promise<World> {
  const home = path.join(root, "home")
  const projects = path.join(home, "code")
  const stateRoot = path.join(root, "state")
  const claude = path.join(home, ".claude")
  const codex = path.join(home, ".codex")
  for (const d of [home, projects, claude, codex]) await fsp.mkdir(d, { recursive: true })
  const opened = await openServerStorage({ root: stateRoot, disk: realDisk, clock: storageClock, notify: () => {}, settings: { projectsFolder: projects, phoneWayIn: true } })
  if (!opened.ok) throw new Error("storage refused")
  const storage = opened.storage
  const own = certificate("test-box")
  await storage.identity.createCurrent(own.keyPem, own.certificateText)
  const clock = new TestClock()
  const problems: FilesProblem[] = []
  const places: FolderPlace[] = []
  const sessions: World["sessions"] = new Map()
  const isolated: World["isolated"] = new Map()
  const copies: World["copies"] = []
  const lies: World["lies"] = new Map()
  const badReplies: unknown[] = []
  const sessionsView: SessionsView = {
    get: (id) => {
      const s = sessions.get(id)
      return s && !s.moved ? { summary: { project: { folder: s.folder } }, ...(s.jobId ? { jobId: s.jobId } : {}), ...(s.at !== undefined ? { at: s.at } : {}) } : undefined
    },
    movedTo: (id) => sessions.get(id)?.moved ?? null,
  }
  let wayPort = 0
  const notices: ServerNotice[] = []
  const told: string[] = []
  const makePiece = (): FilesAndWeb =>
    createFilesAndWeb({
      home, storage, guard, threads: { ...THREADS, ...o.threads }, agents: { claude, codex }, environment: o.environment ?? {},
      ...(o.platform ? { platform: o.platform } : {}),
      sessions: sessionsView,
      isolated: { get: (id) => isolated.get(id), copyLiesWith: async (id) => lies.get(id), copyChanged: (sessionId, copy) => void copies.push({ sessionId, copy }) },
      tools: o.tools ?? {}, ...(o.runner ? { runner: o.runner } : {}),
      places: () => places,
      computer: () => "attic-box",
      settingsChanged: (by) => told.push(by),
      clock,
      report: (p) => problems.push(p),
      notice: (n) => notices.push(n),
      ...(o.fs ? { fs: o.fs } : {}),
      web: o.web ? { port: 0, bindHost: "127.0.0.1", host: () => "127.0.0.1", ownPorts: () => [wayPort, ...(o.ownPorts ?? [])], judgeSource: () => true } : null,
      ...(o.conversations ? { conversations: o.conversations } : {}),
      ...(o.test ? { test: o.test } : {}),
    })

  const devices: Device[] = []
  const clients: LiveClient[] = []
  let piece = makePiece()
  const server = http.createServer((req, res) => void answer(req, res, piece.routes, devices).catch(() => res.destroy()))
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  wayPort = (server.address() as { port: number }).port
  await piece.start()

  const addDevice = async (name = "Test phone"): Promise<Device> => {
    const deviceId = `dev-${randomBytes(4).toString("hex")}`
    const made = certificate(deviceId)
    const word = randomBytes(32).toString("base64url")
    await storage.devices.add({
      deviceId, appMark: `app-${deviceId}`, name, model: "Quince", platform: "android", pairedAt: Date.now(), keySha256: sha256(word),
      certificate: { fingerprint: made.fingerprint, serial: made.serial, notAfter: made.notAfter },
    })
    const d: Device = { ...made, deviceId, word }
    devices.push(d)
    return d
  }
  await addDevice()

  const world: World = {
    root, home, projects, stateRoot, claude, codex, storage, port: wayPort, get piece() { return piece }, clock, problems, notices, places, sessions, isolated, copies, lies, devices, badReplies, addDevice,
    told,
    allow: async (...folders) => {
      await storage.settings.set("allowedFolders", folders.map((folder) => ({ folder, since: 1, deviceName: "Test phone" })))
    },
    http: (method, p, ho = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port: wayPort, method, path: p, agent: false, headers: { "x-device": (ho.device ?? devices[0]!).word, ...(ho.headers ?? {}) } }, (res) => {
          const chunks: Buffer[] = []
          res.on("data", (c: Buffer) => chunks.push(c))
          res.on("end", () => {
            const body = Buffer.concat(chunks)
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body.toString("utf8")) })
          })
          res.on("error", reject)
        })
        req.on("error", reject)
        req.end(ho.body)
      }),
    live: async (device) => {
      const c = new LiveClient(() => piece, (device ?? devices[0]!).deviceId, badReplies)
      clients.push(c)
      return c
    },
    async restart() {
      for (const c of clients) c.close()
      await piece.stop()
      piece = makePiece()
      await piece.start()
    },
    async close() {
      for (const c of clients) c.close()
      await piece.stop()
      server.closeAllConnections()
      await new Promise<void>((r) => server.close(() => r()))
      await storage.idle()
      await removeScratch(root)
    },
  }
  return world
}

// ---- the way in ------------------------------------------------------------------------------------------------------

class BodyTooLarge extends Error {
  override name = "BodyTooLarge"
}

/** What the way in promises a route: the device known, method and path fitting, a body no longer than was said. */
async function answer(req: http.IncomingMessage, res: http.ServerResponse, routes: readonly HttpRoute[], devices: readonly Device[]): Promise<void> {
  const url = new URL(req.url ?? "/", "http://way-in")
  const device = devices.find((d) => req.headers["x-device"] === d.word)
  const reply: HttpReply = {
    get sent() {
      return res.headersSent
    },
    async send(status, headers, body) {
      res.writeHead(status, headers)
      if (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array)) {
        for await (const part of body) if (!res.write(part)) await new Promise((r) => (res.once("drain", r), res.once("close", r)))
        res.end()
      } else res.end(body)
    },
    json: (status, body) => void res.writeHead(status, { "content-type": "application/json" }).end(body),
    refuse: (refusal: Refusal, status) => void res.writeHead(status ?? httpStatusOf(refusal), { "content-type": "application/json", ...(refusal.retryAfterSeconds !== undefined ? { "retry-after": String(refusal.retryAfterSeconds) } : {}) } as http.OutgoingHttpHeaders).end(writeHttp("http.refusal", refusal as never)),
  }
  if (!device) return void res.writeHead(401).end()
  const route = routes.find((r) => r.method === req.method && (r.path.endsWith("/") ? url.pathname.startsWith(r.path) && !url.pathname.slice(r.path.length).includes("/") : url.pathname === r.path))
  if (!route) return void res.writeHead(404).end()
  const { takes } = route
  const judged: JudgedRequest = {
    device: { deviceId: device.deviceId }, query: url.searchParams, header: (name) => {
      const v = req.headers[name.toLowerCase()]
      return Array.isArray(v) ? v.join(", ") : v
    },
    param: route.path.endsWith("/") ? decodeURIComponent(url.pathname.slice(route.path.length)) : null,
    stream: takes.body === "stream" ? bounded(req, takes.max) : null,
  }
  await route.handle(judged, reply)
}

async function* bounded(req: http.IncomingMessage, max: number): AsyncGenerator<Uint8Array> {
  let n = 0
  for await (const part of req as AsyncIterable<Buffer>) {
    n += part.length
    if (n > max) throw new BodyTooLarge()
    yield part
  }
}

// ---- the live core ---------------------------------------------------------------------------------------------------

/** An app's connection: each request goes through the codec both ways, and what is told in between lands in `frames`. */
export class LiveClient {
  readonly #piece: () => FilesAndWeb
  readonly #deviceId: string
  readonly #bad: unknown[]
  readonly #followed = new Map<string, { follow: ChangesFollow; ends: (() => void)[]; last?: string; open: boolean }>()
  readonly connectionId = `c-${randomBytes(4).toString("hex")}`
  readonly frames: any[] = []
  #n = 0
  #seq = 0

  constructor(piece: () => FilesAndWeb, deviceId: string, bad: unknown[]) {
    this.#piece = piece
    this.#deviceId = deviceId
    this.#bad = bad
  }

  get #context(): RequestContext {
    return { deviceId: this.#deviceId, connectionId: this.connectionId, followChanges: (t, v) => this.#follow(t, v), unfollowChanges: (t) => this.#unfollow(t) }
  }

  #follow(target: ChangesTarget, first: ChangesView): ChangesFollow | null {
    const key = targetKey(target)
    const had = this.#followed.get(key)
    if (had) return had.follow
    if (this.#followed.size >= LOOK.followed) return null
    const one: { follow: ChangesFollow; ends: (() => void)[]; last?: string; open: boolean } = { follow: undefined as never, ends: [], last: JSON.stringify(first), open: true }
    one.follow = {
      connectionId: this.connectionId,
      get open() {
        return one.open
      },
      put: (view) => {
        const text = JSON.stringify(view)
        if (!one.open || text === one.last) return
        one.last = text
        this.frames.push(JSON.parse(writeEvent({ type: "changes_changed", seq: ++this.#seq, target, view } as never)))
      },
      onEnd: (fn) => void one.ends.push(fn),
      end: () => void this.#unfollow(target),
    }
    this.#followed.set(key, one)
    return one.follow
  }

  #unfollow(target: ChangesTarget): boolean {
    const key = targetKey(target)
    const one = this.#followed.get(key)
    if (!one) return false
    this.#followed.delete(key)
    one.open = false
    for (const fn of one.ends) fn()
    return true
  }

  /** Sends a request and waits for its answer. */
  async ask(type: string, fields: Record<string, unknown> = {}, requestId = `r-t-${++this.#n}-${randomBytes(3).toString("hex")}`): Promise<any> {
    const d = createDispatcher({ ...emptyHandlers<RequestContext>(), ...this.#piece().handlers }, {
      // The dispatcher gives up after ten seconds; how fast this computer is while the whole suite runs isn't what is tried here.
      timer: { after: (ms: number, fn: () => void) => { const t = setTimeout(fn, 6 * ms); t.unref(); return () => clearTimeout(t) } } as never,
      onProblem: (p) => this.#bad.push(p),
    })
    const h = await d.handle(JSON.stringify({ type, requestId, ...fields }), this.#context)
    if (h.kind !== "answer") throw new Error(`no answer to ${type}: ${JSON.stringify(h)}`)
    return JSON.parse(writeAnswer({ requestId: h.requestId, to: h.to, seq: ++this.#seq, repeat: false, ...h.reply } as never))
  }

  /** The connection is gone, and with it what it followed. */
  close(): void {
    for (const one of [...this.#followed.values()]) one.follow.end()
  }
}

export function sha256(b: Buffer | string): string {
  return createHash("sha256").update(b).digest("hex")
}

/** Waits for something to be so, and gives it; that it never is fails, by its name. */
export async function until<T>(what: string, look: () => T | undefined | false | null, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 5))) {
    const v = look()
    if (v) return v
    if (Date.now() > end) assert.fail(`never: ${what}`)
  }
}
