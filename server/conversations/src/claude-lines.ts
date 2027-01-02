/**
 * Claude Code's lines (recorded) read into
 * `Happening`s. Every field is optional to this reader: a line of an unknown kind, or with a field of another type,
 * gives nothing rather than something wrong.
 */
import type { FileChange } from "../../codec/src/index.ts"
import {
  baseName, capChange, chartOf, firstLine, isObj, num, shortPath, str, withoutTerminalCodes, textOf, timeOf, wholePath,
  type CallInput, type CallResult, type FileMention, type Happening, type LineRead, type LineReader, type TodoItem,
} from "./happen.ts"
import { MENTIONS, PATH_CHARS } from "./limits.ts"
import { ClaudeWork } from "./claude-work.ts"
import { ClaudeToolCalls } from "./claude-tool-calls.ts"
import { claudeMark, endNotSeen } from "./work-words.ts"

/** How a text begins that nobody typed (recorded), by the alphabet. */
const NOT_PERSON_STARTS = [
  "<bash-stderr>", "<bash-stdout>", "<local-command-caveat>", "<local-command-stderr>", "<local-command-stdout>", "<system-reminder>", "<task-notification>",
  "Caveat:", "[Request interrupted by user", "[SYSTEM NOTIFICATION - NOT USER INPUT]",
]
const nobodyTyped = (text: string): boolean => {
  const from = text.trimStart()
  return NOT_PERSON_STARTS.some((s) => from.startsWith(s))
}

/** Text blocks of a user line, without those that are reminders for the agent. Pictures are counted, never opened. */
function userText(content: unknown): { text: string; pictures: number; hasResult: boolean } {
  if (typeof content === "string") return { text: content, pictures: 0, hasResult: false }
  if (!Array.isArray(content)) return { text: "", pictures: 0, hasResult: false }
  const parts: string[] = []
  let pictures = 0
  let hasResult = false
  for (const b of content) {
    if (!isObj(b)) continue
    if (b.type === "tool_result") hasResult = true
    else if (b.type === "image") pictures++
    else if (b.type === "text" && typeof b.text === "string") {
      if (b.text.trimStart().startsWith("<system-reminder>")) continue
      parts.push(b.text)
    }
  }
  return { text: parts.join("\n"), pictures, hasResult }
}

/** The pasted-text wrappers go; the words inside them stay (§3.6). */
export function withoutPasteTags(text: string): string {
  return text
    .replace(/\n{0,2}<pasted_content id="[0-9a-f]{1,8}">\n?/g, (m, off: number) => (off === 0 ? "" : "\n"))
    .replace(/\n?<\/pasted_content id="[0-9a-f]{1,8}">\n{0,2}/g, "\n")
    .replace(/<\\pasted_content/g, "<pasted_content")
    .replace(/^\n+|\n+$/g, "")
}

