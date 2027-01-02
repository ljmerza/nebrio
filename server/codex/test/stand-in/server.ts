/**
 * Plays Codex's app-server; the real one is never started. What it says is in `talk.ts`, with ids of its own for each
 * run. It can be reached as the shared one, by WebSocket at `/rpc` on a Unix socket with as many clients as like, or as
 * a private one, by lines over stdin and stdout.
 *
 * What goes wrong with a real one it can do on request: be slow, say things in another order, hang up, die and come
 * back with the same threads, be of another version. It knows every kind of question.
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import type { Readable, Writable } from "node:stream"
import { WebSocketServer, type WebSocket } from "ws"
import {
  ASIDE, ASIDE_AT_JOINING, COMMAND_ASKED, COMPACT, END, EDIT_ASKED, GOES_ON, HELLO, MADE, MADE_AT, MESSAGE_STARTED, QUESTION, START, THREAD, THREAD_STARTED, TOKENS, TURN, WAITS, WALL,
  command, delta, edit, item, request, spoken, status, substitute, type Frame,
} from "./talk.ts"

export interface Features {
  steer: boolean
  settingsUpdate: boolean
  nameSet: boolean
  loadedList: boolean
  turnsList: boolean
  autoReview: boolean
  accountRead: boolean
  backgroundTerminals: boolean
  /** A message gives back the id it was sent with. */
  clientIds: boolean
  /** `thread/read`. */
  threadRead: boolean
}

export interface StandInOptions {
  version?: string
  features?: Partial<Features>
  /** A pause before each frame it says (ms). */
  delayMs?: number
  /** Between the words of the slow turn (ms). */
  slowMs?: number
  /** Answers a turn/start after the turn's own notifications, says an item's end before its start, `idle` after the end. */
  reorder?: boolean
  /**
   * Answers a start, a resume or a fork with a wider sandbox than asked (a broken or hostile Codex): `true` claims
   * `dangerFullAccess`; an object is the exact sandbox claimed (e.g. `workspaceWrite` for an `ask` thread). Can be set on a
   * running stand-in (`server.o.widen = …`).
   */
  widen?: boolean | Frame
  /** What lasts when the server dies: the threads ("on disk"). Shared between a server and the one that replaces it. */
  store?: Store
  home?: string
  /** What `mcpServerStatus/list` tells, as Codex words it. */
  toolServers?: Frame[]
  /**
   * Whose sign-in this server runs under: the address read when it started, as a process reads a file once; null: nobody's. A function is
   * asked each time, as a server that notices the file changing would. Absent: `account/read` gives an account without an address.
   */
  account?: string | null | (() => string | null)
  /** `account/read`'s whole `account`, when it isn't a subscription's with an address. */
  accountIs?: Frame
  /** The conversation in a file of another of Codex's folders, for a fork by `path`. Absent: this Codex can't. */
  byPath?: (file: string) => ThreadState | undefined
  /** A fork by `path` goes on writing the old file (a Codex that takes it for a resume). */
  forkKeepsFile?: boolean
  /** A start grants trust in its folder by itself unless told not to, as the newest app-server's README says: it writes it into its settings. */
  grantsTrust?: boolean
  /** After a resume the start of each unfinished item is said again ("best effort"). */
  resends?: boolean
  /** The last turns leave out what hasn't finished. */
  hidesUnfinished?: boolean
}

export interface HeldTurn {
  id: string
  status: "completed" | "failed" | "inProgress" | "interrupted"
  items: Frame[]
  error: Frame | null
  startedAt: number | null
  completedAt: number | null
  durationMs: number | null
}

export interface ThreadState {
  id: string
  cwd: string
  name: string | null
  rollout: boolean
  path: string
  model: string
  effort: string | null
  sandboxPolicy: Frame
  approvalPolicy: unknown
  approvalsReviewer: string
  collaborationMode?: Frame
  ephemeral: boolean
  parentThreadId: string | null
  source: unknown
  forkedFromId: string | null
  turns: HeldTurn[]
  /** Every turn/start's params, for the tests to look at. */
  turnStarts: Frame[]
  settingsUpdates: Frame[]
  injected: unknown[]
  steered: string[]
  /** For each turn, the account of the server it ran on. */
  ranUnder: (string | null | undefined)[]
}

export interface Store {
  threads: Map<string, ThreadState>
  /** The person's messages of each turn, as they were taken up. */
  taken: Map<string, Frame[]>
}

export function newStore(): Store {
  return { threads: new Map(), taken: new Map() }
}

export interface Conn {
  id: number
  kind: "socket" | "stdio"
  send(o: Frame): void
  close(): void
  alive: boolean
  /** What this connection sent, and what it was sent. */
  received: Frame[]
  sent: Frame[]
  clientName?: string
}

interface PendingReq {
  id: number
  threadId: string
  turnId?: string
  frame: Frame
  resolve: (result: unknown) => void
  answeredBy?: Conn
}

interface Active {
  turn: HeldTurn
  starter: Conn
  stopped: boolean
  feed?: (text: string) => void
  extra: string[]
  /** The clients' own ids of the messages fed into the turn, by their words. */
  ids: Map<string, unknown>
}

interface Live {
  t: ThreadState
  subscribers: Set<Conn>
  active?: Active
}

