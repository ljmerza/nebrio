/**
 * Codex's JSON-RPC, without the `jsonrpc` field: requests and answers both ways, notifications.
 * Answers may come out of order and notifications between a request and its answer. The server's own request ids are
 * numbers or strings and are answered exactly as received. Nothing received is logged; an error keeps Codex's words only
 * for the caller to pass to a person.
 */
import { REQUEST_MS } from "../numbers.ts"
import { quietly } from "../small.ts"
import type { Transport } from "./transport.ts"

export type RpcId = number | string

export interface Notification {
  method: string
  params: Record<string, unknown>
  /** `emittedAtMs` beside `params`, where Codex gives one. Nobody recorded it, so nothing rests on it: without it the moment of arrival counts. */
  emittedAtMs?: number
}

export interface ServerRequest {
  id: RpcId
  method: string
  params: Record<string, unknown>
}

export class RpcError extends Error {
  /** `not_there`: the server doesn't have this method; `refused`: an error answer; `closed`/`timed_out`: no answer. */
  readonly kind: "closed" | "not_there" | "refused" | "timed_out"
  /** Codex's words for a person, from an error answer. Never logged. */
  readonly says?: string
  readonly code?: number
  constructor(kind: RpcError["kind"], says?: string, code?: number) {
    super(kind)
    this.kind = kind
    if (says !== undefined) this.says = says
    if (code !== undefined) this.code = code
  }
}

interface Pending {
  method: string
  resolve: (v: unknown) => void
  reject: (e: RpcError) => void
  timer?: NodeJS.Timeout
}

export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

/** Whether an error answer means the method isn't there: -32601, or the method named as unknown. */
export function meansNotThere(method: string, code: number | undefined, message: string | undefined): boolean {
  if (code === -32601) return true
  const m = message ?? ""
  if (/method not found/i.test(m)) return true
  return m.includes(`unknown variant \`${method}\``) || m.includes(`unknown variant "${method}"`) || m.includes(`unknown method`)
}

export class RpcConnection {
  #t: Transport
  #next = 1
  #pending = new Map<string, Pending>()
  #notes: ((n: Notification) => void)[] = []
  #asks: ((r: ServerRequest) => void)[] = []
  #closes: (() => void)[] = []
  #closed = false

  constructor(t: Transport) {
    this.#t = t
    t.onMessage((text) => this.#receive(text))
    t.onClose(() => this.#end())
  }

  get open(): boolean {
    return !this.#closed && this.#t.isOpen
  }

  get kind(): Transport["kind"] {
    return this.#t.kind
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}, o: { timeoutMs?: number } = {}): Promise<T> {
    if (this.#closed) return Promise.reject(new RpcError("closed"))
    const id = this.#next++
    return new Promise<T>((resolve, reject) => {
      const p: Pending = { method, resolve: resolve as (v: unknown) => void, reject }
      const timeoutMs = o.timeoutMs ?? REQUEST_MS
      if (timeoutMs > 0) {
        p.timer = setTimeout(() => {
          this.#pending.delete(String(id))
          reject(new RpcError("timed_out"))
        }, timeoutMs)
        p.timer.unref()
      }
      this.#pending.set(String(id), p)
      if (!this.#t.send(JSON.stringify({ id, method, params }))) {
        clearTimeout(p.timer)
        this.#pending.delete(String(id))
        reject(new RpcError("closed"))
      }
    })
  }

  notify(method: string, params?: Record<string, unknown>): void {
    this.#t.send(JSON.stringify(params === undefined ? { method } : { method, params }))
  }

  /** Answers one of the server's requests, with its id exactly as it came (number or string). */
  respond(id: RpcId, result: unknown): boolean {
    return this.#t.send(JSON.stringify({ id, result }))
  }

  respondError(id: RpcId, code: number, message: string): boolean {
    return this.#t.send(JSON.stringify({ id, error: { code, message } }))
  }

  onNotification(cb: (n: Notification) => void): void {
    this.#notes.push(cb)
  }

  onServerRequest(cb: (r: ServerRequest) => void): void {
    this.#asks.push(cb)
  }

  onClose(cb: () => void): void {
    this.#closes.push(cb)
  }

  close(): void {
    this.#t.close()
    this.#end()
  }

  #end(): void {
    if (this.#closed) return
    this.#closed = true
    for (const [, p] of this.#pending) {
      clearTimeout(p.timer)
      p.reject(new RpcError("closed"))
    }
    this.#pending.clear()
    for (const c of this.#closes) quietly(c)
  }

  #receive(text: string): void {
    let m: unknown
    try {
      m = JSON.parse(text)
    } catch {
      return
    }
    if (!isObject(m)) return
    const hasId = typeof m.id === "number" || typeof m.id === "string"
    const method = typeof m.method === "string" ? m.method : undefined
    if (hasId && method !== undefined) {
      const r: ServerRequest = { id: m.id as RpcId, method, params: isObject(m.params) ? m.params : {} }
      for (const a of this.#asks) quietly(() => a(r))
      return
    }
    if (hasId) {
      // An answer to one of ours. Our ids are numbers; a string id is somebody else's and never ours.
      if (typeof m.id !== "number") return
      const p = this.#pending.get(String(m.id))
      if (!p) return
      this.#pending.delete(String(m.id))
      clearTimeout(p.timer)
      if (isObject(m.error)) {
        const code = typeof m.error.code === "number" ? m.error.code : undefined
        const says = typeof m.error.message === "string" ? m.error.message : undefined
        p.reject(new RpcError(meansNotThere(p.method, code, says) ? "not_there" : "refused", says, code))
      } else p.resolve(m.result)
      return
    }
    if (method !== undefined) {
      const n: Notification = { method, params: isObject(m.params) ? m.params : {} }
      if (typeof m.emittedAtMs === "number" && Number.isFinite(m.emittedAtMs)) n.emittedAtMs = m.emittedAtMs
      for (const c of this.#notes) quietly(() => c(n))
    }
  }
}
