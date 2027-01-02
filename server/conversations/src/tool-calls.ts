/**
 * The calls to MCP servers that have no end yet, as a conversation's files say it: which run, which the agent moved
 * to the background, and how each ended. Read again from the start it is the same, so a server started in the middle knows it too.
 *
 * - The agent says that it moved a call in that call's own result, as a sentence. An MCP server can write the same sentence, so it is
 *   believed only at the very beginning, for this very call's server and tool, about as late as the agent moves one, and with a
 *   task's id that nothing else has (`movedToBackground`, TS-100).
 * - A call in the turn is over with its result, or with the turn. One in the background goes on after the turn, an interruption and a
 *   clear, until the agent tells of its task's end.
 * - What a call was given or gave back is never in here: only names, ids and times.
 */

import { TaskTracker, type BackgroundCall, type SetGoing } from "./background-tasks.ts"
import { MOVE_LATER_MS, MOVE_SOONER, TOOL_CALL_LIMITS } from "./limits.ts"

export type ToolCallEnd =
  | "answered"
  | "failed"
  /** Stopped, interrupted or refused, by its own answer or by a word about its task. */
  | "stopped"
  /** Its turn ended, or its helper, and nothing was said of the call itself. */
  | "with_turn"
  | "with_helper"
  /** The agent told an end, but not which. */
  | "not_said"

export interface OpenToolCall {
  callId: string
  /** As the call's name has them, unguarded: made a `ShortText` by whoever shows them. */
  server: string
  tool: string
  /** When the agent asked for it. It may have waited for the person's yes since. */
  saidAt?: number
  /** When it really began, where the file says so (`tellsBegin`). */
  beganAt?: number
  /** Whether its turn waits for it, or it goes on in the background, under `taskId` since `movedAt`. */
  where: "background" | "turn"
  taskId?: string
  movedAt?: number
  /** A helper made it. */
  helperId?: string
}

export interface EndedToolCall {
  /** Absent: the end of a background task these files don't know, as after a clear, when the old conversation's calls end here. */
  callId?: string
  helperId?: string
  taskId?: string
  how: ToolCallEnd
  at?: number
}

export interface ToolCallsSaid {
  /** `false`: nothing can be said (no file, one being read anew, or Codex, whose record names a call only when it is over). Not "none". */
  known: boolean
  /** Oldest first. */
  open: OpenToolCall[]
  /** The latest, oldest first. */
  ended: EndedToolCall[]
  /** The file says when a call really began: one without `beganAt` may be waiting for the person. */
  tellsBegin: boolean
  /** Helpers whose own files couldn't be read: their calls are missing here. */
  helpersNotRead: number
}

export const toolCallsUnknown = (): ToolCallsSaid => ({ known: false, open: [], ended: [], tellsBegin: false, helpersNotRead: 0 })

/** An MCP server's call, by its name in Claude Code: `mcp__<server>__<tool>`. */
export function toolServerCall(name: string): { server: string; tool: string } | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(name)
  return m ? { server: m[1]!, tool: m[2]! } : undefined
}

const SENTENCE = /^MCP tool "([^\n]{1,1000}?)" is still running after (\d{1,6})s\. It was moved to the background as task ([A-Za-z0-9][A-Za-z0-9_-]{3,63}) and keeps running\b/

/**
 * The agent's own sentence for "this call goes on in the background", read from the call's result (or a hook's response): its task, or
 * nothing. `text` is the first text of the answer, as it is; `ranMs` from the call's beginning to its answer, `begun` when that
 * beginning is the real one and has no waiting for a yes in it. Whether the id is another task's already is the caller's to know.
 */
export function movedToBackground(o: { tool: string; text: string; ranMs: number | undefined; begun: boolean; moveAfterMs?: number }): { taskId: string } | undefined {
  if (toolServerCall(o.tool) === undefined || o.ranMs === undefined) return undefined
  const m = SENTENCE.exec(o.text)
  if (!m) return undefined
  const soonest = (o.moveAfterMs ?? TOOL_CALL_LIMITS.moveAfterMs) * MOVE_SOONER
  const saidMs = Number(m[2]) * 1000
  if (saidMs < soonest || o.ranMs < soonest || (o.begun && o.ranMs > saidMs + MOVE_LATER_MS)) return undefined
  return names(m[1]!, o.tool) ? { taskId: m[3]! } : undefined
}

