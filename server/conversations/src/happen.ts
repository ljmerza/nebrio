/**
 * What a line of either agent's file says, in one vocabulary. Everything that differs between Claude Code and Codex
 * ends in the line readers (`claude-lines.ts`, `codex-lines.ts`); everything after them (`derive.ts`) is the same for
 * both. Texts here are as the agent wrote them, unguarded.
 */
import type { FileChange, WorkKind } from "../../codec/src/index.ts"
import { CHANGE_LIMITS } from "./limits.ts"
import type { ToolFact } from "./tool-calls.ts"

export interface FileMention {
  path: string
  name: string
}

/** A tool call, read into what matters for showing it. */
export interface CallInput {
  work: WorkKind
  /** "What was done to what", in plain words, unguarded. */
  summary: string
  /** For `run`: the command line. */
  command?: string
  /** It was started to go on in the background. */
  background?: boolean
  /** A question the agent asks with a tool (Claude Code's AskUserQuestion, Codex's request_user_input). */
  question?: { first: string; count: number }
  /** A plan to agree to. */
  plan?: string
  /** A chart the agent draws. */
  chart?: { spec: unknown; title?: string }
  /** A helper it starts. */
  helper?: { description: string; background: boolean; type?: string }
  /** A workflow it starts. */
  workflow?: { name?: string }
  /** It stops a background task or a helper. */
  stopsTask?: string
  /** File changes known from the call itself (Codex patches). One tool entry is shown per file. */
  changes?: FileChange[]
  /** The file it is about, whole, as named: unguarded. `paths`: one for each of `changes`. */
  path?: string
  paths?: (string | undefined)[]
  /** The to-do list as this call sets it, whole (TodoWrite, update_plan). */
  todoSet?: TodoItem[]
  /** One to-do changed (TaskUpdate). */
  todoUpdate?: { id: string; subject?: string; status?: string }
}

/** With the names and in the order Claude Code gives them (recorded). */
export interface TodoItem {
  id?: string
  subject: string
  /** The same said of what is being done now. */
  activeForm?: string
  status: string
}

export type ResultOutcome = "failed" | "ok" | "refused" | "skipped" | "stopped"

export interface CallResult {
  outcome: ResultOutcome
  /** The start of what went wrong, or the words of a refusal. */
  failure?: string
  /** For a command: its output (both streams), whole as the file has it. */
  output?: string
  exitCode?: number
  read?: { lines?: number; bytes?: number }
  changes?: FileChange[]
  /** A helper launched or finished. */
  helper?: { agentId: string; async: boolean; report?: string; tokens?: number; toolUses?: number; done?: boolean; failed?: boolean }
  /** A background command or monitor started: its id. */
  background?: string
  workflow?: { runId: string; name?: string; taskId?: string }
  /** A task this call stopped. */
  stoppedTask?: string
  /** A helper that had ended and goes on, as this call wrote to it. */
  wokenHelper?: string
  /** For a question: how it was answered. */
  answered?: boolean
  /** For a plan: agreed to, or sent back. */
  planApproved?: boolean
  /** A to-do created (TaskCreate). */
  todoAdded?: TodoItem
  /** Seconds the step took, when the agent recorded it. */
  seconds?: number
}

