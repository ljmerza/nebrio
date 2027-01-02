/** A listener for hooks: writes down what comes and answers what a test says; it can hold an answer back, or hang up. */
import { createServer, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

export interface Heard { event: string; body: any; headers: Record<string, string | string[] | undefined>; /** Answers now; without it the answer is `{}`. */ answer(said: unknown, status?: number): void; /** The agent closed the line without waiting for an answer. */ dropped: Promise<void> }

export class HookListener {
  readonly heard: Heard[] = []
  readonly #server: Server
  readonly #held = new Set<string>()
  readonly #says = new Map<string, (body: any) => unknown>()
  readonly #waiting: { event: string; done: (h: Heard) => void }[] = []
  readonly #taken = new Set<Heard>()
  url = ""
  private constructor() {
    this.#server = createServer((req, res) => {
      const parts: Buffer[] = []
      req.on("data", (d) => parts.push(d))
      req.on("end", () => this.#hear(JSON.parse(Buffer.concat(parts).toString("utf8")), req.headers, res))
    })
  }
  static async start(): Promise<HookListener> {
    const l = new HookListener()
    await new Promise<void>((d) => l.#server.listen(0, "127.0.0.1", d))
    l.url = `http://127.0.0.1:${(l.#server.address() as AddressInfo).port}/hook`
    return l
  }
  /** Settings that send these events here. */
  settings(...events: string[]): { hooks: Record<string, unknown> } {
    return { hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [{ type: "http", url: this.url }] }]])) }
  }
  /** Calls of this event stay open until the test answers. */
  hold(event: string): this {
    this.#held.add(event)
    return this
  }
  /** What every call of this event is answered with. */
  says(event: string, answer: (body: any) => unknown): this {
    this.#says.set(event, answer)
    return this
  }
  /** The bodies of all calls of an event so far. */
  bodies(event: string): any[] {
    return this.heard.filter((h) => h.event === event).map((h) => h.body)
  }
  /** The first call of this event that wasn't handed out, or the next. */
  next(event: string): Promise<Heard> {
    const there = this.heard.find((h) => h.event === event && !this.#taken.has(h))
    if (there) {
      this.#taken.add(there)
      return Promise.resolve(there)
    }
    return new Promise((done) => this.#waiting.push({ event, done }))
  }
  #hear(body: any, headers: Heard["headers"], res: ServerResponse): void {
    const event = body.hook_event_name as string
    const heard: Heard = {
      event,
      body,
      headers,
      answer: (said, status = 200) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(said)),
      dropped: new Promise((done) => res.on("close", () => res.writableFinished || done())),
    }
    this.heard.push(heard)
    if (!this.#held.has(event)) heard.answer(this.#says.get(event)?.(body) ?? {})
    const at = this.#waiting.findIndex((w) => w.event === event)
    if (at < 0) return
    this.#taken.add(heard)
    this.#waiting.splice(at, 1)[0].done(heard)
  }
  async stop(): Promise<void> {
    this.#server.closeAllConnections()
    await new Promise<void>((d) => this.#server.close(() => d()))
  }
}
