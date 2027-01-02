/** The app's side: one live connection that holds the picture as the app does. */
import type { LiveCore } from "../../../live/src/index.ts"
import { loadSample } from "../../../codec/src/testing/index.ts"
import { until } from "./helpers.ts"

export interface Answer {
  requestId: string
  to: string
  repeat: boolean
  ok?: any
  refused?: any
}
let made = 0

export class App {
  frames: any[] = []
  readonly sessions = new Map<string, any>()
  readonly #end: { frame(d: string): void; closed(code: number): void }
  readonly deviceId: string

  constructor(core: LiveCore, deviceId: string) {
    this.deviceId = deviceId
    this.#end = core.openLive({ connectionId: `c-${++made}`, deviceId, send: (text) => this.#got(JSON.parse(text)), unsentBytes: () => 0, close: () => {} })
    this.#end.frame(loadSample("hello").text)
  }
  #got(f: any): void {
    this.frames.push(f)
    if (f.type === "snapshot") for (const s of f.sessions ?? []) this.sessions.set(s.id, s)
    if (f.type === "session_changed") this.sessions.set(f.session.id, f.session)
    if (f.type === "session_gone") this.sessions.delete(f.sessionId)
  }
  ready(): Promise<unknown> {
    return until(() => this.frames.some((f) => f.type === "snapshot"), "the snapshot")
  }

  async ask(type: string, fields: object, o: { confirmed?: string[]; requestId?: string } = {}): Promise<Answer> {
    const requestId = o.requestId ?? `r-${++made}`
    const from = this.frames.length
    this.#end.frame(JSON.stringify({ type, requestId, ...fields, ...(o.confirmed ? { confirmed: o.confirmed } : {}) }))
    return until(() => this.frames.slice(from).find((f) => f.type === "answer" && f.requestId === requestId), `the answer to ${type}`, 30_000)
  }
  /** Says yes to every question in turn: what was asked, and the answer after the last yes. */
  async yes(type: string, fields: object): Promise<Answer & { asked: any[] }> {
    const asked: any[] = []
    for (;;) {
      const a = await this.ask(type, fields, asked.length ? { confirmed: asked.map((q) => q.id) } : {})
      const q = a.refused?.confirmation
      if (a.refused?.cause !== "needs_confirmation" || asked.length > 8) return { ...a, asked }
      asked.push({ ...q, short: a.refused.says })
    }
  }
  news(type: string): any[] {
    return this.frames.filter((f) => f.type === type)
  }
  /** The card, once `test` takes it. */
  card(sessionId: string, test: (s: any) => unknown = () => true): Promise<any> {
    return until(() => {
      const s = this.sessions.get(sessionId)
      return s && test(s) ? s : null
    }, `the card of ${sessionId}`, 10_000)
  }
  close(): void {
    this.#end.closed(1000)
  }
}
