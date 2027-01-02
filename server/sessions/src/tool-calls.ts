/**
 * The calls to MCP servers that run now, of one session (DESIGN §10.23). Pure.
 *
 * It is a **set** by the agent's own ids and never a count that goes up and down: heard of twice, a call is in it once, and any one sign
 * of its end is enough. What the hooks say (`ToolCallNews`) and what the conversation says (`ToolCallsSaid`) go into the same
 * set, in any order. What has ended is remembered, so that a late sign doesn't bring it back.
 *
 * - A call the turn waits for goes with its result or with the turn. One in the background goes on after the turn, an interruption and a
 *   clear: it belongs to the agent's **process**, and goes along when that shows another conversation (`handOver`).
 * - Moved to the background only by the agent's own sentence, which `movedToBackground` of the reader judges (TS-100).
 * - What a call was given or gave back has no place here (TS-99): the text handed in with an end is read for that sentence and dropped.
 */
import { createHash } from "node:crypto"
import type { ToolCallNow, ToolCallsNow } from "../../codec/src/index.ts"
import { movedToBackground, toolServerCall, type OpenToolCall, type ToolCallsSaid } from "../../conversations/src/tool-calls.ts"
import { guardName } from "./guard.ts"
import {
  CALL_COUNTS_AFTER, CALL_ID_MOST, CALL_NAME_KEPT, CALLS_KEPT, CALLS_LIST_SLACK, CALLS_LOOKED_AT_EVERY, CALLS_MOVE_AFTER, CALLS_REST_FOR, LENGTHS, PROGRAM_START_SLACK,
} from "./limits.ts"
import type { ToolCallName } from "./sessions.ts"

interface Run {
  /** The agent's own id of the call; `task:<id>` for one known only by its task. */
  key: string
  /** Ours, for the messages: the same after a restart of the server, and nobody can work the agent's out from it. */
  callId: string
  /** Absent until its beginning is told: something was heard of it before. */
  server?: string
  tool?: string
  helperId?: string
  /** The hook before the call, and the line in the conversation. */
  hookAt?: number
  saidAt?: number
  /** When the conversation says it really began; when its question was asked and answered; when a question seen open for it was gone. */
  beganAt?: number
  waitAt?: number
  yesAt?: number
  freeAt?: number
  /** Held back at the last look, and by an open question. */
  held?: boolean
  asked?: boolean
  /** The conversation has it open. */
  inFile?: boolean
  taskId?: string
  movedAt?: number
  stopAskedAt?: number
  /** The process that was said to run it, and the clock's era in which it was heard of. */
  pid?: number
  era: number
}

/**
 * How sure it is that a call has ended. `maybe`: a turn is said to begin, which is also said of a prompt that only waits: the conversation puts
 * it right. `news`: a hook's word or the turn's, which it can put right for one that was moved.
 */
type Why = "maybe" | "news" | "sure"

/** What the watcher knows of the session at this moment. */
export interface Around {
  now: number
  /** The clock's era: `Steady` grows it when the clock is set back. */
  era: number
  /** Its own turn runs (or waits for the person in the middle). */
  turnOpen: boolean
  /** The tools the open questions are about. */
  asks: readonly string[]
  /** A question to allow something stands on its screen, or something that can't be read. */
  dialog: boolean
  /** Whether a helper has ended, for a call it began then. */
  helperOver(helperId: string, startedAt: number): boolean
  /** When the agent's process began; undefined: not known. */
  processStartedAt?: number
}

export interface Running {
  now: ToolCallsNow
  calls: RunningCall[]
  /** Look again then. */
  again?: number
}
export interface RunningCall extends Omit<ToolCallNow, "canStop"> {
  taskId?: string
}

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= CALL_ID_MOST
const isName = (v: unknown): v is string => typeof v === "string" && v.length > 0
/** A helper is named with or without `agent-` before its id (PROTOCOL §11.17). */
export const helperKey = (id: string) => id.replace(/^agent-/, "")