/** Files named in a prompt as @"path" or @path (§3.7, needs §7). Named, never opened. */
export function mentions(text: string): FileMention[] {
  const out: FileMention[] = []
  const seen = new Set<string>()
  const re = /(?:^|\s)@(?:"([^"\n]+)"|([^\s"'`]+[^\s"'`.,;:!?)]))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const p = (m[1] ?? m[2])!
    if (!/[\/.]/.test(p) || seen.has(p)) continue
    seen.add(p)
    out.push({ path: p, name: baseName(p) })
    if (out.length >= MENTIONS) break
  }
  return out
}

/** Reads `<tag>body</tag>` the way Claude Code writes command lines (§3.3): `command-args` last runs to its last close. */
function tagBody(text: string, tag: string): string | undefined {
  const open = `<${tag}>`
  const i = text.indexOf(open)
  if (i < 0) return undefined
  const from = i + open.length
  const close = `</${tag}>`
  const j = tag === "command-args" ? text.lastIndexOf(close) : text.indexOf(close, from)
  if (j < from) return undefined
  return text.slice(from, j)
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }
function decodeEntities(s: string): string {
  return s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e)
}

/** `<task-notification>` blocks in a text (§12). */
export function taskNotices(text: string, at?: number): Happening[] {
  const out: Happening[] = []
  const parts = text.split("<task-notification>").slice(1)
  for (const raw of parts) {
    const end = raw.lastIndexOf("</task-notification>")
    const block = end >= 0 ? raw.slice(0, end) : raw
    const get = (t: string) => {
      const v = tagBody(block, t)
      return v === undefined ? undefined : v.trim()
    }
    const taskId = get("task-id")
    if (!taskId) continue
    const summary = get("summary")
    // The result is free text that may hold these very tags: read it to its last close.
    let result: string | undefined
    const ri = block.indexOf("<result>")
    if (ri >= 0) {
      const rj = block.lastIndexOf("</result>")
      result = rj > ri ? block.slice(ri + 8, rj) : undefined
    }
    const usage = get("usage") ?? ""
    const tok = /<(?:subagent_tokens|total_tokens)>(\d+)</.exec(usage)
    const uses = /<tool_uses>(\d+)</.exec(usage)
    const n = (t: string) => {
      const v = get(t)
      return v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined
    }
    const counts = { started: n("agent_count"), done: n("agents_done"), failed: n("agents_error") }
    out.push({
      k: "task_notice",
      at,
      taskId,
      toolUseId: get("tool-use-id"),
      status: get("status"),
      summary,
      result,
      tokens: tok ? Number(tok[1]) : undefined,
      toolUses: uses ? Number(uses[1]) : undefined,
      counts: counts.started !== undefined || counts.done !== undefined || counts.failed !== undefined ? counts : undefined,
      // A Monitor whose time is up says so in an event, with no status (§11.3).
      ...(/^\[Monitor expired after \d/.test(get("event") ?? "") ? { ranOut: true } : {}),
      unsure: summary ? endNotSeen(summary) : undefined,
    })
  }
  return out
}

function patchToChange(path: string, patch: unknown, created: string | undefined): FileChange | undefined {
  const hunks: FileChange["hunks"] = []
  let added = 0
  let removed = 0
  if (Array.isArray(patch)) {
    for (const h of patch) {
      if (!isObj(h) || !Array.isArray(h.lines)) continue
      const lines = h.lines.filter((l): l is string => typeof l === "string")
      for (const l of lines) {
        if (l.startsWith("+")) added++
        else if (l.startsWith("-")) removed++
      }
      hunks.push({ header: `@@ -${num(h.oldStart) ?? 0},${num(h.oldLines) ?? 0} +${num(h.newStart) ?? 0},${num(h.newLines) ?? 0} @@`, lines })
    }
  }
  if (hunks.length === 0 && typeof created === "string") {
    const lines = created.split("\n")
    if (lines.length && lines[lines.length - 1] === "") lines.pop()
    added = lines.length
    hunks.push({ header: `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((l) => "+" + l) })
  }
  if (hunks.length === 0) return undefined
  return capChange({ path, added, removed, hunks, cut: false })
}

/** The tools that are about one file, and the field that names it. */
const PATH_KEYS = new Map([["Edit", "file_path"], ["MultiEdit", "file_path"], ["NotebookEdit", "notebook_path"], ["Read", "file_path"], ["Write", "file_path"]])

