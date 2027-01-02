/**
 * When an isolated session ends (PROTOCOL §11.13, DESIGN §10.16, SAFETY TS-67, TS-68): some minutes
 * after its last word when nothing is open, or when its time is up. One of these for each session, and nothing else ends one
 * for being done. What is open is the server's own to know; what can't be told counts as open, so no work is cut off, and
 * the end by time holds all the same.
 */
import type { SealedFinish, SessionSummary } from "../../codec/src/index.ts"
import type { Clock, Timer } from "../../box/src/ports.ts"
import { isObj, type Json } from "../../box/src/util.ts"
import { MINUTE_MS } from "../../box/src/values.ts"

/** A message on its way in keeps a session this long, until its turn is seen to begin: it is typed at once, and the agent takes it up when its box is free. */
export const ON_ITS_WAY_MS = 60_000
/** Its own hooks are believed over the card for this long: the card may be behind, and a turn that was broken off never tells its end. */
const CARD_BEHIND_MS = 60_000

export interface FinishOptions {
  clock: Clock
  timer: Timer
  finish: SealedFinish
  /** Its own isolated sessions, a question of its program, whatever else the server knows that isn't on its card. */
  alsoOpen(): boolean
  /** Its card as it is now. Undefined: it can't be told, and its own hooks have to say everything. */
  card(): SessionSummary | undefined
  /** `at` changed. */
  changed(): void
  /** It is done: it is ended now. */
  over(): void
}

export class Finish {
  readonly #o: FinishOptions
  /** Its own hooks: whether a turn goes on, when they last said so, and what runs in the background. */
  #turn = true
  #heard: number
  #background: "none" | "some" | "unknown" = "unknown"
  /** When they last said that something does. */
  #listed = 0
  /** It has said its last word: its turn ended by itself. */
  #said = false
  #failed = false
  #coming = 0
  #at: number | undefined
  #cancel: (() => void) | null = null
  #stopped = false
  #since: number | undefined

  constructor(o: FinishOptions) {
    this.#o = o
    this.#heard = o.clock.now()
  }

  /** When it ends by itself, unless something begins again. */
  get at(): number | undefined {
    return this.#at
  }

  /** Since when nothing of it is open; undefined: something is. Also of one that never ends by itself: that "never" is about time (DESIGN §10.34). */
  get restsSince(): number | undefined {
    return this.#since
  }
  /** Whether it has only been kept for a further word for so long, by all that is known at this moment. */
  restsFor(ms: number): boolean {
    this.look()
    return !this.#stopped && this.#since !== undefined && this.#o.clock.now() - this.#since >= ms
  }