/** Server and tool of a call, by its name as Claude Code writes it, or said apart. Undefined: not an MCP server's. */
export function namesOf(name: ToolCallName | unknown): { server: string; tool: string } | undefined {
  const n = typeof name === "string" ? toolServerCall(name) : (name as { server?: unknown; tool?: unknown } | null | undefined)
  return n && isName(n.server) && isName(n.tool) ? { server: n.server.slice(0, CALL_NAME_KEPT), tool: n.tool.slice(0, CALL_NAME_KEPT) } : undefined
}

/** A map that forgets its oldest. */
class Remembered<V> extends Map<string, V> {
  override set(k: string, v: V): this {
    this.delete(k)
    super.set(k, v)
    if (this.size > CALLS_KEPT) this.delete(this.keys().next().value!)
    return this
  }
}

const start = (r: Run) => r.beganAt ?? r.yesAt ?? r.freeAt ?? r.hookAt ?? r.saidAt ?? 0
/** The first that was heard of it. */
const first = (r: Run) => Math.min(...[r.hookAt, r.saidAt, r.beganAt, r.yesAt].filter((x) => x !== undefined))

export class CallSet {
  /** Whose calls these are, for the ids made here. */
  readonly #owner: string
  readonly #moveAfterMs: number | undefined
  readonly #runs = new Map<string, Run>()
  readonly #ended = new Remembered<Why>()
  readonly #endedTasks = new Remembered<true>()
  /** Those that went along to another conversation: this one's file still has them. */
  readonly #handed = new Remembered<true>()
  /** Something can be said: not known is not none. */
  known = false
  #tellsBegin = false
  #restSince?: number

  constructor(owner: string, moveAfterMs?: number) {
    this.#owner = owner
    this.#moveAfterMs = moveAfterMs
  }

  get size(): number {
    return this.#runs.size
  }

