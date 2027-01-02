/**
 * What a line of Claude Code's says about work: files its own tools named, commands, waits, turns, folders.
 *
 * Only the kinds of line that are known are read: a line of another kind (an `api-request-blob` holds a copy of a whole
 * request, calls and results among it) gives nothing. A refusal is told by Claude Code's own fields or by a text that
 * *begins* with its words, never by words somewhere in an output (NS-5).
 */
import { claudeWait, exitCodeIn, taskStands, waitsForOwnWork } from "./work-words.ts"
import { isObj, num, str, textOf, timeOf, wholePath, type FactFile, type Happening, type WorkFact } from "./happen.ts"
import { WORK_LIMITS } from "./limits.ts"

/**
 * Tools that change the file they name (LISTS.md 13), with the field that names it; `MultiEdit` stands in conversations of older
 * versions only. The other lists: tools that run a command, start a helper, wait for the person (recorded, `PowerShell`, 16.2).
 */
const FILE_TOOLS: Record<string, string> = { Edit: "file_path", MultiEdit: "file_path", NotebookEdit: "notebook_path", Write: "file_path" }
const COMMAND_TOOLS = new Set(["Bash", "Monitor", "PowerShell"])
const HELPER_TOOLS = new Set(["Agent", "Task", "Workflow"])
const WAIT_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"])

const max = WORK_LIMITS.pathChars

function answerState(block: Record<string, unknown>, line: Record<string, unknown>): "done" | "failed" | "not_run" | "stopped" {
  const tur = line.toolUseResult
  if (isObj(tur) && tur.interrupted === true) return "stopped"
  if (block.is_error !== true) return "done"
  const text = textOf(block.content).trimStart()
  const ended = str(line.toolCallEnded)
  if (line.toolDenialBeforeRun === true || ended === "stopped_before_run") return "not_run"
  if (claudeWait.rejected(text) || line.toolDenialKind === "user-rejected") return line.toolDenialBeforeRun === false ? "stopped" : "not_run"
  if (str(line.toolDenialKind) || claudeWait.neverRan(text)) return "not_run"
  return "failed"
}

/** A command's own summary of the files it changed, found by its shape: its key's name isn't known (recorded). */
function changedByCommand(tur: unknown, folder: string | undefined): { files: FactFile[]; more: boolean } | undefined {
  if (!isObj(tur)) return undefined
  for (const v of Object.values(tur)) {
    if (!isObj(v) || !Array.isArray(v.files) || v.unavailable === true) continue
    const files: FactFile[] = []
    let more = v.moreFiles === true || (num(v.moreFiles) ?? 0) > 0
    for (const f of v.files) {
      const path = isObj(f) ? wholePath(f.filePath, folder, max) : undefined
      if (!path) continue
      if (files.length >= WORK_LIMITS.filesPerCall) {
        more = true
        break
      }
      files.push({ path, how: (f as Record<string, unknown>).created === true ? "made" : (f as Record<string, unknown>).deleted === true ? "removed" : "changed" })
    }
    if (files.length) return { files, more }
  }
  return undefined
}

export class ClaudeWork {
  #first = false
  #folder: string | undefined
  /** Calls worth following, by their tool. */
  #tools = new Map<string, { tool: string; folder?: string }>()
  /** When each unanswered call began, whatever its tool, and which it was. */
  #began = new Map<string, { at?: number; tool: string }>()

  facts(o: Record<string, unknown>, happenings: Happening[]): WorkFact[] {
    const out: WorkFact[] = []
    const at = timeOf(o.timestamp)
    const folder = (v: unknown, why: "first" | "given" | "moved" | "worktree") => {
      const f = typeof v === "string" && v.startsWith("/") ? wholePath(v, undefined, max) : undefined
      if (f) out.push({ f: "folder", folder: f, why })
    }
    switch (o.type) {
      case "relocated":
        folder(o.relocatedCwd, "moved")
        return out
      case "worktree-state":
        if (isObj(o.worktreeSession)) folder(o.worktreeSession.worktreePath, "worktree")
        return out
      case "user":
      case "assistant":
      case "system":
      case "attachment":
        break
      default:
        return out
    }
    const cwd = str(o.cwd)
    if (cwd) {
      this.#folder = cwd
      if (!this.#first) {
        this.#first = true
        folder(cwd, "first")
      }
    }
    const a = o.type === "attachment" && isObj(o.attachment) ? o.attachment : undefined
    if (a?.type === "environment" && isObj(a.snapshot) && Array.isArray(a.snapshot.additionalWorkingDirectories)) {
      for (const f of a.snapshot.additionalWorkingDirectories.slice(0, WORK_LIMITS.folders)) folder(f, "given")
    }
    this.#turns(o, happenings, out)
    const content = isObj(o.message) && Array.isArray(o.message.content) ? o.message.content : []
    for (const b of content) {
      if (!isObj(b)) continue
      if (o.type === "assistant" && b.type === "tool_use") this.#call(b, at, out)
      else if (o.type === "user" && b.type === "tool_result") this.#answer(b, o, at, out)
    }
    return out
  }

