/**
 * What a line of Claude Code's says about MCP servers' calls and about background tasks (`tool-calls.ts` keeps the
 * calls, `background-tasks.ts` the tasks). Nothing here believes words a tool may have written: an answer's text is handed on only for the one sentence the
 * agent puts in its place, and a notification is read only up to the first text that is somebody else's.
 */
import type { SetGoing } from "./background-tasks.ts"
import { own } from "./guard.ts"
import { isObj, num, str, textOf, timeOf, type Happening } from "./happen.ts"
import { WORK_LIMITS } from "./limits.ts"
import { toolServerCall, type ToolFact } from "./tool-calls.ts"
import { claudeMark, endNotSeen, taskStands, waitsForOwnWork } from "./work-words.ts"

/** Tools that stop a task (recorded: `TaskStop`, and `KillShell` in older files). `KillBash` is from memory, for files older still: a name that never comes costs nothing. */
const STOP_TOOLS = new Set(["KillBash", "KillShell", "TaskStop"])
/** Tools whose work can go on in the background, and what it is then. */
const GOES_ON = new Map<string, SetGoing["kind"]>([["Agent", "helper"], ["Bash", "command"], ["Monitor", "watch"], ["PowerShell", "command"], ["Task", "helper"], ["Workflow", "workflow"]])
const OPEN = "<task-notification>"
const CLOSE = "</task-notification>"

type Over = Extract<ToolFact, { t: "over" }>["how"]

/** How the task ended, by the agent's word for how it stands. Undefined: it goes on. */
function endOf(status: string): Over | undefined {
  const stands = taskStands(status)
  return stands === "goes_on" ? undefined : stands === "done" ? "answered" : stands === "not_known" ? "not_said" : stands
}

/** What a notification says of a task: that it ended, that a helper waits for its own work, or that a watch's time is up. */
type Told = { t: "over"; taskId: string; how: Over } | { t: "waits"; taskId: string } | { t: "ran_out"; taskId: string }

/**
 * What a notification tells. What a task gave back stands in it as free text and can hold these very tags, so only what comes
 * before the first such text is read, and nothing after it: a second notification in the same text counts only when the first had none.
 */