  get hasBackground(): boolean {
    for (const r of this.#runs.values()) if (r.taskId !== undefined) return true
    return false
  }

  // ---- From the hooks.

  begins(callId: string, name: ToolCallName, at: number, era: number, o: { helperId?: string; pid?: number } = {}): boolean {
    const n = namesOf(name)
    if (!n || !isId(callId) || this.#ended.has(callId)) return false
    const r = this.#run(callId, era)
    r.server ??= n.server
    r.tool ??= n.tool
    r.hookAt ??= at
    if (isId(o.helperId)) r.helperId ??= o.helperId
    if (o.pid !== undefined) r.pid ??= o.pid
    return true
  }

  waits(callId: string, at: number, era: number): void {
    if (!isId(callId) || this.#ended.has(callId)) return
    const r = this.#run(callId, era)
    r.waitAt = Math.max(r.waitAt ?? -Infinity, at)
  }

  yes(callId: string, at: number, era: number): void {
    if (!isId(callId) || this.#ended.has(callId)) return
    const r = this.#run(callId, era)
    r.yesAt = Math.max(r.yesAt ?? -Infinity, at)
  }

  /** The hook after a call. It comes also when the call is only moved to the background: `text` then begins with the agent's sentence. */
  answered(callId: string, at: number, text?: string): void {
    if (!isId(callId)) return
    const r = this.#runs.get(callId)
    if (r?.taskId !== undefined) return // moved before: its end comes with its task
    if (r?.server !== undefined && typeof text === "string") {
      const moved = movedToBackground({
        tool: `mcp__${r.server}__${r.tool}`, text, ranMs: at - start(r), begun: r.beganAt !== undefined || r.yesAt !== undefined, moveAfterMs: this.#moveAfterMs,
      })
      if (moved && this.#move(r, moved.taskId, at)) return
    }
    this.#end(callId, "news")
  }

  taskEnded(taskId: string): void {
    if (typeof taskId !== "string") return
    this.#endedTasks.set(taskId, true)
    const r = this.#withTask(taskId)
    if (r) this.#end(r.key, "sure")
  }

  /** What the hook at a stop lists as running in the background: whole, but maybe an older one than the last. */
  listed(tasks: readonly unknown[], at: number, era: number): void {
    const there = new Set<string>()
    for (const t of tasks) {
      const { taskId, ...name } = (t ?? {}) as { taskId?: unknown; server?: unknown; tool?: unknown }
      const n = namesOf(name)
      if (typeof taskId !== "string" || !TASK_ID.test(taskId) || !n) continue
      there.add(taskId)
      if (this.#endedTasks.has(taskId) || this.#withTask(taskId)) continue
      // It was moved, so it has run at least so long.
      const since = at - (this.#moveAfterMs ?? CALLS_MOVE_AFTER)
      Object.assign(this.#run(`task:${taskId}`, era), n, { hookAt: since, taskId, movedAt: at })
    }
    for (const r of [...this.#runs.values()]) {
      if (r.taskId !== undefined && !there.has(r.taskId) && (r.era !== era || at - (r.movedAt ?? at) > CALLS_LIST_SLACK)) this.taskEnded(r.taskId)
    }
  }

  /** All that run, as the agent's own server has them (Codex). */
  all(calls: readonly { callId: string; name: ToolCallName; startedAt: number; helperId?: string }[], at: number, era: number): void {
    this.known = true
    const there = new Set(calls.map((c) => c.callId))
    for (const r of [...this.#runs.values()]) if (!there.has(r.key) && (r.era !== era || first(r) <= at)) this.#end(r.key, "news")
    for (const c of calls) this.begins(c.callId, c.name, c.startedAt, era, { helperId: c.helperId })
  }

  /** A turn is said to begin. Claude Code's hook says it also when the person types while one runs: what the conversation has open stays. */
  turnBegan(at: number, era: number): void {
    for (const r of [...this.#runs.values()]) if (!r.inFile && r.taskId === undefined && r.helperId === undefined && (r.era !== era || first(r) <= at)) this.#end(r.key, "maybe")
  }

  /** The session's own turn ended then: what it waited for is over. A call heard of since stays. */
  turnClosed(at: number, era: number): void {
    for (const r of [...this.#runs.values()]) if (r.taskId === undefined && r.helperId === undefined && (r.era !== era || first(r) <= at)) this.#end(r.key, "news")
  }

  helperOver(helperId: string, at: number, era: number): void {
    const id = helperKey(helperId)
    for (const r of [...this.#runs.values()]) if (r.taskId === undefined && r.helperId !== undefined && helperKey(r.helperId) === id && (r.era !== era || first(r) <= at)) this.#end(r.key, "news")
  }

  // ---- From the conversation's files.

  said(s: ToolCallsSaid, era: number): void {
    if (!s.known) return // no word on it: what was known stands
    this.known = true
    this.#tellsBegin = s.tellsBegin
    for (const e of s.ended) {
      if (e.taskId !== undefined) this.taskEnded(e.taskId)
      if (e.callId !== undefined) this.#end(e.callId, "sure")
    }
    const there = new Set<string>()
    for (const c of s.open) {
      there.add(c.callId)
      if (!this.#handed.has(c.callId)) this.#fromFile(c, era)
    }
    // It was there and isn't: it has ended, and its end is further back than the ends that are told.
    for (const r of [...this.#runs.values()]) if (r.inFile && !there.has(r.key)) this.#end(r.key, "sure")
  }

  /** What the conversation before a clear says, read after a start of the server: its calls in the background may still run here. */
  before(s: ToolCallsSaid, owner: string, era: number): void {
    for (const e of s.ended) if (e.taskId !== undefined) this.taskEnded(e.taskId)
    for (const c of s.open) if (c.where === "background") this.#fromFile(c, era, owner)
  }

  #fromFile(c: OpenToolCall, era: number, owner?: string): void {
    const background = c.where === "background" && c.taskId !== undefined
    if (background && this.#endedTasks.has(c.taskId!)) return void this.#end(c.callId, "sure")
    const why = this.#ended.get(c.callId)
    if (why === "sure" || (why === "news" && !background)) return
    this.#ended.delete(c.callId)
    const r = this.#run(c.callId, era, owner)
    r.server ??= c.server
    r.tool ??= c.tool
    if (owner === undefined) r.inFile = true
    if (c.saidAt !== undefined) r.saidAt = c.saidAt
    if (c.beganAt !== undefined) r.beganAt = c.beganAt
    if (c.helperId !== undefined) r.helperId = c.helperId
    if (background && r.taskId === undefined && !this.#move(r, c.taskId!, c.movedAt)) this.#end(c.callId, "sure")
  }

  // ---- Going along.

  /** The agent's process shows another conversation now: what it runs in the background goes along, and that is known there at once. */
  handOver(to: CallSet): void {
    for (const id of this.#endedTasks.keys()) to.taskEnded(id)
    for (const r of [...this.#runs.values()]) {
      if (r.taskId === undefined) continue
      this.#runs.delete(r.key)
      this.#handed.set(r.key, true)
      to.#handed.delete(r.key)
      to.#ended.delete(r.key)
      if (to.#endedTasks.has(r.taskId) || to.#withTask(r.taskId)) continue
      to.#runs.set(r.key, { ...r, inFile: false })
    }
    if (this.known) to.known = true
  }

  /** The process that ran them is gone: everything it was said to run, and everything nobody said that of. */
  gone(pid?: number): void {
    for (const r of [...this.#runs.values()]) if (pid === undefined || r.pid === undefined || r.pid === pid) this.#end(r.key, "sure")
  }

  /** Nothing carries the session, but the process that ran them may live on with another: only what a turn waited for is over. */
  turnsGone(): void {
    for (const r of [...this.#runs.values()]) if (r.taskId === undefined) this.#end(r.key, "sure")
  }

  // ---- Now.

  running(a: Around): Running {
    if (a.turnOpen) this.#restSince = undefined
    else if (this.#restSince === undefined || a.now < this.#restSince) this.#restSince = a.now
    const atRest = this.#restSince !== undefined && a.now - this.#restSince >= CALLS_REST_FOR
    const calls: RunningCall[] = []
    let again: number | undefined
    this.#hold(a)
    for (const r of [...this.#runs.values()]) {
      if (r.server === undefined) continue
      // From before the program began: it can't be running it, and no file says so.
      if (a.processStartedAt !== undefined && first(r) < a.processStartedAt - PROGRAM_START_SLACK) {
        this.#end(r.key, "sure")
        continue
      }
      if (r.taskId === undefined && r.helperId === undefined && !a.turnOpen) {
        // What the conversation has open ends there with the next turn; until then it is only left out.
        if (atRest && !r.inFile) this.#end(r.key, "news")
        continue
      }
      if (r.held) continue
      // The clock was set back: it can't have begun later than now.
      const startedAt = Math.max(0, Math.round(Math.min(start(r), a.now)))
      if (r.taskId === undefined && r.helperId !== undefined && a.helperOver(r.helperId, startedAt)) continue
      const counts = start(r) + CALL_COUNTS_AFTER
      // A beginning later than now is the old clock's, or a hook's that is ahead by a little.
      if (counts > a.now && (start(r) <= a.now || r.era === a.era)) {
        if (again === undefined || counts < again) again = counts
        continue
      }
      const c: RunningCall = { callId: r.callId, server: guardName(r.server, LENGTHS.toolName), tool: guardName(r.tool!, LENGTHS.toolName), startedAt, where: r.taskId !== undefined ? "background" : "turn" }
      if (r.helperId !== undefined) c.helperId = r.helperId.slice(0, LENGTHS.id)
      if (r.stopAskedAt !== undefined) c.stopAskedAt = r.stopAskedAt
      if (r.taskId !== undefined) c.taskId = r.taskId
      calls.push(c)
    }
    calls.sort((x, y) => x.startedAt - y.startedAt)
    const out: Running = { now: { running: calls.length, background: calls.filter((c) => c.where === "background").length }, calls }
    // What is in it may have ended without a word: looked at again though nothing is heard.
    if (this.#runs.size > 0) again = Math.min(again ?? Infinity, a.now + CALLS_LOOKED_AT_EVERY)
    if (again !== undefined) out.again = again
    return out
  }

  stopAsked(callId: string, at: number): boolean {
    for (const r of this.#runs.values()) {
      if (r.callId !== callId || r.taskId === undefined) continue
      r.stopAskedAt ??= at
      return true
    }
    return false
  }

  /** Which calls wait for the person, or for the agent's own judgement, and don't run yet. */
  #hold(a: Around): void {
    const open = [...this.#runs.values()].filter((r) => r.server !== undefined && r.taskId === undefined && r.beganAt === undefined)
    // A question names only its tool: the newest call of that one is meant.
    const asks = new Map<string, number>()
    for (const t of a.asks) asks.set(t, (asks.get(t) ?? 0) + 1)
    const newest = open.toSorted((x, y) => (y.hookAt ?? y.saidAt ?? 0) - (x.hookAt ?? x.saidAt ?? 0) || open.indexOf(y) - open.indexOf(x))
    const dialog = a.dialog ? newest.find((r) => r.yesAt === undefined) : undefined
    for (const r of this.#runs.values()) if (r.beganAt !== undefined || r.taskId !== undefined) r.held = false
    for (const r of newest) {
      const name = `mcp__${r.server}__${r.tool}`
      const left = asks.get(name) ?? 0
      const answered = r.yesAt !== undefined && (r.waitAt === undefined || r.yesAt >= r.waitAt)
      const asked = !answered && left > 0
      if (asked) asks.set(name, left - 1)
      // The question that was seen open for it is gone, and nobody said how: that was the yes, or its end comes at once.
      if (r.asked && !asked && !answered) {
        r.freeAt = a.now
        r.waitAt = undefined
      }
      r.asked = asked
      const waits = !answered && (asked || r.waitAt !== undefined || r === dialog)
      const unseen = !answered && r.inFile === true && this.#tellsBegin
      if (r.held && !waits && !unseen && !answered) r.freeAt = a.now
      r.held = waits || unseen
    }
  }

  #run(key: string, era: number, owner = this.#owner): Run {
    let r = this.#runs.get(key)
    if (!r) {
      r = { key, callId: `tc-${createHash("sha256").update(`${owner}\n${key}`).digest("hex").slice(0, 20)}`, era }
      this.#runs.set(key, r)
      if (this.#runs.size > CALLS_KEPT) this.#runs.delete(this.#runs.keys().next().value!)
    }
    return r
  }

  #withTask(taskId: string): Run | undefined {
    for (const r of this.#runs.values()) if (r.taskId === taskId) return r
    return undefined
  }

  /** Whether it goes on under that task: not when another call has it, or it has ended. One known only by its task is this one. */
  #move(r: Run, taskId: string, at: number | undefined): boolean {
    const has = this.#withTask(taskId)
    if (this.#endedTasks.has(taskId) || (has && !has.key.startsWith("task:"))) return false
    if (has) {
      this.#runs.delete(has.key)
      r.stopAskedAt ??= has.stopAskedAt
    }
    r.taskId = taskId
    r.movedAt = at
    return true
  }

  #end(key: string, why: Why): void {
    const task = this.#runs.get(key)?.taskId
    if (task !== undefined) this.#endedTasks.set(task, true)
    const before = this.#ended.get(key)
    if (before === undefined || before === "maybe" || why === "sure") this.#ended.set(key, why)
    this.#runs.delete(key)
  }
}
