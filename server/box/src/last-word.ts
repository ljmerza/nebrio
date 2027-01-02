/**
 * The word before a session's end (PROTOCOL §11.1, DESIGN §10.2): save your work. Words typed in the middle of a turn may wait for its end; what a
 * hook's answer adds is certain to reach the model. So both ways are open and the first one that gets through closes the other: the next
 * hook of the session itself carries it; when none comes for a quarter of a minute it is typed as a person's message is.
 */
import type { Clock, Timer } from "./ports.ts"
import { WORD_BEFORE_END_MS } from "./values.ts"
import { isObj, type Json } from "./util.ts"

/** A session at work has a hook every few seconds. */
const QUIET_MS = 15_000
/** Events whose answer may add words for the model, asked of the session itself. */
const CARRIES: ReadonlySet<string> = new Set(["PostToolUse", "UserPromptSubmit"])

/** What a hook's answer is to carry; `given` says whether it left with it. */
export interface Added {
  words: string
  given(yes: boolean): void
}

export class LastWord {
  readonly #o: LastWordOptions
  /** `offered`: in a hook's answer on its way. `typing`: being typed. */
  #state: "early" | "due" | "offered" | "typing" | "over" = "early"
  #cancel: () => void

  constructor(o: LastWordOptions) {
    this.#o = o
    const wait = o.endsAt - WORD_BEFORE_END_MS - o.clock.now()
    this.#cancel = wait > 0 ? o.timer.after(wait, () => this.#due()) : () => {}
    if (wait <= 0) this.#due()
  }

  #due(): void {
    if (this.#state !== "early") return
    this.#state = "due"
    this.#soon()
  }
  #soon(): void {
    this.#cancel()
    this.#cancel = this.#o.timer.after(QUIET_MS, () => void this.#type())
  }

  async #type(): Promise<void> {
    if (this.#state === "over") return
    // Not into a question, nor to one that is done and about to be ended: looked at again.
    if (this.#state !== "due" || !this.#o.canType()) return this.#soon()
    this.#state = "typing"
    const ok = await this.#o.type(this.#o.words).catch(() => false)
    if (this.#state !== "typing") return
    if (ok) return this.#told()
    this.#state = "due"
    this.#soon()
  }

  /** What the answer to this hook is to add; null when it isn't the moment, or not this session's own. */
  add(ev: Json): Added | null {
    if (this.#state !== "due" || !CARRIES.has(ev.hook_event_name as string) || ev.agent_id !== undefined) return null
    this.#state = "offered"
    return {
      words: this.#o.words,
      given: (yes) => {
        if (this.#state !== "offered") return
        if (yes) this.#told()
        else this.#state = "due"
      },
    }
  }

  #told(): void {
    this.stop()
    this.#o.told()
  }
  stop(): void {
    this.#state = "over"
    this.#cancel()
  }
}
export interface LastWordOptions {
  clock: Clock
  timer: Timer
  endsAt: number
  words: string
  canType(): boolean
  type(words: string): Promise<boolean>
  told(): void
}

/**
 * A hook's answer with these words added for the model. Null when the answer decides something (a refusal, a stop): what
 * is added beside that may be passed over, so the words wait for the next one.
 */
export function withWords(answer: string, event: string, words: string): string | null {
  let a: Json
  try {
    const v: unknown = JSON.parse(answer.trim() === "" ? "{}" : answer)
    if (!isObj(v)) return null
    a = v
  } catch {
    return null
  }
  const own = isObj(a.hookSpecificOutput) ? a.hookSpecificOutput : {}
  if (a.decision !== undefined || a.continue === false || own.permissionDecision !== undefined) return null
  const before = typeof own.additionalContext === "string" && own.additionalContext !== "" ? `${own.additionalContext}\n\n` : ""
  return JSON.stringify({ ...a, hookSpecificOutput: { ...own, hookEventName: event, additionalContext: `${before}${words}` } })
}
