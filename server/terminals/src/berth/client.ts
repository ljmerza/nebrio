/** A client of one berth: a server, a person's shell, or a phone's view. It speaks `protocol.ts` and passes over what it doesn't know. */
import net from "node:net"
import {
  FrameReader, Kind, PROTOCOL, frame, jsonFrame, readMessage, num, str,
  type FromServerFirst, type Ended, type BerthHello, type ScreenMessage, type ShellSignal,
} from "./protocol.ts"
import { isSessionKey } from "../folder.ts"
import { EARLIER_LINES, BERTH_ANSWERS_MS, LOCK_MS, ONE_TRY_MS, PID_MAX, SIZE_READ_MAX, WATCHERS_READ_MAX, WHO_MAX_CHARS } from "../numbers.ts"

export class BerthGone extends Error {
  readonly why: "closed" | "no_answer" | "not_a_berth" | "refused"
  constructor(why: BerthGone["why"]) {
    super(`berth: ${why}`)
    this.why = why
  }
}

type Hello = Omit<FromServerFirst, "protocol" | "type">

export class BerthClient {
  readonly socketPath: string
  info: BerthHello
  /** The berth's key for `nebrio work`, when this one asked for it. Not in `info`, which others pass on. */
  #sessionKey: string | undefined
  readonly #sock: net.Socket
  #closed = false
  #lockWaiters: ((ok: boolean) => void)[] = []
  screenHandlers: ((s: ScreenMessage) => void)[] = []
  outputHandlers: ((data: string) => void)[] = []
  /** The output as bytes. With `bytes` in the hello they come cut anywhere: use this, not `outputHandlers`. */
  bytesHandlers: ((data: Buffer) => void)[] = []
  /** The program the berth waited with has started: its process. */
  startedHandlers: ((pid: number) => void)[] = []
  sizeHandlers: ((s: { cols: number; rows: number; by?: string }) => void)[] = []
  endedHandlers: ((e: Ended) => void)[] = []
  watchingHandlers: ((n: number) => void)[] = []
  /** Something was typed, by anyone, that may move a menu's mark. */
  typedHandlers: (() => void)[] = []
  closeHandlers: (() => void)[] = []

  private constructor(socketPath: string, sock: net.Socket, info: BerthHello) {
    this.socketPath = socketPath
    this.#sock = sock
    this.info = info
  }

