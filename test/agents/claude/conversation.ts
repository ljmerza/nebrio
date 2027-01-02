/**
 * Writes conversations the way Claude Code leaves them on disk (recorded): for tests
 * that read files, without any program running, and for the fake program itself. Every shape written here is compared with
 * the recorded ones.
 */
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { randomBytes, randomUUID } from "node:crypto"
import { dirname, join } from "node:path"
import { writeWhole } from "../../whole.ts"
import { realClock, type Clock } from "../../clock/fake-clock.ts"

export const CLAUDE_VERSION = "2.1.345"
export const CLAUDE_MODEL = "claude-opus-5-5"

/** Where the conversations of a working folder lie: its path with a `-` for each character that isn't an ASCII letter or digit. */
export const folderName = (cwd: string): string => cwd.replaceAll(/[^A-Za-z0-9]/g, "-")
export const toolUseId = (): string => "toolu_01" + randomBytes(11).toString("hex")
export const helperId = (): string => "a" + randomBytes(8).toString("hex")
export const commandId = (): string => "b" + randomBytes(5).toString("hex").slice(0, 8)

export type Block = { type: string; [field: string]: unknown }
export type PermissionMode = "acceptEdits" | "auto" | "bypassPermissions" | "default" | "dontAsk" | "plan"

export interface ConversationWishes {
  /** The configuration folder: what `CLAUDE_CONFIG_DIR` or `~/.claude` would be. */
  config: string
  cwd: string
  sessionId?: string
  clock?: Clock
  version?: string
  gitBranch?: string
  entrypoint?: "cli" | "sdk-cli" | "sdk-py" | "sdk-ts"
  /** Written by a background job. */
  job?: boolean
  model?: string
}

export interface Usage { input_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number; output_tokens: number }
const USAGE: Usage = { input_tokens: 6, cache_creation_input_tokens: 900, cache_read_input_tokens: 21_000, output_tokens: 40 }

export interface Notice { taskId: string; toolUseId?: string; outputFile?: string; status?: "completed" | "failed" | "killed" | "stopped"; summary?: string; note?: string; event?: string; result?: string; tokens?: number; toolUses?: number; ms?: number; /** A workflow's. */ agents?: { count: number; done: number; error: number } }

/** A finished task's notice, tag by tag. */
export function noticeText(n: Notice): string {
  const tag = (name: string, value: string | undefined) => (value === undefined ? "" : `<${name}>${value}</${name}>\n`)
  const usage = n.tokens === undefined ? "" : `<usage><subagent_tokens>${n.tokens}</subagent_tokens><tool_uses>${n.toolUses ?? 0}</tool_uses><duration_ms>${n.ms ?? 0}</duration_ms>${n.agents ? `<agent_count>${n.agents.count}</agent_count><agents_done>${n.agents.done}</agents_done><agents_error>${n.agents.error}</agents_error>` : ""}</usage>\n`
  return `<task-notification>\n${tag("task-id", n.taskId)}${tag("tool-use-id", n.toolUseId)}${tag("output-file", n.outputFile)}${tag("status", n.status)}${tag("summary", n.summary)}${tag("note", n.note)}${tag("event", n.event)}${tag("result", n.result)}${usage}</task-notification>`
}

export class ClaudeConversation {
  readonly sessionId: string
  readonly wishes: ConversationWishes
  /** The file; it doesn't exist before its first line. */
  readonly file: string
  /** What the next line follows. */
  parent: string | null = null
  cwd: string
  model: string
  /** Said on every answer, where it is known (recorded). */
  effort?: string
  permissionMode: PermissionMode = "default"
  protected readonly clock: Clock
  /** Every line with an id, and what it follows: for a rewind. */
  readonly #follows = new Map<string, string | null>()
  #promptId: string = randomUUID()
  #block = 0

  constructor(w: ConversationWishes) {
    this.wishes = w
    this.sessionId = w.sessionId ?? randomUUID()
    this.cwd = w.cwd
    this.model = w.model ?? CLAUDE_MODEL
    this.clock = w.clock ?? realClock
    this.file = join(w.config, "projects", folderName(w.cwd), `${this.sessionId}.jsonl`)
  }