export function noticesTold(text: string): Told[] {
  const out: Told[] = []
  let from = text.indexOf(OPEN)
  while (from >= 0) {
    const rest = text.slice(from + OPEN.length)
    const stop = rest.search(/<result>|<event>|<\/task-notification>/)
    const own = stop < 0 ? rest : rest.slice(0, stop)
    const summaryAt = own.indexOf("<summary>")
    const tags = summaryAt < 0 ? own : own.slice(0, summaryAt)
    const taskId = /<task-id>\s*([^<>\s]{1,200})\s*<\/task-id>/.exec(tags)?.[1]
    const status = /<status>\s*([^<>]{1,40}?)\s*<\/status>/.exec(tags)?.[1]
    const summaryEnd = own.lastIndexOf("</summary>")
    const summary = summaryAt < 0 ? "" : own.slice(summaryAt + "<summary>".length, summaryEnd > summaryAt ? summaryEnd : undefined)
    const how = status !== undefined ? endOf(status) : undefined
    if (taskId === undefined) {
      // Nothing to be known by.
    } else if (waitsForOwnWork(summary)) out.push({ t: "waits", taskId })
    else if (status === undefined && stop >= 0 && /^<event>\s*\[Monitor expired after \d/.test(rest.slice(stop, stop + 200))) out.push({ t: "ran_out", taskId })
    else if (how !== undefined) out.push({ t: "over", taskId, how: endNotSeen(summary) ? "not_said" : how })
    if (stop < 0 || !rest.startsWith(CLOSE, stop)) break
    const after = from + OPEN.length + stop + CLOSE.length
    const next = text.slice(after)
    const gap = next.length - next.trimStart().length
    from = next.startsWith(OPEN, gap) ? after + gap : -1
  }
  return out
}

const startsAsNotice = (text: string): boolean => /^\s*(?:<task-notification>|\[SYSTEM NOTIFICATION - NOT USER INPUT\])/.test(text)

/** The very first thing an answer says; what follows was put after it by whoever answered. */
function firstText(content: unknown): string {
  if (typeof content === "string") return content
  const b = Array.isArray(content) ? content[0] : undefined
  return isObj(b) && b.type === "text" ? (str(b.text) ?? "") : ""
}

export class ClaudeToolCalls {
  readonly #helperFile: boolean
  /** Unanswered calls: which are an MCP server's, which stop a task, which may go on beside the turn, and which write to a helper. */
  #calls = new Map<string, { stops?: string; may?: Omit<SetGoing, "taskId">; writes?: true }>()

  constructor(helperFile: boolean) {
    this.#helperFile = helperFile
  }

  facts(o: Record<string, unknown>, happenings: Happening[]): ToolFact[] {
    const out: ToolFact[] = []
    if (isObj(o.forkedFrom)) return out // the other conversation's
    const at = timeOf(o.timestamp)
    switch (o.type) {
      case "call-started": {
        const callId = str(o.toolUseId)
        if (callId) out.push({ t: "began", callId, at })
        return out
      }
      case "queue-operation":
        // A notification is written here too while it waits to be given; at a start after the program ended this is all there is.
        if (o.operation === "enqueue") this.#notice(str(o.content), at, "queue", out)
        return out
      case "attachment": {
        const a = isObj(o.attachment) ? o.attachment : {}
        const theirs = a.commandMode === "task-notification" || (isObj(a.origin) && a.origin.kind === "task-notification")
        if (a.type === "queued_command" && theirs) this.#notice(textOf(a.prompt), at, "given", out)
        return out
      }
      case "user":
      case "assistant":
      case "system":
        break
      default:
        return out
    }
    const aside = o.isSidechain === true && !this.#helperFile
    if (o.type === "assistant") this.#assistant(o, happenings, aside ? (str(o.agentId) ?? "?") : "", out)
    for (const h of happenings) {
      if (h.k === "result") this.#answer(h, o, at, out)
      else if (!aside && (h.k === "turn_start" || h.k === "turn_end" || h.k === "interrupted" || h.k === "api_error" || (h.k === "command" && h.startsTurn === true))) out.push({ t: "turn_over", at: h.at ?? at })
    }
    if (o.type === "user" && !happenings.some((h) => h.k === "result" || h.k === "task")) {
      const kind = isObj(o.origin) ? str(o.origin.kind) : undefined
      const text = textOf(isObj(o.message) ? o.message.content : undefined)
      if (kind === "task-notification") for (const e of noticesTold(text)) out.push({ ...e, at, from: "given" })
      else if (kind === undefined) this.#notice(text, at, "given", out)
    }
    return out
  }

  /** Where only the text says what it is: it must begin as one. */
  #notice(text: string | undefined, at: number | undefined, from: "given" | "queue", out: ToolFact[]): void {
    if (text !== undefined && startsAsNotice(text)) for (const e of noticesTold(text)) out.push({ ...e, at, from })
  }

  #assistant(o: Record<string, unknown>, happenings: Happening[], by: string, out: ToolFact[]): void {
    const msg = isObj(o.message) ? o.message : {}
    if (o.isApiErrorMessage === true || msg.model === "<synthetic>") return
    const key = str(msg.id) ?? str(o.uuid)
    if (key !== undefined) out.push({ t: "reply", key, by, at: timeOf(o.timestamp) })
    for (const h of happenings) {
      if (h.k !== "call") continue
      if (toolServerCall(h.tool)) {
        this.#calls.set(h.callId, {})
        out.push({ t: "call", callId: h.callId, name: h.tool, by, at: h.at })
      } else if (STOP_TOOLS.has(h.tool) && h.input.stopsTask !== undefined) this.#calls.set(h.callId, { stops: h.input.stopsTask })
      else if (h.tool === "SendMessage") this.#calls.set(h.callId, { writes: true })
      else {
        const kind = GOES_ON.get(h.tool)
        if (kind !== undefined) this.#calls.set(h.callId, { may: this.#mayGoOn(kind, h, msg.content, by) })
      }
    }
  }

  /** What is kept of a call until its answer says whether it goes on: the agent's words for it, and a command's own. */
  #mayGoOn(kind: SetGoing["kind"], h: Extract<Happening, { k: "call" }>, content: unknown, by: string): Omit<SetGoing, "taskId"> {
    const block = Array.isArray(content) ? content.find((b) => isObj(b) && b.id === h.callId) : undefined
    const input = isObj(block) && isObj(block.input) ? block.input : {}
    const cut = (s: string): string => (s.length > WORK_LIMITS.commandChars ? own(s.slice(0, WORK_LIMITS.commandChars)) : s)
    const description = kind === "workflow" ? h.input.workflow?.name : str(input.description)
    const command = kind === "command" || kind === "watch" ? str(input.command) : undefined
    return {
      kind, callId: h.callId,
      ...(description?.trim() ? { description: cut(description) } : {}),
      ...(command !== undefined ? { command: cut(command) } : {}),
      ...(h.at !== undefined ? { startedAt: h.at } : {}),
      ...(by !== "" && by !== "?" ? { by } : {}),
    }
  }

  /** The task this answer says goes on beside the turn. */
  #goesOn(may: Omit<SetGoing, "taskId">, r: Extract<Happening, { k: "result" }>["result"], tur: Record<string, unknown>): SetGoing | undefined {
    const taskId = may.kind === "helper" ? (r.helper?.async ? r.helper.agentId : undefined) : may.kind === "command" ? str(tur.backgroundTaskId) : str(tur.taskId)
    if (!taskId || (r.outcome !== "ok" && r.outcome !== "stopped")) return undefined
    const lastsMs = may.kind === "watch" && tur.persistent !== true ? num(tur.timeoutMs) : undefined
    return {
      ...may, taskId,
      ...(r.workflow ? { runId: r.workflow.runId, ...(r.workflow.name ? { description: r.workflow.name } : {}) } : {}),
      ...(lastsMs !== undefined ? { lastsMs } : {}),
    }
  }

  #answer(h: Extract<Happening, { k: "result" }>, o: Record<string, unknown>, at: number | undefined, out: ToolFact[]): void {
    const { result: r, callId } = h
    for (const taskId of [r.background, r.helper?.agentId, r.workflow?.taskId]) if (taskId !== undefined) out.push({ t: "task", taskId })
    const call = this.#calls.get(callId)
    if (!call) return
    const tur = isObj(o.toolUseResult) ? o.toolUseResult : {}
    if (call.may) {
      this.#calls.delete(callId)
      const task = this.#goesOn(call.may, r, tur)
      if (task) out.push({ t: "set_going", task, at })
      return
    }
    if (call.writes) {
      this.#calls.delete(callId)
      const taskId = str(tur.resumedAgentId)
      if (taskId) out.push({ t: "woken", taskId, at })
      return
    }
    const content = isObj(o.message) && Array.isArray(o.message.content) ? o.message.content : []
    const block = content.find((b) => isObj(b) && b.type === "tool_result" && b.tool_use_id === callId) as Record<string, unknown>
    const isError = block.is_error === true
    if (call.stops !== undefined) {
      this.#calls.delete(callId)
      if (r.outcome === "ok") out.push({ t: "over", taskId: r.stoppedTask ?? call.stops, how: "stopped", at, from: "stop" })
      else if (isError) {
        // It had ended before: no notification may be in this file for it.
        const m = /^(?:<tool_use_error>)?(?:Error: )?Task (\S+) is not running \(status: ([^)\n]{1,40})\)/.exec(firstText(block.content))
        const how = m && m[1] === call.stops ? endOf(m[2]!) : undefined
        if (how !== undefined) out.push({ t: "over", taskId: call.stops, how, at, from: "stop" })
      }
      return
    }
    const stopped = r.outcome === "stopped" || claudeMark("mcp__", isError, "", o) !== undefined || str(o.toolDenialKind) !== undefined || str(o.toolCallEnded) !== undefined
    out.push({ t: "answer", callId, how: stopped ? "stopped" : isError ? "failed" : "answered", at, ...(stopped || isError ? {} : { text: firstText(block.content) }) })
  }
}