  /** Turns and ends of background work, from what the line reader already made of the line. */
  #turns(o: Record<string, unknown>, happenings: Happening[], out: WorkFact[]): void {
    for (const h of happenings) {
      switch (h.k) {
        case "turn_start":
          out.push({ f: "turn", at: h.at })
          break
        case "reply":
        case "thinking":
        case "call":
        case "shell":
          out.push({ f: "active" })
          break
        case "command":
          if (h.startsTurn) out.push({ f: "active" })
          break
        case "turn_end": {
          const ms = num(o.durationMs)
          out.push({ f: "turn_over", at: h.at, how: "ended", ...(ms !== undefined && ms >= 0 ? { ms } : {}) })
          break
        }
        case "interrupted":
          out.push({ f: "turn_over", at: h.at, how: "stopped" })
          break
        case "api_error":
          out.push({ f: "turn_over", at: h.at, how: "ended" })
          break
        case "task_notice": {
          // A helper that says it waits on its own work hasn't ended.
          if (waitsForOwnWork(h.summary)) break
          const stands = taskStands(h.status)
          const state = h.unsure ? "not_said" : stands === "done" && (exitCodeIn(h.summary) ?? 0) !== 0 ? "failed" : stands
          if (state !== "goes_on" && state !== "not_known") out.push({ f: "ended", task: h.taskId, at: h.at, state })
          else if (h.ranOut) out.push({ f: "ended", task: h.taskId, at: h.at, state: "stopped", ranOut: true })
          break
        }
      }
    }
  }

  #call(b: Record<string, unknown>, at: number | undefined, out: WorkFact[]): void {
    const callId = str(b.id)
    const tool = str(b.name)
    if (!callId || !tool) return
    this.#began.set(callId, { tool, ...(at !== undefined ? { at } : {}) })
    const input = isObj(b.input) ? b.input : {}
    const folder = this.#folder
    const base = { callId, tool, ...(folder !== undefined ? { folder } : {}), ...(at !== undefined ? { at } : {}) }
    const key = Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool]! : undefined
    if (key) {
      const path = wholePath(input[key], folder, max)
      // A Write makes or changes: only its answer says which. An Edit of nothing makes a file.
      const how = tool === "Write" || (tool === "Edit" && input.old_string === "") ? undefined : ("changed" as const)
      out.push({ f: "file", ...base, files: path ? [{ path, ...(how ? { how } : {}) }] : [], ...(path ? {} : { more: true }) })
    } else if (COMMAND_TOOLS.has(tool)) out.push({ f: "command", ...base, command: str(input.command) ?? "" })
    else if (HELPER_TOOLS.has(tool)) out.push({ f: "starts", callId })
    else if (WAIT_TOOLS.has(tool)) out.push({ f: "waits", callId, at })
    else if (tool !== "TaskStop" && tool !== "KillShell" && tool !== "KillBash" && tool !== "SendMessage") return
    this.#tools.set(callId, { tool, folder })
  }

  #answer(b: Record<string, unknown>, o: Record<string, unknown>, at: number | undefined, out: WorkFact[]): void {
    const callId = str(b.tool_use_id)
    if (!callId) return
    const text = textOf(b.content).trimStart()
    // Refused by the person: what passed since the call was waiting, whatever the tool. An MCP server can write the same
    // words: of its calls only the mark is believed.
    const began = this.#began.get(callId)
    const byPerson = o.toolDenialKind === "user-rejected" || (claudeWait.rejected(text) && !began?.tool.startsWith("mcp__"))
    if (b.is_error === true && byPerson) out.push({ f: "waited", callId, at, from: began?.at })
    this.#began.delete(callId)
    const call = this.#tools.get(callId)
    if (!call) return
    this.#tools.delete(callId)
    const { tool, folder } = call
    const tur = o.toolUseResult
    const t = isObj(tur) ? tur : {}
    const state = answerState(b, o)
    const base = { f: "answer" as const, callId, at, state }
    if (Object.hasOwn(FILE_TOOLS, tool)) {
      const path = wholePath(t.filePath, folder, max)
      const how = t.type === "create" || (t.originalFile === null && "originalFile" in t) ? "made" : t.type === "update" || typeof t.originalFile === "string" ? "changed" : /^File created successfully/.test(text) ? "made" : undefined
      if (state === "done" && path) out.push({ ...base, files: [{ path, how: how ?? (tool === "Write" ? undefined : "changed") }] })
      else out.push(base)
    } else if (COMMAND_TOOLS.has(tool)) {
      const task = tool === "Monitor" ? str(t.taskId) : str(t.backgroundTaskId)
      const lasts = tool === "Monitor" && t.persistent !== true ? num(t.timeoutMs) : undefined
      const named = changedByCommand(tur, folder)
      out.push({ ...base, ...(named ? { files: named.files, ...(named.more ? { more: true } : {}) } : {}), ...(task ? { task } : {}), ...(lasts !== undefined ? { lastsMs: lasts } : {}) })
    } else if (HELPER_TOOLS.has(tool)) {
      const id = tool === "Workflow" ? str(t.taskId) : str(t.agentId)
      const launched = state === "done" && typeof t.status === "string" && t.status.endsWith("_launched")
      if (id) out.push({ f: "helper", id, callId, ...(tool === "Workflow" ? { workflow: true } : {}) })
      // Launched ones end by a notice; any other answer is the end.
      if (!launched) out.push(id ? { f: "ended", task: id, at, state: state === "not_run" ? "stopped" : state } : base)
    } else if (WAIT_TOOLS.has(tool)) out.push({ f: "waited", callId, at })
    else if (tool === "SendMessage") {
      const id = str(t.resumedAgentId)
      if (id) out.push({ f: "helper", id, callId })
    } else {
      const id = str(t.task_id) ?? str(t.shell_id)
      if (id && state === "done") out.push({ f: "ended", task: id, at, state: "stopped" })
    }
  }
}