  /** Connects and says hello. Rejects with `BerthGone` if nothing answers within `timeoutMs` or it isn't a berth. */
  static connect(socketPath: string, hello: Hello, timeoutMs = BERTH_ANSWERS_MS): Promise<BerthClient> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(socketPath)
      const reader = new FrameReader()
      let client: BerthClient | null = null
      let early: { kind: number; body: Buffer }[] = []
      const timer = setTimeout(() => fail("no_answer"), timeoutMs)
      function fail(why: BerthGone["why"]): void {
        clearTimeout(timer)
        sock.destroy()
        if (!client) reject(new BerthGone(why))
      }
      sock.on("error", (e: NodeJS.ErrnoException) => {
        if (!client) fail(e.code === "ECONNREFUSED" || e.code === "ENOENT" ? "refused" : "closed")
      })
      sock.on("connect", () => {
        sock.write(jsonFrame({ type: "hello", protocol: PROTOCOL, ...hello }))
      })
      sock.on("close", () => {
        if (!client) fail("closed")
        else if (client.#started) client.#gone()
        else client.#endedEarly = true
      })
      sock.on("data", (chunk: Buffer) => {
        const frames = reader.push(chunk)
        if (!frames) {
          if (!client) fail("not_a_berth")
          else sock.destroy()
          return
        }
        if (client) {
          for (const f of frames) client.#take(f.kind, f.body)
          return
        }
        early = early.concat(frames)
        const i = early.findIndex((f) => f.kind === Kind.Json && readMessage(f.body)?.type === "hello")
        if (i < 0) return
        const said = readMessage(early[i]!.body)!
        const info = readBerthHello(said)
        if (!info) return fail("not_a_berth")
        clearTimeout(timer)
        client = new BerthClient(socketPath, sock, info)
        if (hello.sessionKey && isSessionKey(said.sessionKey)) client.#sessionKey = said.sessionKey
        if (hello.earlier) client.#earlier = []
        const rest = early.slice(i + 1)
        early = []
        // Frames after the hello wait until the caller has listened and called `start()`.
        for (const f of rest) client.#take(f.kind, f.body)
        resolve(client)
      })
    })
  }

  /** The earlier lines asked for, until the first screen has them. */
  #earlier: string[] | undefined
  #started = false
  #backlog: { kind: number; body: Buffer }[] = []
  #endedEarly = false

  #take(kind: number, body: Buffer): void {
    if (this.#started) this.#frame(kind, body)
    else this.#backlog.push({ kind, body })
  }

  /** Hands on what came since the hello; call once the handlers are in place. */
  start(): void {
    if (this.#started) return
    this.#started = true
    for (const f of this.#backlog.splice(0)) this.#frame(f.kind, f.body)
    if (this.#endedEarly) this.#gone()
  }

  get sessionKey(): string | undefined {
    return this.#sessionKey
  }

  get closed(): boolean {
    return this.#closed
  }

  #frame(kind: number, body: Buffer): void {
    if (kind === Kind.Output) {
      for (const h of this.bytesHandlers) h(body)
      if (this.outputHandlers.length > 0) {
        const s = body.toString("utf8")
        for (const h of this.outputHandlers) h(s)
      }
      return
    }
    if (kind !== Kind.Json) return
    const m = readMessage(body)
    if (!m) return
    switch (m.type) {
      case "screen": {
        const s = readScreen(m)
        if (s) {
          if (this.#earlier) s.earlier = this.#earlier
          this.#earlier = undefined
          this.info = { ...this.info, cols: s.cols, rows: s.rows, ...(s.sizeBy ? { sizeBy: s.sizeBy } : {}) }
          for (const h of this.screenHandlers) h(s)
        }
        break
      }
      case "earlier":
        if (this.#earlier && Array.isArray(m.lines)) {
          for (const l of m.lines) if (typeof l === "string" && this.#earlier.length < EARLIER_LINES) this.#earlier.push(l)
        }
        break
      case "size": {
        const cols = num(m.cols, 1, SIZE_READ_MAX), rows = num(m.rows, 1, SIZE_READ_MAX)
        if (cols === undefined || rows === undefined) break
        const by = str(m.by, WHO_MAX_CHARS)
        this.info = { ...this.info, cols, rows, ...(by ? { sizeBy: by } : {}) }
        for (const h of this.sizeHandlers) h({ cols, rows, ...(by ? { by } : {}) })
        break
      }
      case "ended": {
        const e = readEnded(m.ended)
        if (e) {
          this.info = { ...this.info, ended: e }
          for (const h of this.endedHandlers) h(e)
        }
        break
      }
      case "locked": {
        const w = this.#lockWaiters.shift()
        w?.(m.ok === true)
        break
      }
      case "watching": {
        const n = num(m.count, 0, WATCHERS_READ_MAX)
        if (n !== undefined) {
          this.info = { ...this.info, watching: n, shells: num(m.shells, 0, WATCHERS_READ_MAX) ?? 0 }
          for (const h of this.watchingHandlers) h(n)
        }
        break
      }
      case "keys":
        this.info = { ...this.info, keysAt: Date.now() }
        break
      case "typed":
        for (const h of this.typedHandlers) h()
        break
      case "started": {
        const pid = num(m.pid, 1, PID_MAX)
        if (pid !== undefined) {
          this.info = { ...this.info, pid }
          for (const h of this.startedHandlers) h(pid)
        }
        break
      }
      default:
        break
    }
  }

  #gone(): void {
    if (this.#closed) return
    this.#closed = true
    for (const w of this.#lockWaiters.splice(0)) w(false)
    for (const h of this.closeHandlers) h()
  }

  #write(buf: Buffer): void {
    if (!this.#closed && !this.#sock.destroyed) this.#sock.write(buf)
  }

  /** Keys. Bytes may be cut anywhere. */
  input(data: string | Uint8Array): void {
    if (data.length > 0) this.#write(frame(Kind.Input, data))
  }

  size(cols: number, rows: number, take: boolean): void {
    this.#write(jsonFrame({ type: "size", cols, rows, take }))
  }

  /** Passes a signal on to the program. */
  signal(name: ShellSignal): void {
    this.#write(jsonFrame({ type: "signal", name }))
  }

  /** Stops reading for a while (a window that can't keep up): the berth then sees this client fall behind. */
  pause(): void {
    this.#sock.pause()
  }

  resume(): void {
    this.#sock.resume()
  }

  requestScreen(): void {
    this.#write(jsonFrame({ type: "screen" }))
  }

  end(): void {
    this.#write(jsonFrame({ type: "end" }))
  }

  /**
   * Has the berth keep everybody else's keys back. False when another does so already, when the connection is gone, or when the berth doesn't
   * answer in time: one that hangs never holds a typist up.
   */
  lock(ms = LOCK_MS, answerMs = BERTH_ANSWERS_MS): Promise<boolean> {
    if (this.#closed) return Promise.resolve(false)
    return new Promise((resolve) => {
      let settled = false
      const waiter = (ok: boolean): void => {
        if (settled) {
          // Granted after we gave up on it: give it back at once.
          if (ok) this.unlock()
          return
        }
        settled = true
        clearTimeout(timer)
        resolve(ok)
      }
      // A late answer goes to this (finished) waiter, so the order of answers to later asks is kept.
      const timer = setTimeout(() => waiter(false), answerMs)
      timer.unref()
      this.#lockWaiters.push(waiter)
      this.#write(jsonFrame({ type: "lock", ms }))
    })
  }

  unlock(): void {
    this.#write(jsonFrame({ type: "unlock" }))
  }

  /** Bytes written and not yet taken by the berth. */
  queued(): number {
    return this.#sock.writableLength
  }

  close(): void {
    if (this.#closed) return
    this.#write(jsonFrame({ type: "bye" }))
    this.#sock.end()
    setTimeout(() => this.#sock.destroy(), ONE_TRY_MS).unref()
    this.#gone()
  }
}

function readBerthHello(m: Record<string, unknown>): BerthHello | null {
  const protocol = num(m.protocol, 1, 1_000_000)
  const id = str(m.id, 64)
  const agent = m.agent === "claude_code" || m.agent === "codex" ? m.agent : undefined
  const folder = str(m.folder, 8192)
  const startedAt = num(m.startedAt, 0, Number.MAX_SAFE_INTEGER)
  const cols = num(m.cols, 1, SIZE_READ_MAX)
  const rows = num(m.rows, 1, SIZE_READ_MAX)
  const berthPid = num(m.berthPid, 1, PID_MAX) ?? 0
  // Another number means other things by the same words.
  if (protocol !== PROTOCOL || !id || !agent || folder === undefined || startedAt === undefined || cols === undefined || rows === undefined) return null
  const pid = num(m.pid, 1, PID_MAX)
  const startedFor = str(m.startedFor, 256)
  const sizeBy = str(m.sizeBy, WHO_MAX_CHARS)
  const keysAt = num(m.keysAt, 0, Number.MAX_SAFE_INTEGER)
  const ended = readEnded(m.ended)
  const origin = m.origin === "app" || m.origin === "owner_shell" ? m.origin : undefined
  return {
    type: "hello", protocol, id, agent, folder, startedAt, berthPid, cols, rows,
    watching: num(m.watching, 0, WATCHERS_READ_MAX) ?? 0, shells: num(m.shells, 0, WATCHERS_READ_MAX) ?? 0,
    ...(pid !== undefined ? { pid } : {}), ...(startedFor ? { startedFor } : {}), ...(sizeBy ? { sizeBy } : {}), ...(ended ? { ended } : {}),
    ...(origin ? { origin } : {}), ...(m.fresh === true ? { fresh: true } : {}),
    ...(typeof m.typed === "boolean" ? { typed: m.typed } : {}), ...(keysAt !== undefined ? { keysAt } : {}),
  }
}

function readEnded(v: unknown): Ended | undefined {
  if (!v || typeof v !== "object") return undefined
  const e = v as Record<string, unknown>
  const at = num(e.at, 0, Number.MAX_SAFE_INTEGER)
  if (at === undefined) return undefined
  const why = e.why === "closed_unwatched" || e.why === "ended_by_request" ? e.why : "exited"
  const exitCode = num(e.exitCode, -1_000_000, 1_000_000)
  const signal = str(e.signal, 32)
  return { at, why, ...(e.timedOut === true ? { timedOut: true } : {}), ...(exitCode !== undefined ? { exitCode } : {}), ...(signal ? { signal } : {}) }
}

function readScreen(m: Record<string, unknown>): ScreenMessage | null {
  const cols = num(m.cols, 1, SIZE_READ_MAX), rows = num(m.rows, 1, SIZE_READ_MAX)
  const data = typeof m.data === "string" ? m.data : undefined
  const cur = m.cursor as { row?: unknown; col?: unknown } | undefined
  if (cols === undefined || rows === undefined || data === undefined) return null
  const sizeBy = str(m.sizeBy, WHO_MAX_CHARS)
  return {
    type: "screen", cols, rows, data, cursor: { row: num(cur?.row, 0, SIZE_READ_MAX) ?? 0, col: num(cur?.col, 0, SIZE_READ_MAX) ?? 0 },
    ...(sizeBy ? { sizeBy } : {}),
  }
}
