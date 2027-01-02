/**
 * The helpers' rows of `session.board` (PROTOCOL §11.4), for the piece that puts isolated and waiting sessions beside them: what each did
 * last, in the line its own chat shows (SAFETY TS-34: masked, cut, no command's output and no file's contents), and what it used, counted as
 * the session's use is. What isn't known is left out, never nought.
 *
 * Each helper's own file is read when it has changed since the last look, one after the other.
 */
import type { BoardRow } from "../../codec/src/index.ts"
import { shortText } from "./guard.ts"
import { fileFacts } from "./inside.ts"
import { Kept } from "./kept.ts"
import { BOARD_HELPERS, SHORT, TREE_LIMITS } from "./limits.ts"
import { findHelper, helperMeta, type Homes } from "./locate.ts"
import { ConversationReader } from "./reader.ts"
import type { ConversationAt, SaidHelper } from "./said.ts"
import { threadUse } from "./use.ts"

export type HelperRow = Extract<BoardRow, { kind: "helper" }>
type Read = Pick<HelperRow, "last" | "use">

export interface BoardAsked {
  /** The session runs with a provider that isn't the agent's own: then no price is known. */
  paidElsewhere?: boolean
}

/** `begunFrom`: the conversations it may have begun with a copy of. */
async function readHelper(at: ConversationAt, begunFrom: readonly ConversationAt[]): Promise<Read> {
  const r = new ConversationReader(at, { keepEntries: false, helper: true, tail: { pollMs: 0 } })
  await r.readOnce()
  const last = r.deriver.lastDone()?.says
  const use = await threadUse(at, begunFrom)
  return { ...(last ? { last } : {}), ...(use ? { use } : {}) }
}

export class BoardHelpers {
  readonly #homes: Homes | undefined
  readonly #kept = new Kept<Read>(TREE_LIMITS.files)

  constructor(o: { homes?: Homes } = {}) {
    this.#homes = o.homes
  }

  /**
   * `helpers`: as `Said` has them, without those that only carry an isolated session's report. At work first, then the newest first, one whose
   * beginning isn't known behind the others; at most `BOARD_HELPERS` rows, of which `total` counts all.
   */
  async rows(session: ConversationAt, helpers: readonly SaidHelper[], o: BoardAsked = {}): Promise<{ rows: HelperRow[]; total: number }> {
    const ended = (h: SaidHelper): number => (h.state === "running" ? 0 : 1)
    const shown = [...helpers].sort((a, b) => ended(a) - ended(b) || (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, BOARD_HELPERS)
    const rows: HelperRow[] = []
    for (const h of shown) {
      const { last, use } = await this.#of(session, h)
      if (use && o.paidElsewhere) delete use.microUsd
      rows.push({
        kind: "helper",
        helperId: h.helperId,
        name: shortText(h.purpose, SHORT.purpose),
        ...(h.parent !== undefined && h.parent !== session.sessionId ? { parent: h.parent } : {}),
        state: h.state,
        ...(h.startedAt !== undefined ? { startedAt: h.startedAt } : {}),
        ...(h.endedAt !== undefined ? { endedAt: h.endedAt } : {}),
        ...(last ? { last } : {}),
        ...(use ? { use } : {}),
      })
    }
    return { rows, total: helpers.length }
  }

  async #of(session: ConversationAt, { helperId, parent }: SaidHelper): Promise<Read> {
    const at = await findHelper(session, helperId, this.#homes)
    const facts = at ? await fileFacts(at.path) : null
    if (!at || !facts?.isFile) return {}
    const read = await this.#kept.of(at.path, facts, async () => {
      if (session.agent !== "claude_code" || !(await helperMeta(at.path))?.isFork) return readHelper(at, [])
      const between = parent !== undefined && parent !== session.sessionId ? await findHelper(session, parent, this.#homes) : null
      return readHelper(at, between ? [session, between] : [session])
    })
    return { ...read, ...(read.use ? { use: { ...read.use } } : {}) }
  }
}