/** A call's input, read for showing (§4.4). */
export function claudeCall(name: string, input: unknown, folder?: string): CallInput {
  const i = isObj(input) ? input : {}
  const p = (k: string) => {
    const v = str(i[k])
    return v === undefined ? undefined : shortPath(v, folder)
  }
  switch (name) {
    case "Agent":
    case "Task": {
      const description = str(i.description) ?? "a sub-agent"
      return { work: "helper", summary: `Started a sub-agent: ${description}`, helper: { description, background: i.run_in_background === true, type: str(i.subagent_type) } }
    }
    case "AskUserQuestion": {
      const qs = Array.isArray(i.questions) ? i.questions.filter(isObj) : []
      const first = str(qs[0]?.question) ?? "A question"
      return { work: "other", summary: `Asked: ${first}`, question: { first, count: Math.max(1, qs.length) } }
    }
    case "Bash": {
      const command = str(i.command) ?? ""
      return { work: "run", summary: firstLine(command) ? `Ran ${firstLine(command)}` : "Ran a command", command, background: i.run_in_background === true }
    }
    case "BashOutput":
    case "TaskOutput":
      return { work: "run", summary: "Looked at a task's output" }
    case "Edit":
    case "MultiEdit":
      return { work: "edit", summary: `Edited ${p("file_path") ?? "a file"}` }
    case "ExitPlanMode":
      return { work: "other", summary: "Proposed a plan", plan: str(i.plan) ?? "" }
    case "Glob":
      return { work: "search", summary: `Looked for ${str(i.pattern) ?? "files"}` }
    case "Grep":
      return { work: "search", summary: `Searched for ${str(i.pattern) ?? "text"}${p("path") ? ` in ${p("path")}` : ""}` }
    case "KillBash":
    case "KillShell":
    case "TaskStop":
      return { work: "run", summary: "Stopped a task", stopsTask: str(i.task_id) ?? str(i.shell_id) ?? str(i.bash_id) }
    case "Monitor": {
      const command = str(i.command) ?? ""
      return { work: "run", summary: `Watching ${str(i.description) ?? firstLine(command)}`, command, background: true }
    }
    case "NotebookEdit":
      return { work: "edit", summary: `Edited ${p("notebook_path") ?? "a notebook"}` }
    case "Read":
      return { work: "read", summary: `Read ${p("file_path") ?? "a file"}` }
    case "SendMessage":
      return { work: "helper", summary: "Sent a sub-agent a message" }
    case "TaskCreate":
      return { work: "todo", summary: str(i.subject) ? `Noted for later: ${str(i.subject)}` : "Noted something for later" }
    case "TaskGet":
    case "TaskList":
      return { work: "todo", summary: "Looked at what is to be done" }
    case "TaskUpdate": {
      const id = str(i.taskId) ?? (typeof i.taskId === "number" ? String(i.taskId) : undefined)
      return { work: "todo", summary: str(i.status) === "completed" ? "Ticked something off" : "Changed what is to be done", todoUpdate: id ? { id, subject: str(i.subject), status: str(i.status) } : undefined }
    }
    case "TodoWrite": {
      const todos: TodoItem[] = Array.isArray(i.todos)
        ? i.todos.filter(isObj).map((t) => ({ subject: str(t.content) ?? "", activeForm: str(t.activeForm), status: str(t.status) ?? "pending" }))
        : []
      return { work: "todo", summary: "Wrote down what is to be done", todoSet: todos }
    }
    case "ToolSearch":
      return { work: "search", summary: "Looked for tools" }
    case "WebFetch":
      return { work: "fetch", summary: `Fetched ${str(i.url) ?? "a page"}` }
    case "WebSearch":
      return { work: "search", summary: `Searched the web for ${str(i.query) ?? "something"}` }
    case "Workflow": {
      const wname = str(i.name) ?? (typeof i.script === "string" ? /name\s*:\s*['"]([^'"\n]+)['"]/.exec(i.script)?.[1] : undefined)
      return { work: "helper", summary: `Started a workflow${wname ? `: ${wname}` : ""}`, workflow: { name: wname } }
    }
    case "Write":
      return { work: "write", summary: `Wrote ${p("file_path") ?? "a file"}` }
  }
  if (name.startsWith("mcp__")) {
    const [, server, ...rest] = name.split("__")
    const chart = chartOf(rest.join("__"), i)
    if (chart) return chart
    return { work: "tool_server", summary: `Used ${server ?? "an MCP server"}: ${rest.join("__") || "a tool"}` }
  }
  return { work: "other", summary: `Used ${name}` }
}

