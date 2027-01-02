/**
 * What a line of Codex's rollout says about work: patches, commands, waits, turns, folders.
 *
 * How a command ended is read from its own item where there is one, else from the head Codex puts before the output,
 * never from the output itself (NS-5). A command that outlives its answer ("Process running with session ID …") goes on
 * until its item, or a later `write_stdin` to that session, says it ended.
 */
import { fileURLToPath } from "node:url"
import { isObj, num, str, timeOf, wholePath, type FactFile, type Happening, type WorkFact } from "./happen.ts"
import { codexHead, codexHelperEnd, codexRefused } from "./work-words.ts"
import { WORK_LIMITS } from "./limits.ts"

const max = WORK_LIMITS.pathChars
/**
 * Tools that run a command. Their names were never recorded (its schema gives none), so these are from
 * memory of several versions. One that is missing here is shown as a tool by its name; a name that never comes costs nothing.
 */
export const COMMAND_TOOLS = new Set(["container.exec", "exec_command", "local_shell", "shell", "shell_command"])

/** The files a patch names, by its own headers; lines of content begin with "+", "-" or a space and are never headers. */
export function patchFiles(patch: string, folder: string | undefined): { files: FactFile[]; more: boolean } {
  const files: FactFile[] = []
  let more = false
  let cur: FactFile | undefined
  const re = /^\*\*\* (?:(Update|Add|Delete) File: |(Move) to: |(End) Patch)(.*)$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(patch))) {
    if (m[3]) break
    const path = wholePath(m[4]!.trim(), folder, max)
    if (m[2]) {
      if (cur && path) {
        cur.from = cur.path
        cur.path = path
        cur.how = "moved"
      }
      continue
    }
    cur = undefined
    if (!path || files.length >= WORK_LIMITS.filesPerCall) {
      more = true
      if (files.length >= WORK_LIMITS.filesPerCall) break
      continue
    }
    cur = { path, how: m[1] === "Add" ? "made" : m[1] === "Delete" ? "removed" : "changed" }
    files.push(cur)
  }
  return { files, more }
}

function changedFiles(changes: unknown, folder: string | undefined): { files: FactFile[]; more: boolean } | undefined {
  if (!isObj(changes)) return undefined
  const files: FactFile[] = []
  let more = false
  for (const [p, c] of Object.entries(changes)) {
    const path = wholePath(p, folder, max)
    if (!path || files.length >= WORK_LIMITS.filesPerCall) {
      more = true
      if (files.length >= WORK_LIMITS.filesPerCall) break
      continue
    }
    const type = isObj(c) ? str(c.type) : undefined
    const to = isObj(c) ? wholePath(c.move_path, folder, max) : undefined
    if (to && to !== path) files.push({ path: to, how: "moved", from: path })
    else files.push({ path, ...(type === "add" ? { how: "made" } : type === "delete" ? { how: "removed" } : type === "update" ? { how: "changed" } : {}) } as FactFile)
  }
  return files.length || more ? { files, more } : undefined
}

export function folderOf(v: unknown, base: string | undefined): string | undefined {
  const s = str(v)
  if (s === undefined) return undefined
  if (!s.startsWith("file:")) return wholePath(s, base, max)
  try {
    return wholePath(fileURLToPath(s), undefined, max)
  } catch {
    return undefined
  }
}

/** JSON where it is one; undefined where it can't be read. */
export function parsed(v: unknown): unknown {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch {
    return undefined
  }
}

/** The line a person would type: of `["bash", "-lc", "npm test"]`, a shell that runs one line, that line. */
export function lineOf(c: unknown): string {
  if (typeof c === "string") return c
  if (!Array.isArray(c)) return ""
  const w = c.filter((x): x is string => typeof x === "string")
  return w.length === 3 && /(^|\/)(ba|z|)sh$/.test(w[0]!) && /^-l?c$/.test(w[1]!) ? w[2]! : w.join(" ")
}

export function outputText(o: unknown): string {
  if (typeof o === "string") return o
  if (Array.isArray(o)) return o.filter(isObj).map((p) => str(p.text) ?? "").join("")
  return isObj(o) && typeof o.content === "string" ? o.content : ""
}

type Ended = { state: "done" | "failed" | "not_run" | "stopped"; session?: string }

/** How a call ended, from the words Codex wrote before (or instead of) the output. */
function readEnd(text: string): Ended {
  const { head, own } = codexHead(text)
  if (own) {
    if (/^aborted by user/m.test(head)) return { state: "stopped" }
    const running = /^Process running with session ID (\d+)/m.exec(head)
    if (running) return { state: "done", session: running[1] }
    const code = /^(?:Process exited with code|Exit code:)\s*(-?\d+)/m.exec(head)
    return { state: code && Number(code[1]) !== 0 ? "failed" : "done" }
  }
  if (text.startsWith("aborted by user")) return { state: "stopped" }
  if (codexRefused(text)) return { state: "not_run" }
  if (/^(?:apply_patch|exec_command|shell|shell_command) failed\b/.test(text)) return { state: "failed" }
  if (text.startsWith('{"output":')) {
    const j = parsed(text)
    const code = isObj(j) && isObj(j.metadata) ? num(j.metadata.exit_code) : undefined
    return { state: code !== undefined && code !== 0 ? "failed" : "done" }
  }
  return { state: "done" }
}

