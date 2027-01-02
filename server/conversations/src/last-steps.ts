/**
 * What a helper, or an agent program that a command started, did last, and how its turn stands: from the end of its own conversation file
 * alone, for the list of what a session waits for (PROTOCOL §11.18, DESIGN §10.31). It is asked for a dozen at once, every few seconds, so
 * no file is read whole for it, and none again that hasn't changed.
 *
 * The line is the one its own chat shows (SAFETY TS-34): masked, cleaned and cut, no command's output and no file's contents.
 */
import type { ShortText } from "../../codec/src/index.ts"
import { PartsRead } from "./glance.ts"
import { isObj } from "./happen.ts"
import { fileFacts } from "./inside.ts"
import { Kept } from "./kept.ts"
import { HISTORY_LIMITS, TREE_LIMITS } from "./limits.ts"
import { findConversation, findHelper, type Homes } from "./locate.ts"
import type { ConversationAt } from "./said.ts"

export interface LastStep {
  /** Absent: nothing yet, or nothing that can be seen. */
  last?: ShortText
  /** When that step began. */
  lastAt?: number
  /** The time of its latest line, whatever it says: the last sign that it gets somewhere. */
  signAt?: number
  /**
   * How its last turn stands. `under_way` is only what the file says: a program that is gone has written no more, and how it ended isn't known then.
   * `done` doesn't say that nothing of its own still runs.
   */
  turn: "done" | "failed" | "not_known" | "stopped" | "under_way"
}

export class LastSteps {
  readonly #homes: Homes
  readonly #kept = new Kept<LastStep>(TREE_LIMITS.files)

  constructor(o: { homes: Homes }) {
    this.#homes = o.homes
  }

  /** An agent program's, by its session's id. Undefined: its conversation isn't among the agents' folders known here, or can't be read. */
  async ofProgram(agent: ConversationAt["agent"], sessionId: string): Promise<LastStep | undefined> {
    const at = await findConversation(this.#homes, agent, sessionId)
    return at ? this.#of(at, false) : undefined
  }

  /** A helper's of this session, a helper's helper and one of a workflow among them. */
  async ofHelper(session: ConversationAt, helperId: string): Promise<LastStep | undefined> {
    const at = await findHelper(session, helperId, this.#homes)
    return at ? this.#of(at, true) : undefined
  }

  async #of(at: ConversationAt, helper: boolean): Promise<LastStep | undefined> {
    const facts = await fileFacts(at.path)
    if (!facts?.isFile) return undefined
    const step = await this.#kept.of(at.path, facts, () => readStep(at, helper)).catch(() => undefined)
    return step && { ...step }
  }
}

async function readStep(at: ConversationAt, helper: boolean): Promise<LastStep> {
  const step = await PartsRead.of(at, async (open) => {
    // A picture may fill the first part alone: then once more, further back.
    for (const bytes of [HISTORY_LIMITS.endBytes, HISTORY_LIMITS.wholeBytes]) {
      // A helper's file, and perhaps that of a program run for one answer, has no line for the end of a turn: its last reply says it.
      let repliedLast = false
      const each = (line: object): void => {
        if (isObj(line) && (line.type === "assistant" || line.type === "user")) repliedLast = line.type === "assistant" && isObj(line.message) && line.message.stop_reason === "end_turn"
      }
      const parts = open({ helper, each })
      await parts.end(bytes)
      const { deriver } = parts
      const last = deriver.lastDone()
      if (last === undefined && bytes < parts.size && bytes !== HISTORY_LIMITS.wholeBytes) continue
      const { turn } = deriver
      return {
        ...(last ? { last: last.says, ...(last.at !== undefined ? { lastAt: last.at } : {}) } : {}),
        ...(deriver.stirredAt !== undefined ? { signAt: deriver.stirredAt } : {}),
        turn: turn.kind === "none" ? "not_known" : turn.kind === "open" ? (repliedLast ? "done" : "under_way") : turn.how === "wall" ? "failed" : turn.how,
      } satisfies LastStep
    }
    return null
  })
  if (step === null) throw new Error("not to be read")
  return step
}
