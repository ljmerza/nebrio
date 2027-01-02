/**
 * What this part needs of others, typed here by the one who asks; `program/src/server.ts` shows who gives each. `undefined` as an answer always means "not
 * known". The tests have a stand-in for each (`test/helpers/world.ts`).
 *
 * Nothing reported here holds a session's words, a command, a path or an error's message (SAFETY VS-19): only kinds, fixed words, counts
 * and the class names of errors.
 */
import type { BoardRow, LookupResult, RefusalOf, RepoFacts, SealedWaiting, TerminalMenu } from "../../codec/src/index.ts"
import type { AccountPlaces, ConversationAt, LastStep, SaidHelper, SessionTimes, TasksSaid, ToolCallsSaid } from "../../conversations/src/index.ts"
import type { Parts } from "./sessions.ts"

export type { BackgroundTask, ConversationAt, Conversations, LastStep, TaskEnd, TaskKind, TasksSaid, Said, SaidHelper, SaidTurn, SessionTimes, ToolCallsSaid } from "../../conversations/src/index.ts"

export type AgentKind = "claude_code" | "codex"

/** Milliseconds since 1970 on the server's clock. */
export interface Clock {
  now(): number
}

/** Calls `fn` once after `ms`; what it gives back cancels that. */
export interface Timer {
  after(ms: number, fn: () => void): () => void
}

// ---- The agents' folders and accounts

/** The folders the agents use by themselves (`~/.claude`, `~/.codex`, or where their variables say). */
export interface AgentFolders {
  claude: string[]
  codex: string[]
}

export interface AccountsSource extends AccountPlaces {
  /** The account new sessions start with. */
  inUseId?(agent: AgentKind): string | undefined
}

// ---- The conversations: `ConversationFiles` is both

export interface TimesSource {
  /** Tells at once, then after each change. Returns how to stop. */
  watchTimes(at: ConversationAt, told: (times: SessionTimes) => void): () => void
}

export interface ToolCallsSource {
  /** Whole each time: at once when read, then after each change. Returns how to stop. */
  watchToolCalls(at: ConversationAt, told: (said: ToolCallsSaid) => void): () => void
  /** The same, once. Null: no such file. */
  lookToolCalls(at: ConversationAt): Promise<ToolCallsSaid | null>
}

/** Everything that runs beside a session's turn, as its files say it. */
export interface TasksSource {
  /** Whole each time: at once when read, then after each change. Returns how to stop. */
  watchTasks(at: ConversationAt, told: (said: TasksSaid) => void): () => void
  /** The same, once. Null: no such file. */
  lookTasks(at: ConversationAt): Promise<TasksSaid | null>
}

/** What others did last, from their own conversations: the conversations' `LastSteps` is one. Undefined: it can't be seen. */
export interface StepsSource {
  ofProgram(agent: AgentKind, sessionId: string): Promise<LastStep | undefined>
  ofHelper(at: ConversationAt, helperId: string): Promise<LastStep | undefined>
}

/** A session that is off the list, as the history has it: the conversations' `Finder` is one. */
export interface PastSessions {
  lookup(sessionId: string): Promise<LookupResult>
}

/** The helpers' rows of a board, with what each did last and used: the conversations' `BoardHelpers` is one. */
export interface HelperRows {
  rows(session: ConversationAt, helpers: readonly SaidHelper[], o: { paidElsewhere?: boolean }): Promise<{ rows: Extract<BoardRow, { kind: "helper" }>[]; total: number }>
}

/** Whose use is asked for: a session's, with all its helpers. */
export interface UseOf {
  /** The session's conversation. */
  at: ConversationAt
  /** The helpers its file names (Codex keeps each as a conversation of its own). */
  helpers?: string[]
  /** Helpers of other sessions whose use counts with it: the go-between that brought it (PROTOCOL §11.3). */
  with?: { at: ConversationAt; helperId: string }[]
  /** It runs on a provider that isn't the agent's own: no price is known. */
  paidElsewhere: boolean
}
export interface UseSaid {
  /** Every token of every reply, each reply counted once. */
  tokens: number
  /** At list prices. Absent: no price is known. */
  microUsd?: number
}
/** `conversationUses` in `uses.ts` is one, over the conversations' files. */
export interface UseSource {
  /** Null or undefined: not known. May take its time. */
  use(of: UseOf): Promise<UseSaid | null | undefined>
}

// ---- The files

export interface RepoSource {
  /** The repository a folder is in. Null: in none; undefined: not known (closed, gone, or not readable). */
  repoFacts(folder: string): Promise<RepoFacts | null | undefined>
}

// ---- Isolated sessions

export interface LineSource {
  /** The line of isolated starts as it is now, whole: what goes into the picture's `sealedLine.waiting`. */
  waiting(): readonly SealedWaiting[]
}

/** What the records of isolated sessions say. `SealedRecords` is one, over the storage's folder. */
export interface RecordSource {
  /** As last read, not guarded. The same object as long as the record is the same. */
  get(sessionId: string): Parts["sealed"] | undefined
  /** The task of one a command started: it names the session, whose first message has the server's own words before it. */
  taskOf?(sessionId: string): string | undefined
  /** Looks at these again. Never throws. */
  refresh(sessionIds: Iterable<string>): Promise<void>
  /** The same for one. */
  read(sessionId: string): Promise<void>
}