/** A call's result (§5), read with what the call was. */
export function claudeResult(tool: string | undefined, block: Record<string, unknown>, line: Record<string, unknown>, folder?: string): CallResult {
  const text = textOf(block.content)
  const tur = line.toolUseResult
  const turObj = isObj(tur) ? tur : undefined
  const turStr = typeof tur === "string" ? tur : undefined
  const isError = block.is_error === true
  const r: CallResult = { outcome: "ok" }

  // By the agent's own mark, never by the words of an answer.
  const mark = claudeMark(tool, isError, text, line)
  if (mark === "skipped") return { outcome: "skipped" }
  if (mark === "refused") {
    r.outcome = "refused"
    r.failure = "Refused"
  } else if (turObj?.interrupted === true) {
    r.outcome = "stopped"
  } else if (isError) {
    r.outcome = "failed"
    const words = (turStr ?? text).replace(/^Error:\s*/, "")
    r.failure = firstLine(words.replace(/<\/?tool_use_error>/g, ""))
    const ec = /Exit code (-?\d+)/.exec(words)
    if (ec) r.exitCode = Number(ec[1])
  }

  switch (tool) {
    case "Bash": {
      if (turObj) {
        const out = [str(turObj.stdout) ?? "", str(turObj.stderr) ?? ""].filter(Boolean).join("\n")
        r.output = out
        const bg = str(turObj.backgroundTaskId)
        if (bg) r.background = bg
      } else if (r.outcome === "failed") {
        const words = (turStr ?? text).replace(/^Error:\s*/, "")
        const nl = words.indexOf("\n")
        r.output = nl >= 0 ? words.slice(nl + 1) : ""
      }
      break
    }
    case "Monitor": {
      const id = turObj ? str(turObj.taskId) : undefined
      if (id) r.background = id
      break
    }
    case "Read": {
      const file = turObj && isObj(turObj.file) ? turObj.file : undefined
      if (file) {
        const content = str(file.content)
        r.read = { lines: num(file.numLines), bytes: content !== undefined ? Buffer.byteLength(content) : undefined }
      }
      break
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      if (turObj) {
        const fp = str(turObj.filePath)
        const ch = fp ? patchToChange(shortPath(fp, folder), turObj.structuredPatch, tool === "Write" && turObj.type === "create" ? str(turObj.content) : undefined) : undefined
        if (ch) r.changes = [ch]
      }
      break
    }
    case "Agent":
    case "Task": {
      if (turObj) {
        const agentId = str(turObj.agentId)
        const status = str(turObj.status)
        if (agentId && (status === "async_launched" || status === "remote_launched")) r.helper = { agentId, async: true }
        else if (agentId) {
          const report = textOf(turObj.content) || text
          r.helper = { agentId, async: false, done: r.outcome === "ok", failed: r.outcome === "failed", report, tokens: num(turObj.totalTokens), toolUses: num(turObj.totalToolUseCount) }
        }
      }
      break
    }
    case "Workflow": {
      if (turObj) {
        const runId = str(turObj.runId)
        if (runId) r.workflow = { runId, name: str(turObj.workflowName), taskId: str(turObj.taskId) }
      }
      break
    }
    case "TaskStop":
    case "KillShell":
    case "KillBash": {
      const id = turObj ? (str(turObj.task_id) ?? str(turObj.shell_id)) : undefined
      if (id && r.outcome === "ok") r.stoppedTask = id
      break
    }
    case "SendMessage": {
      const id = turObj ? str(turObj.resumedAgentId) : undefined
      if (id && r.outcome === "ok") r.wokenHelper = id
      break
    }
    case "AskUserQuestion":
      r.answered = r.outcome === "ok"
      break
    case "ExitPlanMode":
      r.planApproved = r.outcome === "ok"
      break
    case "TaskCreate": {
      const task = turObj && isObj(turObj.task) ? turObj.task : undefined
      const id = task ? (str(task.id) ?? (typeof task.id === "number" ? String(task.id) : undefined)) : undefined
      if (id) r.todoAdded = { id, subject: str(task!.subject) ?? "", status: "pending" }
      break
    }
  }
  return r
}

function apiErrorWhat(error: string | undefined, apiError: string | undefined, text: string): "account" | "limit" | "service" | "other" {
  if (error === "rate_limit" || apiError === "usage_limit_reached" || /usage limit|session limit|hit your .*limit/i.test(text)) return "limit"
  if (error === "authentication_failed" || error === "billing_error" || error === "oauth_org_not_allowed" || error === "account_on_hold") return "account"
  if (/credit|billing|\/login|authenticat|sign in/i.test(text) || apiError === "model_requires_usage_credits" || apiError === "long_context_credits_required") return "account"
  if (error === "overloaded" || error === "server_error" || /overloaded|API Error: 5\d\d/.test(text)) return "service"
  return "other"
}

