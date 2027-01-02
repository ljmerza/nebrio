/**
 * Codex's rollout lines (recorded) read into `Happening`s.
 *
 * Codex writes the same words more than once: the person's words as `event_msg/user_message` (older) and as an
 * `item_completed` `UserMessage` (newer files, §12.7), and everything again as `response_item/message`, the model's own view.
 * Only the first two are read, and a second telling of the same words right after the first is dropped.
 */
import type { FileChange } from "../../codec/src/index.ts"
import {
  baseName, capChange, chartOf, firstLine, hunksFromDiff, isObj, num, shortPath, str, timeOf, wholePath,
  type CallInput, type CallResult, type FileMention, type Happening, type LineRead, type LineReader, type TodoItem,
} from "./happen.ts"
import { CONDENSED_LINES, MENTIONS, PATH_CHARS, SHORT } from "./limits.ts"
import { CodexWork, COMMAND_TOOLS, folderOf, lineOf, outputText, parsed } from "./codex-work.ts"
import { codexHead, codexHelperEnd, codexRefused } from "./work-words.ts"

function durationSeconds(d: unknown): number | undefined {
  if (!isObj(d)) return undefined
  const s = num(d.secs)
  if (s === undefined) return undefined
  return Math.max(0, Math.round(s + (num(d.nanos) ?? 0) / 1e9))
}

/** An apply_patch text read into changes, one per file. `targets` gets the file of each, as the patch names it. */
export function patchChanges(patch: string, folder?: string, targets: string[] = []): FileChange[] {
  // Its own lines begin with `*** ` (recorded); those of a file with a sign, and its places with `@@`.
  const files: { path: string; created: boolean; lines: string[] }[] = []
  for (const line of patch.split("\n")) {
    const [, does, named] = /^\*\*\* (Add File|Delete File|Move to|Update File): (.+)$/.exec(line) ?? []
    const last = files.at(-1)
    if (does === "Move to") {
      if (last) last.path = named!.trim()
    } else if (does !== undefined) files.push({ path: named!.trim(), created: does === "Add File", lines: [] })
    else if (/^(?:[ +-]|@@)/.test(line)) last?.lines.push(line)
  }
  return files.map(({ path, created, lines }) => {
    targets.push(path)
    const added = lines.filter((l) => l.startsWith("+")).length
    const hunks: FileChange["hunks"] = []
    for (const l of lines) {
      if (l.startsWith("@@")) hunks.push({ header: l, lines: [] })
      else {
        if (hunks.length === 0) hunks.push({ header: created ? `@@ -0,0 +1,${added} @@` : "@@", lines: [] })
        hunks.at(-1)!.lines.push(l)
      }
    }
    return capChange({ path: shortPath(path, folder), added, removed: lines.filter((l) => l.startsWith("-")).length, hunks: hunks.filter((h) => h.lines.length > 0), cut: false })
  })
}

/** `targets` gets the file of each change, as the item names it. */
function changesFromItem(changes: unknown, folder?: string, targets: string[] = []): FileChange[] {
  if (!isObj(changes)) return []
  const out: FileChange[] = []
  for (const [path, c] of Object.entries(changes)) {
    if (!isObj(c)) continue
    const target = str(c.move_path) ?? path
    const diff = str(c.unified_diff)
    if (diff !== undefined || typeof c.content === "string") targets.push(target)
    if (diff !== undefined) {
      const { hunks, added, removed } = hunksFromDiff(diff)
      out.push(capChange({ path: shortPath(target, folder), added, removed, hunks, cut: false }))
    } else if (typeof c.content === "string") {
      const lines = c.content.split("\n")
      if (lines.length && lines[lines.length - 1] === "") lines.pop()
      const kind = str(c.type)
      const sign = kind === "delete" ? "-" : "+"
      out.push(
        capChange({
          path: shortPath(target, folder),
          added: kind === "delete" ? 0 : lines.length,
          removed: kind === "delete" ? lines.length : 0,
          hunks: [{ header: kind === "delete" ? `@@ -1,${lines.length} +0,0 @@` : `@@ -0,0 +1,${lines.length} @@`, lines: lines.map((l) => sign + l) }],
          cut: false,
        }),
      )
    }
  }
  return out
}