  /** The folder beside the file, for helpers and large output. */
  get beside(): string {
    return this.file.slice(0, -".jsonl".length)
  }
  now(): string {
    return new Date(this.clock.now()).toISOString()
  }

  // --- the bare writing ----------------------------------------------------------------------------------------------

  /** Bytes as they are: half a line, two, a broken one. */
  raw(text: string): void {
    mkdirSync(dirname(this.file), { recursive: true })
    appendFileSync(this.file, text)
  }
  /** A small line about the session, without an id. */
  note(value: Record<string, unknown>): void {
    this.raw(JSON.stringify(value) + "\n")
  }
  /** A line of the conversation: the given fields and those every line has. Gives its id. */
  line(fields: Record<string, unknown>, o: { follows?: string | null } = {}): string {
    const text = this.lineText(fields, o)
    this.raw(text.text)
    return text.uuid
  }
  /** The same without writing it, for a test that wants it in pieces. */
  lineText(fields: Record<string, unknown>, o: { follows?: string | null } = {}): { uuid: string; text: string } {
    const uuid = randomUUID()
    const follows = o.follows === undefined ? this.parent : o.follows
    const line = {
      parentUuid: follows,
      isSidechain: false,
      ...this.extra(),
      ...fields,
      uuid,
      timestamp: this.now(),
      userType: "external",
      entrypoint: this.wishes.entrypoint ?? "cli",
      cwd: this.cwd,
      sessionId: this.sessionId,
      version: this.wishes.version ?? CLAUDE_VERSION,
      gitBranch: this.wishes.gitBranch ?? "main",
      ...(this.wishes.job ? { sessionKind: "bg" } : {}),
    }
    this.#follows.set(uuid, follows)
    this.parent = uuid
    return { uuid, text: JSON.stringify(line) + "\n" }
  }
  protected extra(): Record<string, unknown> {
    return {}
  }

  // --- the person ----------------------------------------------------------------------------------------------------