const LIMIT_REACHED = [/^Usage limit reached/i, /^Claude Code will continue automatically/i]
const LIMIT_LIFTED = [/^Usage limit available again/i, /^Usage limit reset/i, /^Usage limit has reset/i]
const CONTINUE_OFF = [/^Automatic continue/i]

/**
 * What `/model` answered: `Set model to …`, with `(default)` where the standard model was
 * chosen; older versions call that one `Default (recommended)`. Saving a chosen one as the default is still a choice by
 * hand, and a `(default)` after the effort speaks of the effort.
 */
export function answerToModel(text: string): { from: "by_hand" | "standard"; model?: string } | undefined {
  const words = /^Set model to\s+(\S.*)$/.exec(firstLine(withoutTerminalCodes(text)).replace(/[`*]/g, ""))?.[1]
  if (!words) return undefined
  const model = /\((claude-[A-Za-z0-9.-]+(?:\[1m\])?)\)/.exec(words)?.[1]
  const standard = /^default(?:$|\s+\()/i.test(words) || /\(default\)/i.test(words.replace(/\beffort\b.*$/i, ""))
  return { from: standard ? "standard" : "by_hand", ...(model ? { model } : {}) }
}

export class ClaudeLines implements LineReader {
  #uuidLine = new Map<string, number>()
  #prev: string | undefined
  #folder: string | undefined
  #calls = new Map<string, string>()
  #forkSeen = false
  #firstUserSeen = false
  /** The line of the last `/model` typed: only what is written right after it is its answer. */
  #modelCommand: string | undefined
  readonly #helperFile: boolean
  readonly #work: ClaudeWork | undefined
  readonly #tools: ClaudeToolCalls | undefined

  constructor(o: { helper?: boolean; work?: boolean } = {}) {
    this.#helperFile = o.helper === true
    this.#work = o.work ? new ClaudeWork() : undefined
    this.#tools = o.work ? new ClaudeToolCalls(this.#helperFile) : undefined
  }

  read(o: unknown, lineNo: number): LineRead {
    const read = this.#read(o, lineNo)
    if (this.#work && isObj(o)) {
      read.work = this.#work.facts(o, read.happenings)
      read.tools = this.#tools!.facts(o, read.happenings)
      if (isObj(o.forkedFrom)) read.copied = true
    }
    return read
  }

  #read(o: unknown, lineNo: number): LineRead {
    if (!isObj(o)) return { happenings: [], activity: false }
    const type = str(o.type)
    const at = timeOf(o.timestamp)
    const h: Happening[] = []
    switch (type) {
      case "custom-title": {
        const t = str(o.customTitle)
        if (t && t.trim()) h.push({ k: "title", text: t, source: "given" })
        return { happenings: h, activity: false }
      }
      case "ai-title": {
        const t = str(o.aiTitle)
        if (t && t.trim()) h.push({ k: "title", text: t, source: "agent" })
        return { happenings: h, activity: false }
      }
      case "permission-mode": {
        const m = str(o.permissionMode)
        if (m) h.push({ k: "meta", mode: m })
        return { happenings: h, activity: false }
      }
      case "queue-operation": {
        const op = str(o.operation)
        if (op === "enqueue" || op === "dequeue" || op === "remove" || op === "popAll") {
          const content = str(o.content)
          // By the tags a program's notice has, and never by a `<` alone: a person writes one, too (§6.1).
          const notPerson = content !== undefined && nobodyTyped(content)
          h.push({ k: "queue", op, text: content !== undefined ? withoutPasteTags(content) : undefined, at, notPerson, why: str(o.reason), key: str(o.commandUuid) })
        }
        return { happenings: h, activity: false }
      }
      case "cost-state": {
        const c = num(o.totalCostUSD)
        if (c !== undefined) h.push({ k: "cost", totalUsd: c })
        return { happenings: h, activity: false }
      }
      case "continued-in": {
        const id = str(o.continuedInSessionId)
        if (id) h.push({ k: "left_for", sessionId: id, how: "copied" })
        return { happenings: h, activity: false }
      }
      case "relocated": {
        const f = str(o.relocatedCwd)
        if (f) {
          this.#folder = f
          h.push({ k: "meta", folder: f })
        }
        return { happenings: h, activity: false }
      }
      case "user":
      case "assistant":
      case "system":
      case "attachment":
        break
      default:
        return { happenings: h, activity: false }
    }

    // A line of the conversation itself.
    const uuid = str(o.uuid)
    const parent = o.parentUuid === null ? null : str(o.parentUuid)
    const version = str(o.version)
    const cwd = str(o.cwd)
    if (this.#folder === undefined && cwd) {
      this.#folder = cwd
      h.push({ k: "meta", folder: cwd })
    }
    if (version) h.push({ k: "meta", version })
    if (!this.#forkSeen && isObj(o.forkedFrom)) {
      this.#forkSeen = true
      const sid = str(o.forkedFrom.sessionId)
      if (sid) h.push({ k: "copied_from", sessionId: sid, at })
    }

    if (type === "user") this.#user(o, at, parent, lineNo, h)
    else if (type === "assistant") this.#assistant(o, at, h)
    else if (type === "system") this.#system(o, at, h)
    else this.#attachment(o, at, h)

    if (uuid) {
      this.#uuidLine.set(uuid, lineNo)
      this.#prev = uuid
    }
    return { happenings: h, at, activity: true }
  }

  #user(o: Record<string, unknown>, at: number | undefined, parent: string | null | undefined, lineNo: number, h: Happening[]): void {
    const msg = isObj(o.message) ? o.message : {}
    const content = msg.content
    const { text, hasResult } = userText(content)
    if (hasResult && Array.isArray(content)) {
      for (const b of content) {
        if (!isObj(b) || b.type !== "tool_result") continue
        const callId = str(b.tool_use_id)
        if (!callId) continue
        h.push({ k: "result", callId, at, result: claudeResult(this.#calls.get(callId), b, o, this.#folder) })
      }
      return
    }
    // A prompt-like line: did the conversation go back (§8.4)? Its parent is then an earlier line, not the last one.
    if (parent && this.#prev !== undefined && parent !== this.#prev) {
      const to = this.#uuidLine.get(parent)
      if (to !== undefined) h.push({ k: "rewind", toLine: to })
    }
    if (o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true) return
    const trimmed = text.trimStart()

    if (trimmed.startsWith("[Request interrupted by user")) {
      h.push({ k: "interrupted", at })
      return
    }
    // The first words in a helper's file are its task, given by the agent (§9.2). The person never wrote them.
    if (this.#helperFile && !this.#firstUserSeen && o.isMeta !== true) {
      this.#firstUserSeen = true
      if (text.trim()) h.push({ k: "task", text, at })
      return
    }
    const origin = isObj(o.origin) ? str(o.origin.kind) : undefined
    if (trimmed.includes("<task-notification>") && (origin === "task-notification" || trimmed.startsWith("<task-notification>") || trimmed.startsWith("[SYSTEM NOTIFICATION"))) {
      if (o.isMeta !== true) h.push({ k: "turn_start", at, by: "agent", itself: true })
      h.push(...taskNotices(text, at))
      return
    }
    if (o.isMeta === true) return
    if (origin !== undefined && origin !== "human") {
      // Another session's or agent's message: it starts a turn, but isn't the person's.
      h.push({ k: "turn_start", at, by: "agent" })
      return
    }
    if (str(o.promptSource) === "system") return

    if (trimmed.startsWith("<command-name>") || trimmed.startsWith("<command-message>")) {
      this.#command(trimmed, at, h)
      if (h[h.length - 1]?.k === "command" && (tagBody(trimmed, "command-name") ?? "").trim() === "/model") this.#modelCommand = str(o.uuid)
      return
    }
    if (trimmed.startsWith("<local-command-stdout>") || trimmed.startsWith("<local-command-stderr>")) {
      const out = tagBody(trimmed, "local-command-stdout") ?? tagBody(trimmed, "local-command-stderr") ?? ""
      h.push({ k: "command_output", text: withoutTerminalCodes(out), failed: trimmed.startsWith("<local-command-stderr>") })
      // Older versions write the answer in a user line. A person's own line says that it is theirs; this one never does.
      const answers = this.#modelCommand !== undefined && this.#prev === this.#modelCommand
      if (answers && origin === undefined && o.promptSource === undefined && o.isSidechain !== true && !trimmed.startsWith("<local-command-stderr>")) this.#modelChosen(out, at, h)
      return
    }
    if (trimmed.startsWith("<bash-input>")) {
      h.push({ k: "shell", line: decodeEntities(tagBody(trimmed, "bash-input") ?? ""), at })
      return
    }
    if (trimmed.startsWith("<bash-stdout>") || trimmed.startsWith("<bash-stderr>")) {
      const out = [tagBody(trimmed, "bash-stdout") ?? "", tagBody(trimmed, "bash-stderr") ?? ""].map((s) => decodeEntities(withoutTerminalCodes(s))).filter(Boolean).join("\n")
      const ec = tagBody(trimmed, "bash-exit-code")
      h.push({ k: "shell_output", text: out, exitCode: ec !== undefined && /^-?\d+$/.test(ec.trim()) ? Number(ec.trim()) : undefined })
      return
    }
    if (nobodyTyped(trimmed)) return
    const words = withoutPasteTags(text)
    const { pictures } = userText(content)
    if (!words.trim() && pictures === 0) return
    h.push({ k: "turn_start", at, by: "person" })
    h.push({ k: "person", text: words, at, attachments: mentions(words), scheduled: o.scheduledTaskId !== undefined, key: str(o.uuid) })
  }

  #command(text: string, at: number | undefined, h: Happening[], startsTurnAllowed = true): void {
    const name = (tagBody(text, "command-name") ?? "").trim()
    const message = tagBody(text, "command-message")
    if (!name.startsWith("/")) return
    const args = tagBody(text, "command-args")
    const startsTurn = startsTurnAllowed && text.startsWith("<command-message>") && message !== undefined
    h.push({ k: "command", name, args: args && args.trim() ? args : undefined, at, startsTurn })
  }

  #modelChosen(text: string, at: number | undefined, h: Happening[]): void {
    const set = answerToModel(text)
    if (set) h.push({ k: "model_chosen", ...set, ...(at !== undefined ? { at } : {}) })
  }

  #assistant(o: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    const msg = isObj(o.message) ? o.message : {}
    const model = str(msg.model)
    const msgKey = str(msg.id) ?? str(o.uuid) ?? `line`
    const blocks = Array.isArray(msg.content) ? msg.content.filter(isObj) : []
    if (o.isApiErrorMessage === true || model === "<synthetic>") {
      const text = textOf(blocks).trim()
      if (o.isApiErrorMessage === true) {
        const error = str(o.error)
        const apiError = str(o.apiError)
        h.push({ k: "api_error", at, text: text || "The request failed.", code: apiError ?? error, what: apiErrorWhat(error, apiError, text) })
      }
      return
    }
    if (model) h.push({ k: "meta", model })
    const effort = str(o.effort)
    if (effort) h.push({ k: "meta", effort })
    const usage = isObj(msg.usage) ? msg.usage : undefined
    if (usage) {
      h.push({
        k: "usage",
        msgKey,
        input: num(usage.input_tokens) ?? 0,
        cacheRead: num(usage.cache_read_input_tokens) ?? 0,
        cacheWrite: num(usage.cache_creation_input_tokens) ?? 0,
        output: num(usage.output_tokens) ?? 0,
        ...(isObj(usage.cache_creation) && num(usage.cache_creation.ephemeral_1h_input_tokens) ? { cacheWriteHour: num(usage.cache_creation.ephemeral_1h_input_tokens)! } : {}),
        main: o.isSidechain !== true || this.#helperFile,
      })
    }
    const finished = msg.stop_reason !== null && msg.stop_reason !== undefined
    for (const b of blocks) {
      if (b.type === "text") {
        const t = str(b.text)
        if (t !== undefined && t.length) h.push({ k: "reply", msgKey, text: t, at, finished })
      } else if (b.type === "thinking" || b.type === "redacted_thinking") {
        const ms = num(o.thinkingDurationMs)
        h.push({ k: "thinking", msgKey, seconds: ms !== undefined ? Math.max(0, Math.round(ms / 1000)) : undefined, at })
      } else if (b.type === "tool_use") {
        const callId = str(b.id)
        const name = str(b.name)
        if (!callId || !name) continue
        this.#calls.set(callId, name)
        const input = claudeCall(name, b.input, this.#folder)
        // Named from where the agent stood when it made the call, which may have moved since the conversation began.
        const key = PATH_KEYS.get(name)
        const file = key && isObj(b.input) ? wholePath(b.input[key], str(o.cwd) ?? this.#folder, PATH_CHARS) : undefined
        if (file !== undefined) input.path = file
        h.push({ k: "call", callId, tool: name, input, at, ...(o.isSidechain === true && !this.#helperFile ? { by: str(o.agentId) ?? null } : {}) })
      }
    }
  }

  #system(o: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    const sub = str(o.subtype)
    const content = str(o.content) ?? ""
    switch (sub) {
      case "turn_duration": {
        const ms = num(o.durationMs)
        h.push({ k: "turn_end", at, seconds: ms !== undefined ? Math.max(0, Math.round(ms / 1000)) : undefined, how: "done" })
        return
      }
      case "compact_boundary":
        h.push({ k: "condensed", at })
        return
      case "local_command": {
        const t = content.trimStart()
        if (t.startsWith("<command-name>") || t.startsWith("<command-message>")) this.#command(t, at, h, false)
        else if (t.startsWith("<local-command-stdout>") || t.startsWith("<local-command-stderr>")) {
          const out = tagBody(t, "local-command-stdout") ?? tagBody(t, "local-command-stderr") ?? ""
          h.push({ k: "command_output", text: withoutTerminalCodes(out), failed: t.startsWith("<local-command-stderr>") })
          if (t.startsWith("<local-command-stdout>") && o.isSidechain !== true) this.#modelChosen(out, at, h)
        } else if (o.isSidechain !== true) this.#modelChosen(t, at, h)
        return
      }
      case "informational": {
        const t = content.trim()
        if (LIMIT_REACHED.some((r) => r.test(t))) h.push({ k: "notice", at, what: "limit_reached", says: t })
        else if (LIMIT_LIFTED.some((r) => r.test(t))) h.push({ k: "notice", at, what: "limit_lifted", says: t })
        else if (CONTINUE_OFF.some((r) => r.test(t))) h.push({ k: "notice", at, what: "account_notice", says: t })
        return
      }
      case "model_refusal_fallback": {
        const ids = Array.isArray(o.retractedMessageUuids) ? o.retractedMessageUuids.filter((x): x is string => typeof x === "string") : []
        const lines = ids.map((u) => this.#uuidLine.get(u)).filter((n): n is number => n !== undefined)
        if (lines.length) h.push({ k: "retract", lines })
        return
      }
    }
  }

  #attachment(o: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    const a = isObj(o.attachment) ? o.attachment : undefined
    if (!a) return
    const kind = str(a.type)
    if (kind === "queued_command") {
      const prompt = a.prompt
      const text = typeof prompt === "string" ? prompt : userText(prompt).text
      const mode = str(a.commandMode)
      const origin = isObj(a.origin) ? str(a.origin.kind) : undefined
      if (mode === "task-notification" || origin === "task-notification" || text.trimStart().startsWith("<task-notification>")) {
        h.push(...taskNotices(text, at))
        return
      }
      if ((mode === undefined || mode === "prompt") && (origin === undefined || origin === "human") && a.isMeta !== true) {
        if (nobodyTyped(text)) return
        const words = withoutPasteTags(text)
        if (words.trim()) h.push({ k: "person", text: words, at: timeOf(a.timestamp) ?? at, attachments: mentions(words), key: str(o.uuid), queueKey: str(a.source_uuid) })
      }
      return
    }
    if (kind === "task_reminder" && Array.isArray(a.content)) {
      const items: TodoItem[] = a.content.filter(isObj).map((t) => ({
        id: str(t.id) ?? (typeof t.id === "number" ? String(t.id) : undefined),
        subject: str(t.subject) ?? str(t.content) ?? "",
        activeForm: str(t.activeForm),
        status: str(t.status) ?? "pending",
      }))
      h.push({ k: "todo_set", items })
    }
  }
}