const SANDBOX: Record<string, Frame> = {
  "read-only": { type: "readOnly", networkAccess: false },
  "workspace-write": { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
  "danger-full-access": { type: "dangerFullAccess" },
}

let idCounter = 0
/** An id shaped like Codex's (UUID version 7). */
export function newId(): string {
  const t = (Date.now() + idCounter++).toString(16).padStart(12, "0").slice(-12)
  const r = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0")
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-7${r().slice(1)}-${(0x8000 | (Math.random() * 0x3fff)).toString(16)}-${r()}${r()}${r()}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Moves the made-up times to now, as a live server would give them. */
function nowTimes<T>(v: T, delta: number): T {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk)
    if (!x || typeof x !== "object") return x
    const o = x as Frame
    for (const [k, val] of Object.entries(o)) {
      if (typeof val === "number" && /(AtMs|emittedAtMs)$/.test(k) && val > 1e12) o[k] = val + delta
      else if (typeof val === "number" && /^(startedAt|completedAt|createdAt|updatedAt|recencyAt)$/.test(k) && val > 1e9 && val < 1e11) o[k] = val + Math.round(delta / 1000)
      else o[k] = walk(val)
    }
    return o
  }
  return walk(structuredClone(v)) as T
}

export class StandIn {
  readonly o: StandInOptions
  readonly f: Features
  readonly store: Store
  readonly conns = new Set<Conn>()
  /** Every connection there ever was, with what it sent and was sent. */
  readonly allConns: Conn[] = []
  readonly live = new Map<string, Live>()
  /** Commands a thread left running in the background, by thread. */
  readonly background = new Map<string, string[]>()
  readonly pending = new Map<number, PendingReq>()
  /** Answers to server requests that came after the first (for nothing), with who sent them. */
  readonly lateAnswers: { conn: number; id: unknown }[] = []
  readonly answers: { conn: number; id: unknown; result: unknown }[] = []
  #reqId = 0
  #connId = 0
  #http?: http.Server
  #wss?: WebSocketServer
  socketPath?: string
  #dead = false

  constructor(o: StandInOptions = {}) {
    this.o = o
    this.f = { steer: true, settingsUpdate: true, nameSet: true, loadedList: true, turnsList: true, autoReview: true, accountRead: true, backgroundTerminals: true, clientIds: true, threadRead: true, ...(o.features ?? {}) }
    this.store = o.store ?? newStore()
  }

  get version(): string {
    return this.o.version ?? "0.169.0"
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Transports

  listen(socketPath: string): Promise<void> {
    this.socketPath = socketPath
    try {
      fs.unlinkSync(socketPath)
    } catch {
      /* none */
    }
    const server = http.createServer((_req, res) => {
      res.statusCode = 404
      res.end()
    })
    const wss = new WebSocketServer({ server, path: "/rpc" })
    wss.on("connection", (ws: WebSocket) => {
      const c: Conn = {
        id: ++this.#connId,
        kind: "socket",
        alive: true,
        received: [],
        sent: [],
        send: (o) => {
          if (!c.alive) return
          c.sent.push(o)
          ws.send(JSON.stringify(o))
        },
        close: () => {
          if (!c.alive) return
          c.alive = false
          ws.terminate()
          this.#gone(c)
        },
      }
      this.conns.add(c)
      this.allConns.push(c)
      ws.on("message", (data) => this.#receive(c, String(data)))
      ws.on("close", () => {
        if (!c.alive) return
        c.alive = false
        this.#gone(c)
      })
      ws.on("error", () => {})
    })
    this.#http = server
    this.#wss = wss
    return new Promise((resolve, reject) => {
      server.once("error", reject)
      server.listen(socketPath, () => resolve())
    })
  }

  attachStdio(input: Readable, output: Writable): Conn {
    let buf = ""
    const c: Conn = {
      id: ++this.#connId,
      kind: "stdio",
      alive: true,
      received: [],
      sent: [],
      send: (o) => {
        if (!c.alive) return
        c.sent.push(o)
        output.write(JSON.stringify(o) + "\n")
      },
      close: () => {
        c.alive = false
        this.#gone(c)
      },
    }
    this.conns.add(c)
    this.allConns.push(c)
    input.setEncoding?.("utf8")
    input.on("data", (chunk: string) => {
      buf += chunk
      let i: number
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        if (line.trim()) this.#receive(c, line)
      }
    })
    input.on("end", () => c.close())
    return c
  }

  /** Says a frame (a notification or a request, as `talk.ts` has them) to a thread's subscribers, as Codex would. */
  inject(threadId: string, f: Frame): void {
    const l = this.live.get(threadId)
    if (l) this.#toSubscribers(l, f)
  }

  /** Every client loses its connection; the server and its threads go on (a turn keeps running). */
  dropConnections(): void {
    for (const c of [...this.conns]) c.close()
  }

  /** The server dies: connections end, loaded threads are let go, running turns stop where they are. */
  async die(): Promise<void> {
    this.#dead = true
    for (const l of this.live.values()) if (l.active) l.active.stopped = true
    for (const p of this.pending.values()) p.resolve(undefined)
    this.pending.clear()
    for (const c of [...this.conns]) c.close()
    this.live.clear()
    await this.close()
  }

  #closing?: Promise<void>

  close(): Promise<void> {
    this.#closing ??= this.#close()
    return this.#closing
  }

  async #close(): Promise<void> {
    this.#dead = true
    for (const c of [...this.conns]) c.close()
    for (const l of this.live.values()) if (l.active) l.active.stopped = true
    for (const p of this.pending.values()) p.resolve(undefined)
    this.pending.clear()
    for (const ws of this.#wss?.clients ?? []) ws.terminate()
    this.#http?.closeAllConnections?.()
    await new Promise<void>((r) => (this.#wss ? this.#wss.close(() => r()) : r()))
    await new Promise<void>((r) => (this.#http ? this.#http.close(() => r()) : r()))
    if (this.socketPath) {
      try {
        fs.unlinkSync(this.socketPath)
      } catch {
        /* gone */
      }
    }
  }

  #gone(c: Conn): void {
    this.conns.delete(c)
    for (const l of this.live.values()) l.subscribers.delete(c)
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Saying things

  async #say(c: Conn, o: Frame): Promise<void> {
    if (this.o.delayMs) await sleep(this.o.delayMs)
    c.send(o)
  }

  #toSubscribers(l: Live, o: Frame): void {
    for (const c of l.subscribers) c.send(structuredClone(o))
  }

  #toAll(o: Frame): void {
    for (const c of this.conns) c.send(structuredClone(o))
  }

  #error(c: Conn, id: unknown, message: string, code = -32600): void {
    c.send({ error: { code, message }, id })
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Receiving

  #receive(c: Conn, text: string): void {
    let m: Frame
    try {
      m = JSON.parse(text)
    } catch {
      return
    }
    c.received.push(m)
    const id = m.id
    const method = typeof m.method === "string" ? m.method : undefined
    if (method === undefined && (typeof id === "number" || typeof id === "string")) {
      this.#answerFromClient(c, id, m)
      return
    }
    if (method === undefined) return
    if (id === undefined) return // a notification (`initialized`)
    const params = (m.params ?? {}) as Frame
    void this.#request(c, id, method, params).catch(() => this.#error(c, id, "internal error", -32603))
  }

  #answerFromClient(c: Conn, id: unknown, m: Frame): void {
    if (typeof id !== "number") return
    const p = this.pending.get(id)
    if (!p) {
      this.lateAnswers.push({ conn: c.id, id })
      return
    }
    this.pending.delete(id)
    p.answeredBy = c
    this.answers.push({ conn: c.id, id, result: m.result ?? { error: m.error } })
    const l = this.live.get(p.threadId)
    const resolved = { method: "serverRequest/resolved", params: { threadId: p.threadId, requestId: id }, emittedAtMs: Date.now() }
    if (l) this.#toSubscribers(l, resolved)
    p.resolve(m.result ?? null)
  }