/** `folder`: what paths are shown from. `cwd`: where the agent stands now, which is what they are named from. */
export function codexCall(name: string, args: unknown, folder?: string, cwd: string | undefined = folder): CallInput {
  const a = isObj(args) ? args : {}
  const whole = (p: unknown) => wholePath(p, folderOf(a.workdir, cwd) ?? cwd, PATH_CHARS)
  switch (name) {
    case "exec_command":
    case "shell":
    case "shell_command":
    case "container.exec":
    case "local_shell": {
      const command = lineOf(a.cmd ?? a.command)
      return { work: "run", summary: firstLine(command) ? `Ran ${firstLine(command)}` : "Ran a command", command }
    }
    case "write_stdin":
      return { work: "run", summary: "Wrote to a running command" }
    case "apply_patch": {
      const patch = typeof args === "string" ? args : (str(a.input) ?? str(a.patch) ?? "")
      const targets: string[] = []
      const changes = patchChanges(patch, folder, targets)
      const names = changes.map((c) => c.path)
      return { work: "edit", summary: names.length ? `Edited ${names.join(", ")}` : "Edited files", changes, paths: targets.map(whole) }
    }
    case "update_plan": {
      const plan = Array.isArray(a.plan) ? a.plan.filter(isObj) : []
      const todos: TodoItem[] = plan.map((p) => ({ subject: str(p.step) ?? "", status: str(p.status) ?? "pending" }))
      return { work: "todo", summary: "Updated the plan", todoSet: todos }
    }
    case "request_user_input": {
      const qs = Array.isArray(a.questions) ? a.questions.filter(isObj) : []
      const first = str(qs[0]?.question) ?? "A question"
      return { work: "other", summary: `Asked: ${first}`, question: { first, count: Math.max(1, qs.length) } }
    }
    case "view_image": {
      const path = whole(a.path)
      return { work: "read", summary: `Looked at ${baseName(str(a.path) ?? "a picture")}`, ...(path !== undefined ? { path } : {}) }
    }
    case "spawn_agent":
    case "create_agent": {
      const description = str(a.task_name) ?? str(a.description) ?? str(a.message)?.slice(0, SHORT.purpose) ?? "a sub-agent"
      return { work: "helper", summary: `Started a sub-agent: ${description}`, helper: { description, background: true } }
    }
  }
  return { work: "other", summary: `Used ${name}` }
}

/** Reads a function/custom call's output text (§12.7: exit codes and refusals are only in the words). */
function readOutput(tool: string | undefined, text: string): CallResult {
  // Only what Codex wrote itself says these: its head before the output, or its words where no output is.
  const { head, own } = codexHead(text)
  if (own ? /^aborted by user/m.test(head) : text.startsWith("aborted by user")) return { outcome: "stopped", seconds: wall(text) }
  if (!own && tool !== undefined && (tool === "apply_patch" || COMMAND_TOOLS.has(tool)) && codexRefused(text)) return { outcome: "refused", failure: "Refused" }
  if (tool === "request_user_input") {
    const j = parsed(text)
    return { outcome: "ok", answered: isObj(j) && isObj(j.answers) && Object.keys(j.answers).length > 0 }
  }
  const ec = /(?:Process exited with code|Exit code:)\s*(-?\d+)/.exec(text)
  const exitCode = ec ? Number(ec[1]) : undefined
  const oi = text.indexOf("Output:\n")
  const output = oi >= 0 ? text.slice(oi + 8) : ec ? "" : text
  const failed = exitCode !== undefined && exitCode !== 0
  return {
    outcome: failed ? "failed" : "ok",
    exitCode,
    output: tool === "apply_patch" || tool === "update_plan" ? undefined : output,
    failure: failed ? firstLine(output) || `Exit code ${exitCode}` : undefined,
    seconds: wall(text),
  }
}

function wall(text: string): number | undefined {
  const m = /Wall time: ([\d.]+) seconds|after ([\d.]+)s/.exec(text)
  const v = m ? Number(m[1] ?? m[2]) : NaN
  return Number.isFinite(v) ? Math.round(v) : undefined
}

function imagesOf(payload: Record<string, unknown>): FileMention[] {
  const out: FileMention[] = []
  for (const p of Array.isArray(payload.local_images) ? payload.local_images : []) {
    const path = typeof p === "string" ? p : isObj(p) ? str(p.path) : undefined
    if (path) out.push({ path, name: baseName(path) })
  }
  return out.slice(0, MENTIONS)
}