/** Whether `server/tool`, as the sentence writes it, is the call's own; its name has `_` for every other sign, and either may hold a "/". */
function names(said: string, tool: string): boolean {
  const plain = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, "_")
  const own = plain(tool)
  for (let i = said.indexOf("/"); i >= 0; i = said.indexOf("/", i + 1)) {
    if (i > 0 && i < said.length - 1 && `mcp__${plain(said.slice(0, i))}__${plain(said.slice(i + 1))}` === own) return true
  }
  return false
}

/** What a line says about MCP servers' calls and background tasks (`claude-tool-calls.ts`). */
export type ToolFact =
  /** A reply of the model's, whose calls run together. `by`: the helper whose it is, in a session's own file; else "". */
  | { t: "reply"; key: string; by: string; at?: number }
  | { t: "call"; callId: string; name: string; by: string; at?: number }
  | { t: "began"; callId: string; at?: number }
  /** `text`: the answer's first text, there only when the agent may have written it. */
  | { t: "answer"; callId: string; how: "answered" | "failed" | "stopped"; at?: number; text?: string }
  /** Something else goes on in the background under this id. */
  | { t: "task"; taskId: string }
  /**
   * A background task ended. `from`: told as it ended, while the notice waits to be given; by the notice given; or by the answer to the call that
   * stopped it. The three below are for `background-tasks.ts`: a helper waits for its own work, a watch's time is up, a helper was written to.
   */
  | { t: "over"; taskId: string; how: "answered" | "failed" | "not_said" | "stopped"; at?: number; from: "given" | "queue" | "stop" }
  | { t: "waits"; taskId: string; at?: number; from: "given" | "queue" }
  | { t: "ran_out"; taskId: string; at?: number; from: "given" | "queue" }
  | { t: "woken"; taskId: string; at?: number }
  /** An answer says that its call's work goes on beside the turn. */
  | { t: "set_going"; task: SetGoing; at?: number }
  | { t: "turn_over"; at?: number }

interface OpenCall {
  callId: string
  name: string
  by: string
  /** Its place in time, also where its line has none. */
  t: number
  saidAt?: number
  beganAt?: number
  taskId?: string
  movedAt?: number
  movedT: number
}
interface Closed {
  call: OpenCall
  callId: string
  taskId?: string
  how: ToolCallEnd
  at?: number
  t: number
}
interface Over {
  how: ToolCallEnd
  at?: number
  t: number
}

/** The calls of one file, from its facts in order. */
export class ToolCallTracker {
  readonly #moveAfterMs: number | undefined
  #open = new Map<string, OpenCall>()
  #closed: Closed[] = []
  #seen = new Set<string>()
  /** Every background task the file names, and whether a call of an MCP server's has it. */
  #tasks = new Map<string, "call" | "other">()
  #overs = new Map<string, Over>()
  /** Begun before their own line came. */
  #early = new Map<string, number | undefined>()
  #reply = new Map<string, string>()
  #last = 0
  tellsBegin = false
  /** Everything else that goes on beside the turn, from the same facts. */
  readonly background = new TaskTracker()

  constructor(moveAfterMs?: number) {
    this.#moveAfterMs = moveAfterMs
  }

  take(facts: readonly ToolFact[]): void {
    for (const f of facts) {
      this.#take(f)
      this.background.take(f)
    }
  }

  #time(at: number | undefined): number {
    return (this.#last = at ?? this.#last)
  }

