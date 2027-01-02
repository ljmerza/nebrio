/**
 * Calls to MCP servers: what this part says of them to the set of running calls (the sessions piece's), what it needs from it, and the
 * one message a call in the background is stopped with (PROTOCOL §11.14, SAFETY TS-99 to TS-101).
 *
 * `ToolCallSet` is as small as it is needed here. The set decides what runs, where,
 * and whether the agent's sentence "moved to the background" is believed (TS-100); here nothing of that is judged. What a call was given
 * is never handed on, and what it gave back only as its first text, cut short.
 */
import { toolServerCall } from "../../conversations/src/index.ts"
import { ANSWER_TEXT_MAX, TYPED_NAME_MAX } from "./numbers.ts"
import type { ListedTask } from "./ports.ts"

export { toolServerCall }

/** What hooks can tell of such a call. */
export type ToolCallNews = { agent: "claude_code"; sessionId: string; at: number; path?: string } & ToolCallSaid
export type ToolCallSaid =
  | { kind: "begins"; callId: string; name: string; helperId?: string }
  | { kind: "waits"; callId: string }
  | { kind: "yes"; callId: string }
  | { kind: "ended"; callId: string; text?: string }
  | { kind: "task_ended"; taskId: string }
  | { kind: "tasks"; tasks: { taskId: string; server: string; tool: string }[] }

/** A call that runs, as far as stopping it needs to know. */
export interface RunningToolCall {
  callId: string
  server: { text: string }
  tool: { text: string }
  startedAt: number
  where: string
  canStop: boolean
  stopAskedAt?: number
  /** The agent's own number of the background task. Never shown on a device. */
  taskId?: string
}

export interface ToolCallSet {
  hearToolCall(news: ToolCallNews): void
  /** One of the calls that run in this very session, or undefined. */
  toolCall(sessionId: string, callId: string): RunningToolCall | undefined
  /** The agent was asked to stop it. False: it doesn't run any more. */
  toolCallStopAsked(sessionId: string, callId: string, at: number): boolean
}

/** Entries of `background_tasks` that are over all the same. */
const TASK_OVER: ReadonlySet<string> = new Set(["completed", "failed", "killed", "stopped"])

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const word = (v: unknown): v is string => typeof v === "string" && v !== ""

/** The first text of an answer (`tool_response`), whatever shape it came in; undefined when it doesn't begin with text. */
export function firstText(response: unknown): string | undefined {
  const v = isObject(response) ? response.content : response
  const first = Array.isArray(v) ? (isObject(v[0]) && v[0].type === "text" ? v[0].text : undefined) : v
  return typeof first === "string" ? first.slice(0, ANSWER_TEXT_MAX) : undefined
}

/** The kinds of `background_tasks` (recorded). */
const KINDS: ReadonlyMap<unknown, ListedTask["kind"]> = new Map([
  ["subagent", "helper"], ["local_agent", "helper"], ["workflow", "workflow"], ["local_workflow", "workflow"], ["shell", "command"], ["local_bash", "command"],
  ["monitor", "watch"], ["MCP task", "tool_call"],
])

/** The list at a stop, whole; undefined where there is none or an entry can't be told: a list that is short would end what still runs. */
export function listedTasks(list: unknown): ListedTask[] | undefined {
  if (!Array.isArray(list)) return undefined
  const tasks: ListedTask[] = []
  for (const t of list) {
    if (!isObject(t) || !word(t.id)) return undefined
    const { description, command, name, agent_type: agentType, server, tool } = t
    const said = Object.entries({ description, command, name, agentType, server, tool }).filter(([, v]) => word(v))
    tasks.push({ taskId: t.id, kind: KINDS.get(t.type) ?? "other", runs: !TASK_OVER.has(String(t.status)), ...(Object.fromEntries(said) as Partial<ListedTask>) })
  }
  return tasks
}

/** The calls to MCP servers among `background_tasks` that run, whole; undefined when that can't be said: not said is not "none". */
export function backgroundCalls(list: unknown): { taskId: string; server: string; tool: string }[] | undefined {
  if (!Array.isArray(list)) return undefined
  const tasks: { taskId: string; server: string; tool: string }[] = []
  for (const t of list) {
    if (!isObject(t) || t.type !== "MCP task" || TASK_OVER.has(String(t.status))) continue
    if (!word(t.id) || !word(t.server) || !word(t.tool)) return undefined
    tasks.push({ taskId: t.id, server: t.server, tool: t.tool })
  }
  return tasks
}

/**
 * A name as it may be typed: letters, digits, `_`, `.` and `-`; every run of anything else is one `_`. No quote, space, line break or `@` is
 * left, so a name can't end its place in the sentence, begin another, or do something in the agent's box (TS-101).
 */
export function typedName(name: string): string {
  const s = name.replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^[^A-Za-z0-9_]+/, "_").slice(0, TYPED_NAME_MAX)
  return /[A-Za-z0-9]/.test(s) ? s : "tool"
}

/** The one message that stops a call in the background, or undefined when its task's number isn't of the agent's own kind. */
export function stopWords(c: { server: string; tool: string; taskId: string }): string | undefined {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(c.taskId)) return undefined
  return `Stop the background task ${c.taskId} (${typedName(c.server)}, ${typedName(c.tool)}), and go on without it.`
}