export class CodexLines implements LineReader {
  #folder: string | undefined
  /** Where the agent stands now. */
  #cwd: string | undefined
  #metaSeen = false
  #calls = new Map<string, string>()
  #resulted = new Set<string>()
  #turnOpen = false
  #edges = false
  #lastSaid: { who: "agent" | "person"; text: string; src: string } | undefined
  #lastCondensedLine = -100
  #approval: string | undefined
  #sandbox: string | undefined
  #collab: string | undefined
  #firstPersonSeen = false
  /** Calls that wait for the person (questions, commands asking for more rights): when they began. */
  #waitFrom = new Map<string, number>()
  /** Time this turn spent waiting for the person, which isn't working time (V-38). */
  #waitedMs = 0
  readonly #helperFile: boolean
  readonly #work: CodexWork | undefined

  constructor(o: { helper?: boolean; work?: boolean } = {}) {
    this.#helperFile = o.helper === true
    this.#work = o.work ? new CodexWork() : undefined
  }

  read(o: unknown, lineNo: number): LineRead {
    const read = this.#read(o, lineNo)
    if (this.#work && isObj(o)) {
      read.work = this.#work.facts(o, read.happenings)
      if (this.#work.copied(timeOf(o.timestamp))) read.copied = true
    }
    return read
  }

  #read(o: unknown, lineNo: number): LineRead {
    if (!isObj(o)) return { happenings: [], activity: false }
    const type = str(o.type)
    const p = isObj(o.payload) ? o.payload : undefined
    const at = timeOf(o.timestamp)
    const h: Happening[] = []
    if (!p) return { happenings: h, activity: false }
    switch (type) {
      case "session_meta":
        this.#sessionMeta(p, at, h)
        return { happenings: h, activity: false }
      case "turn_context":
        this.#context(p, at, h)
        return { happenings: h, activity: false }
      case "compacted":
        this.#condensed(lineNo, at, h, true)
        return { happenings: h, at, activity: true }
      case "event_msg":
        this.#event(p, at, lineNo, h)
        return { happenings: h, at, activity: h.length > 0 }
      case "response_item":
        this.#item(p, at, h)
        return { happenings: h, at, activity: h.length > 0 }
      case "token_usage_record": {
        const u = isObj(p.usage) ? p.usage : undefined
        const key = str(p.response_id) ?? `line-${lineNo}`
        if (u) {
          const input = num(u.input_tokens) ?? 0
          const cached = num(u.cached_input_tokens) ?? 0
          h.push({ k: "usage", msgKey: key, input: Math.max(0, input - cached), cacheRead: cached, cacheWrite: num(u.cache_write_input_tokens) ?? 0, output: num(u.output_tokens) ?? 0, main: true })
        }
        return { happenings: h, activity: false }
      }
    }
    return { happenings: h, activity: false }
  }