  #take(f: ToolFact): void {
    switch (f.t) {
      case "reply":
        if (this.#reply.get(f.by) === f.key) return
        this.#reply.set(f.by, f.key)
        // The model answers only when the calls of its last reply have: one still open here lost its result.
        this.#closeTurn(f.at, (r) => r.by === f.by)
        return
      case "call": {
        if (this.#seen.has(f.callId)) return
        this.#seen.add(f.callId)
        const beganAt = this.#early.get(f.callId)
        this.#early.delete(f.callId)
        this.#open.set(f.callId, { callId: f.callId, name: f.name, by: f.by, t: this.#time(f.at), saidAt: f.at, beganAt, movedT: 0 })
        if (this.#open.size > TOOL_CALL_LIMITS.open) this.#open.delete(this.#open.keys().next().value!)
        return
      }
      case "began": {
        this.tellsBegin = true
        const r = this.#open.get(f.callId)
        if (r) r.beganAt ??= f.at
        else if (!this.#seen.has(f.callId)) {
          this.#early.set(f.callId, f.at)
          if (this.#early.size > TOOL_CALL_LIMITS.open) this.#early.delete(this.#early.keys().next().value!)
        }
        return
      }
      case "answer": {
        const r = this.#open.get(f.callId)
        if (!r) return
        const t = this.#time(f.at)
        if (r.taskId === undefined && f.text !== undefined) {
          const from = r.beganAt ?? r.saidAt
          const moved = movedToBackground({ tool: r.name, text: f.text, ranMs: f.at !== undefined && from !== undefined ? f.at - from : undefined, begun: r.beganAt !== undefined, moveAfterMs: this.#moveAfterMs })
          if (moved && !this.#tasks.has(moved.taskId) && !this.#overs.has(moved.taskId)) {
            this.#tasks.set(moved.taskId, "call")
            r.taskId = moved.taskId
            r.movedAt = f.at
            r.movedT = t
            return
          }
        }
        this.#close(r, f.how, f.at, t)
        return
      }
      case "task":
        // Also where a call has named it already: then a tool wrote that sentence itself (`joinToolCalls` leaves the call out).
        this.#tasks.set(f.taskId, "other")
        return
      case "over": {
        const t = this.#time(f.at)
        if (!this.#overs.has(f.taskId)) this.#overs.set(f.taskId, { how: f.how, ...(f.at !== undefined ? { at: f.at } : {}), t })
        const r = this.#withTask(f.taskId)
        if (r) this.#close(r, f.how, f.at, t)
        return
      }
      case "turn_over":
        this.#closeTurn(f.at, () => true)
        return
      case "waits":
      case "ran_out":
      case "woken":
      case "set_going":
        return // of other tasks than calls
    }
  }

  #withTask(taskId: string): OpenCall | undefined {
    for (const r of this.#open.values()) if (r.taskId === taskId) return r
    return undefined
  }

  #closeTurn(at: number | undefined, which: (r: OpenCall) => boolean): void {
    for (const r of [...this.#open.values()]) if (r.taskId === undefined && which(r)) this.#close(r, "with_turn", at, this.#time(at))
  }

  #close(r: OpenCall, how: ToolCallEnd, at: number | undefined, t: number): void {
    this.#open.delete(r.callId)
    this.#closed.push({ call: r, callId: r.callId, how, t, ...(r.taskId !== undefined ? { taskId: r.taskId } : {}), ...(at !== undefined ? { at } : {}) })
    if (this.#closed.length > 2 * TOOL_CALL_LIMITS.ended) this.#closed.splice(0, this.#closed.length - TOOL_CALL_LIMITS.ended)
  }

  /** The helper whose file this is has ended: what it waited for is gone. What began after that began when it was woken. */
  over(at: number | undefined): void {
    for (const r of [...this.#open.values()]) if (r.taskId === undefined && (at === undefined || r.t <= at)) this.#close(r, "with_helper", at, at ?? r.t)
  }

  has(callId: string): boolean {
    return this.#seen.has(callId)
  }
  open(): Iterable<Readonly<OpenCall>> {
    return this.#open.values()
  }
  closed(): readonly Readonly<Closed>[] {
    return this.#closed
  }
  tasks(): ReadonlyMap<string, "call" | "other"> {
    return this.#tasks
  }
  overs(): ReadonlyMap<string, Readonly<Over>> {
    return this.#overs
  }
}

/**
 * The calls of a session: its own file's and its helpers', together. The end of a task counts wherever it is told, and of two calls
 * that name one task the first keeps it.
 */
export function joinToolCalls(main: ToolCallTracker, helpers: { id: string; tools: ToolCallTracker }[], helpersNotRead: number): { said: ToolCallsSaid; /** Those that went on in the background, ended or not. */ background: BackgroundCall[] } {
  // Always in one order, whatever the order in which the helpers' files were found.
  const sources = [{ id: undefined as string | undefined, tools: main }, ...[...helpers].sort((a, b) => (a.id < b.id ? -1 : 1))]
  const overs = new Map<string, Readonly<Over>>()
  const known = new Set<string>()
  const taken = new Set<string>()
  for (const { tools } of sources) {
    for (const [task, over] of tools.overs()) if (!overs.has(task)) overs.set(task, over)
    for (const [task, whose] of tools.tasks()) {
      known.add(task)
      if (whose === "other") taken.add(task)
    }
    for (const c of tools.closed()) if (c.taskId !== undefined) taken.add(c.taskId)
  }
  const open: { t: number; call: OpenToolCall }[] = []
  const ended: { t: number; end: EndedToolCall }[] = []
  const moved: { call: Readonly<OpenCall>; helperId?: string }[] = []
  const background: BackgroundCall[] = []
  const namesOf = (call: Readonly<OpenCall>): { server: string; tool: string } => {
    const { server, tool } = toolServerCall(call.name)!
    return { server: server.slice(0, TOOL_CALL_LIMITS.nameChars), tool: tool.slice(0, TOOL_CALL_LIMITS.nameChars) }
  }
  const wentOn = (call: Readonly<OpenCall>, helperId: string | undefined, end?: { how: ToolCallEnd; at?: number }): void => {
    const startedAt = call.beganAt ?? call.saidAt
    background.push({
      t: call.t, taskId: call.taskId!, callId: call.callId, ...namesOf(call),
      ...(helperId !== undefined ? { helperId } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(end ? { ended: { how: end.how === "answered" ? "succeeded" : end.how === "failed" || end.how === "stopped" ? end.how : "ended_unknown", ...(end.at !== undefined ? { at: end.at } : {}) } } : {}),
    })
  }
  const show = (call: Readonly<OpenCall>, helperId: string | undefined): void => {
    open.push({
      t: call.t,
      call: {
        callId: call.callId,
        ...namesOf(call),
        ...(call.saidAt !== undefined ? { saidAt: call.saidAt } : {}),
        ...(call.beganAt !== undefined ? { beganAt: call.beganAt } : {}),
        where: call.taskId !== undefined ? "background" : "turn",
        ...(call.taskId !== undefined ? { taskId: call.taskId } : {}),
        ...(call.movedAt !== undefined ? { movedAt: call.movedAt } : {}),
        ...(helperId !== undefined ? { helperId } : {}),
      },
    })
  }
  for (const [i, { id, tools }] of sources.entries()) {
    // A helper that began as a copy of its parent repeats the parent's calls: they are the parent's.
    const theirs = (callId: string): boolean => sources.slice(0, i).some((s) => s.tools.has(callId))
    const helper = id !== undefined ? { helperId: id } : {}
    for (const call of tools.open()) {
      if (theirs(call.callId)) continue
      if (call.taskId === undefined) show(call, id)
      else moved.push({ call, ...helper })
    }
    for (const { t, call, ...end } of tools.closed()) {
      if (theirs(end.callId)) continue
      ended.push({ t, end: { ...end, ...helper } })
      if (call.taskId !== undefined) wentOn(call, id, end)
    }
  }
  for (const { call, helperId } of moved.sort((a, b) => a.call.movedT - b.call.movedT)) {
    const taskId = call.taskId!
    const over = overs.get(taskId)
    const helper = helperId !== undefined ? { helperId } : {}
    if (taken.has(taskId)) ended.push({ t: call.movedT, end: { callId: call.callId, taskId, how: "answered", ...(call.movedAt !== undefined ? { at: call.movedAt } : {}), ...helper } })
    else {
      if (over) ended.push({ t: over.t, end: { callId: call.callId, taskId, how: over.how, ...(over.at !== undefined ? { at: over.at } : {}), ...helper } })
      else show(call, helperId)
      wentOn(call, helperId, over)
    }
    taken.add(taskId)
  }
  for (const [taskId, over] of overs) if (!known.has(taskId)) ended.push({ t: over.t, end: { taskId, how: over.how, ...(over.at !== undefined ? { at: over.at } : {}) } })
  const said: ToolCallsSaid = {
    known: true,
    open: open.sort((a, b) => a.t - b.t).map((x) => x.call),
    ended: ended.sort((a, b) => a.t - b.t).slice(-TOOL_CALL_LIMITS.ended).map((x) => x.end),
    tellsBegin: sources.some((s) => s.tools.tellsBegin),
    helpersNotRead,
  }
  return { said, background }
}
