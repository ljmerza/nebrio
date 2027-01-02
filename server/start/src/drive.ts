/**
 * Keys into a held terminal, for what the typist has no operation for: the arrows of `/rewind`'s list and of the model picker, its `s`, Enter behind
 * a command, Space on the side question's panel, Esc out of a list this part opened. One change at a time for each terminal; the berth's typing
 * lock is taken, and right before each key it is asked whether the terminal still shows the session meant (VS-23), so one that has gone over to
 * another session gets nothing more. What came of it is always looked for on the screen, never assumed.
 */
import type { TerminalsServer, Typist } from "../../terminals/src/index.ts"
import { KEY_GAP, LOCK_WAIT, LOOK_EVERY, STILL } from "./values.ts"

export type Tracker = NonNullable<ReturnType<TerminalsServer["tracker"]>>
export type Reading = Awaited<ReturnType<Tracker["lookNow"]>>

export const KEY = {
  ctrlU: "\x15", down: "\x1b[B", enter: "\r", esc: "\x1b", left: "\x1b[D", right: "\x1b[C", space: " ", up: "\x1b[A",
} as const

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)))
}

/** The screen's rows as text (wide characters once, trailing spaces gone). */
export function screenRows(tr: Tracker): string[] {
  const g = tr.grid()
  return g.cells.map((row) => row.map((c) => (c.w === 0 ? "" : c.ch || " ")).join("").replace(/[\s ]+$/, ""))
}

export type KeysResult = "busy" | "done" | "gone" | "not_this_session"

export class Driver {
  readonly terminals: TerminalsServer
  readonly typist: Typist
  readonly #mayType: (terminalId: string) => boolean
  readonly #lanes = new Map<string, Promise<unknown>>()

  constructor(terminals: TerminalsServer, typist: Typist, mayType: (terminalId: string) => boolean) {
    this.terminals = terminals
    this.typist = typist
    this.#mayType = mayType
  }

  mayType(terminalId: string): boolean {
    return this.#mayType(terminalId)
  }

  /** Runs `job` alone among this part's changes to that terminal. */
  async lane<T>(terminalId: string, job: () => Promise<T>): Promise<T> {
    const before = this.#lanes.get(terminalId) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((r) => (release = r))
    const chained = before.then(() => mine)
    this.#lanes.set(terminalId, chained)
    try {
      await before
      return await job()
    } finally {
      release()
      if (this.#lanes.get(terminalId) === chained) this.#lanes.delete(terminalId)
    }
  }

  tracker(terminalId: string): Tracker | undefined {
    const tr = this.terminals.tracker(terminalId)
    if (!tr || tr.stopped || tr.ended || tr.client.closed) return undefined
    return tr
  }

  /** Sends keys one by one, each only while the terminal shows the session meant. */
  async keys(terminalId: string, keys: string[], gapMs = KEY_GAP): Promise<KeysResult> {
    const tr = this.tracker(terminalId)
    if (!tr) return "gone"
    if (!this.#mayType(terminalId)) return "not_this_session"
    const locked = await tr.client.lock(LOCK_WAIT)
    if (!locked) return "busy"
    try {
      for (const k of keys) {
        if (tr.ended || tr.client.closed) return "gone"
        if (!this.#mayType(terminalId)) return "not_this_session"
        tr.client.input(k)
        await sleep(gapMs)
      }
      return "done"
    } finally {
      tr.client.unlock()
    }
  }

  /**
   * Sends one key only while `still` holds for the screen as it is right then, inside the typing lock: `s` in the model picker only while the cursor
   * stands on the chosen row. "changed": it didn't hold, and nothing was sent.
   */
  async keyIf(terminalId: string, key: string, still: (tr: Tracker, now: Reading) => boolean): Promise<KeysResult | "changed"> {
    const tr = this.tracker(terminalId)
    if (!tr) return "gone"
    if (!this.#mayType(terminalId)) return "not_this_session"
    const locked = await tr.client.lock(LOCK_WAIT)
    if (!locked) return "busy"
    try {
      if (tr.ended || tr.client.closed) return "gone"
      if (!this.#mayType(terminalId)) return "not_this_session"
      const now = await tr.lookNow()
      if (!still(tr, now)) return "changed"
      tr.client.input(key)
      await sleep(KEY_GAP)
      return "done"
    } finally {
      tr.client.unlock()
    }
  }

  async look(terminalId: string): Promise<Reading | null> {
    const tr = this.tracker(terminalId)
    if (!tr) return null
    return tr.lookNow()
  }

  async settled(terminalId: string, ms = STILL): Promise<Reading | null> {
    const tr = this.tracker(terminalId)
    if (!tr) return null
    return tr.settle(ms)
  }

  rows(terminalId: string): string[] {
    const tr = this.tracker(terminalId)
    return tr ? screenRows(tr) : []
  }

  /** Looks again and again until `seen` gives something, the terminal goes, or `ms` passes. */
  async waitFor<T>(terminalId: string, ms: number, seen: (r: Reading, rows: string[]) => T | null | undefined): Promise<T | null> {
    const until = Date.now() + ms
    for (;;) {
      const tr = this.tracker(terminalId)
      if (!tr) return null
      const r = await tr.lookNow()
      const got = seen(r, screenRows(tr))
      if (got !== null && got !== undefined) return got
      if (Date.now() >= until) return null
      await tr.outputOrTimeout(LOOK_EVERY)
    }
  }
}

/** The rows after the last row where our command was echoed (`❯ /model …`), or null when it isn't on the screen. */
export function rowsAfterCommand(rows: string[], command: string): string[] | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const t = rows[i]!.replace(/ /g, " ")
    if (/^\s*[❯>]\s/.test(t) && t.replace(/^\s*[❯>]\s+/, "").trim().startsWith(command)) return rows.slice(i + 1)
  }
  return null
}
