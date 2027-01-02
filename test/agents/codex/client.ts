/** A plain client of a Codex app server: for tests of the fake one, and what the fake window talks through. */
import { connect } from "node:net"
import { WebSocket } from "ws"
import type { CodexServer } from "./server.ts"

export interface Told { id?: number | string; method: string; params: any }

export class CodexClient {
  /** Everything the server said by itself, in order: notifications, and requests (they have an `id`). */
  readonly told: Told[] = []
  #send!: (m: unknown) => void
  #close!: () => void
  readonly #open = new Map<number | string, { done: (v: any) => void; fail: (e: Error) => void }>()
  readonly #waiting: { want: (t: Told) => boolean; done: (t: Told) => void }[] = []
  readonly #listeners: ((t: Told) => void)[] = []
  readonly closed: Promise<void>
  #gone!: () => void
  #ids = 0

  private constructor() {
    this.closed = new Promise((d) => (this.#gone = d))
  }
  static async connect(socket: string, path = "/rpc"): Promise<CodexClient> {
    const c = new CodexClient()
    const ws = new WebSocket(`ws://localhost${path}`, { createConnection: () => connect(socket) } as any)
    ws.on("message", (d) => c.#take(JSON.parse(String(d))))
    ws.on("close", () => c.#over())
    c.#send = (m) => ws.send(JSON.stringify(m))
    c.#close = () => ws.terminate()
    await new Promise<void>((done, fail) => ws.once("open", done).once("error", fail))
    return c
  }
  static inside(server: CodexServer): CodexClient {
    const c = new CodexClient()
    const there = server.attach({ send: (m) => queueMicrotask(() => c.#take(m as any)), close: () => c.#over() })
    c.#send = (m) => there.take(JSON.stringify(m))
    c.#close = () => (there.gone(), c.#over())
    return c
  }
  async hello(name = "example-client"): Promise<any> {
    const got = await this.ask("initialize", { clientInfo: { name, title: "Example client", version: "1.0.0" }, capabilities: { experimentalApi: true } })
    this.#send({ method: "initialized" })
    return got
  }
  ask(method: string, params?: unknown, id: number | string = ++this.#ids): Promise<any> {
    return new Promise((done, fail) => {
      this.#open.set(id, { done, fail })
      this.#send({ id, method, ...(params === undefined ? {} : { params }) })
    })
  }
  answer(id: number | string, result: unknown): void {
    this.#send({ id, result })
  }
  refuse(id: number | string, message: string): void {
    this.#send({ id, error: { code: -32603, message } })
  }
  on(f: (t: Told) => void): void {
    this.#listeners.push(f)
  }
  /** The first thing said by this name from `from` on (an index into `told`), or the next. */
  next(method: string, holds: (params: any) => boolean = () => true, from = 0): Promise<Told> {
    const want = (t: Told) => t.method === method && holds(t.params)
    const there = this.told.slice(from).find(want)
    return there ? Promise.resolve(there) : new Promise((done) => this.#waiting.push({ want, done }))
  }
  close(): void {
    this.#close()
  }
  #take(m: any): void {
    if (m.method === undefined) {
      const o = this.#open.get(m.id)
      this.#open.delete(m.id)
      return m.error ? o?.fail(Object.assign(new Error(m.error.message), { code: m.error.code })) : o?.done(m.result)
    }
    this.told.push(m)
    for (const f of this.#listeners) f(m)
    for (const w of this.#waiting.filter((x) => x.want(m))) {
      this.#waiting.splice(this.#waiting.indexOf(w), 1)
      w.done(m)
    }
  }
  #over(): void {
    for (const o of this.#open.values()) o.fail(new Error("the server is gone"))
    this.#open.clear()
    this.#gone()
  }
}
