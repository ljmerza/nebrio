/**
 * The calls to MCP servers that run in one Codex session, told to the sessions' piece, which alone
 * counts them. A set by Codex's own ids: heard of twice a call is in it once, and what has ended never comes back.
 *
 * Codex says a call's beginning and end as items. Its end may never come (an interrupted turn), and what ended while the connection was gone isn't
 * said again. So whatever a turn waited for ends with that turn, and until it is known what runs nothing is said: not known isn't none.
 *
 * What a call was given and what it gave back is never read here (TS-99): only the names, the id and when it began.
 */
import type { ToolCallNews } from "../ports.ts"
import { CALLS_REMEMBERED } from "../numbers.ts"
import { Few } from "./few.ts"
import { isObject } from "./rpc.ts"

type Distributive<T> = T extends unknown ? Omit<T, "agent" | "at" | "path" | "pid" | "sessionId" | "terminalId"> : never
export type CallBody = Distributive<ToolCallNews>

interface Call {
  server: string
  tool: string
  startedAt: number
  turnId?: string
  helperId?: string
  /** The connection it was last heard on. */
  round: number
}

/** Where an item came from. */
export interface ItemFrom {
  at: number
  round: number
  /** When it began, as Codex says it beside the item. */
  startedAt?: unknown
  turnId?: string
  helperId?: string
}

interface Said {
  id: string
  server: string
  tool: string
  over: boolean
  startedAt?: unknown
}

/** A call to an MCP server as an item has it; undefined: something else, or one without its names. */
function callOf(item: unknown): Said | undefined {
  if (!isObject(item) || item.type !== "mcpToolCall") return undefined
  const { id, server, tool, status } = item
  if (typeof id !== "string" || !id || typeof server !== "string" || !server || typeof tool !== "string" || !tool) return undefined
  return { id, server, tool, over: status !== undefined && status !== "inProgress", startedAt: item.startedAtMs }
}

export class Calls {
  readonly #tell: (body: CallBody, at: number) => void
  readonly #runs = new Map<string, Call>()
  readonly #over = new Few(CALLS_REMEMBERED)
  readonly #turnsOver = new Few(CALLS_REMEMBERED)
  #known = false

  constructor(tell: (body: CallBody, at: number) => void) {
    this.#tell = tell
  }

  /** Whether it has been said what runs since the last connection was made. */
  get known(): boolean {
    return this.#known
  }

  /** Before the first call that the session's own turn waits for now; `at` when there is none. */
  before(at: number): number {
    return Math.min(at, ...[...this.#runs.values()].filter((c) => c.helperId === undefined).map((c) => c.startedAt - 1))
  }

  item(which: "completed" | "started", item: unknown, from: ItemFrom): void {
    const c = callOf(item)
    if (!c) return
    if (which === "completed" || c.over) return this.#ended(c.id, from.at)
    if (this.#over.has(c.id) || (from.turnId !== undefined && this.#turnsOver.has(from.turnId))) return
    const has = this.#runs.get(c.id)
    if (has) {
      // Said again after joining again.
      has.round = from.round
      return
    }
    const startedAt = timeOf(from.startedAt ?? c.startedAt, from.at)
    this.#runs.set(c.id, { server: c.server, tool: c.tool, startedAt, round: from.round, ...(from.turnId !== undefined ? { turnId: from.turnId } : {}), ...(from.helperId !== undefined ? { helperId: from.helperId } : {}) })
    this.#tell({ kind: "begins", callId: c.id, name: { server: c.server, tool: c.tool }, ...(from.helperId !== undefined ? { helperId: from.helperId } : {}) }, startedAt)
  }

  #ended(id: string, at: number): void {
    this.#over.add(id)
    if (this.#runs.delete(id)) this.#tell({ kind: "ended", callId: id }, at)
  }

  /** A turn has ended, however it did: nothing it waited for runs. `helperId`: a helper's. Without its id: whichever it was. */
  afterTurn(turnId: string | undefined, at: number, helperId?: string): void {
    if (turnId !== undefined) this.#turnsOver.add(turnId)
    for (const [id, c] of [...this.#runs]) {
      if (c.helperId === helperId && (turnId === undefined || c.turnId === undefined || c.turnId === turnId)) this.#ended(id, at)
    }
  }

  /**
   * What runs now, said whole: on the connection of `round`, with the session's own turn `turnId` going on (null: none does). `items`: what Codex has of
   * that turn; undefined: that couldn't be read, and then it isn't known what runs.
   */
  now(round: number, at: number, turnId: string | undefined | null, items?: readonly unknown[]): void {
    const said = new Map((items ?? []).flatMap((i) => callOf(i) ?? []).map((c) => [c.id, c]))
    for (const c of said.values()) if (c.over) this.#over.add(c.id)
    const old = [...this.#runs].filter(([, c]) => c.round !== round)
    for (const [id, c] of old) {
      // A helper's own notices don't come any more, unless Codex said it again. What the turn waits for stays as long as the turn does.
      const on = c.helperId === undefined && turnId !== null && (c.turnId === undefined || turnId === undefined || c.turnId === turnId)
      if (!on || this.#over.has(id)) this.#runs.delete(id)
      else c.round = round
    }
    for (const id of [...this.#runs.keys()]) if (this.#over.has(id)) this.#runs.delete(id)
    if (turnId !== null) {
      if (items === undefined) return
      for (const c of said.values()) {
        if (!c.over && !this.#runs.has(c.id)) this.#runs.set(c.id, { server: c.server, tool: c.tool, startedAt: timeOf(c.startedAt, at), round, ...(turnId !== undefined ? { turnId } : {}) })
      }
    }
    this.#known = true
    this.#tell({ kind: "now", calls: [...this.#runs].map(([callId, c]) => ({ callId, name: { server: c.server, tool: c.tool }, startedAt: c.startedAt, ...(c.helperId !== undefined ? { helperId: c.helperId } : {}) })) }, at)
  }

  /** Codex can't be heard any more. */
  lost(at: number): void {
    if (!this.#known) return
    this.#known = false
    this.#tell({ kind: "not_known" }, at)
  }
}

const timeOf = (v: unknown, at: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, at) : at)
