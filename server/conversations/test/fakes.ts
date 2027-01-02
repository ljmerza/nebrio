/** Stand-ins for the other parts (`src/ports.ts`): the live connection, what the sessions know, helpers that were turned. */
import { createDispatcher, emptyHandlers, writeEvent, writeReply, type HandlerTable, type SessionMove, type SessionSummary } from "../../codec/src/index.ts"
import type { Caller, Channel, HiddenLookUps, KeptOfSession, KnownSessions, Timer, TurnedCall, TurnedCalls } from "../src/ports.ts"

type Frame = Record<string, unknown>
type Run = (text: string, caller: Caller, out: (f: (seq: number) => string) => void) => Promise<void>

/** One connection: frames in as an app sends them, frames out as an app gets them, each through the codec. */
export class FakeConnection {
  frames: Frame[] = []
  #seq = 0
  #open = true
  #channels = new Map<string, { end: () => void }>()
  readonly #run: Run

  constructor(run: Run) {
    this.#run = run
  }
  #out(text: string): void {
    if (this.#open) this.frames.push(JSON.parse(text) as Frame)
  }
  /** An app's frame. What is sent on a channel it opens waits until its answer has gone. */
  frame(message: unknown): void {
    let answered = false
    const waiting: (() => void)[] = []
    const caller: Caller = {
      follow: (name) => {
        this.#channels.get(name)?.end()
        const ends: (() => void)[] = []
        let open = this.#open
        const channel: Channel = {
          send: (u) => {
            const go = (): void => {
              if (open) this.#out(writeEvent({ ...u, seq: ++this.#seq } as never))
            }
            if (answered) go()
            else waiting.push(go)
          },
          onEnd: (f) => void ends.push(f),
          get open() {
            return open
          },
        }
        const mine = {
          end: () => {
            if (!open) return
            open = false
            if (this.#channels.get(name) === mine) this.#channels.delete(name)
            for (const f of ends) f()
          },
        }
        this.#channels.set(name, mine)
        return channel
      },
      unfollow: (name) => {
        const c = this.#channels.get(name)
        c?.end()
        return c !== undefined
      },
    }
    void this.#run(typeof message === "string" ? message : JSON.stringify(message), caller, (f) => {
      this.#out(f(++this.#seq))
      answered = true
      for (const go of waiting) go()
    })
  }
  close(): void {
    for (const c of [...this.#channels.values()]) c.end()
    this.#open = false
  }
  answer(requestId: string): Frame | undefined {
    return this.frames.find((f) => f.type === "answer" && f.requestId === requestId)
  }
  updates(): Frame[] {
    return this.frames.filter((f) => f.type === "chat_update")
  }
}

export class FakeLive {
  readonly #table: HandlerTable<Caller>
  readonly #time: Timer
  problems: unknown[] = []
  constructor(handlers: Partial<HandlerTable<Caller>>, time: Timer) {
    this.#table = { ...emptyHandlers<Caller>(), ...handlers }
    this.#time = time
  }
  connect(): FakeConnection {
    const d = createDispatcher<Caller>(this.#table, { timer: this.#time, onProblem: (p) => void this.problems.push(p) })
    return new FakeConnection(async (text, caller, out) => {
      const h = await d.handle(text, caller)
      if (h.kind !== "answer") throw new Error(`no answer: ${h.kind}`)
      out((seq) => writeReply(h, seq, false))
    })
  }
}

/** What the sessions know, set by hand. */
export class FakeSessions implements KnownSessions {
  rows = new Map<string, SessionSummary>()
  moves = new Map<string, SessionMove>()
  keptOf = new Map<string, KeptOfSession>()
  starters = new Map<string, string>()
  since = new Map<string, number>()
  others = new Set<string>()
  windows = new Set<string>()
  listed = (id: string): SessionSummary | undefined => this.rows.get(id)
  movedTo = (id: string): SessionMove | undefined => this.moves.get(id)
  kept = (id: string): KeptOfSession | undefined => this.keptOf.get(id)
  starterOf = (id: string): string | undefined => this.starters.get(id)
  runsSince = (id: string): number | undefined => this.since.get(id)
  paidElsewhere = (id: string): boolean => this.others.has(id)
  usesPlanWindows = (id: string): boolean => this.windows.has(id)
}

export class FakeLookUps implements HiddenLookUps {
  ids = new Set<string>()
  has = (id: string): boolean => this.ids.has(id)
}

export class FakeTurned implements TurnedCalls {
  #calls = new Map<string, TurnedCall>()
  #told = new Set<(sessionId: string) => void>()
  set(sessionId: string, callId: string, call: TurnedCall): void {
    this.#calls.set(`${sessionId}/${callId}`, call)
    for (const f of [...this.#told]) f(sessionId)
  }
  get = (sessionId: string, callId: string): TurnedCall | undefined => this.#calls.get(`${sessionId}/${callId}`)
  onChange = (told: (sessionId: string) => void): (() => void) => {
    this.#told.add(told)
    return () => void this.#told.delete(told)
  }
  get listeners(): number {
    return this.#told.size
  }
}