  #sessionMeta(p: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    if (this.#metaSeen) return
    this.#metaSeen = true
    const cwd = str(p.cwd)
    if (cwd) this.#folder = cwd
    this.#cwd = folderOf(cwd, undefined)
    const src = p.source
    let helperOf: string | undefined
    if (isObj(src) && isObj(src.subagent) && isObj(src.subagent.thread_spawn)) helperOf = str(src.subagent.thread_spawn.parent_thread_id)
    helperOf ??= str(p.parent_thread_id)
    h.push({ k: "meta", folder: cwd, version: str(p.cli_version), helperOf, agentPath: str(p.agent_path) ?? (isObj(src) && isObj(src.subagent) && isObj(src.subagent.thread_spawn) ? str(src.subagent.thread_spawn.agent_path) : undefined) })
    const fork = str(p.forked_from_id)
    if (fork) h.push({ k: "copied_from", sessionId: fork, at })
  }

  #mode(): string | undefined {
    if (!this.#approval && !this.#sandbox) return undefined
    const parts = [this.#approval ?? "?", this.#sandbox ?? "?"]
    if (this.#collab && this.#collab !== "default") parts.push(this.#collab)
    return parts.join("/")
  }

  #context(p: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    this.#cwd = folderOf(p.cwd, undefined) ?? this.#cwd
    const sb = isObj(p.sandbox_policy) ? (str(p.sandbox_policy.type) ?? str(p.sandbox_policy.mode)) : undefined
    if (sb) this.#sandbox = sb
    const ap = str(p.approval_policy)
    if (ap) this.#approval = ap
    const cm = isObj(p.collaboration_mode) ? p.collaboration_mode : undefined
    if (cm) this.#collab = str(cm.mode) ?? this.#collab
    const settings = cm && isObj(cm.settings) ? cm.settings : undefined
    h.push({
      k: "meta",
      model: str(p.model) ?? str(settings?.model),
      effort: str(p.effort) ?? str(settings?.reasoning_effort),
      mode: this.#mode(),
      folder: undefined,
      modelHeardAt: at,
    })
  }

  #condensed(lineNo: number, at: number | undefined, h: Happening[], strong: boolean): void {
    if (!strong && lineNo - this.#lastCondensedLine < CONDENSED_LINES) return
    if (strong && lineNo - this.#lastCondensedLine < CONDENSED_LINES) {
      this.#lastCondensedLine = lineNo
      return
    }
    this.#lastCondensedLine = lineNo
    h.push({ k: "condensed", at })
  }

  #said(who: "agent" | "person", text: string, src: string): boolean {
    const last = this.#lastSaid
    this.#lastSaid = { who, text, src }
    return !(last && last.who === who && last.text === text && last.src !== src)
  }

  #person(text: string, attachments: FileMention[], at: number | undefined, src: string, h: Happening[]): void {
    if (!this.#said("person", text, src)) return
    if (this.#helperFile && !this.#firstPersonSeen) {
      this.#firstPersonSeen = true
      h.push({ k: "task", text, at })
      return
    }
    this.#firstPersonSeen = true
    if (!text.trim() && attachments.length === 0) return
    if (!this.#edges || !this.#turnOpen) {
      this.#turnOpen = true
      h.push({ k: "turn_start", at, by: "person" })
    }
    h.push({ k: "person", text, at, attachments })
  }

  #reply(text: string, key: string, at: number | undefined, src: string, h: Happening[]): void {
    if (!text || !this.#said("agent", text, src)) return
    h.push({ k: "reply", msgKey: key, text, at, finished: true })
  }

  #event(p: Record<string, unknown>, at: number | undefined, lineNo: number, h: Happening[]): void {
    const t = str(p.type)
    switch (t) {
      case "task_started": {
        this.#edges = true
        this.#turnOpen = true
        this.#waitedMs = 0
        this.#waitFrom.clear()
        const attr = isObj(p.turn_attribution) ? p.turn_attribution : undefined
        const trigger = attr ? attr.turn_trigger : undefined
        const byPerson = trigger === null || trigger === undefined || trigger === "user"
        h.push({ k: "turn_start", at, by: byPerson ? "person" : "agent", ...(byPerson ? {} : { itself: true }) })
        const w = num(p.model_context_window)
        if (w) h.push({ k: "context", window: w })
        return
      }
      case "task_complete": {
        this.#turnOpen = false
        const ms = num(p.duration_ms)
        const seconds = ms !== undefined ? Math.max(0, Math.round((ms - this.#waitedMs) / 1000)) : undefined
        this.#waitedMs = 0
        const err = isObj(p.error) ? p.error : undefined
        if (err) {
          const says = str(err.message) ?? "The turn failed."
          const code = str(err.codex_error_info) ?? (isObj(err.codex_error_info) ? Object.keys(err.codex_error_info)[0] : undefined)
          const wallish = code !== undefined && /usage_limit|rate_limit|quota|credits|unauthorized|auth/i.test(code)
          h.push({ k: "turn_end", at, seconds, how: wallish ? "wall" : "failed", failure: says, wall: wallish ? { says, code } : undefined })
        } else h.push({ k: "turn_end", at, seconds, how: "done" })
        return
      }
      case "turn_aborted":
        this.#turnOpen = false
        h.push({ k: "interrupted", at })
        return
      case "user_message": {
        const text = str(p.message) ?? ""
        this.#person(text, imagesOf(p), at, "event", h)
        return
      }
      case "agent_message":
        this.#reply(str(p.message) ?? "", `am-${lineNo}`, at, "event", h)
        return
      case "agent_reasoning":
        h.push({ k: "thinking", at })
        return
      case "item_completed": {
        const item = isObj(p.item) ? p.item : undefined
        if (item) this.#completed(item, at, lineNo, h, num(p.completed_at_ms))
        return
      }
      case "context_compacted":
        this.#condensed(lineNo, at, h, false)
        return
      case "token_count": {
        const info = isObj(p.info) ? p.info : undefined
        if (!info) return
        const total = isObj(info.total_token_usage) ? info.total_token_usage : undefined
        if (total) {
          const input = num(total.input_tokens) ?? 0
          const cached = num(total.cached_input_tokens) ?? 0
          h.push({ k: "totals", input: Math.max(0, input - cached), cacheRead: cached, output: num(total.output_tokens) ?? 0 })
        }
        const last = isObj(info.last_token_usage) ? info.last_token_usage : undefined
        h.push({ k: "context", window: num(info.model_context_window), used: last ? num(last.input_tokens) : undefined })
        return
      }
      case "thread_settings_applied": {
        const s = isObj(p.thread_settings) ? p.thread_settings : undefined
        if (!s) return
        this.#cwd = folderOf(s.cwd, undefined) ?? this.#cwd
        const ap = str(s.approval_policy)
        if (ap) this.#approval = ap
        h.push({ k: "meta", model: str(s.model), effort: str(s.reasoning_effort), mode: this.#mode() })
        return
      }
      case "sub_agent_activity": {
        const id = str(p.agent_thread_id)
        if (!id) return
        const end = codexHelperEnd(str(p.kind))
        const what = p.kind === "started" ? "started" : end === "done" ? "succeeded" : (end ?? "other")
        h.push({ k: "helper_event", helperId: id, what, purpose: str(p.agent_nickname) ?? str(p.agent_path), path: str(p.agent_path), at: num(p.occurred_at_ms) ?? at })
        return
      }
      case "patch_apply_end": {
        const callId = str(p.call_id)
        if (!callId) return
        const changes = changesFromItem(p.changes, this.#folder)
        const ok = p.success !== false
        const declined = !ok && p.status === "declined"
        this.#resulted.add(callId)
        h.push({ k: "result", callId, at, result: { outcome: ok ? "ok" : declined ? "refused" : "failed", changes, failure: ok ? undefined : declined ? "Refused" : firstLine(str(p.stderr) ?? "") || "The change failed" } })
        return
      }
      case "mcp_tool_call_end": {
        const callId = str(p.call_id)
        const inv = isObj(p.invocation) ? p.invocation : {}
        if (!callId) return
        if (!this.#calls.has(callId)) {
          this.#calls.set(callId, "mcp")
          const chart = chartOf(str(inv.tool), isObj(inv.arguments) ? inv.arguments : {})
          h.push({ k: "call", callId, tool: `${str(inv.server) ?? "mcp"}.${str(inv.tool) ?? "tool"}`, input: chart ?? { work: "tool_server", summary: `Used ${str(inv.server) ?? "an MCP server"}: ${str(inv.tool) ?? "a tool"}` }, at })
        }
        const res = isObj(p.result) ? p.result : {}
        const okv = isObj(res.Ok) ? res.Ok : undefined
        const failed = !okv || okv.isError === true
        this.#resulted.add(callId)
        h.push({ k: "result", callId, at, result: { outcome: failed ? "failed" : "ok", failure: failed ? (str(res.Err) ?? "The tool reported an error") : undefined, seconds: durationSeconds(p.duration) } })
        return
      }
      case "error": {
        const says = str(p.message) ?? "Codex reports a fault and doesn't say which."
        const code = str(p.codex_error_info) ?? (isObj(p.codex_error_info) ? Object.keys(p.codex_error_info)[0] : undefined)
        const what = code && /usage_limit|rate_limit|quota/i.test(code) ? "limit" : code && /unauthorized|auth|credits/i.test(code) ? "account" : "other"
        h.push({ k: "api_error", at, text: says, code, what })
        return
      }
      case "stream_error":
        h.push({ k: "notice", at, what: "retrying", says: str(p.message) ?? "Reconnecting" })
        return
    }
  }

  #completed(item: Record<string, unknown>, at: number | undefined, lineNo: number, h: Happening[], completedMs?: number): void {
    const t = str(item.type)
    const id = str(item.id)
    switch (t) {
      case "UserMessage": {
        const parts = Array.isArray(item.content) ? item.content.filter(isObj) : []
        const text = parts.filter((c) => c.type === "text").map((c) => str(c.text) ?? "").join("\n")
        const pics: FileMention[] = []
        for (const c of parts) {
          const path = c.type === "local_image" || c.type === "localImage" ? str(c.path) : undefined
          if (path) pics.push({ path, name: baseName(path) })
        }
        this.#person(text, pics, at, "item", h)
        return
      }
      case "AgentMessage": {
        const parts = Array.isArray(item.content) ? item.content.filter(isObj) : []
        const text = parts.map((c) => str(c.text) ?? "").join("")
        this.#reply(text, `item-${id ?? lineNo}`, at, "item", h)
        return
      }
      case "Reasoning":
        h.push({ k: "thinking", at })
        return
      case "Plan": {
        const text = str(item.text)
        if (text) this.#reply(text, `plan-${id ?? lineNo}`, at, "item", h)
        return
      }
      case "ContextCompaction":
        this.#condensed(lineNo, at, h, false)
        return
      case "CommandExecution": {
        if (!id) return
        // It waited for the person until it began to run: its end less its running time.
        const runMs = isObj(item.duration) ? (num(item.duration.secs) ?? 0) * 1000 + (num(item.duration.nanos) ?? 0) / 1e6 : 0
        const end = completedMs ?? at
        this.#waited(id, end !== undefined ? end - runMs : undefined)
        if (!this.#calls.has(id)) {
          this.#calls.set(id, "exec_command")
          h.push({ k: "call", callId: id, tool: "exec_command", input: codexCall("exec_command", { cmd: item.command }, this.#folder), at })
        }
        const status = str(item.status)
        const exitCode = num(item.exit_code)
        const output = str(item.aggregated_output) ?? ""
        const failed = status === "failed" || (exitCode !== undefined && exitCode !== 0)
        const refused = status === "declined"
        this.#resulted.add(id)
        h.push({
          k: "result",
          callId: id,
          at,
          result: {
            outcome: refused ? "refused" : status === "interrupted" ? "stopped" : failed ? "failed" : "ok",
            exitCode,
            output,
            failure: failed ? firstLine(output) || `Exit code ${exitCode ?? "?"}` : refused ? "Refused" : undefined,
            seconds: durationSeconds(item.duration),
          },
        })
        return
      }
      case "FileChange": {
        if (!id) return
        const targets: string[] = []
        const changes = changesFromItem(item.changes, this.#folder, targets)
        if (!this.#calls.has(id)) {
          this.#calls.set(id, "apply_patch")
          h.push({ k: "call", callId: id, tool: "apply_patch", input: { work: "edit", summary: `Edited ${changes.map((c) => c.path).join(", ") || "files"}`, changes, paths: targets.map((p) => wholePath(p, this.#cwd, PATH_CHARS)) }, at })
        }
        const status = str(item.status)
        this.#resulted.add(id)
        h.push({ k: "result", callId: id, at, result: { outcome: status === "failed" ? "failed" : status === "declined" ? "refused" : "ok", changes, failure: status === "failed" ? "The change failed" : undefined } })
        return
      }
    }
  }

  #waited(callId: string, until: number | undefined): void {
    const from = this.#waitFrom.get(callId)
    if (from === undefined) return
    this.#waitFrom.delete(callId)
    if (until !== undefined && until > from) this.#waitedMs += until - from
  }

  #item(p: Record<string, unknown>, at: number | undefined, h: Happening[]): void {
    const t = str(p.type)
    switch (t) {
      case "function_call":
      case "custom_tool_call":
      case "local_shell_call": {
        const callId = str(p.call_id) ?? str(p.id)
        const name = str(p.name) ?? (t === "local_shell_call" ? "local_shell" : undefined)
        if (!callId || !name) return
        const args = t === "custom_tool_call" ? (str(p.input) ?? "") : t === "local_shell_call" ? (isObj(p.action) ? p.action : {}) : parsed(p.arguments)
        const already = this.#calls.has(callId)
        this.#calls.set(callId, name)
        if (!already) h.push({ k: "call", callId, tool: name, input: codexCall(name, args, this.#folder, this.#cwd ?? this.#folder), at })
        if (at !== undefined && (name === "request_user_input" || (isObj(args) && args.sandbox_permissions === "require_escalated"))) this.#waitFrom.set(callId, at)
        return
      }
      case "function_call_output":
      case "custom_tool_call_output": {
        const callId = str(p.call_id)
        if (!callId || this.#resulted.has(callId)) return
        this.#waited(callId, at)
        const tool = this.#calls.get(callId)
        const text = outputText(p.output)
        this.#resulted.add(callId)
        h.push({ k: "result", callId, at, result: readOutput(tool, text) })
        return
      }
      case "web_search_call": {
        const action = isObj(p.action) ? p.action : {}
        const q = str(action.query) ?? str(action.url) ?? str(action.pattern)
        const callId = str(p.id) ?? `ws-${at ?? 0}-${q ?? ""}`
        if (this.#calls.has(callId)) return
        this.#calls.set(callId, "web_search")
        h.push({ k: "call", callId, tool: "web_search", input: { work: str(action.type) === "open_page" ? "fetch" : "search", summary: q ? `Searched the web for ${q}` : "Searched the web" }, at })
        const status = str(p.status)
        if (status !== "in_progress") h.push({ k: "result", callId, at, result: { outcome: status === "failed" ? "failed" : "ok" } })
        return
      }
    }
  }
}
