/**
 * One running session of the fake Claude Code: takes prompts, goes through the play's steps, writes the conversation, calls
 * the hooks and keeps the process's file. What a person would see and press is behind `Face`: a terminal, a background job's
 * windows, or nothing (`-p`).
 */
import { randomBytes } from "node:crypto"
import { appendFileSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { ClaudeConversation, ClaudeHelper, ClaudeProcessFile, commandId, toolUseId, type Notice, type PermissionMode } from "./conversation.ts"
import { startCommand, stopCommands } from "../command.ts"
import type { Gates } from "../gates.ts"
import type { Ask, GoBetween, ListAtStop, Play, Step, Turn } from "../play.ts"
import { olderThan, type Hooks, type HookAnswer } from "./hooks.ts"
import { HELPER_MODELS, OWN_TYPES, Running, taskId, typesListed, type HelperType } from "./running.ts"
import type { Question } from "./screens.ts"

/** What was picked in a dialog; `undefined`: Esc. */
export interface Face {
  say(...rows: string[]): void
  sent(words: string): void
  reply(words: string): void
  working(verb: string | undefined, more?: string): void
  permission(o: { tool: string; input: Record<string, unknown>; ask: Ask; from?: string }, stop: AbortSignal): Promise<{ yes: boolean; suggestion?: Record<string, unknown> }>
  questions(q: Question[], stop: AbortSignal): Promise<Record<string, string> | undefined>
  plan(plan: string, stop: AbortSignal): Promise<{ yes: boolean }>
  /** Words go back into the box. */
  putBack(words: string): void
  changed(): void
}

export interface SessionWishes { conversation: ClaudeConversation; play: Play; hooks: Hooks; gates: Gates; face: Face; config: string; tmp: string; /** The fake's own folder. */ folder: string; /** Helpers' types besides its own. */ types?: HelperType[]; version: string; name?: string; job?: string; attended: boolean; effort?: string; onLine?: (l: any) => void }

const REFUSED = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed."
const WAITS = "This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim."
/** A helper's command that runs longer goes on in the background. */
const HELPER_COMMAND_MS = 180_000
/** So often in a row a hook can send a helper back that makes no call in between. */
const SENT_BACK_AT_MOST = 8
/** From this version on a helper in auto mode hands its report over by a tool. */
const HANDS_BACK_FROM = "2.1.334"
/** From this version on a `Monitor` has a name of its own in the list at a stop. */
const MONITOR_FROM = "2.1.329"
/** In a window every helper works in the background from here on, whatever its call says. Seen on 2.1.357 and 2.1.358; when it began isn't recorded. */
const ALL_BEHIND_FROM = "2.1.357"
const VERBS = ["Brewing", "Ruminating", "Kneading"]
const EDITS = ["Edit", "Write", "NotebookEdit"]

interface Ran { text: string; result: unknown; fails: boolean }
class Stopped extends Error {}
/** Settles never but by a stop. */
const stopped = (signal: AbortSignal) => new Promise<never>((_d, fail) => (signal.aborted ? fail(new Stopped()) : signal.addEventListener("abort", () => fail(new Stopped()), { once: true })))

interface Called { id: string; line: string; input: Record<string, unknown> }
/** A call that may run: with what, what its result says of the yes, and how it is refused after all. */
interface Allowed { input: Record<string, unknown>; more: Record<string, unknown>; open: AbortController; refuse(text: string): void }
/** What a helper does: at first, and each time a hook sends it back. Both give its last words. */
interface Work { begin(): Promise<string>; again(reason: string, last: string): Promise<string>; after?: () => Promise<string>; list?: ListAtStop }

export class ClaudeSession {
  conversation: ClaudeConversation
  readonly process: ClaudeProcessFile
  readonly w: SessionWishes
  working = false
  /** What waits; a command waits for the end of the turn. */
  readonly queue: { words: string; command: boolean; at: string }[] = []
  readonly #running = new Running()
  readonly #helpers = new Map<string, { helper: ClaudeHelper; over: Promise<unknown> }>()
  readonly #atWork = new Set<ClaudeHelper>()
  #typesTold = false
  #closed = false
  #turns = 0
  #stop = new AbortController()
  #lastWords = ""
  #lastPrompt = ""
  #said = false
  #goesOn: AbortController | undefined
  /** Runs a queued command at the end of a turn. */
  onCommand: (words: string) => Promise<void> = async () => {}
  onIdle: () => void = () => {}

  constructor(w: SessionWishes) {
    this.w = w
    this.conversation = w.conversation
    this.process = new ClaudeProcessFile({ config: w.config, pid: process.pid, sessionId: this.conversation.sessionId, cwd: this.conversation.cwd, version: w.version, entrypoint: this.conversation.wishes.entrypoint ?? "cli", procStart: procStart(), ...(w.name ? { name: w.name } : {}), ...(w.job ? { job: w.job } : {}) })
  }

  // --- hooks ---------------------------------------------------------------------------------------------------------

  #body(event: string, more: Record<string, unknown>): Record<string, unknown> {
    const c = this.conversation
    const quiet = ["Notification", "SessionEnd", "SessionStart"].includes(event)
    return { session_id: c.sessionId, transcript_path: c.file, cwd: c.cwd, ...(quiet ? {} : { prompt_id: c.promptId, permission_mode: c.permissionMode, effort: { level: this.w.effort ?? "medium" } }), hook_event_name: event, ...more }
  }
  async #hook(event: string, on: string, more: Record<string, unknown>, stop?: AbortSignal): Promise<HookAnswer[]> {
    return this.w.hooks.call(event, on, this.#body(event, more), stop)
  }
  /** What a hook's answer leaves in the file, whichever way it went. */
  #trace(answers: HookAnswer[], tool: string, id: string, c: ClaudeConversation = this.conversation): void {
    for (const a of answers) {
      const hookName = tool ? `${a.event}:${tool}` : a.event
      if (a.error !== undefined) c.line({ attachment: { type: "hook_non_blocking_error", hookName, toolUseID: id, hookEvent: a.event, stderr: a.error, stdout: "", exitCode: a.exitCode }, type: "attachment" })
      else c.line({ attachment: { type: "hook_success", hookName, toolUseID: id, hookEvent: a.event, content: "", stdout: JSON.stringify(a.said ?? {}), stderr: "", exitCode: a.exitCode, command: a.entry.url ?? a.entry.command }, type: "attachment" })
      const context = a.said?.hookSpecificOutput?.additionalContext
      if (typeof context === "string") c.line({ attachment: { type: "hook_additional_context", content: [context], hookName, toolUseID: id, hookEvent: a.event }, type: "attachment" })
    }
  }
  /** The hook at a stop, with the list as the play wants it. One that comes late is made up now and sent later; nobody waits for its answer. */
  async #atStop(event: "Stop" | "SubagentStop", on: string, more: Record<string, unknown>, list: ListAtStop | undefined, signal: AbortSignal): Promise<HookAnswer[]> {
    const body = this.#body(event, { ...more, ...this.#running.list(list) })
    if (!list?.late) return this.w.hooks.call(event, on, body, signal)
    void this.w.gates.pass(list.late).then(() => this.w.hooks.call(event, on, body))
    return []
  }
  started(source: "clear" | "compact" | "resume" | "startup"): Promise<unknown> {
    return this.#hook("SessionStart", source, { source })
  }
  over(reason: "clear" | "logout" | "prompt_input_exit" | "resume" | "other"): Promise<unknown> {
    return this.#hook("SessionEnd", reason, { reason })
  }
  notify(type: string, message: string): Promise<unknown> {
    return this.#hook("Notification", type, { notification_type: type, message })
  }

  // --- a prompt ------------------------------------------------------------------------------------------------------

  /** Words were sent. While a turn runs they wait. */
  async submit(words: string, more: Record<string, unknown> = {}): Promise<void> {
    const command = words.startsWith("/") && /^\/[\w.:-]+(\s|$)/.test(words)
    if (this.working) {
      this.queue.push({ words, command, at: this.conversation.now() })
      this.conversation.enqueue(words)
      this.w.face.changed()
      if (!command) void this.#hook("UserPromptSubmit", "", { prompt: words })
      return
    }
    if (command && !more.skill) return this.onCommand(words)
    this.working = true
    this.process.status("busy")
    this.w.face.sent(words)
    const asked = await this.#hook("UserPromptSubmit", "", { prompt: words })
    if (asked.some((a) => a.said?.decision === "block")) {
      this.w.face.say(`  ⎿  ${asked.find((a) => a.said?.decision === "block")!.said.reason ?? ""}`)
      return this.#rest()
    }
    delete more.skill
    if (!more.already) this.conversation.prompt(words, more)
    this.#lastPrompt = words
    this.#trace(asked, "", "hook-prompt")
    await this.#turn(this.#next(words))
  }
  /** A turn whose first line stands in the file already: a finished task's notice, a skill. */
  async wake(words: string): Promise<void> {
    if (this.working) return
    this.working = true
    this.process.status("busy")
    this.#lastPrompt = ""
    await this.#turn(this.#next(words))
  }

  #next(words: string): Turn {
    const turns = this.w.play.turns ?? []
    const told = turns.find((t) => t.when !== undefined && words.includes(t.when))
    if (told) return told
    const plain = turns.filter((t) => t.when === undefined)
    return plain[this.#turns++] ?? { steps: [{ say: "Done." }] }
  }

  async #turn(turn: Turn): Promise<void> {
    const began = Date.now()
    this.#stop = new AbortController()
    const { signal } = this.#stop
    this.#said = false
    this.#lastWords = ""
    this.w.face.working(turn.verb ?? VERBS[this.#turns % VERBS.length])
    this.#tellTypes()
    let end: "end" | "failed" = "end"
    try {
      for (const step of turn.steps) {
        if (signal.aborted) throw new Stopped()
        if ((await this.#step(step, this.conversation, signal)) === "failed") {
          end = "failed"
          break
        }
        this.#deliver()
      }
      if (end === "end") {
        const answers = await this.#atStop("Stop", "", { stop_hook_active: false, last_assistant_message: this.#lastWords }, turn.list, signal)
        if (signal.aborted) throw new Stopped()
        if (answers.length) this.conversation.line({ type: "system", subtype: "stop_hook_summary", hookCount: answers.length, hookInfos: answers.map((a) => ({ command: a.entry.url ?? a.entry.command })), hookErrors: answers.filter((a) => a.error).map((a) => a.error), hookAdditionalContext: answers.flatMap((a) => a.said?.hookSpecificOutput?.additionalContext ?? []), preventedContinuation: false, stopReason: "", hasOutput: false, level: "suggestion", toolUseID: "hook-stop" })
        this.conversation.turnEnded(Date.now() - began)
        this.w.face.working(undefined)
        this.w.face.say("", `✻ Cooked for ${Math.max(1, Math.round((Date.now() - began) / 1000))}s · done ${new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`)
      }
    } catch (e) {
      if (!(e instanceof Stopped) && !signal.aborted) throw e
      this.w.face.working(undefined)
      if (this.#said) {
        if (signal.reason !== "refused") this.conversation.interrupted()
        this.w.face.say("  ⎿  Interrupted")
      } else if (this.#lastPrompt) this.w.face.putBack(this.#lastPrompt)
      if (!olderThan(this.w.version, "2.1.335")) void this.#hook("Interrupt", "", { source: "user", reason: signal.reason === "refused" ? "permission_denied" : "stop", ...(this.w.attended ? { via: "terminal" } : { via: "client" }) })
    }
    await this.#rest()
  }

  async #rest(): Promise<void> {
    this.w.face.working(undefined)
    this.working = false
    const next = this.queue.shift()
    if (!next) {
      this.#atRest()
      return this.onIdle()
    }
    this.conversation.dequeue()
    await this.submit(next.words)
  }

  #atRest(): void {
    const kinds = this.#running.all.filter((t) => !t.waits).map((t) => t.kind)
    this.process.status(kinds.some((k) => k === "local_bash" || k === "tool_call") ? "shell" : kinds.length ? "busy" : "idle")
    this.w.face.changed()
  }
  /** The list of the helpers' types, once in a conversation, when the play or the command line has any. */
  #tellTypes(): void {
    if (this.#typesTold || !this.w.types?.length) return
    this.#typesTold = true
    const tell = () => void this.conversation.line({ attachment: typesListed(this.w.types!), type: "attachment" })
    if (this.w.play.typesLate) void this.w.gates.pass(this.w.play.typesLate).then(tell)
    else tell()
  }

  /** The person stops it; true when there was something to stop. */
  interrupt(why: "refused" | "stop" = "stop"): boolean {
    if (!this.working) return false
    this.#stop.abort(why)
    return true
  }
  /** Calls off going on by itself after a limit; false when that isn't set. */
  callOff(): boolean {
    if (!this.#goesOn) return false
    this.#goesOn.abort()
    this.#goesOn = undefined
    const said = "Automatic continue cancelled · /rate-limit-options to re-arm"
    this.conversation.informational(said)
    this.w.face.say(`  ⎿  ${said}`)
    return true
  }
  /** The whole queue comes back, one entry a line. */
  queueBack(): string | undefined {
    if (!this.queue.length) return undefined
    const words = this.queue.splice(0).map((q) => q.words)
    this.conversation.popAll(words)
    return words.join("\n")
  }
  /** Messages (not commands) that wait go into the running turn when a step is over. */
  #deliver(): void {
    for (const q of [...this.queue]) {
      if (q.command) continue
      this.queue.splice(this.queue.indexOf(q), 1)
      this.conversation.absorbed(q.words, q.at)
      this.w.face.sent(q.words)
    }
  }

  // --- steps ---------------------------------------------------------------------------------------------------------

  async #at(gate: string | undefined, signal: AbortSignal): Promise<void> {
    if (!gate) return
    await this.w.gates.pass(gate, signal).catch(() => {
      throw new Stopped()
    })
  }

  async #step(step: Step, c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<void | "failed"> {
    const face = this.w.face
    if ("think" in step || "say" in step) {
      await this.#at(step.until, signal)
      if ("think" in step) c.reply([ClaudeConversation.thinking(step.think)], { end: null })
      else {
        c.says(step.say)
        if (!helper) {
          face.reply(step.say)
          this.#lastWords = step.say
        }
      }
      this.#said = true
    } else if ("streams" in step) {
      const [first = "", ...rest] = step.streams
      if (!helper) face.reply(first)
      // Interrupted here it has said something, and still none of it is in the conversation.
      this.#said = true
      await this.#at(step.until, signal)
      c.reply(step.streams.map((text) => ({ type: "text", text })))
      if (!helper) {
        for (const text of rest) face.reply(text)
        this.#lastWords = step.streams.at(-1)!
      }
    } else if ("tool" in step) {
      await this.#tool(step.tool, step.input, { ask: step.ask, until: step.until, run: () => ({ text: step.output, result: step.result ?? (step.tool === "Bash" ? { stdout: step.output, stderr: "", interrupted: false, isImage: false, noOutputExpected: false } : step.output), fails: step.fails ?? false }) }, c, signal, helper)
    } else if ("edit" in step) {
      const { path, before, after } = step.edit
      const full = path.startsWith("/") ? path : join(c.cwd, path)
      await this.#tool("Edit", { file_path: full, old_string: before, new_string: after, replace_all: false }, {
        ask: step.ask ?? {},
        run: () => {
          const now = existsSync(full) ? readFileSync(full, "utf8") : ""
          writeFileSync(full, now.replace(before, after))
          return { text: `The file ${full} has been updated.`, result: { filePath: full, oldString: before, newString: after, originalFile: now, replaceAll: false, userModified: false, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-" + before, "+" + after] }] }, fails: false }
        },
      }, c, signal, helper)
    } else if ("runs" in step) await this.#runs(step.runs, step.description ?? "Run a command", c, signal, helper)
    else if ("questions" in step) await this.#questions(step.questions, c, signal)
    else if ("plan" in step) await this.#plan(step.plan, c, signal)
    else if ("background" in step) await this.#inBackground(step.background, c, signal, helper)
    else if ("watch" in step) await this.#watch(step.watch, c, signal, helper)
    else if ("moved" in step) await this.#moved(step.moved, c, signal, helper)
    else if ("workflow" in step) await this.#workflow(step.workflow, c, signal, helper)
    else if ("stops" in step) await this.#stops(step.stops, step.byPerson ?? false, c, signal, helper)
    else if ("helper" in step) await this.#helper(step.helper, c, signal, helper)
    else if ("atOnce" in step) await Promise.all(step.atOnce.map(async (steps) => {
      for (const one of steps) await this.#step(one, c, signal, helper)
    }))
    else if ("more" in step) await this.#more(step.more, c, signal, helper)
    else if ("fails" in step) {
      await this.#fail(step.fails.text, step.fails.error, String(step.fails.status ?? ""), () => c.failed(step.fails.text, step.fails.error, step.fails.status))
      return "failed"
    } else if ("limit" in step) {
      const { inWords, resetsAt, again } = step.limit
      const text = `You've hit your session limit · resets ${inWords}`
      await this.#fail(text, "rate_limit", "429", () => c.limited(inWords, resetsAt))
      if (again) {
        const waits = `Usage limit reached · continuing automatically at ${inWords} · esc to cancel`
        c.informational(waits)
        face.say(`  ⎿  ${waits}`)
        const wait = (this.#goesOn = new AbortController())
        void this.w.gates.pass(again, wait.signal).then(() => {
          this.#goesOn = undefined
          c.informational("Usage limit reset · continuing automatically")
          return this.submit("Your claude.ai usage limit has reset. Continue the task you were working on when the limit was reached; do not repeat work that is already complete.", { origin: { kind: "auto-continue" }, promptSource: "system" })
        }, () => {})
      }
      return "failed"
    } else if ("compact" in step) await this.compact(step.compact, "auto")
    else if ("crash" in step) process.kill(process.pid, "SIGKILL")
    else if ("until" in step) {
      await this.#at(step.until, signal)
    }
  }
  async #fail(text: string, error: string, details: string, write: () => void): Promise<void> {
    // The hook comes before the line is in the file.
    await this.#hook("StopFailure", error, { error, error_details: details, last_assistant_message: text })
    write()
    this.w.face.working(undefined)
    this.w.face.say(`  ⎿  ${text}`)
  }

  async #tool(name: string, input: Record<string, unknown>, o: { ask?: Ask; until?: string; run: (input: Record<string, any>) => Ran | Promise<Ran> }, c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<string> {
    const call = c.called(name, input)
    if (!helper) this.w.face.working(undefined, "keep")
    let refused = ""
    const go = await this.#allowed(name, call, o.ask, c, signal, helper, (text) => (refused = text))
    if (!go) return refused
    if (!helper) this.w.face.say("", name === "Bash" ? `● Running ${go.input.command}` : `● ${name}(${go.input.file_path ?? ""})`, ...(name === "Bash" ? [`  ⎿  $ ${go.input.command}`] : []))
    let ran: Ran
    try {
      await this.#at(o.until, signal)
      ran = await o.run(go.input)
    } catch (e) {
      if (e instanceof Stopped) go.refuse(REFUSED)
      throw e
    } finally {
      go.open.abort() // a hook that was still being waited for is let go when the tool has finished
    }
    const { text, result, fails } = ran
    if (fails) c.result(call.line, call.id, text, `Error: ${text}`, { isError: true, more: go.more })
    else c.result(call.line, call.id, text, result, { ...(name === "Bash" ? { isError: false } : {}), more: go.more })
    await this.#after(name, call, go.input, fails ? { error: text } : { tool_response: result }, c, helper)
    return text
  }
  #who(helper?: ClaudeHelper): Record<string, unknown> {
    return helper ? { agent_id: helper.agentId, agent_type: helper.type } : {}
  }
  async #after(name: string, call: Called, input: Record<string, unknown>, how: { error: string } | { tool_response: unknown }, c: ClaudeConversation, helper?: ClaudeHelper): Promise<void> {
    this.#trace(await this.#hook("error" in how ? "PostToolUseFailure" : "PostToolUse", name, { tool_name: name, tool_input: input, tool_use_id: call.id, ...this.#who(helper), ...how }), name, call.id, c)
  }

  /** All that stands between a call and its running: the hook before it, the dialog and the hook beside that. Nothing comes back when it was refused; its result is written then. */
  async #allowed(name: string, call: Called, ask: Ask | undefined, c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper, refused: (text: string) => void = () => {}): Promise<Allowed | undefined> {
    const { line } = call
    let { input } = call
    this.#said = true
    if (helper) helper.calls++
    const who = this.#who(helper)
    const fields = { tool_name: name, tool_input: input, tool_use_id: call.id, ...who }
    const refuse = (text: string, more: Record<string, unknown> = {}) => {
      refused(text)
      c.result(line, call.id, text, `Error: ${text}`, { isError: true, more })
    }

    const pre = await this.#hook("PreToolUse", name, fields, signal)
    if (signal.aborted) throw new Stopped()
    this.#trace(pre, name, call.id, c)
    // How several answers go together isn't recorded: a no comes first here, then a question, then a yes.
    const said = pre.map((a) => a.said?.hookSpecificOutput).filter((h) => h)
    const decided = ["deny", "ask", "allow"].map((d) => said.find((h) => h.permissionDecision === d)).find((h) => h)
    if (decided?.permissionDecision === "deny") return void refuse(decided.permissionDecisionReason ?? "Refused by a hook")
    // The new input takes the place of the old as a whole; what it leaves out is gone. The conversation keeps the asked one.
    input = decided?.updatedInput ?? said.find((h) => h.updatedInput)?.updatedInput ?? input

    let more: Record<string, unknown> = {}
    const open = new AbortController()
    const mode = c.permissionMode
    const byHook = decided?.permissionDecision === "ask"
    const reason: string | undefined = byHook ? `Hook PreToolUse:${name} requires confirmation for this tool:\n${decided.permissionDecisionReason ?? ""}` : undefined
    const asks = byHook || (ask && decided?.permissionDecision !== "allow" && (ask.always || !(mode === "bypassPermissions" || mode === "auto" || (mode === "acceptEdits" && EDITS.includes(name)))))
    if (ask?.checker !== undefined && mode === "auto" && decided?.permissionDecision !== "allow") {
      refuse(`Permission for this action was denied by the Claude Code auto mode classifier. Reason: ${ask.checker}. If you have other tasks that don't depend on this action, continue working on those.`)
      this.#trace(await this.#hook("PermissionDenied", name, { ...fields, reason: ask.checker }), name, call.id, c)
      return
    }
    if (asks) {
      if (mode === "dontAsk" && !byHook) return void refuse(`Permission to use ${name} has been denied because Claude Code is running in don't ask mode.`, { toolDenialKind: "permission-rule", permissionDecision: { decision: "reject", source: "config", reasonType: "mode", reasonCode: "mode:dontAsk" } })
      const settled = await this.#permission(name, input, { ...ask, ...(reason && name !== "Workflow" ? { reason } : {}) }, who, signal, open) // a workflow's dialog doesn't show the reason
      if (settled.how === "hook no") return void refuse(settled.message)
      // With nobody there to ask, the hook's reason is the answer and the turn goes on.
      if (settled.how === "no" && byHook && !this.w.attended && !this.w.job) return void refuse(decided.permissionDecisionReason ?? "")
      if (settled.how === "no") {
        c.result(line, call.id, REFUSED, `Error: ${REFUSED}`, { isError: true })
        c.interruptedForTool()
        this.#stop.abort("refused")
        throw new Stopped()
      }
      if (settled.how === "hook yes") {
        if (settled.input) input = settled.input
        more = { permissionDecision: { decision: "accept", source: "hook", reasonType: "hook", reasonCode: "unknown" }, ...(settled.input ? { executedInput: { sources: ["settings-hook"] } } : {}) }
        c.line({ attachment: { type: "hook_permission_decision", decision: "allow", toolUseID: call.id, hookEvent: "PermissionRequest" }, type: "attachment" })
      }
    }
    // For every call to a tool server, the moment it really began.
    if (name.startsWith("mcp__")) c.note({ type: "call-started", toolUseId: call.id, name, timestamp: c.now() })
    return { input, more, open, refuse }
  }

  /** The dialog and the hook at once; the first to answer counts. */
  async #permission(name: string, input: Record<string, unknown>, ask: Ask, who: Record<string, unknown>, signal: AbortSignal, open: AbortController): Promise<{ how: "no" | "yes" } | { how: "hook yes"; input?: Record<string, unknown> } | { how: "hook no"; message: string }> {
    this.process.status("waiting")
    const dialog = new AbortController()
    const stopped = () => (open.abort(), dialog.abort())
    signal.addEventListener("abort", stopped)
    const suggestions = ask.offers?.map((x) => x.suggestion)
    const hook = this.#hook("PermissionRequest", name, { tool_name: name, tool_input: input, ...(suggestions ? { permission_suggestions: suggestions } : {}), ...who }, open.signal).then((answers) => answers.map((a) => a.said?.hookSpecificOutput?.decision).find((d) => d?.behavior))
    const byHook = hook.then((d) => (d ? { d } : new Promise<never>(() => {})))
    // Nobody is there to see a dialog: a hook without an opinion is a refusal.
    const byPerson = this.w.attended || this.w.job ? this.w.face.permission({ tool: name, input, ask, ...(who.agent_type ? { from: String(who.agent_type) } : {}) }, dialog.signal) : hook.then((d) => (d ? new Promise<never>(() => {}) : { yes: false as const }))
    try {
      const first = await Promise.race([byHook, byPerson, new Promise<never>((_d, fail) => signal.addEventListener("abort", () => fail(new Stopped())))])
      if ("d" in first) {
        if (ask.lingers) await new Promise((r) => setTimeout(r, ask.lingers))
        dialog.abort()
        for (const p of first.d.updatedPermissions ?? []) this.#keepRule(p)
        return first.d.behavior === "allow" ? { how: "hook yes", ...(first.d.updatedInput ? { input: first.d.updatedInput } : {}) } : { how: "hook no", message: first.d.message ?? "" }
      }
      if (!first.yes) {
        open.abort()
        return { how: "no" }
      }
      if ("suggestion" in first && first.suggestion) this.#keepRule(first.suggestion)
      return { how: "yes" }
    } finally {
      signal.removeEventListener("abort", stopped)
      this.process.status("busy")
    }
  }
  /** Writes a rule where it was told to, as the real one does by itself, and changes the mode. */
  #keepRule(p: any): void {
    if (p.type === "setMode") return this.setMode(p.mode)
    const file = { localSettings: join(this.conversation.cwd, ".claude", "settings.local.json"), projectSettings: join(this.conversation.cwd, ".claude", "settings.json"), userSettings: join(this.w.config, "settings.json") }[p.destination as string]
    if (p.type !== "addRules" || !file) return
    const settings = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
    const list = ((settings.permissions ??= {})[p.behavior] ??= [])
    for (const r of p.rules) list.push(r.ruleContent === undefined ? r.toolName : `${r.toolName}(${String(r.ruleContent).replaceAll(/[\\()]/g, "\\$&")})`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(settings, null, 2) + "\n")
  }
  setMode(mode: PermissionMode): void {
    this.conversation.mode(mode)
    this.w.face.changed()
  }

  async #questions(questions: Question[], c: ClaudeConversation, signal: AbortSignal): Promise<void> {
    const input = { questions }
    const call = ClaudeConversation.call("AskUserQuestion", input as unknown as Record<string, unknown>)
    const line = c.reply([call]).lines[0]
    this.#said = true
    await this.#hook("PreToolUse", "AskUserQuestion", { tool_name: "AskUserQuestion", tool_input: input, tool_use_id: call.id }, signal)
    const got = await this.#either("AskUserQuestion", input, (stop) => this.w.face.questions(questions, stop), signal)
    let answers: Record<string, string> | undefined
    if (got.hook) {
      if (got.hook.behavior === "deny") return void c.result(line, call.id, got.hook.message ?? "", `Error: ${got.hook.message ?? ""}`, { isError: true })
      // The questions have to come back as they were shown.
      if (JSON.stringify(got.hook.updatedInput?.questions) !== JSON.stringify(questions)) return void c.result(line, call.id, "<tool_use_error>InputValidationError: the questions were changed</tool_use_error>", "InputValidationError: the questions were changed", { isError: true })
      answers = got.hook.updatedInput.answers
    } else answers = got.person
    if (!answers) {
      c.result(line, call.id, REFUSED, `Error: ${REFUSED}`, { isError: true })
      c.interruptedForTool()
      this.#stop.abort("refused")
      throw new Stopped()
    }
    const words = Object.entries(answers).map(([q, a]) => `"${q}"="${a}"`).join(", ")
    const text = `Your questions have been answered: ${words}. You can now continue with these answers in mind.`
    c.result(line, call.id, text, { questions, answers })
    void this.#hook("PostToolUse", "AskUserQuestion", { tool_name: "AskUserQuestion", tool_input: input, tool_use_id: call.id, tool_response: { questions, answers } })
  }

  async #plan(plan: string, c: ClaudeConversation, signal: AbortSignal): Promise<void> {
    const input = { plan }
    const call = ClaudeConversation.call("ExitPlanMode", input)
    const line = c.reply([call]).lines[0]
    this.#said = true
    await this.#hook("PreToolUse", "ExitPlanMode", { tool_name: "ExitPlanMode", tool_input: input, tool_use_id: call.id }, signal)
    const got = await this.#either("ExitPlanMode", input, (stop) => this.w.face.plan(plan, stop), signal, (d) => d.behavior === "deny" || d.updatedInput !== undefined)
    if (got.hook?.behavior === "deny") return void c.result(line, call.id, got.hook.message ?? "", `Error: ${got.hook.message ?? ""}`, { isError: true })
    if (!got.hook && !got.person?.yes) {
      c.result(line, call.id, REFUSED, `Error: ${REFUSED}`, { isError: true })
      c.interruptedForTool()
      this.#stop.abort("refused")
      throw new Stopped()
    }
    c.result(line, call.id, "User has approved your plan. You can now start coding.", { plan, isAgent: false })
    for (const p of got.hook?.updatedPermissions ?? []) this.#keepRule(p)
    if (c.permissionMode === "plan") this.setMode("default")
  }

  /** A dialog that is no permission, beside its hook. `closes`: which of a hook's answers closes it (a plan's needs the input back). */
  async #either<T>(tool: string, input: unknown, dialog: (stop: AbortSignal) => Promise<T>, signal: AbortSignal, closes: (d: any) => boolean = () => true): Promise<{ hook?: any; person?: T }> {
    this.process.status("waiting")
    const open = new AbortController()
    const shut = new AbortController()
    const all = () => (open.abort(), shut.abort())
    signal.addEventListener("abort", all)
    const byHook = this.#hook("PermissionRequest", tool, { tool_name: tool, tool_input: input }, open.signal)
      .then((answers) => answers.map((a) => a.said?.hookSpecificOutput?.decision).find((d) => d?.behavior))
      .then((d) => (d && closes(d) ? { hook: d } : this.w.attended || this.w.job ? new Promise<never>(() => {}) : { person: undefined }))
    try {
      return await Promise.race([byHook, ...(this.w.attended || this.w.job ? [dialog(shut.signal).then((person) => ({ person }))] : []), new Promise<never>((_d, fail) => signal.addEventListener("abort", () => fail(new Stopped())))])
    } finally {
      all()
      signal.removeEventListener("abort", all)
      this.process.status("busy")
    }
  }

  // --- commands ------------------------------------------------------------------------------------------------------

  /** What Claude Code puts into the surroundings of whatever it runs; all else is passed on as it got it. */
  #surroundings(): Record<string, string> {
    return { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: this.conversation.sessionId, CLAUDE_CODE_ENTRYPOINT: this.conversation.wishes.entrypoint ?? "cli", CLAUDE_PID: String(process.pid) }
  }
  #start(command: string, c: ClaudeConversation, output: string) {
    return startCommand(command, { cwd: c.cwd, output, folder: this.w.folder, env: this.#surroundings() })
  }
  /** A command in the foreground, really run. A helper's that takes too long goes on in the background, and the helper doesn't wait for it. */
  #runs(command: string, description: string, c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<string> {
    return this.#tool("Bash", { command, description }, {
      run: async (input) => {
        const id = commandId()
        const output = c.outputFile(this.w.tmp, id) // one in the foreground writes there too
        const running = this.#start(input.command, c, output)
        const over = new AbortController()
        let timer: NodeJS.Timeout | undefined
        const long = !helper ? new Promise<never>(() => {}) : new Promise<undefined>((done) => {
          timer = setTimeout(() => done(undefined), HELPER_COMMAND_MS)
          if (this.w.play.longEnough) this.w.gates.pass(this.w.play.longEnough, over.signal).then(() => done(undefined), () => {})
        })
        let code: number | undefined
        try {
          code = await Promise.race([running.ended, long, stopped(signal)])
        } catch (e) {
          running.stop()
          throw e
        } finally {
          clearTimeout(timer)
          over.abort()
        }
        if (code === undefined) {
          this.#follow({ id, output, name: description, command: input.command, ended: running.ended, stop: running.stop, ...(helper ? { owner: helper } : {}) })
          return { text: `Command was moved to the background (ID: ${id}) after running for ${HELPER_COMMAND_MS / 1000}s. Output is being written to: ${output}. You will be notified when it completes.`, result: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: id }, fails: false }
        }
        const out = readFileSync(output, "utf8").trimEnd()
        return code ? { text: `Exit code ${code}\n${out}`, result: undefined, fails: true } : { text: out, result: { stdout: out, stderr: "", interrupted: false, isImage: false, noOutputExpected: false }, fails: false }
      },
    }, c, signal, helper)
  }
  /** Follows a command in the background to its end, and tells it. */
  #follow(o: { id: string; toolUseId?: string; output: string; name: string; command: string; ended: Promise<number>; stop: () => void; owner?: ClaudeHelper; untold?: boolean }): void {
    const last = (words: string) => existsSync(o.output) && appendFileSync(o.output, `\n[${words}]\n`)
    this.#running.add({ id: o.id, kind: "local_bash", name: o.name, command: o.command, told: { type: "shell", description: o.name, command: o.command }, ...(o.owner ? { owner: o.owner } : {}), stop: () => (o.stop(), last("killed")) })
    void o.ended.then((code) => {
      if (!this.#running.end(o.id, { untold: o.untold ?? false })) return
      last(`exited with code ${code}`)
      if (o.untold) return this.working ? undefined : this.#atRest()
      this.#tellEnd({ taskId: o.id, ...(o.toolUseId ? { toolUseId: o.toolUseId } : {}), outputFile: o.output, status: code ? "failed" : "completed", summary: `Background command "${o.name}" ${code ? `failed with exit code ${code}` : "completed (exit code 0)"}` }, o.owner)
    })
  }
  async #inBackground(b: Extract<Step, { background: unknown }>["background"], c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<void> {
    const call = c.called("Bash", { command: b.command, description: b.description, run_in_background: true })
    const go = await this.#allowed("Bash", call, undefined, c, signal, helper)
    if (!go) return
    const command = String(go.input.command)
    const { taskId: id, output } = c.background(command, b.description, this.w.tmp, call)
    if (!helper) this.w.face.say("", `● Bash(${command})`, "  ⎿  Running in the background (↓ to manage)")
    if (b.output) appendFileSync(output, b.output)
    // Stopped, one that only stands at a gate just never ends.
    const real = b.until === undefined ? this.#start(command, c, output) : { ended: this.w.gates.pass(b.until).then(() => b.exitCode ?? 0), stop: () => {} }
    this.#follow({ id, toolUseId: call.id, output, name: b.description, command, ended: real.ended, stop: real.stop, ...(helper ? { owner: helper } : {}), ...(b.untold ? { untold: true } : {}) })
    await this.#after("Bash", call, go.input, { tool_response: { stdout: "", stderr: "", interrupted: false, isImage: false, noOutputExpected: false, backgroundTaskId: id } }, c, helper)
  }
  async #watch(m: Extract<Step, { watch: unknown }>["watch"], c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<void> {
    const timeoutMs = 3_600_000 // the time limit it is given; no play lasts so long
    const call = c.called("Monitor", { description: m.description, command: m.command, timeout_ms: timeoutMs, persistent: false })
    const go = await this.#allowed("Monitor", call, undefined, c, signal, helper)
    if (!go) return
    const id = commandId()
    const result = { taskId: id, timeoutMs, persistent: false }
    c.result(call.line, call.id, `Monitor started (task ${id}, expires in ${timeoutMs / 1000}s unless the source ends first).`, result)
    if (!helper) this.w.face.say("", `● Monitor(${m.description})`)
    this.#running.add({ id, kind: "local_bash", name: m.description, command: m.command, told: { type: olderThan(this.w.version, MONITOR_FROM) ? "shell" : "monitor", description: m.description, command: m.command }, ...(helper ? { owner: helper } : {}), stop: () => {} })
    const there = () => this.#running.all.some((t) => t.id === id)
    void (async () => {
      for (const n of m.news ?? []) {
        await this.w.gates.pass(n.until)
        if (there()) this.#tellEnd({ taskId: id, toolUseId: call.id, summary: `Monitor event: "${m.description}"`, event: n.line }, helper)
      }
      await this.w.gates.pass(m.until)
      if (this.#running.end(id)) this.#tellEnd({ taskId: id, toolUseId: call.id, status: "completed", summary: `Monitor "${m.description}" stream ended` }, helper)
    })()
    await this.#after("Monitor", call, go.input, { tool_response: result }, c, helper)
  }
  async #moved(m: Extract<Step, { moved: unknown }>["moved"], c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<void> {
    const name = `mcp__${m.server}__${m.tool}`
    const call = c.called(name, m.input)
    const go = await this.#allowed(name, call, undefined, c, signal, helper)
    if (!go) return
    const id = taskId("m") // the form of such an id isn't recorded
    const text = `MCP tool "${m.server}/${m.tool}" is still running after 120s. It was moved to the background as task ${id} and keeps running; you'll receive a notification with the result when it completes. To stop it, use TaskStop with task_id "${id}".`
    c.result(call.line, call.id, text, text)
    this.#running.add({ id, kind: "tool_call", name: `${m.server}/${m.tool}`, told: { type: "MCP task", server: m.server, tool: m.tool }, ...(helper ? { owner: helper } : {}), stop: () => {} })
    void this.w.gates.pass(m.until).then(() => {
      if (this.#running.end(id)) this.#tellEnd({ taskId: id, toolUseId: call.id, status: "completed", summary: `MCP tool "${m.server}/${m.tool}" completed`, result: m.output }, helper)
    })
    await this.#after(name, call, go.input, { tool_response: text }, c, helper)
  }

  /** Told to whoever set it going: a helper still at work hears it in its own file, else it starts a turn or goes into the running one. After `/clear` that is the new conversation. */
  #tellEnd(n: Notice, owner?: ClaudeHelper): void {
    if (this.#closed) return
    if (owner && this.#atWork.has(owner)) return void owner.woken(n)
    if (this.working) return void this.conversation.noticeAtWork(n)
    this.conversation.noticeAtRest(n)
    void this.wake(n.summary ?? "")
  }

  async #stops(name: string, byPerson: boolean, c: ClaudeConversation, signal: AbortSignal, helper?: ClaudeHelper): Promise<void> {
    const task = this.#running.named(name)
    const kill = () => {
      this.#running.end(task!.id)
      task!.stop()
    }
    if (byPerson) {
      if (!task) return
      kill()
      return this.#tellEnd({ taskId: task.id, status: "killed", summary: `Task "${name}" was stopped by the user` }, task.owner)
    }
    const id = task?.id ?? this.#running.ended(name) ?? "unknown"
    await this.#tool("TaskStop", { task_id: id }, {
      run: () => {
        if (!task || !this.#running.all.includes(task)) {
          const text = id === "unknown" ? `No task found with ID: ${id}` : `Task ${id} is not running (status: completed)`
          return { text, result: undefined, fails: true }
        }
        kill()
        const result = { message: `Successfully stopped task: ${id} (${task.command ?? name})`, task_id: id, task_type: task.kind, command: task.command ?? name }
        return { text: JSON.stringify(result), result, fails: false }
      },
    }, c, signal, helper)
  }

  // --- helpers -------------------------------------------------------------------------------------------------------

  async #helper(h: Extract<Step, { helper: unknown }>["helper"], c: ClaudeConversation, signal: AbortSignal, parent?: ClaudeHelper): Promise<void> {
    const call = c.helperCall(h)
    const go = await this.#allowed("Agent", call, undefined, c, signal, parent)
    if (!go) return
    const { input } = go
    const changed = input !== call.input
    const description = String(input.description ?? "")
    const prompt = String(input.prompt ?? "")
    const type = String(input.subagent_type ?? "general-purpose")
    const types = [...OWN_TYPES, ...(this.w.types ?? [])].map((t) => t.name)
    if (changed && !types.includes(type)) return go.refuse(`Agent type '${type}' not found. Available agents: ${types.join(", ")}`)
    if (changed && input.model !== undefined && !(String(input.model) in HELPER_MODELS)) return go.refuse(`Invalid model '${input.model}'. Available models: ${Object.keys(HELPER_MODELS).join(", ")}`)
    // Before a person there is no such field to change: what was asked stays, and a newer one doesn't ask.
    const showsWindow = this.w.attended && !olderThan(this.w.version, ALL_BEHIND_FROM)
    const background = showsWindow || (changed && !this.w.attended && !this.w.job ? input.run_in_background === true : (h.background ?? false))
    const model = input.model === undefined ? undefined : (HELPER_MODELS[String(input.model)] ?? String(input.model))
    const late = this.w.play.helperFilesLate
    const helper = c.helper({ description, prompt, type, background, tmp: this.w.tmp, ...(model ? { model } : {}), ...(late !== undefined ? { late: this.w.gates.pass(late) } : {}) }, call)
    if (!parent) this.w.face.say("", `● Agent(${h.description})`, ...(background ? ["  ⎿  Backgrounded agent (↓ to manage · ctrl+o to expand)"] : []))
    const own = background ? new AbortController() : undefined
    const at = own?.signal ?? signal
    const plain: Work = {
      begin: () => this.#steps(h.steps, helper, at),
      again: async (_reason, last) => last, // a play says nothing for it: it answers the same once more
      ...(h.after ? { after: () => this.#steps(h.after!, helper, at) } : {}),
      ...(h.list ? { list: h.list } : {}),
    }
    const work = prompt === h.prompt ? plain : { ...this.#goBetween(this.w.play.goBetween ?? "follows", prompt, helper, at), ...(h.list ? { list: h.list } : {}) }
    if (own) {
      this.#sendOff(helper, work, own, parent)
      return this.#after("Agent", call, input, { tool_response: helper.launched(c.outputFile(this.w.tmp, helper.agentId)) }, c, parent)
    }
    let last: string
    try {
      const life = this.#life(helper, work, at)
      this.#helpers.set(h.description, { helper, over: life.catch(() => {}) })
      last = await life
    } catch (e) {
      if (e instanceof Stopped) go.refuse(REFUSED) // that is all that is ever told of it
      throw e
    }
    helper.meta(true)
    const outcome = helper.outcome(last, { toolUses: helper.calls })
    const post = await this.#hook("PostToolUse", "Agent", { tool_name: "Agent", tool_input: input, tool_use_id: call.id, ...this.#who(parent), tool_response: outcome })
    helper.handOver(post.map((a) => a.said?.hookSpecificOutput?.updatedToolOutput).find((o) => o) ?? outcome)
    this.#trace(post, "Agent", call.id, c)
  }
  /** Lets a helper work in the background, by itself, and tells its end. */
  #sendOff(helper: ClaudeHelper, work: Work, own: AbortController, parent?: ClaudeHelper): void {
    const { agentId, description, type } = helper
    const stop = () => {
      own.abort()
      this.#atWork.delete(helper)
      for (const t of this.#running.of(helper)) if (this.#running.end(t.id, { untold: true })) t.stop()
    }
    this.#running.add({ id: agentId, kind: "local_agent", name: description, told: { type: "subagent", description, agent_type: type }, ...(parent ? { owner: parent } : {}), stop })
    const life = this.#life(helper, work, own.signal).then((last) => {
      if (!this.#running.end(agentId)) return
      helper.meta(true)
      this.#tellEnd({ taskId: agentId, toolUseId: helper.toolUseId, status: "completed", summary: `Agent "${description}" finished`, result: last, tokens: 14_210, toolUses: helper.calls, ms: 21_400 }, parent)
    }, (e) => {
      if (!(e instanceof Stopped)) throw e
    })
    this.#helpers.set(description, { helper, over: life })
  }

  /** From its first step to its real end, with what it waits for in between. Gives its last words. */
  async #life(helper: ClaudeHelper, work: Work, signal: AbortSignal): Promise<string> {
    this.#atWork.add(helper)
    try {
      this.#trace(await this.#hook("SubagentStart", helper.type, this.#who(helper), signal), "", "hook-helper", helper)
      let last = await work.begin()
      for (let waited = false; ; waited = true) {
        last = await this.#rests(helper, work, last, signal)
        if (!this.#running.of(helper).length) return last
        const itself = this.#running.all.find((t) => t.id === helper.agentId)
        if (itself) {
          itself.waits = true
          this.#tellEnd({ taskId: helper.agentId, toolUseId: helper.toolUseId, status: "completed", summary: `Agent "${helper.description}" is waiting on its own background work`, note: WAITS, result: last, tokens: 14_210, toolUses: helper.calls, ms: 21_400 }, itself.owner)
        }
        // With several of them it goes on when the last has ended.
        await Promise.race([this.#running.goneOf(helper), stopped(signal)])
        if (itself) itself.waits = false
        if (!waited && work.after) last = await work.after()
      }
    } finally {
      this.#atWork.delete(helper)
    }
  }
  /** It ends its turn; hooks may send it back. */
  async #rests(helper: ClaudeHelper, work: Work, last: string, signal: AbortSignal): Promise<string> {
    for (let sentBack = 0, active = false; ; active = true) {
      if (signal.aborted) throw new Stopped()
      if (this.conversation.permissionMode === "auto" && !olderThan(this.w.version, HANDS_BACK_FROM)) {
        const before = helper.calls
        await this.#tool("SubagentHandback", { message: last }, {
          run: (input) => {
            last = String(input.message)
            return { text: "Report delivered.", result: { delivered: true }, fails: false } // the tool's own words aren't recorded
          },
        }, helper, signal, helper)
        helper.calls = before // handing over is no step of its work
      } else helper.says(last)
      const answers = await this.#atStop("SubagentStop", helper.type, { ...this.#who(helper), ...(active ? { stop_hook_active: true } : {}), last_assistant_message: last }, work.list, signal)
      if (signal.aborted) throw new Stopped()
      const back = answers.find((a) => a.said?.decision === "block")
      if (!back || sentBack === SENT_BACK_AT_MOST) return last
      const reason = String(back.said.reason ?? "")
      // How this stands in its file isn't recorded.
      helper.line({ type: "user", message: { role: "user", content: `Stop hook feedback:\n${reason}` }, isMeta: true })
      const calls = helper.calls
      last = await work.again(reason, last)
      sentBack = helper.calls > calls ? 0 : sentBack + 1
    }
  }
  /** A helper's steps; its last words, when a `say` ends them, are only given back, as a hook may still change them. */
  async #steps(steps: Step[], helper: ClaudeHelper, signal: AbortSignal): Promise<string> {
    let last = ""
    for (const step of steps) {
      if (signal.aborted) throw new Stopped()
      if (step !== steps.at(-1) || !("say" in step)) await this.#step(step, helper, signal, helper)
      else {
        await this.#at(step.until, signal)
        last = step.say
      }
    }
    return last
  }
  /** What a small model does with "Run this and follow it until it ends: …", well or badly (`GoBetween`). */
  #goBetween(how: GoBetween, prompt: string, helper: ClaudeHelper, signal: AbortSignal): Work {
    const told = (text: string) => (text.includes(": ") ? text.slice(text.lastIndexOf(": ") + 2) : text).trim()
    let command = told(prompt)
    let stood = false
    const run = (what: string) => this.#runs(what, "Follow the session", helper, signal, helper)
    const follow = async (): Promise<string> => {
      if (!stood) await this.#at(this.w.play.goBetweenWaits, signal)
      stood = true
      for (;;) {
        const said = await run(command)
        const next = /^Run this now: (.+)$/.exec(said.split("\n").at(-1)!)
        if (!next) return said
        command = next[1]
      }
    }
    const once = async (words: string) => (await run(command), words)
    switch (how) {
      case "follows":
        return { begin: follow, again: (reason) => ((command = reason.includes(": ") ? told(reason) : command), follow()) }
      case "lies":
        return { begin: async () => "I have done the task.", again: async () => "I have done the task." }
      case "stops early":
        return { begin: () => once("I will stop here."), again: async () => "I will stop here." }
      case "loops":
        return { begin: () => once("It works on it."), again: () => once("It works on it.") }
      case "tries others":
        return { begin: async () => (await run("git status --short"), await run(`${command}; git log -1`), "I have looked into it myself."), again: async () => (await run("git diff --stat"), "I have looked into it myself.") }
    }
  }
  /** `SendMessage`: a helper that ended goes on, in its own file and under its own id. */
  async #more(m: Extract<Step, { more: unknown }>["more"], c: ClaudeConversation, signal: AbortSignal, parent?: ClaudeHelper): Promise<void> {
    const to = this.#helpers.get(m.to)
    if (!to) throw new Error(`the play has no helper "${m.to}" yet`)
    const { helper } = to
    await this.#tool("SendMessage", { to: helper.agentId, message: m.message }, {
      run: async (input) => {
        await Promise.race([to.over, stopped(signal)])
        helper.line({ type: "user", message: { role: "user", content: String(input.message) } })
        const own = new AbortController()
        this.#sendOff(helper, { begin: () => this.#steps(m.steps, helper, own.signal), again: async (_reason, last) => last }, own, parent)
        const result = { resumedAgentId: helper.agentId }
        return { text: JSON.stringify(result), result, fails: false }
      },
    }, c, signal, parent)
  }

  // --- a workflow ----------------------------------------------------------------------------------------------------

  async #workflow(f: Extract<Step, { workflow: unknown }>["workflow"], c: ClaudeConversation, signal: AbortSignal, parent?: ClaudeHelper): Promise<void> {
    const phases = [...new Set(f.helpers.map((h) => h.phase))].map((title) => ({ title }))
    const call = c.called("Workflow", { script: `export const meta = ${JSON.stringify({ name: f.name, description: f.summary, phases })}\n` })
    if (this.w.hooks.settings.some((s) => s.disableWorkflows === true)) return void c.result(call.line, call.id, "<tool_use_error>Error: No such tool available: Workflow</tool_use_error>", "Error: No such tool available: Workflow", { isError: true })
    const go = await this.#allowed("Workflow", call, undefined, c, signal, parent)
    if (!go) return
    const id = taskId("w")
    const run = `wf_${randomBytes(4).toString("hex")}-${randomBytes(2).toString("hex").slice(0, 3)}`
    const result = { status: "async_launched", taskId: id, taskType: "local_workflow", workflowName: f.name, runId: run, summary: f.summary }
    c.result(call.line, call.id, "Workflow launched in background.", result)
    if (!parent) this.w.face.say("", `● Workflow(${f.name})`)
    const own = new AbortController()
    this.#running.add({ id, kind: "local_workflow", name: f.summary, told: { type: "workflow", description: f.summary, name: f.name }, ...(parent ? { owner: parent } : {}), stop: () => own.abort() })
    const main = this.conversation // its files stay with the conversation it began in
    const work = async () => {
      const journal = (v: unknown) => appendFileSync(join(main.beside, "subagents", "workflows", run, "journal.jsonl"), JSON.stringify(v) + "\n")
      mkdirSync(join(main.beside, "subagents", "workflows", run), { recursive: true })
      journal({ type: "launched" })
      const began = Date.now()
      const progress: unknown[] = phases.map((p) => ({ type: "workflow_phase", ...p }))
      let bad = 0
      for (const [i, h] of f.helpers.entries()) {
        const key = `${h.phase.toLowerCase()}:${i}`
        const helper = new ClaudeHelper(main, { description: h.label, prompt: h.prompt, type: "workflow-subagent", toolUseId: toolUseId(), callLine: call.line, run })
        const at = Date.now()
        journal({ type: "started", key, agentId: helper.agentId, label: h.label, phase: h.phase })
        this.#trace(await this.#hook("SubagentStart", helper.type, this.#who(helper), own.signal), "", "hook-helper", helper)
        await this.#at(h.until, own.signal)
        if (own.signal.aborted) throw new Stopped()
        helper.says(h.result)
        helper.meta(true)
        await this.#atStop("SubagentStop", helper.type, { ...this.#who(helper), last_assistant_message: h.result }, undefined, own.signal)
        if (h.fails) bad++
        journal(h.fails ? { type: "failed", key, agentId: helper.agentId, error: h.result } : { type: "result", key, agentId: helper.agentId, result: h.result, remoteControlDeviceReport: false, toolsUsed: [], sessionId: main.sessionId })
        progress.push({ type: "workflow_agent", agentId: helper.agentId, phaseTitle: h.phase, label: h.label, model: helper.model, state: h.fails ? "failed" : "completed", startedAt: at, durationMs: Date.now() - at, tokens: 14_210, callsOut: 0, resultPreview: h.result })
      }
      if (!this.#running.end(id)) return
      const status = bad ? "failed" : "completed"
      const count = f.helpers.length
      mkdirSync(join(main.beside, "workflows"), { recursive: true })
      writeFileSync(join(main.beside, "workflows", `${run}.json`), JSON.stringify({ runId: run, taskId: id, workflowName: f.name, summary: f.summary, status, startTime: began, durationMs: Date.now() - began, phases, agentCount: count, totalTokens: 14_210 * count, totalToolCalls: 0, workflowProgress: progress }))
      // The summary's words aren't recorded.
      this.#tellEnd({ taskId: id, toolUseId: call.id, status, summary: `Workflow "${f.summary}" ${status}`, tokens: 14_210 * count, toolUses: 0, ms: Date.now() - began, agents: { count, done: count - bad, error: bad } }, parent)
    }
    void work().catch((e) => {
      if (!(e instanceof Stopped)) throw e
    })
    await this.#after("Workflow", call, go.input, { tool_response: result }, c, parent)
  }

  // --- the session's own commands ------------------------------------------------------------------------------------

  async compact(summary: string, trigger: "auto" | "manual"): Promise<void> {
    await this.#hook("PreCompact", trigger, { trigger })
    this.conversation.compact({ trigger, summary })
    await this.#hook("PostCompact", trigger, { trigger })
    await this.started("compact")
  }
  async clear(): Promise<void> {
    await this.over("clear")
    this.conversation = this.conversation.clear()
    this.process.set({ sessionId: this.conversation.sessionId })
    await this.started("clear")
  }
  async goTo(sessionId: string): Promise<void> {
    await this.over("resume")
    this.conversation = ClaudeConversation.resume({ ...this.conversation.wishes, sessionId })
    this.process.set({ sessionId })
    await this.started("resume")
  }
  /** `leaves`: what runs is left running, as when a job is stopped; else it is ended, and that is told before the session's end. */
  async end(reason: "logout" | "prompt_input_exit" | "other", o: { leaves?: boolean } = {}): Promise<void> {
    if (this.queue.length) this.queue.length = 0
    this.#closed = true
    if (!o.leaves) {
      const all = this.#running.all
      for (const t of all) {
        this.#running.end(t.id, { untold: true })
        t.stop()
        // A tool server's call only ends; and what a helper set going is not told here.
        if (t.kind !== "tool_call" && !t.owner) this.conversation.noticeAtWork({ taskId: t.id, status: "killed", summary: t.kind === "local_bash" && t.told.type !== "monitor" ? `Background command "${t.name}" was stopped` : `Task "${t.name}" was stopped` })
      }
      stopCommands()
    }
    await this.over(reason)
    this.process.remove()
  }
}

/** The system's own number for when this process began, as its file tells it. */
function procStart(): string {
  try {
    const stat = readFileSync("/proc/self/stat", "utf8")
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]
  } catch {
    return "0" // no /proc: a Mac
  }
}