/** What became of a helper's call that was turned into an isolated session, by its ticket. */
export interface Turned {
  sessionId?: string
  /** Its entry in the line, while it has no session. */
  waitId?: string
}
/**
 * The helpers that only carry an isolated session's report. Known by the agent's own ids (the helper's, or that of the call that started it)
 * and never by a name. `turnedCalls` in `go-betweens.ts` is one, over the storage's tickets.
 */
export interface GoBetweens {
  of(sessionId: string, helper: { helperId: string; callId?: string }): Turned | undefined
}

// ---- The terminals: `TerminalsServer` is one

export interface HeldTerminal {
  terminalId: string
  agent: AgentKind
  /** The agent's process. */
  pid?: number
  folder: string
  startedAt: number
  /** The conversation it was started to begin or pick up, when that was known. */
  startedFor?: string
  cols: number
  rows: number
  screen: ScreenSays
  ended?: { at: number; exitCode?: number; signal?: string }
}
export type ScreenSays =
  | { kind: "starting" }
  /** The agent's box is there and takes typing. */
  | { kind: "box"; working: boolean; words?: string; mode?: string; workingWord?: string }
  /** Something waits for a choice. `which: "permission"`: whether it may do something. */
  | { kind: "menu"; which: string; menu: TerminalMenu }
  /** It waits for something that can't be read. */
  | { kind: "unreadable" }

export interface Terminals {
  list(): HeldTerminal[]
  /** Told after each change to one, with null when it has gone. Returns how to stop. */
  onChange(told: (terminalId: string, now: HeldTerminal | null) => void): () => void
}

/** What the terminals need of this part: `sessionsInTerminals` is it. */
export interface SessionsInTerminals {
  /** The terminal, or why there is none for it, as its channel is refused for it. */
  terminalOf(sessionId: string): { terminalId: string } | { refused: RefusalOf<"gone" | "moved" | "not_controllable"> }
  /** Told when the session a terminal shows became another. Returns how to stop. */
  onOtherSession(terminalId: string, told: (sessionId: string) => void): () => void
}

/** What became of typed words. `not_done`: nothing of them stands; `not_known`: they went in, and what came of them can't be seen. */
export interface Typed {
  outcome: "done" | "not_done" | "not_known"
}
/** The typist, as far as a new name needs it: puts words in the agent's box and sends them. */
export interface Typing {
  say(terminalId: string, words: { text: string }): Promise<Typed>
}

/** Told which session a held terminal shows: the berths keep it, for the next start of the server. */
export interface ShownIn {
  setSession(terminalId: string, sessionId: string | null): void
}

// ---- The owner's log

export type WatchProblem =
  | { kind: "scan_failed"; what: "accounts" | "boot" | "folders" | "jobs" | "process_files" | "processes" | "programs"; errorName: string }
  | { kind: "file_unreadable"; what: "command_file" | "conversation_head" | "job_file" | "process_file" | "pull_requests" | "sealed_record" }
  | { kind: "storage_failed"; what: "awaited" | "kept_messages" | "redirects" | "sessions_state" | "waiting"; why: string }
  | { kind: "summary_refused"; reason: string }
  | { kind: "clock_set_back"; byMs: number }
  | { kind: "part_ignored"; part: string; why: "bad_value" | "unknown_session" }
  | { kind: "conversation_failed"; errorName: string }
  /** The files piece couldn't say a folder's repository, or didn't answer in time. */
  | { kind: "repo_failed"; errorName: string }
  /** How much a session or helper used couldn't be read, or didn't come in time. */
  | { kind: "use_failed"; errorName: string }
  | { kind: "name_failed"; errorName: string }
  /** A job that was to be taken off is still there. */
  | { kind: "job_not_ended"; errorName: string }

export type Report = (p: WatchProblem) => void

/** An error's class name, never its message. */
export function errorName(e: unknown): string {
  if (e instanceof Error) return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(e.name) ? e.name : "Error"
  return typeof e
}

/** `StorageError.why` when it is one, else a fixed word. */
export function storageWhy(e: unknown): string {
  const why = (e as { why?: unknown } | null)?.why
  return typeof why === "string" && /^[a-z_]{1,20}$/.test(why) ? why : "unknown"
}

/** A clock that goes back by more than this was set back; less is the system putting it right. */
const SET_BACK = 1_000
/**
 * The clock as the watcher reads it. `era` grows each time the clock is seen to go back: two pieces of evidence from different eras can't
 * be ordered by their times, only by which came later.
 */
export class Steady {
  #last = -Infinity
  era = 0
  readonly #clock: Clock
  readonly #onSetBack: (byMs: number) => void
  constructor(clock: Clock, onSetBack: (byMs: number) => void = () => {}) {
    this.#clock = clock
    this.#onSetBack = onSetBack
  }
  now(): number {
    const n = this.#clock.now()
    if (n < this.#last - SET_BACK) {
      this.era++
      this.#onSetBack(this.#last - n)
    }
    this.#last = n
    return n
  }
}

/** A time as the files and messages take it. */
export const whole = (at: number): number => Math.max(0, Math.round(at))
