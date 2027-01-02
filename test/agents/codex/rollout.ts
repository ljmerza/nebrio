/**
 * Codex's conversation files, written as they were recorded. A rollout can be written without any program,
 * for tests of reading; the fake app server writes the same way.
 *
 * Not recorded and chosen here: the folders are year, month and day and the file's name holds the thread's id
 * (from memory); what stands inside `arguments`, `input` and `output` is as in its samples.
 */
import { randomBytes, randomUUID } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"

/** What stands in a file as the version that wrote it: the newest recorded whole. No reader goes by it. */
export const CODEX_VERSION = "0.169.0"

/** A UUID version 7, as Codex numbers its threads. */
export function uuid7(at: number = Date.now()): string {
  const b = randomBytes(16)
  b.writeUIntBE(at, 0, 6)
  b[6] = 0x70 | (b[6] & 0x0f)
  b[8] = 0x80 | (b[8] & 0x3f)
  const h = b.toString("hex")
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/**
 * How old the program is that writes. `older`: no line for a turn's start and end, the sandbox under `mode`.
 * `newer`: both edges of a turn, `phase`, `type`. `newest`: also `ordinal` on every line and the settings lines.
 */
export type Age = "newer" | "newest" | "older"

export interface Tokens { input: number; cached: number; output: number; reasoning: number }
export interface Helper { parent: string; path: string; nickname: string }

export interface RolloutWishes {
  /** Codex's folder. */
  home: string
  cwd: string
  id?: string
  version?: string
  age?: Age
  model?: string
  now?: () => number
  helper?: Helper
  git?: { commit_hash: string; branch: string; repository_url: string }
  /** `older` files name themselves differently; what the kind of client was. */
  originator?: string
  approvalPolicy?: string
  sandbox?: string
}

export class Rollout {
  readonly id: string
  readonly file: string
  readonly age: Age
  readonly #o: RolloutWishes
  readonly #now: () => number
  #ordinal = 0
  #began = 0
  #total: Tokens = { input: 0, cached: 0, output: 0, reasoning: 0 }
  turn: string | undefined

  constructor(o: RolloutWishes, at?: { file: string; id: string; lines: number }) {
    this.#o = o
    this.#now = o.now ?? Date.now
    this.age = o.age ?? "newer"
    this.id = at?.id ?? o.id ?? uuid7(this.#now())
    const day = new Date(this.#now()).toISOString()
    this.file = at?.file ?? join(o.home, "sessions", day.slice(0, 4), day.slice(5, 7), day.slice(8, 10), `rollout-${day.slice(0, 19).replaceAll(":", "-")}-${this.id}.jsonl`)
    if (at) {
      this.#ordinal = at.lines
      return
    }
    mkdirSync(dirname(this.file), { recursive: true })
    this.line("session_meta", {
      id: this.id,
      timestamp: day,
      cwd: o.cwd,
      originator: o.originator ?? "codex_example",
      cli_version: o.version ?? CODEX_VERSION,
      ...(o.helper
        ? { source: { subagent: { thread_spawn: { parent_thread_id: o.helper.parent, depth: 1, agent_path: o.helper.path, agent_nickname: o.helper.nickname, agent_role: null } } }, parent_thread_id: o.helper.parent, agent_nickname: o.helper.nickname, agent_path: o.helper.path, multi_agent_version: "v2" }
        : { instructions: null, source: "cli", model_provider: "openai", ...(o.git ? { git: o.git } : {}) }),
    })
  }
  /** Goes on in a file that is there. */
  static open(file: string, o: Omit<RolloutWishes, "cwd">): Rollout {
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean)
    const meta = JSON.parse(lines[0]).payload
    return new Rollout({ ...o, cwd: meta.cwd }, { file, id: meta.id, lines: lines.length })
  }
  /** The file of a thread, wherever it stands under `sessions/`. */
  static find(home: string, id: string): string | undefined {
    const at = join(home, "sessions")
    if (!existsSync(at)) return undefined
    const name = (readdirSync(at, { recursive: true }) as string[]).find((f) => f.endsWith(`${id}.jsonl`))
    return name && join(at, name)
  }

  /** Bytes as they are: half a line, or a kind nobody knows. */
  raw(text: string): void {
    appendFileSync(this.file, text)
  }
  line(type: string, payload: Record<string, unknown>): void {
    this.raw(JSON.stringify({ timestamp: new Date(this.#now()).toISOString(), ...(this.age === "newest" ? { ordinal: this.#ordinal++ } : {}), type, payload }) + "\n")
  }
  event(type: string, fields: Record<string, unknown> = {}): void {
    this.line("event_msg", { type, ...fields })
  }
  item(type: string, fields: Record<string, unknown>): void {
    this.line("response_item", { type, ...fields })
  }

  // --- a turn --------------------------------------------------------------------------------------------------------

  /** The person's words. Lines Codex adds to the model's view under the same role are `ofItsOwn`. */
  user(words: string, o: { turn?: string; localImages?: string[]; images?: string[] } = {}): string {
    this.turn = o.turn ?? uuid7(this.#now())
    this.#began = this.#now()
    if (this.age !== "older") this.event("task_started", { turn_id: this.turn, model_context_window: 200_000, collaboration_mode_kind: "default", started_at: Math.floor(this.#began / 1000) })
    if (this.age === "newest") this.settings()
    this.context()
    this.message("user", words)
    this.event("user_message", { message: words, images: o.images ?? [], ...(this.age === "older" ? {} : { local_images: o.localImages ?? [], text_elements: [] }) })
    return this.turn
  }
  /** Another message that went into the running turn. */
  added(words: string): void {
    this.message("user", words)
    this.event("user_message", { message: words, images: [], ...(this.age === "older" ? {} : { local_images: [], text_elements: [] }) })
  }
  message(role: "assistant" | "developer" | "user", text: string): void {
    this.item("message", { role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] })
  }
  ofItsOwn(text = "<environment_context>\n  <cwd>/srv/work/quarry</cwd>\n</environment_context>"): void {
    this.message("user", text)
  }
  says(words: string, phase: "commentary" | "final_answer" = "final_answer"): void {
    this.event("agent_message", { message: words, ...(this.age === "older" ? {} : { phase, memory_citation: null }) })
    this.message("assistant", words)
  }
  thinks(words: string): void {
    this.event("agent_reasoning", { text: words })
    this.item("reasoning", { summary: [{ type: "summary_text", text: words }], content: null, encrypted_content: "gAAAAexample" })
  }
  context(): void {
    const rest = { network_access: false, exclude_tmpdir_env_var: false, exclude_slash_tmp: false }
    const word = this.#o.sandbox ?? "workspace-write"
    this.line("turn_context", { approval_policy: this.#o.approvalPolicy ?? "on-request", sandbox_policy: this.age === "older" ? { mode: word, ...rest } : { type: word, ...rest } })
  }
  settings(): void {
    const model = this.#o.model ?? "gpt-example"
    this.event("thread_settings_applied", { thread_settings: { model, model_provider_id: "openai", approval_policy: this.#o.approvalPolicy ?? "on-request", approvals_reviewer: "user", permission_profile: { type: "managed", file_system: { type: "restricted", entries: [] }, network: "restricted" }, cwd: this.#o.cwd, reasoning_effort: "medium", personality: "none", collaboration_mode: { mode: "default", settings: { model, reasoning_effort: "medium", developer_instructions: null } } } })
  }
  /** A call and, unless it never came, its output. The exit code stands nowhere but in the words. */
  calls(name: string, args: Record<string, unknown>, output?: string, id = `call_${randomBytes(4).toString("hex")}`): string {
    this.item("function_call", { name, arguments: JSON.stringify(args), call_id: id })
    if (output !== undefined) this.item("function_call_output", { call_id: id, output })
    return id
  }
  runs(command: string, output?: string): string {
    return this.calls("shell", { command: ["bash", "-lc", command] }, output)
  }
  /** An edit: the patch, and in newer files also its event. */
  edits(path: string, change: { before?: string; after: string }, o: { event?: boolean } = {}): void {
    const id = `call_${randomBytes(4).toString("hex")}`
    const rows = (sign: string, text: string) => text.replace(/\n$/, "").split("\n").map((l) => sign + l)
    const input = ["*** Begin Patch", ...(change.before === undefined ? [`*** Add File: ${path}`] : [`*** Update File: ${path}`, "@@", ...rows("-", change.before)]), ...rows("+", change.after), "*** End Patch"].join("\n")
    this.item("custom_tool_call", { status: "completed", call_id: id, name: "apply_patch", input })
    this.item("custom_tool_call_output", { call_id: id, output: "Done" })
    // Only the form of a new file was seen, so only that is written.
    if ((o.event ?? this.age !== "older") && change.before === undefined) this.event("patch_apply_end", { call_id: id, turn_id: this.turn, stdout: "", stderr: "", success: true, changes: { [path]: { type: "add", content: change.after } }, status: "completed" })
  }
  tool(server: string, tool: string, args: Record<string, unknown>, text: string, isError = false): void {
    this.event("mcp_tool_call_end", { call_id: `call_${randomBytes(4).toString("hex")}`, invocation: { server, tool, arguments: args }, duration: { secs: 0, nanos: 250_000_000 }, result: { Ok: { content: [{ type: "text", text }], isError } } })
  }
  searches(query: string): void {
    this.item("web_search_call", { status: "completed", action: { type: "search", query, queries: [query] } })
    this.event("web_search_end", { call_id: `ws_${randomBytes(4).toString("hex")}`, query, action: { type: "search", query } })
  }
  plans(text: string): void {
    this.event("item_completed", { thread_id: this.id, turn_id: this.turn, item: { type: "Plan", id: `item-${randomBytes(3).toString("hex")}`, text } })
  }
  /** The counts so far, grown by one model request. */
  counts(last: Tokens = { input: 4100, cached: 2900, output: 140, reasoning: 20 }, limits: unknown = null): Tokens {
    for (const k of Object.keys(last) as (keyof Tokens)[]) this.#total[k] += last[k]
    const say = (t: Tokens) => ({ input_tokens: t.input, cached_input_tokens: t.cached, output_tokens: t.output, reasoning_output_tokens: t.reasoning, total_tokens: t.input + t.output })
    this.event("token_count", { info: { total_token_usage: say(this.#total), last_token_usage: say(last), model_context_window: 200_000 }, rate_limits: limits })
    return { ...this.#total }
  }
  snapshot(files: string[] = []): void {
    this.item("ghost_snapshot", { ghost_commit: { id: "2".repeat(40), parent: "1".repeat(40), preexisting_untracked_files: files, preexisting_untracked_dirs: [] } })
  }
  /** The turn's end. A failed one ends in the same line, with an error. Older files have none at all. */
  completes(last: string | null, error?: { message: string; codex_error_info: string }): void {
    if (this.age !== "older") this.event("task_complete", { turn_id: this.turn, last_agent_message: last, completed_at: Math.floor(this.#now() / 1000), duration_ms: this.#now() - this.#began, ...(error ? { error } : { time_to_first_token_ms: 900 }) })
    this.turn = undefined
  }
  aborted(reason = "interrupted"): void {
    this.event("turn_aborted", { reason, ...(this.age === "older" ? {} : { turn_id: this.turn, completed_at: Math.floor(this.#now() / 1000), duration_ms: this.#now() - this.#began }) })
    this.turn = undefined
  }
  compacts(): void {
    this.line("compacted", { message: "", replacement_history: [{ type: "message", role: "user", content: [{ type: "input_text", text: "Fix the failing test" }] }, { type: "compaction", encrypted_content: "gAAAAexample" }] })
    this.event("context_compacted")
  }
  reviewBegins(hint = "current changes"): void {
    this.event("entered_review_mode", { target: { type: "uncommittedChanges" }, user_facing_hint: hint })
  }
  reviewEnds(review: Record<string, unknown> | null): void {
    this.event("exited_review_mode", { review_output: review })
  }
  /** A helper: a thread and a file of its own, and the line in this one that names it. */
  helper(nickname = "Ada", path = "/root/reader"): Rollout {
    const h = new Rollout({ ...this.#o, id: uuid7(this.#now()), helper: { parent: this.id, path, nickname }, age: this.age })
    this.event("sub_agent_activity", { event_id: `ev-${randomUUID().slice(0, 8)}`, occurred_at_ms: this.#now(), agent_thread_id: h.id, agent_path: path, kind: "started" })
    return h
  }
  /** Fills a file up to a size with short turns, bit by bit, so that memory never has all of it. */
  many(bytes: number): number {
    const words = "Every tree in the lower row was looked at a third time. ".repeat(18)
    let turns = 0
    let written = 0
    while (written < bytes) {
      let piece = ""
      const raw = this.raw
      this.raw = (t) => void (piece += t)
      try {
        while (piece.length < Math.min(bytes - written, 4 << 20)) {
          this.user(`Look again, number ${++turns}`)
          this.says(words)
          this.completes(words)
        }
      } finally {
        this.raw = raw
      }
      this.raw(piece)
      written += Buffer.byteLength(piece)
    }
    return turns
  }
}