export class CodexWork {
  #folder: string | undefined
  #meta = false
  /** A fork's own beginning: lines from before it were copied. */
  #forkedAt: number | undefined
  #calls = new Map<string, { kind: "command" | "file" | "stdin"; folder?: string; session?: string }>()

  /** Whether a line of this time was copied from the conversation this one was made from. */
  copied(at: number | undefined): boolean {
    return this.#forkedAt !== undefined && at !== undefined && at < this.#forkedAt
  }

  facts(o: Record<string, unknown>, happenings: Happening[]): WorkFact[] {
    const out: WorkFact[] = []
    const p = isObj(o.payload) ? o.payload : undefined
    if (!p) return out
    const at = timeOf(o.timestamp)
    switch (o.type) {
      case "session_meta": {
        if (this.#meta) return out
        this.#meta = true
        const began = timeOf(p.timestamp) ?? at
        if (str(p.forked_from_id)) this.#forkedAt = began
        this.#folder = folderOf(p.cwd, undefined)
        if (this.#folder) out.push({ f: "folder", folder: this.#folder, why: "first" })
        out.push({ f: "began", at: began })
        return out
      }
      case "turn_context":
        this.#moved(p.cwd, out)
        if (isObj(p.sandbox_policy)) this.#given(p.sandbox_policy.writable_roots, out)
        return out
      case "event_msg":
        this.#turns(p, happenings, out)
        this.#event(p, at, out)
        return out
      case "response_item":
        this.#turns(p, happenings, out)
        this.#item(p, at, out)
        return out
    }
    return out
  }

  #moved(v: unknown, out: WorkFact[]): void {
    const f = folderOf(v, undefined)
    if (!f || f === this.#folder) return
    out.push({ f: "folder", folder: f, why: this.#folder === undefined ? "first" : "moved" })
    this.#folder = f
  }

  #given(v: unknown, out: WorkFact[]): void {
    if (!Array.isArray(v)) return
    for (const r of v.slice(0, WORK_LIMITS.folders)) {
      const f = folderOf(r, undefined)
      if (f) out.push({ f: "folder", folder: f, why: "given" })
    }
  }

  #turns(p: Record<string, unknown>, happenings: Happening[], out: WorkFact[]): void {
    const ms = num(p.duration_ms)
    for (const h of happenings) {
      if (h.k === "turn_start") out.push({ f: "turn", at: h.at })
      else if (h.k === "reply" || h.k === "thinking" || h.k === "call") out.push({ f: "active" })
      else if (h.k === "turn_end" || h.k === "interrupted") {
        out.push({ f: "turn_over", at: h.at, how: h.k === "interrupted" ? "stopped" : "ended", ...(ms !== undefined && ms >= 0 ? { ms, waitsIn: true } : {}) })
      } else if (h.k === "api_error") out.push({ f: "turn_over", at: h.at, how: "ended" })
    }
  }

  #file(callId: string, at: number | undefined, folder: string | undefined, named: { files: FactFile[]; more: boolean }, out: WorkFact[]): void {
    this.#calls.set(callId, { kind: "file", folder })
    out.push({ f: "file", callId, tool: "apply_patch", ...(folder !== undefined ? { folder } : {}), ...(at !== undefined ? { at } : {}), files: named.files, ...(named.more ? { more: true } : {}) })
  }

  #event(p: Record<string, unknown>, at: number | undefined, out: WorkFact[]): void {
    switch (p.type) {
      case "thread_settings_applied":
        if (isObj(p.thread_settings)) {
          this.#moved(p.thread_settings.cwd, out)
          this.#given(p.thread_settings.runtime_workspace_roots, out)
        }
        return
      case "sub_agent_activity": {
        const id = str(p.agent_thread_id)
        if (!id) return
        const when = num(p.occurred_at_ms) ?? at
        const state = codexHelperEnd(str(p.kind))
        if (p.kind === "started") out.push({ f: "helper", id })
        else if (state !== undefined) out.push({ f: "ended", task: id, at: when, state })
        return
      }
      case "patch_apply_end": {
        const callId = str(p.call_id)
        if (callId) this.#patched(callId, p.changes, p.success === false ? (p.status === "declined" ? "not_run" : "failed") : "done", at, out)
        return
      }
      case "item_completed": {
        const item = isObj(p.item) ? p.item : undefined
        const id = item ? str(item.id) : undefined
        if (!item || !id) return
        const status = str(item.status)
        if (item.type === "FileChange") {
          this.#patched(id, item.changes, status === "failed" ? "failed" : status === "declined" ? "not_run" : "done", at, out)
        } else if (item.type === "CommandExecution") {
          const folder = folderOf(item.cwd, this.#folder)
          const ran = isObj(item.duration) ? (num(item.duration.secs) ?? 0) * 1000 + (num(item.duration.nanos) ?? 0) / 1e6 : 0
          const end = num(p.completed_at_ms) ?? at
          // It waited for the person until it began to run.
          out.push({ f: "waited", callId: id, at: end !== undefined ? end - ran : undefined })
          const code = num(item.exit_code)
          const state = status === "declined" ? "not_run" : status === "interrupted" ? "stopped" : status === "failed" || (code !== undefined && code !== 0) ? "failed" : "done"
          const known = this.#calls.get(id)
          if (!known) {
            const began = isObj(item.duration) && end !== undefined ? Math.round(end - ran) : undefined
            this.#calls.set(id, { kind: "command", folder })
            out.push({ f: "command", callId: id, tool: "exec_command", ...(folder !== undefined ? { folder } : {}), ...(began !== undefined ? { at: began } : {}), command: lineOf(item.command) })
          }
          if (known?.session !== undefined) out.push({ f: "ended", task: known.session, at, state: state === "not_run" ? "stopped" : state })
          else out.push({ f: "answer", callId: id, at, state, ...(folder !== undefined && item.cwd !== undefined ? { folder } : {}) })
          this.#answered.add(id)
        }
        return
      }
    }
  }

  #answered = new Set<string>()

  #patched(callId: string, changes: unknown, state: "done" | "failed" | "not_run", at: number | undefined, out: WorkFact[]): void {
    const call = this.#calls.get(callId)
    const folder = call?.folder ?? this.#folder
    const named = changedFiles(changes, folder)
    if (!call) this.#file(callId, undefined, folder, named ?? { files: [], more: false }, out)
    out.push({ f: "waited", callId, at })
    out.push({ f: "answer", callId, at, state, ...(named ? { files: named.files, ...(named.more ? { more: true } : {}) } : {}) })
    this.#answered.add(callId)
  }