  prompt(content: string | Block[], more: Record<string, unknown> = {}): string {
    this.#promptId = randomUUID()
    return this.line({ type: "user", message: { role: "user", content }, promptId: this.#promptId, permissionMode: this.permissionMode, origin: { kind: "human" }, promptSource: "typed", turnOrigin: "human", ...more })
  }
  get promptId(): string {
    return this.#promptId
  }
  /** Words with a pasted text that the box had folded. */
  static pasted(before: string, paste: string): string {
    const id = randomBytes(2).toString("hex")
    return `${before}\n\n<pasted_content id="${id}">\n${paste}\n</pasted_content id="${id}">\n`
  }
  static picture(base64 = "iVBORw0KGgo=", type = "image/png"): Block {
    return { type: "image", source: { type: "base64", media_type: type, data: base64 } }
  }
  /** `/name args` that Claude Code ran itself, and what it printed. */
  command(name: string, args = "", printed?: string): string {
    const id = this.line({ type: "user", message: { role: "user", content: `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>` } })
    if (printed !== undefined) this.line({ type: "user", message: { role: "user", content: `<local-command-stdout>${printed}</local-command-stdout>` } })
    return id
  }
  /** The same, told in `system` lines, as `/rename` does. */
  systemCommand(name: string, args: string, printed: string): string {
    const say = (content: string) => this.line({ type: "system", subtype: "local_command", content, level: "info", isMeta: false })
    say(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`)
    return say(`<local-command-stdout>${printed}</local-command-stdout>`)
  }
  /** A command that becomes a prompt: a skill. */
  skill(name: string, args: string, text: string): string {
    const id = this.line({ type: "user", message: { role: "user", content: `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>` }, origin: { kind: "human" }, promptSource: "typed" })
    this.line({ type: "user", message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${this.cwd}/.claude/skills/${name}\n\n${text}` }] }, isMeta: true, sourceToolUseID: toolUseId() })
    return id
  }
  caveat(): string {
    return this.line({ type: "user", message: { role: "user", content: "<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>" }, isMeta: true })
  }
  /** `!command` and its output. */
  shell(command: string, stdout: string, stderr = "", exitCode = 0): string {
    const coded = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
    this.line({ type: "user", message: { role: "user", content: `<bash-input>${command}</bash-input>` } })
    return this.line({ type: "user", message: { role: "user", content: `<bash-stdout>${coded(stdout)}</bash-stdout><bash-stderr>${coded(stderr)}</bash-stderr><bash-exit-code>${exitCode}</bash-exit-code>` } })
  }
  /** A file named with `@`, told after the prompt. */
  named(path: string, content: string): string {
    const lines = content.split("\n").length - (content.endsWith("\n") ? 1 : 0)
    return this.line({ attachment: { type: "file", filename: path, content: { type: "text", file: { filePath: path, content, numLines: lines, startLine: 1, totalLines: lines } }, displayPath: path.startsWith(this.cwd + "/") ? path.slice(this.cwd.length + 1) : path }, type: "attachment" })
  }

  // --- Claude --------------------------------------------------------------------------------------------------------

  /** One reply: a line for each block, all with one `message.id`; `output_tokens` grows from line to line. */
  reply(blocks: Block[], o: { id?: string; model?: string; end?: "end_turn" | "tool_use" | null; usage?: Partial<Usage>; more?: Record<string, unknown> } = {}): { id: string; lines: string[] } {
    const id = o.id ?? "msg_01" + randomBytes(11).toString("hex")
    const requestId = "req_01" + randomBytes(11).toString("hex")
    const usage = { ...USAGE, ...o.usage }
    const lines = blocks.map((block, i) => {
      const last = i === blocks.length - 1
      const stop = block.type === "tool_use" ? "tool_use" : last ? (o.end === undefined ? "end_turn" : o.end) : null
      const spent = Math.max(1, Math.round((usage.output_tokens * (i + 1)) / blocks.length))
      return this.line({
        type: "assistant",
        message: { id, type: "message", role: "assistant", model: o.model ?? this.model, content: [block], stop_reason: stop, stop_sequence: null, usage: { ...usage, output_tokens: spent } },
        apiBlockIndex: i,
        ...(block.type === "thinking" ? { thinkingDurationMs: 2100 } : {}),
        requestId,
        ...(this.effort ? { effort: this.effort } : {}),
        ...this.madeFor(),
        ...o.more,
      })
    })
    return { id, lines }
  }
  protected madeFor(): Record<string, unknown> {
    return {}
  }
  says(text: string): string {
    return this.reply([{ type: "text", text }]).lines[0]
  }
  static thinking(text: string): Block {
    return { type: "thinking", thinking: text, signature: "c2ln" }
  }
  static call(name: string, input: Record<string, unknown>, id: string = toolUseId()): Block & { id: string; name: string; input: Record<string, unknown> } {
    return { type: "tool_use", id, name, input }
  }
  /** A call's result; it follows the line of its own call. */
  result(callLine: string, id: string, content: string | Block[], toolUseResult: unknown, o: { isError?: boolean; more?: Record<string, unknown> } = {}): string {
    return this.line(
      { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(o.isError === undefined ? {} : { is_error: o.isError }) }] }, promptId: this.#promptId, toolUseResult, sourceToolAssistantUUID: callLine, ...o.more },
      { follows: callLine },
    )
  }
  /** A `Bash` call and its result, whole. */
  bash(command: string, stdout: string, o: { description?: string; exitCode?: number } = {}): { call: string; id: string; result: string } {
    const call = ClaudeConversation.call("Bash", { command, description: o.description ?? "Run a command" })
    const line = this.reply([call]).lines[0]
    const failed = o.exitCode !== undefined && o.exitCode !== 0
    const text = failed ? `Exit code ${o.exitCode}\n${stdout}` : stdout
    return { call: line, id: call.id, result: this.result(line, call.id, text, failed ? `Error: ${text}` : { stdout, stderr: "", interrupted: false, isImage: false, noOutputExpected: false }, { isError: failed }) }
  }
  edit(path: string, before: string, after: string): string {
    const call = ClaudeConversation.call("Edit", { file_path: path, old_string: before, new_string: after, replace_all: false })
    const line = this.reply([call]).lines[0]
    const old = before.split("\n")
    const now = after.split("\n")
    const patch = [{ oldStart: 1, oldLines: old.length, newStart: 1, newLines: now.length, lines: [...old.map((l) => "-" + l), ...now.map((l) => "+" + l)] }]
    return this.result(line, call.id, `The file ${path} has been updated.`, { filePath: path, oldString: before, newString: after, originalFile: before, replaceAll: false, userModified: false, structuredPatch: patch })
  }
  /** Output too large for the conversation: kept in a file beside it, with the note that says where. */
  large(command: string, output: string): string {
    const call = ClaudeConversation.call("Bash", { command, description: "Print a lot" })
    const line = this.reply([call]).lines[0]
    const path = join(this.beside, "tool-results", commandId() + ".txt")
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, output)
    const text = `<persisted-output>\nOutput too large (${(output.length / 1024).toFixed(1)}KB). Full output saved to: ${path}\n\nPreview (first 2KB):\n${output.slice(0, 2048)}\n</persisted-output>`
    return this.result(line, call.id, text, { stdout: output.slice(0, 30_000), stderr: "", interrupted: false, isImage: false, noOutputExpected: false, persistedOutputPath: path, persistedOutputSize: output.length }, { isError: false })
  }

  // --- how a turn ends -----------------------------------------------------------------------------------------------

  turnEnded(ms: number, messageCount = 2): string {
    return this.line({ type: "system", subtype: "turn_duration", durationMs: ms, messageCount, isMeta: false })
  }
  interrupted(messageId?: string): string {
    return this.line({ type: "user", message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] }, ...(messageId ? { rowSource: "harness", interruptedMessageId: messageId } : {}) })
  }
  interruptedForTool(): string {
    return this.line({ type: "user", message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } })
  }
  /** The line of a request that failed for good: no model wrote it. */
  failed(text: string, error: string, status?: number, more: Record<string, unknown> = {}): string {
    return this.line({
      type: "assistant",
      message: { id: randomUUID(), type: "message", role: "assistant", model: "<synthetic>", content: [{ type: "text", text }], stop_reason: "stop_sequence", stop_sequence: "", usage: { input_tokens: 0, output_tokens: 0, ...("apiError" in more ? { cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } : {}) } },
      isApiErrorMessage: true,
      error,
      ...(status === undefined ? {} : { apiErrorStatus: status }),
      ...more,
    })
  }
  /** A limit of the plan; `resetsAt` in ms, told in seconds as Claude Code does. `inWords` is what stands in the text. */
  limited(inWords: string, resetsAt: number, kind = "five_hour"): string {
    return this.failed(`You've hit your session limit · resets ${inWords}`, "rate_limit", 429, {
      apiError: "usage_limit_reached",
      apiErrorParams: { rate_limit_info: { status: "rejected", resetsAt: Math.floor(resetsAt / 1000), rateLimitType: kind, overageStatus: "rejected", overageDisabledReason: "out_of_credits", isUsingOverage: false } },
    })
  }
  informational(content: string, level: "error" | "notice" | "warning" = "notice"): string {
    return this.line({ type: "system", subtype: "informational", content, level, isMeta: false })
  }
  recap(content: string): string {
    return this.line({ type: "system", subtype: "away_summary", content, isMeta: false })
  }

  // --- what waits ----------------------------------------------------------------------------------------------------

  #queue(operation: string, more: Record<string, unknown> = {}): void {
    this.note({ type: "queue-operation", operation, timestamp: this.now(), sessionId: this.sessionId, ...more })
  }
  enqueue(content?: string): void {
    this.#queue("enqueue", content === undefined ? {} : { content })
  }
  dequeue(): void {
    this.#queue("dequeue")
  }
  popAll(contents: string[]): void {
    for (const content of contents) this.#queue("popAll", { content })
  }
  removed(reason: "cleared_on_cancel" | "delivered_to_agent" | "dropped_by_hook"): void {
    this.#queue("remove", { reason })
  }
  /** What waited went into the running turn: the note, then the attachment in the chain. */
  absorbed(content: string, sentAt: string = this.now()): string {
    const source = randomUUID()
    const delivery = randomUUID()
    this.#queue("remove", { reason: "absorbed_mid_turn", commandUuid: source, deliveryId: delivery })
    return this.line({ attachment: { type: "queued_command", prompt: content, source_uuid: source, delivery_id: delivery, commandMode: "prompt", origin: { kind: "human" }, timestamp: sentAt }, type: "attachment", renderedInHumanTurn: true })
  }
  /** A finished task while Claude is at rest: it starts a turn. */
  noticeAtRest(n: Notice): string {
    const text = noticeText(n)
    this.enqueue(text)
    this.dequeue()
    return this.line({ type: "user", message: { role: "user", content: text }, origin: { kind: "task-notification", producer: "session-task", runId: randomUUID() }, promptSource: "system", turnOrigin: "task_notification" })
  }
  /** The same while Claude works. */
  noticeAtWork(n: Notice): string {
    const text = noticeText(n)
    this.enqueue(text)
    this.#queue("remove", { reason: "absorbed_mid_turn" })
    return this.line({ attachment: { type: "queued_command", prompt: text, commandMode: "task-notification", origin: { kind: "task-notification", producer: "session-task", runId: randomUUID() }, timestamp: this.now() }, type: "attachment" })
  }

  // --- background work and helpers -----------------------------------------------------------------------------------

  outputFile(tmp: string, taskId: string): string {
    return join(tmp, `claude-${process.getuid?.() ?? 0}`, folderName(this.wishes.cwd), this.sessionId, "tasks", `${taskId}.output`)
  }
  /** `Bash` in the background; the file the output goes to exists from now on. */
  background(command: string, description: string, tmp: string, call: { id: string; line: string } = this.called("Bash", { command, description, run_in_background: true })): { taskId: string; toolUseId: string; output: string } {
    const taskId = commandId()
    const output = this.outputFile(tmp, taskId)
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, "")
    this.result(call.line, call.id, `Command running in background with ID: ${taskId}. Output is being written to: ${output}. You will be notified when it completes.`, { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: taskId }, { isError: false })
    return { taskId, toolUseId: call.id, output }
  }
  /** A call by itself, with the line it stands in. */
  called(name: string, input: Record<string, unknown>): { id: string; line: string; input: Record<string, unknown> } {
    const call = ClaudeConversation.call(name, input)
    return { id: call.id, line: this.reply([call]).lines[0], input }
  }
  /** The call for a helper, as Claude made it: a hook may change what becomes of it, never this line. */
  helperCall(o: { description: string; prompt: string; type?: string; background?: boolean; model?: string }): { id: string; line: string; input: Record<string, unknown> } {
    return this.called("Agent", { description: o.description, prompt: o.prompt, subagent_type: o.type ?? "general-purpose", ...(o.model ? { model: o.model } : {}), run_in_background: o.background ?? false })
  }
  /** Starts a helper: the call here, `async_launched` at once when it is in the background, and the helper's own two files. */
  helper(o: { description: string; prompt: string; type?: string; background?: boolean; tmp?: string; model?: string; late?: Promise<unknown> }, call: { id: string; line: string } = this.helperCall(o)): ClaudeHelper {
    const helper = new ClaudeHelper(this, { ...o, toolUseId: call.id, callLine: call.line })
    if (o.background) this.result(call.line, call.id, [{ type: "text", text: `Async agent launched successfully.\nagentId: ${helper.agentId}` }], helper.launched(this.outputFile(o.tmp ?? "/tmp", helper.agentId)))
    return helper
  }

  // --- the session as a whole ----------------------------------------------------------------------------------------

  title(customTitle: string): void {
    this.note({ type: "custom-title", customTitle, sessionId: this.sessionId })
  }
  ownTitle(aiTitle: string): void {
    this.note({ type: "ai-title", aiTitle, sessionId: this.sessionId })
  }
  mode(permissionMode: PermissionMode): void {
    this.permissionMode = permissionMode
    this.note({ type: "permission-mode", permissionMode, sessionId: this.sessionId })
  }
  lastPrompt(lastPrompt: string): void {
    this.note({ type: "last-prompt", lastPrompt, leafUuid: this.parent, sessionId: this.sessionId })
  }
  pullRequest(number: number, url: string, repository: string): void {
    this.note({ type: "pr-link", sessionId: this.sessionId, prNumber: number, prUrl: url, prRepository: repository, timestamp: this.now() })
  }
  /** Compacted: a new chain in the same file, and the summary nobody typed. */
  compact(o: { trigger?: "auto" | "manual"; before?: number; after?: number; summary?: string } = {}): string {
    const before = o.before ?? 168_000
    const after = o.after ?? 21_000
    const old = this.parent
    this.line({ type: "system", logicalParentUuid: old, subtype: "compact_boundary", content: "Conversation compacted", level: "info", isMeta: false, compactMetadata: { trigger: o.trigger ?? "auto", preTokens: before, postTokens: after, cumulativeDroppedTokens: before - after, durationMs: 41_000 } }, { follows: null })
    return this.line({ type: "user", message: { role: "user", content: `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.${o.summary ? "\n\n" + o.summary : ""}` }, isCompactSummary: true, isVisibleInTranscriptOnly: true })
  }
  /** `/clear`: this file stays as it is; a new conversation begins with the command's lines. */
  clear(): ClaudeConversation {
    const next = new ClaudeConversation({ ...this.wishes, sessionId: randomUUID() })
    next.permissionMode = this.permissionMode
    next.model = this.model
    next.caveat()
    next.command("clear", "", "")
    return next
  }
  /** Back to before a message: nothing is written; the next line follows what that message followed. */
  backBefore(promptLine: string): void {
    const before = this.#follows.get(promptLine)
    if (before === undefined) throw new Error("no such line here")
    // Before the very first message the next one is linked to the old last line all the same.
    if (before !== null) this.parent = before
  }
  /** A copy under another id: every line again, each saying where it is from. */
  fork(sessionId: string = randomUUID()): ClaudeConversation {
    const copy = new ClaudeConversation({ ...this.wishes, sessionId })
    for (const text of readFileSync(this.file, "utf8").split("\n").filter(Boolean)) {
      const l = JSON.parse(text)
      if (!l.uuid) continue
      copy.note({ ...l, sessionId, forkedFrom: { sessionId: this.sessionId, messageUuid: l.uuid } })
      copy.#follows.set(l.uuid, l.parentUuid)
      copy.parent = l.uuid
    }
    return copy
  }
  /** Picks up a file that is there: its last line is what the next follows. */
  static resume(w: ConversationWishes & { sessionId: string }): ClaudeConversation {
    const c = new ClaudeConversation(w)
    for (const text of readFileSync(c.file, "utf8").split("\n").filter(Boolean)) {
      const l = JSON.parse(text)
      if (!l.uuid) {
        if (l.type === "permission-mode") c.permissionMode = l.permissionMode
        continue
      }
      c.#follows.set(l.uuid, l.parentUuid)
      c.parent = l.uuid
    }
    return c
  }

  /** `turns` plain turns, quickly, a few megabytes at a time: for files of any size. `padding` characters are added to every reply. */
  many(turns: number, padding = 0): void {
    const parts: string[] = []
    let size = 0
    const pad = "x".repeat(padding)
    for (let i = 0; i < turns; i++) {
      parts.push(this.lineText({ type: "user", message: { role: "user", content: `Question ${++this.#block}` }, promptId: randomUUID(), permissionMode: this.permissionMode, origin: { kind: "human" }, promptSource: "typed", turnOrigin: "human" }).text)
      parts.push(this.lineText({ type: "assistant", message: { id: `msg_many${this.#block}`, type: "message", role: "assistant", model: this.model, content: [{ type: "text", text: `Answer ${this.#block}${pad}` }], stop_reason: "end_turn", stop_sequence: null, usage: USAGE }, apiBlockIndex: 0, requestId: `req_many${this.#block}` }).text)
      parts.push(this.lineText({ type: "system", subtype: "turn_duration", durationMs: 1000, messageCount: 2, isMeta: false }).text)
      size += padding + 1500
      if (size > 4 << 20) {
        this.raw(parts.splice(0).join(""))
        size = 0
      }
    }
    this.raw(parts.join(""))
  }
}

