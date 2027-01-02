/**
 * What the isolated sessions on a board have used (`BoardRow.use`).
 *
 * A board is drawn every three seconds and nothing may have happened in between, so `UseKeeper` holds on to what it
 * knows until the session moves. It reads two at a time for all boards together. A board gives an unknown figure some
 * time to arrive, an old one less, and then shows itself with what there is; what comes late is there at its next
 * drawing. After ten seconds a reading is given up. A figure nobody knows is absent and not nought.
 *
 * `conversationUses` gets them from the real reader and counts like `session.use`, a reply once.
 */
import { findHelper, readUse } from "../../conversations/src/index.ts"
import type { BoardUse } from "../../codec/src/index.ts"
import { USE_AGAIN_WITHIN, USE_AT_ONCE, USE_FIRST_WITHIN, USE_GIVES_UP_AFTER, USE_KEPT, USE_LIVE_EVERY } from "./limits.ts"
import { errorName, whole, type Clock, type ConversationAt, type Report, type Timer, type UseOf, type UseSaid, type UseSource } from "./ports.ts"

export interface UseWanted {
  /** Its row on the board. */
  key: string
  of: UseOf
  /** What was last seen of it: another mark, another reading. */
  mark: string
  /** It is at work: its file may have grown though nothing was seen, so it is read again after `USE_LIVE_EVERY`. */
  live: boolean
}

interface Kept {
  mark: string
  at: number
  use?: BoardUse
  /** Read at least once, also when nothing could be told. */
  read: boolean
  reading?: Promise<void>
}

function useOf(v: UseSaid | null | undefined): BoardUse | undefined {
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(Math.round(n)) && n >= 0
  if (!v || !count(v.tokens)) return undefined
  return count(v.microUsd) ? { tokens: Math.round(v.tokens), microUsd: Math.round(v.microUsd) } : { tokens: Math.round(v.tokens) }
}

export class UseKeeper {
  readonly #o: { source: UseSource; clock: Clock; timer: Timer; report: Report }
  readonly #kept = new Map<string, Kept>()
  readonly #queue: (() => Promise<void>)[] = []
  #running = 0

  constructor(o: { source: UseSource; clock: Clock; timer: Timer; report: Report }) {
    this.#o = o
  }

  /** What is known of each, after asking for what is new and waiting a little for it. */
  async of(wanted: readonly UseWanted[]): Promise<Map<string, BoardUse>> {
    const wait: Promise<void>[] = []
    let first = false
    for (const w of wanted) {
      const k = this.#ask(w)
      if (!k.reading) continue
      wait.push(k.reading)
      if (!k.read) first = true
    }
    if (wait.length > 0) {
      let cancel = () => {}
      const enough = new Promise<void>((r) => (cancel = this.#o.timer.after(first ? USE_FIRST_WITHIN : USE_AGAIN_WITHIN, r)))
      await Promise.race([Promise.all(wait), enough])
      cancel()
    }
    const out = new Map<string, BoardUse>()
    for (const w of wanted) {
      const use = this.#kept.get(w.key)?.use
      if (use) out.set(w.key, use)
    }
    return out
  }

  #ask(w: UseWanted): Kept {
    const now = this.#o.clock.now()
    let k = this.#kept.get(w.key)
    if (k) this.#kept.delete(w.key) // the ones asked for last stay longest
    else k = { mark: "", at: 0, read: false }
    this.#kept.set(w.key, k)
    if (this.#kept.size > USE_KEPT) this.#kept.delete(this.#kept.keys().next().value!)
    const due = !k.read || k.mark !== w.mark || (w.live && (now - k.at >= USE_LIVE_EVERY || now < k.at))
    if (due && !k.reading) {
      const kept = k
      k.mark = w.mark
      k.reading = new Promise<void>((done) => {
        this.#queue.push(async () => {
          kept.at = this.#o.clock.now()
          const said = await this.#read(w.of)
          kept.use = useOf(said)
          kept.read = true
          kept.reading = undefined
          done()
        })
      })
      this.#next()
    }
    return k
  }

  #next(): void {
    while (this.#running < USE_AT_ONCE && this.#queue.length > 0) {
      const job = this.#queue.shift()!
      this.#running++
      void job().finally(() => {
        this.#running--
        this.#next()
      })
    }
  }

  async #read(of: UseOf): Promise<UseSaid | null | undefined> {
    let cancel = () => {}
    const left = new Promise<null>((r) => {
      cancel = this.#o.timer.after(USE_GIVES_UP_AFTER, () => {
        this.#o.report({ kind: "use_failed", errorName: "TimedOut" })
        r(null)
      })
    })
    try {
      return await Promise.race([(async () => this.#o.source.use(of))(), left])
    } catch (e) {
      this.#o.report({ kind: "use_failed", errorName: errorName(e) })
      return null
    } finally {
      cancel()
    }
  }
}

/**
 * The use of sessions, read from the agents' own files, at list prices where the models' are known. With an isolated session
 * goes what its go-between used; of that no price known means none for the whole.
 */
export function conversationUses(clock: Clock): UseSource {
  const one = async (of: { at: ConversationAt; helperId?: string; helpers?: string[]; paidElsewhere: boolean }): Promise<UseSaid | null> => {
    const common = { usesPlanWindows: false, readAt: whole(clock.now()), paidElsewhere: of.paidElsewhere }
    let use
    if (of.helperId !== undefined) {
      const at = await findHelper(of.at, of.helperId)
      if (!at) return null
      use = await readUse(at, { ...common, helpers: [] })
    } else if (of.at.agent === "codex") {
      const helpers = []
      for (const id of of.helpers ?? []) {
        const at = await findHelper(of.at, id)
        if (at) helpers.push(at)
      }
      use = await readUse(of.at, { ...common, helpers })
    } else use = await readUse(of.at, common)
    if (!use?.tokens) return null
    const { fresh, written, reread, output } = use.tokens
    const said: UseSaid = { tokens: fresh + written + reread + output }
    if (use.cost && !use.cost.partlyUnpriced) said.microUsd = use.cost.amount.microUsd
    return said
  }
  return {
    async use(of) {
      let sum = await one(of)
      for (const h of of.with ?? []) {
        const more = await one({ at: h.at, helperId: h.helperId, paidElsewhere: of.paidElsewhere })
        if (!more) continue
        const before: UseSaid = sum ?? { tokens: 0, microUsd: 0 }
        sum = { tokens: before.tokens + more.tokens }
        if (before.microUsd !== undefined && more.microUsd !== undefined) sum.microUsd = before.microUsd + more.microUsd
      }
      return sum
    },
  }
}