  #item(p: Record<string, unknown>, at: number | undefined, out: WorkFact[]): void {
    switch (p.type) {
      case "function_call":
      case "custom_tool_call":
      case "local_shell_call": {
        const callId = str(p.call_id) ?? str(p.id)
        const name = str(p.name) ?? (p.type === "local_shell_call" ? "local_shell" : undefined)
        if (!callId || !name || this.#calls.has(callId)) return
        const raw = p.type === "custom_tool_call" ? p.input : p.type === "local_shell_call" ? p.action : parsed(p.arguments)
        const a = isObj(raw) ? raw : {}
        const folder = folderOf(a.workdir ?? a.working_directory ?? a.cwd, this.#folder) ?? this.#folder
        const argv = a.cmd ?? a.command
        const patch = name === "apply_patch" ? (typeof raw === "string" ? raw : (str(a.input) ?? str(a.patch) ?? "")) : COMMAND_TOOLS.has(name) && Array.isArray(argv) && argv[0] === "apply_patch" ? (str(argv[1]) ?? "") : undefined
        if (patch !== undefined) {
          this.#file(callId, at, folder, patchFiles(patch, folder), out)
          // Applying takes no time to speak of: what passes until the answer is the person's to decide.
          out.push({ f: "waits", callId, at })
        } else if (COMMAND_TOOLS.has(name)) {
          this.#calls.set(callId, { kind: "command", folder })
          out.push({ f: "command", callId, tool: name, ...(folder !== undefined ? { folder } : {}), ...(at !== undefined ? { at } : {}), command: lineOf(argv) })
          if (a.sandbox_permissions === "require_escalated") out.push({ f: "waits", callId, at })
        } else if (name === "write_stdin") {
          const s = num(a.session_id) ?? str(a.session_id)
          if (s !== undefined) this.#calls.set(callId, { kind: "stdin", session: String(s) })
        } else if (name === "request_user_input") out.push({ f: "waits", callId, at })
        return
      }
      case "function_call_output":
      case "custom_tool_call_output": {
        const callId = str(p.call_id)
        if (!callId) return
        out.push({ f: "waited", callId, at })
        const call = this.#calls.get(callId)
        if (!call || this.#answered.has(callId)) return
        this.#answered.add(callId)
        const end = readEnd(outputText(p.output))
        if (call.kind === "stdin") {
          if (end.session === undefined && call.session !== undefined && end.state !== "not_run" && codexHead(outputText(p.output)).own) out.push({ f: "ended", task: call.session, at, state: end.state })
          return
        }
        if (call.kind === "command" && end.session !== undefined) call.session = end.session
        out.push({ f: "answer", callId, at, state: end.state, ...(call.kind === "command" && end.session !== undefined ? { task: end.session } : {}) })
        return
      }
    }
  }
}
