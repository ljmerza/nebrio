/** Made-up lines of both agents, one call at a time, in the shapes recorded of both. Times are seconds after `iso(0)`. */
import * as fs from "node:fs"
import * as path from "node:path"
import type { ConversationAt } from "../src/said.ts"
import type { WorkCall } from "../src/work.ts"
import { iso } from "./fixtures.ts"
import { jsonl } from "./helpers.ts"

export const T0 = Date.parse(iso(0))
export const sec = (n: number): number => T0 + n * 1000

export class Claude {
  lines: unknown[] = []
  cwd = "/w/orchard"
  extra: Record<string, unknown> = {}
  #n = 0
  #prev: string | null = null
  readonly id: string
  constructor(id = "c") {
    this.id = id
  }
  add(type: string, s: number, more: Record<string, unknown>): this {
    const uuid = `${this.id}-${++this.#n}`
    this.lines.push({ parentUuid: this.#prev, isSidechain: false, type, uuid, timestamp: iso(s), cwd: this.cwd, sessionId: "s", version: "2.1.348", ...this.extra, ...more })
    this.#prev = uuid
    return this
  }
  raw(line: unknown): this {
    this.lines.push(line)
    return this
  }
  person(text: string, s: number): this {
    return this.add("user", s, { message: { role: "user", content: text }, origin: { kind: "human" } })
  }
  say(text: string, s: number, stop: string | null = null): this {
    return this.add("assistant", s, { message: { id: `m${this.#n}`, role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text }], stop_reason: stop } })
  }
  call(callId: string, name: string, input: unknown, s: number): this {
    return this.add("assistant", s, { message: { id: `m${this.#n}`, role: "assistant", model: "claude-opus-5-5", content: [{ type: "tool_use", id: callId, name, input }], stop_reason: "tool_use" } })
  }
  result(callId: string, s: number, text: string, tur?: unknown, o: { error?: boolean; line?: Record<string, unknown> } = {}): this {
    return this.add("user", s, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: callId, content: text, ...(o.error ? { is_error: true } : {}) }] }, ...(tur !== undefined ? { toolUseResult: tur } : {}), ...o.line })
  }
  bash(callId: string, command: string, from: number, to: number): this {
    return this.call(callId, "Bash", { command }, from).result(callId, to, "ok", { stdout: "ok", stderr: "", interrupted: false })
  }
  edit(callId: string, file: string, from: number, to: number): this {
    return this.call(callId, "Edit", { file_path: file, old_string: "a", new_string: "b" }, from).result(callId, to, "The file has been updated.", { filePath: file, oldString: "a", newString: "b", originalFile: "a\n", structuredPatch: [] })
  }
  end(s: number, durationMs: number): this {
    return this.add("system", s, { subtype: "turn_duration", durationMs })
  }
  interrupted(s: number): this {
    return this.add("user", s, { message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] } })
  }
  notice(taskId: string, status: string, summary: string, s: number): this {
    return this.add("user", s, { origin: { kind: "task-notification" }, message: { role: "user", content: `<task-notification>\n<task-id>${taskId}</task-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n</task-notification>` } })
  }
}

export class Codex {
  lines: unknown[] = []
  add(type: string, s: number, payload: Record<string, unknown>, more: Record<string, unknown> = {}): this {
    this.lines.push({ timestamp: iso(s), type, payload, ...more })
    return this
  }
  meta(s = 0, more: Record<string, unknown> = {}): this {
    return this.add("session_meta", s, { id: "x", timestamp: iso(s), cwd: "/w/kite", cli_version: "0.169.0", source: "cli", ...more })
  }
  ev(s: number, payload: Record<string, unknown>): this {
    return this.add("event_msg", s, payload)
  }
  item(s: number, item: Record<string, unknown>, more: Record<string, unknown> = {}): this {
    return this.ev(s, { type: "item_completed", item, ...more })
  }
  start(s: number): this {
    return this.ev(s, { type: "task_started", turn_id: `t${s}` })
  }
  end(s: number, ms?: number): this {
    return this.ev(s, { type: "task_complete", turn_id: "t", ...(ms !== undefined ? { duration_ms: ms } : {}) })
  }
  exec(callId: string, args: Record<string, unknown>, s: number): this {
    return this.add("response_item", s, { type: "function_call", name: "exec_command", arguments: JSON.stringify(args), call_id: callId })
  }
  fn(callId: string, name: string, args: unknown, s: number): this {
    return this.add("response_item", s, { type: "function_call", name, arguments: JSON.stringify(args), call_id: callId })
  }
  out(callId: string, output: string, s: number): this {
    return this.add("response_item", s, { type: "function_call_output", call_id: callId, output })
  }
  patch(callId: string, body: string, s: number): this {
    return this.add("response_item", s, { type: "custom_tool_call", name: "apply_patch", call_id: callId, input: `*** Begin Patch\n${body}\n*** End Patch` })
  }
  patchOut(callId: string, output: string, s: number): this {
    return this.add("response_item", s, { type: "custom_tool_call_output", call_id: callId, output })
  }
}

export function put(dir: string, agent: ConversationAt["agent"], lines: unknown[], name = "s"): ConversationAt {
  const file = path.join(dir, `${name}.jsonl`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, jsonl(lines))
  return { agent, sessionId: name, path: file }
}

/** One line per call: `[helper/]id kind state from-to files`, times in seconds after T0. */
export function short(c: WorkCall): string {
  const t = (n: number | undefined) => (n === undefined ? "?" : String((n - T0) / 1000))
  const files = c.files.map((f) => `${f.how ?? "?"}:${f.from ? `${f.from}>` : ""}${f.path}`).join(" ")
  return `${c.helperId ? `${c.helperId}/` : ""}${c.callId} ${c.kind}${c.kind === "command" && c.background ? "&" : ""} ${c.state} ${t(c.startedAt)}-${t(c.endedAt)}${files ? ` ${files}` : ""}${c.moreFiles ? " more" : ""}${c.copied ? " copied" : ""}`
}