export type Happening =
  | { k: "meta"; folder?: string; version?: string; model?: string; effort?: string; mode?: string; helperOf?: string; forkedFrom?: string; /** When `model` was named, where the line's own time isn't handed on. */ modelHeardAt?: number; /** Codex: this thread's own place among its helpers (`/root/reader`). */ agentPath?: string }
  /** The model was set in the conversation, and the agent wrote down to what. */
  | { k: "model_chosen"; from: "by_hand" | "standard"; model?: string; at?: number }
  | { k: "title"; text: string; source: "agent" | "given" }
  /** `itself`: the agent went on by its own choice (its background work ended), not because someone wrote. */
  | { k: "turn_start"; at?: number; by: "agent" | "person"; itself?: boolean }
  | { k: "person"; text: string; at?: number; attachments: FileMention[]; scheduled?: boolean; key?: string; /** The id that the line which took it out of the queue has as well. */ queueKey?: string }
  /** The words a helper was given to start with (the first line of its own conversation). */
  | { k: "task"; text: string; at?: number }
  | { k: "command"; name: string; args?: string; at?: number; startsTurn?: boolean }
  | { k: "command_output"; text: string; failed?: boolean }
  | { k: "shell"; line: string; at?: number }
  | { k: "shell_output"; text: string; exitCode?: number }
  /** Reply text. Parts with the same `msgKey` and nothing between them are one reply. */
  | { k: "reply"; msgKey: string; text: string; at?: number; finished: boolean }
  | { k: "thinking"; msgKey?: string; seconds?: number; at?: number }
  /** `by`: a helper made this call, in the session's own file (older versions); null: which one isn't said. */
  | { k: "call"; callId: string; tool: string; input: CallInput; at?: number; by?: string | null }
  | { k: "result"; callId: string; at?: number; result: CallResult }
  | { k: "turn_end"; at?: number; seconds?: number; how: "done" | "failed" | "wall"; failure?: string; wall?: { says: string; code?: string } }
  | { k: "interrupted"; at?: number }
  /** A request the agent couldn't make: a limit, the sign-in, money, the service. Ends the turn. */
  | { k: "api_error"; at?: number; text: string; code?: string; what: "account" | "limit" | "service" | "other" }
  | { k: "notice"; at?: number; what: "account_notice" | "limit_lifted" | "limit_reached" | "retrying"; says: string }
  | { k: "condensed"; at?: number }
  | { k: "task_notice"; at?: number; taskId: string; toolUseId?: string; status?: string; summary?: string; result?: string; tokens?: number; toolUses?: number; counts?: { started?: number; done?: number; failed?: number }; unsure?: boolean; ranOut?: boolean }
  /** `why` and `key` (the id its message has in `person`) come with a `remove` only. */
  | { k: "queue"; op: "dequeue" | "enqueue" | "popAll" | "remove"; text?: string; at?: number; notPerson?: boolean; why?: string; key?: string }
  | { k: "todo_set"; items: TodoItem[] }
  | { k: "usage"; msgKey: string; input: number; cacheRead: number; cacheWrite: number; /** Of `cacheWrite`, kept for an hour. */ cacheWriteHour?: number; output: number; main: boolean }
  | { k: "context"; window?: number; used?: number }
  | { k: "cost"; totalUsd: number }
  | { k: "left_for"; sessionId: string; how: "cleared" | "copied" | "went_back" }
  /** Lines already read that no longer count (a reply retracted). */
  | { k: "retract"; lines: number[] }
  /** Running totals of the whole conversation (Codex): they replace what was added up from single replies. */
  | { k: "totals"; input: number; cacheRead: number; output: number }
  /** The conversation went back: everything after line `toLine` is no longer part of it. */
  | { k: "rewind"; toLine: number }
  | { k: "helper_event"; helperId: string; what: "failed" | "started" | "stopped" | "succeeded" | "other"; purpose?: string; at?: number; /** Its place: `/root/reader/writer` was started by `/root/reader`. */ path?: string }
  | { k: "copied_from"; sessionId: string; at?: number }

/** A file a call names, as the agent's own fields say it (`work.ts` has the public form). */
export interface FactFile {
  path: string
  how?: "changed" | "made" | "moved" | "removed"
  from?: string
}

/**
 * What a line says about work done: file tools, commands, waits for the person, turns, folders. Kept apart
 * from `Happening`s, which are for showing: these carry whole paths and exact times, and only `work.ts` reads them.
 */
export type WorkFact =
  /** The conversation began (Codex says so; Claude Code's first line stands for it). */
  | { f: "began"; at?: number }
  | { f: "folder"; folder: string; why: "first" | "given" | "moved" | "worktree" }
  | { f: "file"; callId: string; tool: string; folder?: string; at?: number; files: FactFile[]; more?: boolean }
  | { f: "command"; callId: string; tool: string; folder?: string; at?: number; command: string }
  /** The call was answered. `files`, when there, replace those the call named. `task`: it goes on in the background under this id. */
  | { f: "answer"; callId: string; at?: number; state: "done" | "failed" | "not_run" | "stopped"; files?: FactFile[]; more?: boolean; folder?: string; task?: string; lastsMs?: number }
  /** Background work ended. `after`: only believed from that long after it began (`lastsMs` of its answer). */
  | { f: "ended"; task: string; at?: number; state: "done" | "failed" | "not_said" | "stopped"; ranOut?: boolean }
  /** A helper or a workflow: started by a call, and known by an id once its answer (or the file) tells it. */
  | { f: "starts"; callId: string }
  | { f: "helper"; id: string; callId?: string; workflow?: boolean }
  /** The agent waits for the person from here, until `waited`. */
  | { f: "waits"; callId: string; at?: number }
  /** `from`: when the wait began, where no `waits` could say so in time (a permission: only its refusal shows it). */
  | { f: "waited"; callId: string; at?: number; from?: number }
  /** The agent is at work: a turn is open, whether or not a line said it began. */
  | { f: "active" }
  | { f: "turn"; at?: number }
  /** `ms`: as the agent wrote it down. `waitsIn`: waits for the person are still in it. */
  | { f: "turn_over"; at?: number; ms?: number; waitsIn?: boolean; how: "ended" | "stopped" }