  /** A hook of the session or of a helper in it. */
  hook(ev: Json): void {
    this.#hook(ev)
    if (this.#background === "some") this.#listed = this.#o.clock.now()
    this.look()
  }
  #hook(ev: Json): void {
    const own = ev.agent_id === undefined
    switch (ev.hook_event_name) {
      case "Stop":
        if (!own) break
        this.#background = behindIt(ev.background_tasks)
        this.#done()
        break
      case "StopFailure":
        if (!own) break
        // It ended on an error or a limit: that is no last word, and somebody or something may go on with it.
        this.#turn = false
        this.#said = false
        this.#failed = true
        break
      case "SubagentStop": {
        // The helper lists itself as running even at its real end.
        const rest = Array.isArray(ev.background_tasks) ? ev.background_tasks.filter((t) => !(isObj(t) && t.id === ev.agent_id)) : ev.background_tasks
        this.#background = behindIt(rest)
        break
      }
      case "UserPromptSubmit":
      case "PreToolUse":
      case "PostToolUse":
      case "PostToolUseFailure":
      case "PermissionRequest":
        this.#began(own)
        break
      case "SessionStart":
        // A clear: nothing is said yet in the new conversation, and nobody works in it.
        this.#turn = false
        this.#said = false
        this.#background = this.#background === "some" ? "some" : "unknown"
    }
  }
  #began(own: boolean): void {
    this.#heard = this.#o.clock.now()
    if (!own) {
      this.#background = "some"
      return
    }
    this.#turn = true
    this.#said = false
    this.#failed = false
    this.#coming = 0
  }
  #done(): void {
    this.#turn = false
    this.#said = true
    this.#failed = false
  }

  /** Its last words were read (whoever follows it says so). */
  spoke(): void {
    this.#done()
    this.look()
  }
  /** Something of it was seen to go on. */
  works(): void {
    this.#began(true)
    this.look()
  }
  /** Words are about to be handed to it: from now on it isn't ended for being done, unless they never arrive. */
  coming(): void {
    this.#coming = this.#o.clock.now() + ON_ITS_WAY_MS
    this.look()
  }
  /** They didn't get there. */
  notComing(): void {
    this.#coming = 0
    this.look()
  }

  /** Whether anything is open or under way, by all that is known at this moment. */
  open(): boolean {
    const now = this.#o.clock.now()
    if (now < this.#coming || this.#failed) return true
    const c = this.#card()
    if (this.#o.alsoOpen()) return true
    if (!c) return this.#turn || !this.#said || this.#background !== "none"
    const state = c.state as { kind?: unknown; outcome?: unknown }
    if (state.kind !== "at_rest" || state.outcome !== "done") return true
    if (c.asks.length > 0 || c.menu !== undefined || c.queue.length > 0 || c.stop !== undefined) return true
    // What the session waits for, by the one who knows all of it. What runs but doesn't count holds nothing; a command nobody can tell anything of does.
    if (c.backgroundCommands.cantTell > 0 || (c.awaited ? c.awaited.counted.length > 0 : c.backgroundCommands.running > 0)) return true
    // Its own hooks are the first to know that a turn began; one that was broken off never tells its end.
    if (this.#turn && now - this.#heard < CARD_BEHIND_MS) return true
    if (this.#background === "some" && (!c.awaited || now - this.#listed < CARD_BEHIND_MS)) return true
    return !(this.#said || c.lastWords !== undefined)
  }
  #card(): SessionSummary | undefined {
    try {
      return this.#o.card()
    } catch {
      return undefined
    }
  }

  /** Works out anew when it ends. Called after anything that may have changed that, and every few seconds. */
  look(): void {
    if (this.#stopped) return
    const { finish, clock, timer } = this.#o
    const open = this.open()
    if (open) this.#since = undefined
    else this.#since ??= clock.now()
    if (finish.kind !== "after" || open) {
      if (this.#at === undefined) return
      this.#clear()
      return this.#o.changed()
    }
    if (this.#at !== undefined) return
    const wait = finish.minutes * MINUTE_MS
    this.#at = clock.now() + wait
    this.#cancel = timer.after(wait, () => this.#due())
    this.#o.changed()
  }
  /** Its moment: everything is looked at once more, and nothing happens between that and its end. */
  #due(): void {
    if (this.#stopped || this.#at === undefined) return
    this.look()
    if (this.#at === undefined) return
    if (this.#o.clock.now() < this.#at) {
      this.#cancel = this.#o.timer.after(this.#at - this.#o.clock.now(), () => this.#due())
      return
    }
    this.stop()
    this.#o.over()
  }
  #clear(): void {
    this.#cancel?.()
    this.#cancel = null
    this.#at = undefined
  }
  stop(): void {
    this.#stopped = true
    this.#clear()
  }
}

/** `background_tasks` of a hook: missing isn't empty, and an entry that can't be read may well run. */
function behindIt(v: unknown): "none" | "some" | "unknown" {
  if (!Array.isArray(v)) return "unknown"
  const over = new Set(["completed", "failed", "stopped", "killed"])
  return v.every((t) => isObj(t) && over.has(t.status as string)) ? "none" : "some"
}
