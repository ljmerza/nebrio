/**
 * Calls refused while nobody looked (PROTOCOL §6.5 `refused.*`, STORAGE `refused-calls.json`): the agent's own judgement
 * (Claude Code's auto mode, `PermissionDenied`) and Codex's time-outs. Kept through the real store, newest first, for
 * 7 days, at most 50. `refused.let_through` tells the agent in plain words that the person permits that very call, and
 * for `LET_THROUGH_MS` that same call is allowed once without asking again (VS-1: the person's own earlier yes).
 */
import type { RefusedCall, RequestOf, Reply, ToolAction } from "../../codec/src/index.ts"
import { carried } from "./ask-build.ts"
import { LET_THROUGH_MS, REFUSED_ACTION_MAX, SHORT_REASON, TOOL_NAME_MAX } from "./numbers.ts"
import type { Sessions } from "./ports.ts"
import { whyNotHere, whichSession } from "./resolve.ts"
import { canonical, newId, sha256, short, type Clock, type Log } from "./util.ts"

/** The store's surface this part uses (server/storage `RefusedCallsStore`). */
export interface RefusedStore {
  list(sessionId: string): readonly (RefusedCall & { sessionId: string; dismissed?: number; letThrough?: number })[]
  add(c: RefusedCall & { sessionId: string }): Promise<void>
  dismiss(sessionId: string, id: string, at: number): Promise<boolean>
  letThrough(sessionId: string, id: string, at: number): Promise<boolean>
}

export interface RefusedOptions {
  store: RefusedStore
  sessions: Sessions
  clock: Clock
  log: Log
  /** Tells the agent in plain words (goes through the sending machinery: kept while it can't be typed). */
  sayToAgent(sessionId: string, words: string): Promise<void>
}

/** The key of one exact call: its tool and exact action, wherever it ran from (the same key after a restart). */
export function callKey(tool: string, action: ToolAction | { kind: string }): string {
  const what = action.kind === "run" ? { kind: "run", command: (action as { command: string }).command } : action
  return sha256(canonical({ tool, what }))
}

export class RefusedCalls {
  readonly #o: RefusedOptions
  /** Let-throughs in force: session → call key → until. In memory: after a restart the person is asked again, which costs one more yes. */
  readonly #passes = new Map<string, Map<string, number>>()

  constructor(o: RefusedOptions) {
    this.#o = o
  }

  /** The number shown on the session's card: listed and not dismissed. */
  count(sessionId: string): number {
    return this.#o.store.list(sessionId).filter((c) => c.dismissed === undefined).length
  }

  publish(sessionId: string): void {
    const n = this.count(sessionId)
    this.#o.sessions.part(sessionId, "refusedCalls", n > 0 ? n : null)
  }

  async add(sessionId: string, c: { tool: string; action: ToolAction; reason: string; by: RefusedCall["by"] }): Promise<void> {
    const id = newId("rc")
    const call: RefusedCall & { sessionId: string } = {
      sessionId,
      id,
      at: this.#o.clock.now(),
      tool: c.tool.slice(0, TOOL_NAME_MAX),
      // Cut, it says so, and its key fits no call any more: let through, it is asked about like any other.
      action: carried(c.action, REFUSED_ACTION_MAX, "…").action,
      reason: short(c.reason || "Refused.", SHORT_REASON).text,
      by: c.by,
    }
    try {
      await this.#o.store.add(call)
    } catch {
      this.#o.log({ event: "refused_call_not_kept" })
    }
    this.#o.log({ event: "refused_call", by: c.by })
    this.publish(sessionId)
  }

  /** Whether the person let this exact call through a moment ago. */
  isLetThrough(sessionId: string, key: string): boolean {
    const m = this.#passes.get(sessionId)
    const until = m?.get(key)
    if (until === undefined) return false
    if (this.#o.clock.now() < until) return true
    m!.delete(key)
    return false
  }

  /** It is good for one call. */
  useLetThrough(sessionId: string, key: string): void {
    if (this.#passes.get(sessionId)?.delete(key)) this.#o.log({ event: "let_through_used" })
  }

  follow(from: string, to: string): void {
    const m = this.#passes.get(from)
    if (!m) return
    const n = this.#passes.get(to) ?? new Map<string, number>()
    for (const [k, v] of m) n.set(k, v)
    this.#passes.set(to, n)
  }

  // ---- handlers

  list(req: RequestOf<"refused.list">): Reply<"refused.list"> {
    const r = whichSession(this.#o.sessions, this.#o.clock, req.sessionId, { followCleared: false })
    if (r.kind !== "here") return whyNotHere(r)
    const calls: RefusedCall[] = this.#o.store
      .list(r.id)
      .filter((c) => c.dismissed === undefined)
      .map((c) => ({ id: c.id, at: c.at, tool: c.tool, action: c.action, reason: c.reason, by: c.by }))
    return { ok: { calls } }
  }

  async dismiss(req: RequestOf<"refused.dismiss">): Promise<Reply<"refused.dismiss">> {
    const r = whichSession(this.#o.sessions, this.#o.clock, req.sessionId, { followCleared: false })
    if (r.kind !== "here") return whyNotHere(r)
    const listed = this.#o.store.list(r.id).find((c) => c.id === req.callId)
    if (!listed) return { refused: { cause: "gone", says: "This refused call has left the list.", retry: "no" } }
    const already = listed.dismissed !== undefined
    if (!already) await this.#o.store.dismiss(r.id, req.callId, this.#o.clock.now())
    this.publish(r.id)
    return { ok: { done: true, already } }
  }

  async letThrough(req: RequestOf<"refused.let_through">): Promise<Reply<"refused.let_through">> {
    const r = whichSession(this.#o.sessions, this.#o.clock, req.sessionId, { followCleared: false })
    if (r.kind !== "here") return whyNotHere(r)
    const c = this.#o.store.list(r.id).find((x) => x.id === req.callId)
    if (!c) return { refused: { cause: "gone", says: "This refused call has left the list.", retry: "no" } }
    const now = this.#o.clock.now()
    const already = c.letThrough !== undefined && now - c.letThrough < LET_THROUGH_MS
    await this.#o.store.letThrough(r.id, c.id, now)
    const key = callKey(c.tool, c.action as ToolAction)
    const m = this.#passes.get(r.id) ?? new Map<string, number>()
    m.set(key, now + LET_THROUGH_MS)
    this.#passes.set(r.id, m)
    if (!already) await this.#o.sayToAgent(r.id, letThroughWords({ tool: c.tool, action: c.action as ToolAction }))
    this.#o.log({ event: "let_through", by: c.by })
    return { ok: { done: true, already } }
  }
}

/** The plain words the agent is told. */
function letThroughWords(c: { tool: string; action: ToolAction | { kind: string } }): string {
  const a = c.action as ToolAction
  const what =
    a.kind === "run" ? `the command \`${a.command}\`` : a.kind === "edit" || a.kind === "write" || a.kind === "read" ? `${c.tool} on ${a.path}` : a.kind === "fetch" ? `fetching ${a.url}` : `the ${c.tool} call`
  return `${what[0]!.toUpperCase()}${what.slice(1)} was refused earlier, and I allow it now. Make that very same call once more.`
}