/** What a line reader hands on for one line. `at` is the line's own time, when it has one. */
export interface LineRead {
  happenings: Happening[]
  at?: number
  /** The line is part of the conversation (not a note): it counts as activity. */
  activity: boolean
  /** Only when the reader was asked for work. */
  work?: WorkFact[]
  /** The same: what it says about MCP servers' calls. */
  tools?: ToolFact[]
  /** The line was copied from the conversation this one was made from. */
  copied?: boolean
}

export interface LineReader {
  read(obj: unknown, lineNo: number): LineRead
}

// ---- small helpers shared by both line readers ----

export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}
export function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined
}
export function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined
}
export function timeOf(v: unknown): number | undefined {
  if (typeof v !== "string") return undefined
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : undefined
}
export function baseName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length ? parts[parts.length - 1]! : p
}
/** A path shown relative to the folder when it is inside it. */
export function shortPath(p: string, folder?: string): string {
  if (folder && p.startsWith(folder.endsWith("/") ? folder : folder + "/")) return p.slice(folder.length).replace(/^\/+/, "")
  return p
}
/**
 * A terminal's words without its codes: the control sequences and command strings of ECMA-48 (5.4: `ESC [`, parameters 3/0 to 3/15, intermediates
 * 2/0 to 2/15, a final 4/0 to 7/14; 8.3.89: `ESC ]` up to `ESC \`, for which terminals take the bell too).
 */
export function withoutTerminalCodes(s: string): string {
  return s.replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/g, "")
}
/**
 * A path as the agent named it, made absolute: joined to its folder when relative. Empty and `.` parts go; `..` stays,
 * for what it means depends on links, and nothing here looks at the disk. Undefined: no path a system would take.
 */
export function wholePath(p: unknown, folder: string | undefined, maxChars: number): string | undefined {
  if (typeof p !== "string" || !p || p.includes("\0")) return undefined
  const windows = /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\")
  if (!p.startsWith("/") && !windows && !folder) return undefined
  const whole = p.startsWith("/") || windows ? p : `${folder}/${p}`
  const out = whole.startsWith("/") ? "/" + whole.split("/").filter((x) => x !== "" && x !== ".").join("/") : whole
  return out.length > maxChars ? undefined : out
}
/** The first line of a text, without surrounding space. */
export function firstLine(s: string): string {
  const t = s.trim()
  const i = t.indexOf("\n")
  return i < 0 ? t : t.slice(0, i).trim()
}

/** The text blocks of an answer or a message, one below the other. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.flatMap((b) => (isObj(b) && b.type === "text" ? (str(b.text) ?? "") : "")).filter((t) => t !== "").join("\n")
}

/** A unified diff of one file, as `diff -u` and git write it: its places with their lines, and how many came and went. */
export function hunksFromDiff(diff: string): { hunks: FileChange["hunks"]; added: number; removed: number } {
  const hunks: FileChange["hunks"] = []
  for (const l of diff.replace(/\n$/, "").split("\n")) {
    if (l.startsWith("@@")) hunks.push({ header: l, lines: [] })
    else if (hunks.length === 0 && /^(?:---|\+\+\+) /.test(l)) continue // the head; further down it is a line that begins so itself
    else if (/^[ +-]/.test(l)) {
      if (hunks.length === 0) hunks.push({ header: "@@", lines: [] })
      hunks.at(-1)!.lines.push(l)
    } else if (l === "") hunks.at(-1)?.lines.push(" ") // an empty line that stayed, whose space somebody took off
  }
  const beginning = (sign: string): number => hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(sign)).length, 0)
  return { hunks, added: beginning("+"), removed: beginning("-") }
}

/** Caps a change to `CHANGE_LIMITS`, `cut` set when anything was left out. */
export function capChange(c: FileChange): FileChange {
  let left = CHANGE_LIMITS.lines
  let cut = c.cut
  const hunks: FileChange["hunks"] = []
  for (const h of c.hunks) {
    if (hunks.length >= CHANGE_LIMITS.hunks || left <= 0) {
      cut = true
      break
    }
    const lines = h.lines.slice(0, left)
    if (lines.length < h.lines.length) cut = true
    left -= lines.length
    hunks.push({ header: h.header, lines })
  }
  return { path: c.path, added: c.added, removed: c.removed, hunks, cut }
}

/** A chart: any MCP server's tool `chart` that is given a `spec` (`ChatEntry`). Undefined: an ordinary step. */
export function chartOf(tool: string | undefined, args: Record<string, unknown>): CallInput | undefined {
  if (tool !== "chart" || !("spec" in args)) return undefined
  const title = str(args.title) ?? str(args.description)
  return { work: "other", summary: "Drew a chart", chart: { spec: args.spec, ...(title !== undefined ? { title } : {}) } }
}
