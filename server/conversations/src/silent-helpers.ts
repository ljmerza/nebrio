/**
 * Helpers of which nothing is heard any more: the file says they run, but the agent's program has gone and their own file has been quiet
 * for `HELPER_SILENT_MS`. How such a one ended isn't known (`ended_unknown`, PROTOCOL §3.3), and it is taken back when it speaks again.
 *
 * Only a file's time is looked at, and only while the conversation says that a helper runs.
 */
import { fileFacts } from "./inside.ts"
import { HELPER_SILENT_LOOK_MS, HELPER_SILENT_MS } from "./limits.ts"
import { findHelper, type Homes } from "./locate.ts"
import type { Clock, Timer } from "./ports.ts"
import type { ConversationAt } from "./said.ts"

export interface SilentHelpersOptions {
  /** The session's own conversation. */
  at: ConversationAt
  /** The helpers said to run, now. */
  running: () => { helperId: string; startedAt?: number }[]
  /** Whether the agent's program of this session runs. Undefined: not known, and then nobody is given up. */
  agentRuns: () => boolean | undefined
  clock: Clock
  timer: Timer
  homes?: Homes
  /** Who is silent has changed. */
  changed: () => void
}

export class SilentHelpers {
  readonly #o: SilentHelpersOptions
  /** When each was last heard of. */
  #silent = new Map<string, number>()
  #cancel: (() => void) | null = null
  #looking = false
  #stopped = false

  constructor(o: SilentHelpersOptions) {
    this.#o = o
  }

  /** When a helper that is given up was last heard of; undefined for any other. */
  heardAt(helperId: string): number | undefined {
    return this.#silent.get(helperId)
  }

  /** The conversation has news, or somebody begins to take it. */
  update(): void {
    if (!this.#stopped && !this.#looking && !this.#cancel && this.#o.running().length) void this.look()
  }

  async look(): Promise<void> {
    this.#looking = true
    const { at, clock, homes } = this.#o
    const next = new Map<string, number>()
    let wait = Infinity
    const gone = this.#o.agentRuns() === false
    for (const h of this.#o.running()) {
      const file = await findHelper(at, h.helperId, homes)
      const wrote = file ? (await fileFacts(file.path))?.mtimeMs : undefined
      const heard = Math.max(wrote ?? 0, h.startedAt ?? 0)
      const left = heard + HELPER_SILENT_MS - clock.now()
      if (gone && left <= 0) next.set(h.helperId, Math.round(heard))
      wait = Math.min(wait, gone && left > 0 ? left : Math.max(left, HELPER_SILENT_LOOK_MS))
    }
    this.#looking = false
    if (this.#stopped) return
    if (wait !== Infinity) {
      this.#cancel = this.#o.timer.after(wait, () => {
        this.#cancel = null
        void this.look()
      })
    }
    const was = JSON.stringify([...this.#silent])
    this.#silent = next
    if (JSON.stringify([...next]) !== was) this.#o.changed()
  }

  stop(): void {
    this.#stopped = true
    this.#cancel?.()
    this.#cancel = null
  }
}