/** A helper's own conversation, beside the main file, and the small file that says what it is. */
export class ClaudeHelper extends ClaudeConversation {
  readonly agentId: string
  readonly main: ClaudeConversation
  readonly toolUseId: string
  readonly description: string
  readonly type: string
  readonly task: string
  /** How many calls it has made. */
  calls = 0
  readonly #callLine: string
  /** What isn't in its file yet, while that lags behind. */
  #notYet: string[] | undefined
  override readonly file: string

  /** `run`: the workflow's run it belongs to; its files then lie in that run's folder. `late`: until then its conversation isn't in its file, as was seen on the real one. */
  constructor(main: ClaudeConversation, o: { description: string; prompt: string; type?: string; toolUseId: string; callLine: string; model?: string; run?: string; late?: Promise<unknown> }) {
    super({ ...main.wishes, sessionId: main.sessionId, model: o.model ?? "claude-sonnet-5" })
    this.main = main
    this.agentId = helperId()
    this.toolUseId = o.toolUseId
    this.description = o.description
    this.type = o.type ?? "general-purpose"
    this.task = o.prompt
    this.#callLine = o.callLine
    // A helper's helper lies in the same folder, not below its parent's.
    this.file = main instanceof ClaudeHelper ? join(dirname(main.file), `agent-${this.agentId}.jsonl`) : join(main.beside, "subagents", ...(o.run ? ["workflows", o.run] : []), `agent-${this.agentId}.jsonl`)
    mkdirSync(dirname(this.file), { recursive: true })
    this.meta(false)
    if (o.late) {
      this.#notYet = []
      void o.late.then(() => {
        const all = this.#notYet!
        this.#notYet = undefined
        for (const text of all) this.raw(text)
      }, () => {})
    }
    this.line({ type: "user", message: { role: "user", content: o.prompt }, promptId: randomUUID(), rowSource: "recorded" })
  }
  override raw(text: string): void {
    if (this.#notYet) this.#notYet.push(text)
    else super.raw(text)
  }
  get depth(): number {
    return this.main instanceof ClaudeHelper ? this.main.depth + 1 : 1
  }
  meta(finished: boolean): void {
    writeFileSync(this.file.replace(/\.jsonl$/, ".meta.json"), JSON.stringify({ agentType: this.type, isBuiltIn: true, description: this.description, toolUseId: this.toolUseId, spawnDepth: this.depth, ...(this.main instanceof ClaudeHelper ? { parentAgentId: this.main.agentId } : {}), requestShape: "standard", requestNonInteractive: false, model: this.model, finished }))
  }
  protected override extra(): Record<string, unknown> {
    return { isSidechain: true, agentId: this.agentId }
  }
  protected override madeFor(): Record<string, unknown> {
    return { attributionAgent: this.type }
  }
  /** What the call gives at once for one in the background. */
  launched(outputFile: string): Record<string, unknown> {
    return { isAsync: true, status: "async_launched", agentId: this.agentId, description: this.description, prompt: this.task, outputFile, resolvedModel: this.model }
  }
  /** A task of its own ended: that is told here, and wakes it (section 9.4). */
  woken(n: Notice): string {
    return this.line({ type: "user", message: { role: "user", content: `[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event.\n\n${noticeText(n)}` }, isMeta: true, origin: { kind: "task-notification", producer: "session-task", runId: randomUUID() } })
  }
  /** What the call gives in the end for one that wasn't in the background. */
  outcome(text: string, totals: { tokens?: number; toolUses?: number; ms?: number } = {}): Record<string, any> {
    return { status: "completed", agentId: this.agentId, agentType: this.type, content: [{ type: "text", text }], resolvedModel: this.model, totalDurationMs: totals.ms ?? 21_400, totalTokens: totals.tokens ?? 14_210, totalToolUseCount: totals.toolUses ?? 1, usage: { ...USAGE } }
  }
  /** The call's result in the conversation it was called from. */
  handOver(outcome: Record<string, any>): void {
    this.main.result(this.#callLine, this.toolUseId, outcome.content, outcome)
  }
  /** It is over: its last words here, and for a helper that wasn't in the background the call's result in the main file. */
  finish(text: string, o: { background?: boolean; tokens?: number; toolUses?: number; ms?: number } = {}): void {
    this.says(text)
    this.meta(true)
    if (o.background) this.main.noticeAtRest({ taskId: this.agentId, toolUseId: this.toolUseId, status: "completed", summary: `Agent "${this.description}" finished`, result: text, tokens: o.tokens ?? 14_210, toolUses: o.toolUses ?? 1, ms: o.ms ?? 21_400 })
    else this.handOver(this.outcome(text, o))
  }
}

// --- what a running process leaves ------------------------------------------------------------------------------------

export interface ProcessWishes { config: string; pid: number; sessionId: string; cwd: string; clock?: Clock; version?: string; name?: string; job?: string; entrypoint?: string; procStart?: string }

/** `<config>/sessions/<pid>.json`: there while the process lives, and after it was killed. */
export class ClaudeProcessFile {
  readonly file: string
  readonly value: Record<string, unknown>
  readonly #clock: Clock
  constructor(w: ProcessWishes) {
    this.#clock = w.clock ?? realClock
    this.file = join(w.config, "sessions", `${w.pid}.json`)
    const now = this.#clock.now()
    this.value = {
      pid: w.pid, sessionId: w.sessionId, cwd: w.cwd, startedAt: now, procStart: w.procStart ?? "16150725", version: w.version ?? CLAUDE_VERSION, peerProtocol: 1, peerFeatures: ["notify_idle"],
      kind: w.job ? "bg" : "interactive", entrypoint: w.entrypoint ?? "cli", pidDomain: "linux:00000000000000000000000000000000:pid:[4026531836]",
      name: w.name ?? `${w.cwd.split("/").at(-1)}-48`, nameSource: w.name ? "user" : "derived", nameSince: now + 1, ...(w.job ? { jobId: w.job } : {}), status: "idle", updatedAt: now,
    }
    mkdirSync(dirname(this.file), { recursive: true })
    this.set({})
  }
  set(change: Record<string, unknown>): void {
    Object.assign(this.value, change, { updatedAt: this.#clock.now() })
    writeFileSync(this.file, JSON.stringify(this.value))
  }
  status(status: "busy" | "idle" | "shell" | "waiting"): void {
    this.set({ status })
  }
  /** Caught half written. */
  half(): void {
    writeFileSync(this.file, JSON.stringify(this.value).slice(0, 60))
  }
  remove(): void {
    rmSync(this.file, { force: true })
  }
}

/** `<config>/jobs/<id>/state.json`. */
export function writeJob(config: string, jobId: string, state: Record<string, unknown>): string {
  const file = join(config, "jobs", jobId, "state.json")
  mkdirSync(dirname(file), { recursive: true })
  writeWhole(file, JSON.stringify(state))
  return file
}
/** `<config>/settings.json` and `<config>/plans/`: what a server reads and changes there. */
export function writeSettings(config: string, settings: unknown): string {
  mkdirSync(config, { recursive: true })
  const file = join(config, "settings.json")
  writeFileSync(file, typeof settings === "string" ? settings : JSON.stringify(settings, null, 2) + "\n")
  return file
}
export function writePlan(config: string, name: string, text: string): string {
  const file = join(config, "plans", name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