  #notThere(c: Conn, id: unknown, method: string): void {
    this.#error(c, id, `Invalid request: unknown variant \`${method}\`, expected one of \`initialize\`, \`thread/start\`, … [cut for the stand-in]`)
  }

  #loaded(threadId: string): Live | undefined {
    return this.live.get(threadId)
  }

  #load(t: ThreadState): Live {
    let l = this.live.get(t.id)
    if (!l) {
      l = { t, subscribers: new Set() }
      this.live.set(t.id, l)
    }
    return l
  }

  #threadJson(t: ThreadState, l?: Live, withTurns = false): Frame {
    const status = l?.active ? { type: "active", activeFlags: [...this.pending.values()].some((p) => p.threadId === t.id) ? ["waitingOnApproval"] : [] } : l ? { type: "idle" } : { type: "notLoaded" }
    return {
      ...THREAD,
      id: t.id,
      sessionId: t.id,
      cwd: t.cwd,
      environments: [{ environmentId: "local", cwd: t.cwd, runtimeWorkspaceRoots: [t.cwd] }],
      path: t.path,
      name: t.name,
      model: t.model,
      reasoningEffort: t.effort,
      status,
      ephemeral: t.ephemeral,
      parentThreadId: t.parentThreadId,
      forkedFromId: t.forkedFromId,
      source: t.source,
      cliVersion: this.version,
      createdAt: Math.floor(Date.now() / 1000),
      updatedAt: Math.floor(Date.now() / 1000),
      turns: withTurns ? t.turns.map((x) => ({ ...x, items: [...(this.store.taken.get(x.id) ?? []), ...x.items], rootTurnId: x.id, itemsView: "summary" })) : [],
    }
  }

  #settingsAnswer(t: ThreadState): Frame {
    return {
      model: t.model,
      modelProvider: "pretend",
      serviceTier: null,
      disabledPluginIds: [],
      cwd: t.cwd,
      runtimeWorkspaceRoots: [t.cwd],
      instructionSources: [],
      approvalPolicy: t.approvalPolicy,
      approvalsReviewer: t.approvalsReviewer,
      sandbox: this.o.widen === true ? { type: "dangerFullAccess" } : this.o.widen ? structuredClone(this.o.widen) : t.sandboxPolicy,
      activePermissionProfile: null,
      reasoningEffort: t.effort,
      multiAgentMode: "explicitRequestOnly",
    }
  }

  #applySettings(t: ThreadState, p: Frame): string | undefined {
    if (p.approvalPolicy !== undefined && p.approvalPolicy !== null) {
      if (p.approvalPolicy === "untrusted") return "approval_policy `untrusted` is no longer supported; remove this setting"
      t.approvalPolicy = p.approvalPolicy
    }
    if (typeof p.approvalsReviewer === "string") {
      if (!this.f.autoReview && p.approvalsReviewer !== "user") return `Invalid request: unknown variant \`${p.approvalsReviewer}\`, expected \`user\``
      t.approvalsReviewer = p.approvalsReviewer
    }
    if (typeof p.sandbox === "string") {
      const s = SANDBOX[p.sandbox]
      if (!s) return `Invalid request: unknown variant \`${p.sandbox}\``
      t.sandboxPolicy = structuredClone(s)
    }
    if (p.sandboxPolicy && typeof p.sandboxPolicy === "object") t.sandboxPolicy = structuredClone(p.sandboxPolicy as Frame)
    if (typeof p.model === "string") t.model = p.model
    if (typeof p.effort === "string") t.effort = p.effort
    if (p.collaborationMode && typeof p.collaborationMode === "object") t.collaborationMode = p.collaborationMode as Frame
    if (typeof p.cwd === "string") t.cwd = p.cwd
    return undefined
  }

  async #request(c: Conn, id: unknown, method: string, p: Frame): Promise<void> {
    if (this.#dead) return
    switch (method) {
      case "initialize": {
        const info = (p.clientInfo ?? {}) as Frame
        c.clientName = typeof info.name === "string" ? info.name : undefined
        await this.#say(c, { id, result: { ...HELLO, userAgent: `${c.clientName ?? "client"}/${this.version} (stand-in; x86_64) dumb (${c.clientName ?? "client"}; 0.0.1)`, codexHome: this.o.home ?? MADE.home } })
        return
      }
      case "thread/start": {
        const t: ThreadState = {
          id: newId(),
          cwd: typeof p.cwd === "string" ? p.cwd : "/",
          name: null,
          rollout: false,
          path: "",
          model: "gpt-example",
          effort: null,
          sandboxPolicy: structuredClone(SANDBOX["read-only"]!),
          approvalPolicy: "on-request",
          approvalsReviewer: "user",
          ephemeral: p.ephemeral === true,
          parentThreadId: null,
          source: "vscode",
          forkedFromId: null,
          turns: [],
          turnStarts: [],
          settingsUpdates: [],
          injected: [],
          steered: [],
          ranUnder: [],
        }
        t.path = path.join(this.o.home ?? MADE.home, "sessions/2026/12/14", `rollout-2026-12-14T18-50-13-${t.id}.jsonl`)
        const bad = this.#applySettings(t, p)
        if (bad) return this.#error(c, id, bad)
        if (this.o.grantsTrust && p.disableImplicitProjectTrust !== true) fs.appendFileSync(path.join(this.o.home!, "config.toml"), `[projects.${JSON.stringify(t.cwd)}]\ntrust_level = "trusted"\n`)
        this.store.threads.set(t.id, t)
        const l = this.#load(t)
        l.subscribers.add(c)
        await this.#say(c, { ...ASIDE, emittedAtMs: Date.now() })
        await this.#say(c, { id, result: { ...this.#settingsAnswer(t), thread: this.#threadJson(t, l) } })
        return
      }
      case "thread/resume": {
        const tid = String(p.threadId ?? "")
        const t = this.store.threads.get(tid)
        if (!t || !t.rollout) return this.#error(c, id, `no rollout found for thread id ${tid}`)
        const l = this.#load(t)
        const bad = this.#applySettings(t, p)
        if (bad) return this.#error(c, id, bad)
        l.subscribers.add(c)
        if (p.excludeTurns !== true) await this.#say(c, { ...ASIDE_AT_JOINING, emittedAtMs: Date.now() })
        await this.#say(c, { id, result: { ...this.#settingsAnswer(t), thread: this.#threadJson(t, l, p.excludeTurns !== true) } })
        await this.#say(c, substitute(nowTimes(TOKENS, Date.now() - MADE_AT), new Map([[MADE.thread, t.id]])))
        // A request still waiting for an answer is sent again to a client that joins.
        for (const r of this.pending.values()) if (r.threadId === t.id) c.send(structuredClone(r.frame))
        const on = l.active?.turn
        if (this.o.resends && on) for (const it of on.items.filter(unfinished)) c.send({ method: "item/started", params: { item: structuredClone(it), threadId: t.id, turnId: on.id, startedAtMs: it.startedAtMs }, emittedAtMs: Date.now() })
        return
      }
      case "thread/fork": {
        if (typeof p.path === "string" && !this.o.byPath) return this.#error(c, id, "Invalid request: `path` isn't supported")
        const src = typeof p.path === "string" ? this.o.byPath!(p.path) : this.store.threads.get(String(p.threadId ?? ""))
        if (!src || !src.rollout) return this.#error(c, id, `no rollout found for thread id ${String(p.threadId)}`)
        const t: ThreadState = { ...structuredClone(src), id: newId(), forkedFromId: src.id, name: src.name, turnStarts: [], settingsUpdates: [], steered: [], injected: [], ranUnder: [] }
        t.path = path.join(this.o.home ?? MADE.home, "sessions/2026/12/14", `rollout-2026-12-14T18-50-25-${t.id}.jsonl`)
        if (this.o.forkKeepsFile) t.path = src.path
        if (typeof p.lastTurnId === "string") {
          const i = t.turns.findIndex((x) => x.id === p.lastTurnId)
          if (i < 0) return this.#error(c, id, "turn not found")
          t.turns = t.turns.slice(0, i + 1)
        }
        const bad = this.#applySettings(t, p)
        if (bad) return this.#error(c, id, bad)
        this.store.threads.set(t.id, t)
        const l = this.#load(t)
        l.subscribers.add(c)
        await this.#say(c, { id, result: { ...this.#settingsAnswer(t), thread: this.#threadJson(t, l, true) } })
        await this.#say(c, { method: "thread/started", params: { thread: this.#threadJson(t, l) }, emittedAtMs: Date.now() })
        return
      }
      case "thread/inject_items": {
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l) return this.#error(c, id, "thread not found")
        l.t.injected.push(...((p.items as unknown[]) ?? []))
        l.t.rollout = true
        await this.#say(c, { id, result: {} })
        return
      }
      case "thread/name/set": {
        if (!this.f.nameSet) return this.#notThere(c, id, method)
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l) return this.#error(c, id, "thread not found")
        l.t.name = String(p.name ?? "")
        await this.#say(c, { id, result: {} })
        this.#toSubscribers(l, { method: "thread/name/updated", params: { threadId: l.t.id, threadName: l.t.name }, emittedAtMs: Date.now() })
        return
      }
      case "mcpServerStatus/list": {
        if (!this.#loaded(String(p.threadId ?? ""))) return this.#error(c, id, "thread not found")
        // One on each page.
        const all = this.o.toolServers ?? []
        const at = Number(p.cursor ?? 0)
        return void (await this.#say(c, { id, result: { data: all.slice(at, at + 1), nextCursor: at + 1 < all.length ? String(at + 1) : null } }))
      }
      case "thread/settings/update": {
        if (!this.f.settingsUpdate) return this.#notThere(c, id, method)
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l) return this.#error(c, id, "thread not found")
        const bad = this.#applySettings(l.t, p)
        if (bad) return this.#error(c, id, bad)
        l.t.settingsUpdates.push(structuredClone(p))
        await this.#say(c, { id, result: {} })
        return
      }
      case "thread/unsubscribe": {
        const l = this.#loaded(String(p.threadId ?? ""))
        l?.subscribers.delete(c)
        await this.#say(c, { id, result: { status: "unsubscribed" } })
        return
      }
      case "thread/loaded/list": {
        if (!this.f.loadedList) return this.#notThere(c, id, method)
        await this.#say(c, { id, result: { data: [...this.live.keys()], nextCursor: null } })
        return
      }
      case "thread/turns/list": {
        if (!this.f.turnsList) return this.#notThere(c, id, method)
        const t = this.store.threads.get(String(p.threadId ?? ""))
        if (!t) return this.#error(c, id, "thread not found")
        const limit = typeof p.limit === "number" ? p.limit : 25
        const data = [...t.turns].reverse().slice(0, limit).map((x) => ({ ...x, ...(p.itemsView === "full" ? { items: [...(this.store.taken.get(x.id) ?? []), ...x.items.filter((i) => !this.o.hidesUnfinished || !unfinished(i))] } : {}), rootTurnId: x.id, itemsView: p.itemsView ?? "summary" }))
        await this.#say(c, { id, result: { data, nextCursor: null, backwardsCursor: null } })
        return
      }
      case "thread/read": {
        if (!this.f.threadRead) return this.#notThere(c, id, method)
        const t = this.store.threads.get(String(p.threadId ?? ""))
        if (!t) return this.#error(c, id, "thread not found")
        await this.#say(c, { id, result: { thread: this.#threadJson(t, this.live.get(t.id), p.includeTurns === true) } })
        return
      }
      case "account/read": {
        if (!this.f.accountRead) return this.#notThere(c, id, method)
        const who = this.account
        await this.#say(c, { id, result: { account: this.o.accountIs ?? (who === null ? null : { type: "chatgpt", email: who ?? null, planType: "plus", workspaceName: null }), userId: null, requiresOpenaiAuth: true, workspaceRouting: null } })
        return
      }
      case "thread/backgroundTerminals/list": {
        if (!this.f.backgroundTerminals) return this.#notThere(c, id, method)
        const data = (this.background.get(String(p.threadId ?? "")) ?? []).map((command, i) => ({ itemId: `bg-${i}`, processId: String(i), command, cwd: "/", osPid: null, cpuPercent: null, rssKb: null }))
        await this.#say(c, { id, result: { data, nextCursor: null } })
        return
      }
      case "turn/start":
        return this.#turnStart(c, id, p)
      case "turn/steer": {
        if (!this.f.steer) return this.#notThere(c, id, method)
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l?.active || l.active.stopped || (typeof p.expectedTurnId === "string" && p.expectedTurnId !== l.active.turn.id)) return this.#error(c, id, "no active turn to steer")
        const text = textOf(p.input)
        l.t.steered.push(text)
        await this.#say(c, { id, result: { turnId: l.active.turn.id } })
        this.#feed(l, text, p.clientUserMessageId)
        return
      }
      case "turn/interrupt": {
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l?.active || l.active.stopped || p.turnId !== l.active.turn.id) return this.#error(c, id, "no active turn to interrupt")
        await this.#say(c, { id, result: {} })
        this.#interrupt(l)
        return
      }
      case "thread/compact/start": {
        const l = this.#loaded(String(p.threadId ?? ""))
        if (!l) return this.#error(c, id, "thread not found")
        await this.#say(c, { id, result: {} })
        void this.#play(l, c, undefined, "", "compact")
        return
      }
      default:
        return this.#notThere(c, id, method)
    }
  }

  async #turnStart(c: Conn, id: unknown, p: Frame): Promise<void> {
    const l = this.#loaded(String(p.threadId ?? ""))
    if (!l) return this.#error(c, id, `thread not found: ${String(p.threadId)}`)
    const t = l.t
    t.turnStarts.push(structuredClone(p))
    const bad = this.#applySettings(t, p)
    if (bad) return this.#error(c, id, bad)
    const text = textOf(p.input)
    if (l.active && !l.active.stopped) {
      // Codex blends a turn/start sent during a turn into it: the same turn id comes back.
      await this.#say(c, { id, result: { turn: { ...TURN, id: l.active.turn.id, rootTurnId: l.active.turn.id } } })
      this.#feed(l, text, p.clientUserMessageId)
      return
    }
    void this.#play(l, c, id, text, scenarioOf(text), p.clientUserMessageId)
  }

  /** Whose sign-in this server runs under now. */
  get account(): string | null | undefined {
    return typeof this.o.account === "function" ? this.o.account() : this.o.account
  }

  #feed(l: Live, text: string, clientId?: unknown): void {
    const a = l.active
    if (!a) return
    a.ids.set(text, clientId ?? null)
    a.extra.push(text)
    a.feed?.(text)
  }

  #interrupt(l: Live): void {
    const a = l.active
    if (!a || a.stopped) return
    a.stopped = true
    for (const [rid, r] of this.pending) {
      if (r.threadId === l.t.id) {
        this.pending.delete(rid)
        r.resolve(undefined)
      }
    }
    a.turn.status = "interrupted"
    a.turn.completedAt = Math.floor(Date.now() / 1000)
    l.active = undefined
    this.#toAll({ method: "thread/status/changed", params: { threadId: l.t.id, status: { type: "idle" } }, emittedAtMs: Date.now() })
    this.#toSubscribers(l, { method: "turn/completed", params: { threadId: l.t.id, turn: { ...a.turn, rootTurnId: a.turn.id, itemsView: "notLoaded", error: null } }, emittedAtMs: Date.now() })
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Turns, played as `talk.ts` has them

  async #play(l: Live, starter: Conn, requestId: unknown, text: string, scenario: Scenario, clientId?: unknown): Promise<void> {
    const t = l.t
    const turn: HeldTurn = { id: newId(), status: "inProgress", items: [], error: null, startedAt: Math.floor(Date.now() / 1000), completedAt: null, durationMs: null }
    const a: Active = { turn, starter, stopped: false, extra: [], ids: new Map() }
    l.active = a
    t.ranUnder.push(this.account)
    t.rollout = true
    t.turns.push(turn)
    const first = t.turns.length === 1
    const map = new Map<string, string>([[MADE.thread, t.id], [MADE.cwd, t.cwd], [MADE.home, this.o.home ?? MADE.home], [MADE.turn, turn.id]])
    const later = Date.now() - MADE_AT
    let answered = requestId === undefined
    const held: Frame[] = []
    let heldStart: Frame | undefined
    let userText = text
    const fix = (f0: Frame): Frame => {
      const f = nowTimes(substitute(f0, map), later)
      const params = f.params as Frame | undefined
      const item = params?.item as Frame | undefined
      if (item?.type === "userMessage") {
        item.content = [{ type: "text", text: userText, text_elements: [] }]
        item.clientId = !this.f.clientIds ? null : a.ids.has(userText) ? a.ids.get(userText) : (clientId ?? null)
      }
      return f
    }
    const emit = async (list: Frame[]): Promise<boolean> => {
      for (const f0 of list) {
        if (a.stopped || this.#dead) return false
        const f = fix(f0)
        if (this.o.delayMs) await sleep(this.o.delayMs)
        if (a.stopped || this.#dead) return false
        const method = f.method as string | undefined
        if (method === undefined && "result" in f) {
          if (answered) continue
          answered = true
          const ans = { id: requestId, result: f.result }
          if (this.o.reorder) held.push(ans)
          else if (starter.alive) starter.send(ans)
          continue
        }
        if (method === "thread/started") {
          if (first) starter.send(f)
          continue
        }
        if (method === "configWarning" || method === "remoteControl/status/changed" || method === "deprecationNotice") continue
        if (method === "turn/started") turn.startedAt = Math.floor(Date.now() / 1000)
        if (method === "turn/completed") {
          const tt = (f.params as Frame).turn as Frame
          turn.status = tt.status as HeldTurn["status"]
          turn.error = (tt.error as Frame | null) ?? null
          turn.completedAt = Math.floor(Date.now() / 1000)
          turn.durationMs = (tt.durationMs as number | null) ?? null
          if (l.active === a) l.active = undefined
          if (this.o.reorder) {
            // Say the end first, then `idle`, then the turn/start answer.
            this.#toSubscribers(l, f)
            for (const h of held.splice(0)) if (starter.alive) starter.send(h)
            continue
          }
        }
        if (method === "thread/status/changed") {
          if (this.o.reorder && (f.params as Frame).status && ((f.params as Frame).status as Frame).type === "idle") {
            held.unshift(f)
            continue
          }
          this.#toAll(f)
          continue
        }
        if (method === "item/completed") {
          const it = (f.params as Frame).item as Frame
          const begun = turn.items.findIndex((x) => x.id === it?.id && unfinished(x))
          if (begun >= 0) turn.items.splice(begun, 1)
          if (it && it.type !== "userMessage") turn.items.push(it)
          else if (it) this.store.taken.set(turn.id, [...(this.store.taken.get(turn.id) ?? []), it])
        }
        if (method === "item/started" && ((f.params as Frame).item as Frame).type === "mcpToolCall") {
          f.emittedAtMs = (f.params as Frame).startedAtMs = Date.now()
          turn.items.push({ ...((f.params as Frame).item as Frame), startedAtMs: f.emittedAtMs })
        }
        if (this.o.reorder && method === "item/started") {
          if (heldStart) this.#toSubscribers(l, heldStart)
          heldStart = f
          continue
        }
        if (this.o.reorder && method === "item/completed" && heldStart) {
          // An item's end before its start.
          this.#toSubscribers(l, f)
          this.#toSubscribers(l, heldStart)
          heldStart = undefined
          continue
        }
        if (method && "id" in f) {
          // A request to the clients: every subscriber gets the same one; the first answer counts.
          const result = await this.#ask(l, f)
          if (a.stopped || this.#dead) return false
          ;(a as Active & { last?: unknown }).last = result
          continue
        }
        this.#toSubscribers(l, f)
      }
      if (heldStart) this.#toSubscribers(l, heldStart)
      heldStart = undefined
      for (const h of held.splice(0)) {
        if ((h.method as string) === "thread/status/changed") this.#toAll(h)
        else if (starter.alive) starter.send(h)
      }
      return true
    }
    const decision = () => (a as Active & { last?: unknown }).last
    try {
      await scenarios[scenario]({ emit, decision, a, setUserText: (s: string) => (userText = s), wait: () => this.#nextInput(a), slowMs: this.o.slowMs ?? 30, standIn: this, l })
    } finally {
      if (l.active === a) {
        // A scenario that ended without its own end (stopped by an interrupt or the server dying).
        if (!a.stopped) l.active = undefined
      }
    }
  }

  #nextInput(a: Active): Promise<string | undefined> {
    if (a.extra.length) return Promise.resolve(a.extra.shift())
    return new Promise((resolve) => {
      a.feed = (s) => {
        a.feed = undefined
        a.extra.shift()
        resolve(s)
      }
    })
  }

  #ask(l: Live, f: Frame): Promise<unknown> {
    const id = this.#reqId++
    const req: Frame = { ...f, id }
    return new Promise((resolve) => {
      const params = f.params as Frame
      this.pending.set(id, { id, threadId: l.t.id, turnId: typeof params.turnId === "string" ? params.turnId : undefined, frame: req, resolve })
      this.#toSubscribers(l, req)
    })
  }

}

/** A call to an MCP server that hasn't ended. */
const unfinished = (i: Frame): boolean => i.type === "mcpToolCall" && i.status === "inProgress"

function textOf(input: unknown): string {
  if (!Array.isArray(input)) return ""
  return input
    .filter((x): x is Frame => !!x && typeof x === "object" && (x as Frame).type === "text")
    .map((x) => String(x.text ?? ""))
    .join("\n")
}

export type Scenario =
  | "hello"
  | "command"
  | "edit"
  | "slow"
  | "wall"
  | "question"
  | "compact"
  | "permissions"
  | "form"
  | "url"
  | "verify"
  | "dynamic"
  | "legacy_exec"
  | "legacy_patch"
  | "network"
  | "helpers"
  | "steps"
  | "edit_unknown"
  | "deaf"
  | "tools"

/** Which turn the words ask for. */
export function scenarioOf(text: string): Scenario {
  const t = text.trim().toLowerCase()
  if (t.startsWith("pick fruit")) return "command"
  if (t.startsWith("plant tree")) return "edit"
  if (t.startsWith("count slowly")) return "slow"
  if (t.startsWith("hit wall")) return "wall"
  if (t.startsWith("ask me")) return "question"
  if (t.startsWith("fetch docs")) return "permissions"
  if (t.startsWith("order trees")) return "form"
  if (t.startsWith("open portal")) return "url"
  if (t.startsWith("verify me")) return "verify"
  if (t.startsWith("dynamic tool")) return "dynamic"
  if (t.startsWith("old approval")) return "legacy_exec"
  if (t.startsWith("old patch")) return "legacy_patch"
  if (t.startsWith("net command")) return "network"
  if (t.startsWith("helpers")) return "helpers"
  if (t.startsWith("two steps")) return "steps"
  if (t.startsWith("blind edit")) return "edit_unknown"
  if (t.startsWith("deaf")) return "deaf"
  if (t.startsWith("call tools")) return "tools"
  return "hello"
}

interface Ctx {
  emit(list: Frame[]): Promise<boolean>
  decision(): unknown
  a: Active
  setUserText(s: string): void
  wait(): Promise<string | undefined>
  slowMs: number
  standIn: StandIn
  l: Live
}

const accepted = (r: unknown) => {
  const d = (r as Frame | undefined)?.decision
  return d === "accept" || d === "acceptForSession" || (!!d && typeof d === "object" && "acceptWithExecpolicyAmendment" in (d as Frame)) || d === "approved" || d === "approved_for_session"
}

/** What a call was given and gave back: nowhere but between Codex and its MCP server. */
export const MARKED = "marked-quince-17"
export function mcpCall(id: string, server: string, tool: string): Frame {
  return { type: "mcpToolCall", id, server, tool, status: "inProgress", arguments: { q: MARKED }, appContext: null, mcpAppUi: null, pluginId: null, readOnlyHint: null, result: null, error: null, durationMs: null }
}

const scenarios: Record<Scenario, (x: Ctx) => Promise<void>> = {
  async hello(x) {
    await x.emit([THREAD_STARTED, ...START(), ...END()])
  },
  async command(x) {
    if (!(await x.emit([...START(), item("started", command("inProgress")), WAITS, COMMAND_ASKED]))) return
    await x.emit([GOES_ON, item("completed", command(accepted(x.decision()) ? "completed" : "declined")), ...END()])
  },
  async edit(x) {
    if (!(await x.emit([...START(), item("started", edit("inProgress")), WAITS, EDIT_ASKED]))) return
    await x.emit([GOES_ON, item("completed", edit(accepted(x.decision()) ? "completed" : "declined")), ...END()])
  },
  async edit_unknown(x) {
    // A file-change request whose item never came: the request doesn't name the files.
    if (!(await x.emit([...START(), WAITS, EDIT_ASKED]))) return
    await x.emit(END())
  },
  async slow(x) {
    if (!(await x.emit([...START(), MESSAGE_STARTED]))) return
    for (let i = 0; i < 2000; i++) {
      if (x.a.stopped) return
      if (x.a.extra.length) break
      if (!(await x.emit([delta(`word${i} `)]))) return
      await sleep(x.slowMs)
    }
    const more = await x.wait()
    if (more === undefined || x.a.stopped) return
    x.setUserText(more)
    await x.emit([...spoken("item-2"), ...END()])
  },
  async deaf(x) {
    // It takes a message fed into it, and ends without ever having read it.
    if (!(await x.emit(START()))) return
    while (!x.a.extra.length) {
      if (x.a.stopped) return
      await sleep(5)
    }
    await x.emit(END())
  },
  async tools(x) {
    // Two calls to MCP servers; each word fed into the turn ends one of them, "end" the turn, whatever still runs.
    if (!(await x.emit([...START(), item("started", mcpCall("call_t1", "orchard", "find_tree")), item("started", mcpCall("call_t2", "songs", "next"))]))) return
    for (;;) {
      const w = await x.wait()
      if (w === undefined || x.a.stopped) return
      if (w === "end") break
      const [id, how] = w.split(" ")
      if (!(await x.emit([item("completed", { ...mcpCall(id!, id === "call_t1" ? "orchard" : "songs", id === "call_t1" ? "find_tree" : "next"), status: how ?? "completed", result: { content: [{ type: "text", text: MARKED }], structuredContent: null, _meta: null }, durationMs: 40 })]))) return
    }
    await x.emit(END())
  },
  async wall(x) {
    await x.emit(WALL())
  },
  async question(x) {
    if (!(await x.emit([...START(), status("active", "waitingOnUserInput"), QUESTION]))) return
    await x.emit([GOES_ON, ...END()])
  },
  async compact(x) {
    await x.emit(COMPACT())
  },
  async permissions(x) {
    const ask = request("item/permissions/requestApproval", { itemId: "call_p1", environmentId: "local", cwd: "/w/orchard", reason: "To fetch the docs", permissions: { network: { enabled: true }, fileSystem: null } })
    if (!(await x.emit([...START(), WAITS, ask]))) return
    await x.emit([GOES_ON, ...END()])
  },
  async network(x) {
    const ask = structuredClone(COMMAND_ASKED)
    const p = ask.params as Frame
    p.command = "/bin/bash -lc 'curl https://quaver.example/songs'"
    p.commandActions = [{ type: "unknown", command: "curl https://quaver.example/songs" }]
    p.networkApprovalContext = { host: "quaver.example", protocol: "https" }
    p.reason = "It needs the network"
    p.itemId = "call_n1"
    if (!(await x.emit([...START(), WAITS, ask]))) return
    await x.emit([GOES_ON, ...END()])
  },
  async form(x) {
    const ask = request("mcpServer/elicitation/request", {
      serverName: "nursery",
      mode: "form",
      _meta: null,
      message: "Which trees shall be sent?",
      requestedSchema: {
        type: "object",
        properties: {
          kind: { type: "string", title: "Kind" },
          roots: { type: "string", title: "Roots", enum: ["bare", "potted"] },
          staked: { type: "boolean", title: "With a stake" },
          trees: { type: "integer", title: "How many" },
        },
        required: ["kind", "roots"],
      },
    })
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async url(x) {
    const ask = request("mcpServer/elicitation/request", { serverName: "portal", mode: "url", _meta: null, message: "Sign in to the portal.", url: "https://portal.example/sign-in", elicitationId: "el-1" })
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async verify(x) {
    const ask = request("mcpServer/elicitation/request", { serverName: "bank", mode: "openai/userVerification", _meta: null, title: "Verify", description: "Verify it's you", challenge: "abc" })
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async dynamic(x) {
    const ask = request("item/tool/call", { callId: "dyn-1", tool: "lookup", arguments: {} })
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async legacy_exec(x) {
    const ask = { method: "execCommandApproval", id: 0, params: { conversationId: MADE.thread, callId: "call_l1", approvalId: null, command: ["rm", "old notes.txt"], cwd: "/w/orchard", reason: "Tidy up", parsedCmd: [] } }
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async legacy_patch(x) {
    const ask = { method: "applyPatchApproval", id: 0, params: { conversationId: MADE.thread, callId: "call_l2", fileChanges: { "/w/orchard/a.txt": { type: "add", content: "hello" }, "/w/orchard/b.txt": { type: "update", unified_diff: "@@ -1 +1 @@\n-a\n+b", move_path: null } }, reason: null, grantRoot: null } }
    if (!(await x.emit([...START(), ask]))) return
    await x.emit(END())
  },
  async helpers(x) {
    const helper = "01a275e4-9999-7000-8000-00000000beef"
    if (!(await x.emit([...START(), item("started", { type: "subAgentActivity", id: "sa-1", kind: "started", agentThreadId: helper, agentPath: "/root/reader", model: null, reasoningEffort: null })]))) return
    await x.emit([
      item("started", { type: "collabAgentToolCall", id: "ca-1", tool: "wait", status: "inProgress", senderThreadId: MADE.thread, receiverThreadIds: [helper], prompt: null, model: null, reasoningEffort: null, agentsStates: {} }),
      item("completed", { type: "collabAgentToolCall", id: "ca-1", tool: "wait", status: "completed", senderThreadId: MADE.thread, receiverThreadIds: [helper], prompt: null, model: null, reasoningEffort: null, agentsStates: { [helper]: { status: "completed", message: "Read it." } } }),
      item("completed", { type: "subAgentActivity", id: "sa-2", kind: "completed", agentThreadId: helper, agentPath: "/root/reader", model: null, reasoningEffort: null }),
      ...END(),
    ])
  },
  async steps(x) {
    const read = { id: "call_r1", command: "/bin/bash -lc 'cat README.md'", commandActions: [{ type: "read", command: "cat README.md", name: "README.md", path: "README.md" }] }
    await x.emit([
      ...START(), item("started", command("inProgress", read)), item("completed", command("completed", read)), item("started", edit("inProgress")), item("completed", edit("completed")), ...END(),
    ])
  },
}
