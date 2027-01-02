/**
 * What this part needs of the others and what it gives them, each as narrow as its use. The host hands them in; the tests have a stand-in for
 * each. Nothing here goes over the wire.
 */
import type { AwaitedList, AwaitedState, Caution, SetupChange, SetupFile } from "../../codec/src/index.ts"

export type { Clock, Timer } from "../../codec/src/index.ts"

export type AgentName = "claude_code" | "codex"

// ---- the sessions ----

/** What an agent says of itself while it works. Text is as the agent wrote it: whoever shows it guards it. */
export type AgentNews = { agent: AgentName; sessionId: string; at: number; pid?: number; terminalId?: string; folder?: string; path?: string } & (
  | { kind: "began"; how: "cleared" | "condensed" | "new" | "picked_up"; model?: string }
  | { kind: "turn_began" }
  | { kind: "step"; tool: string; summary: string; helperId?: string }
  /** `wall`: the agent couldn't be answered because a limit was reached. */
  | { kind: "turn_ended"; how: "done" | "failed" | "stopped" | "wall"; by?: "agent_software" | "other_session" | "person"; watching?: boolean }
  | { kind: "helper_ended"; helperId: string }
  | { kind: "left" }
)

/** The calls to MCP servers that run in a session. Only names, ids and times: never what a call was given or gave back. */
export type ToolCallNews = { agent: AgentName; sessionId: string; at: number; pid?: number; terminalId?: string; path?: string } & (
  | { kind: "begins"; callId: string; name: ToolName; helperId?: string }
  | { kind: "ended"; callId: string }
  /** All that run now; what isn't named here doesn't. */
  | { kind: "now"; calls: { callId: string; name: ToolName; startedAt: number; helperId?: string }[] }
  /** It can't be told what runs: that isn't "none". */
  | { kind: "not_known" }
)
export interface ToolName {
  server: string
  tool: string
}

/** A helper that runs, as one of the things its session waits for (PROTOCOL §11.18). */
export interface HelperNow {
  kind: "helper"
  helperId: string
  /** What Codex calls it. Absent: it hasn't said. */
  name?: string
  /** Absent: not known. */
  startedAt?: number
  /** The helper that set it going; absent: the session itself, or not known. */
  under?: string
}
export type HelperEnd = Exclude<AwaitedState, "running" | "asks_you" | "in_line">
/** The helpers a session waits for: a set by their ids, never a count. Not in it: steps and ends for the board, which come as `AgentNews`. */
export type HelperNews = { agent: "codex"; sessionId: string; at: number } & (
  /** It runs, or more is known of one that does. One that has ended can be given work again. */
  | { kind: "runs"; helper: HelperNow }
  | { kind: "ended"; helperId: string; how: HelperEnd }
  /** All that run now; what isn't named here doesn't. */
  | { kind: "now"; helpers: HelperNow[] }
  /** It can't be told who runs: that isn't "none". */
  | { kind: "not_known" }
)

export interface SessionsHear {
  hear(news: AgentNews): void
  hearToolCall?(news: ToolCallNews): void
  hearHelpers?(news: HelperNews): void
}

// ---- the asks ----

/** What Codex asks. */
export type AgentAsk = { agent: "codex"; sessionId: string; callId: string; at: number; helperId?: string } & (
  | { kind: "run"; command: string; folder?: string; reason?: string }
  | { kind: "edit"; changes: { path: string; diff: string }[]; reason?: string }
  /** More rights than the sandbox gives: what, in the agent's words. */
  | { kind: "rights"; what: string; reason?: string }
  | { kind: "question"; questions: AgentQuestion[] }
  /** An MCP server wants something from the person. */
  | { kind: "tool_server"; server: string; message: string }
)

export interface AgentQuestion {
  id: string
  header?: string
  question: string
  options?: { label: string; description?: string }[]
  multiple?: boolean
  /** Words of the person's own are allowed besides the options. */
  freeWords?: boolean
  secret?: boolean
}

export type AgentReply =
  | { kind: "allow" }
  /** Allowed, and the agent itself is to stop asking for the same; the server never writes a rule. */
  | { kind: "allow_always" }
  | { kind: "refuse"; words?: string }
  | { kind: "answers"; answers: Record<string, string[]> }
  /** No, and the turn is to stop with it. */
  | { kind: "cancel" }

export interface Desk {
  /** `answer` is called at most once. The handle says when Codex stopped waiting. */
  agentAsked(ask: AgentAsk, answer: (reply: AgentReply) => void): { gone(how: "agent" | "turn_ended"): void }
}

// ---- the terminals ----

/** To show a session in a terminal the server holds. */
export interface TerminalStarter {
  start(req: { agent: "codex"; folder: string; program: string; args?: string[]; env?: Record<string, string>; startedFor?: string }): Promise<{ terminalId: string; pid?: number }>
  end(terminalId: string): boolean
}

// ---- the accounts ----

/** The variables that say with which of an agent's folders its program runs. Empty: its usual one. */
export type FolderEnv = Record<string, string>
export interface Program {
  command: string
  argsBefore?: string[]
}

/** Whose sign-in a folder holds, as the agent itself says; never more of an address than its covered half. */
export type Answer = { kind: "signed_in"; whose?: string; plan?: string } | { kind: "signed_out" } | { kind: "not_known"; says: string }
/** Why no account can be added here. */
export interface CannotAdd {
  why: "managed" | "not_installed" | "too_old"
  says: string
}

/** What the accounts ask of one agent's program. */
export interface AccountAgent {
  readonly agent: AgentName
  readonly word: string
  /** The variable that names the agent's folder. */
  readonly variable: string
  readonly usualFolder: string
  cannot(): Promise<CannotAdd | undefined>
  ask(env: FolderEnv, timeoutMs: number): Promise<Answer>
  signIn(): { program: Program; args: string[]; env: FolderEnv; hosts: readonly string[] } | undefined
  signOut(env: FolderEnv, timeoutMs: number): Promise<void>
}

/** What is known of Codex's accounts. */
export interface AccountsPort {
  /** The account in use at this moment, or the one named; undefined: that one was removed. `env` is empty for the usual folder. */
  startWith(agent: "codex", accountId?: string): { accountId: string; folder: string; usual: boolean; env: Record<string, string> } | undefined
  folders(agent: "codex"): { accountId: string; usual: boolean; removed: boolean }[]
}

/** The sign-in of the isolated sessions, as the accounts use it. */
export interface IsolatedBox {
  /** Undefined: this agent has none here. */
  can(agent: AgentName): Promise<{ ok: true } | { ok: false; says: string } | undefined>
  signIn(agent: AgentName): Promise<{ volume: string; program: Program; args: string[]; env: FolderEnv }>
  ask(agent: AgentName, timeoutMs?: number): Promise<Answer | { kind: "not_made" }>
}

// ---- the isolated sessions ----

/** How far a container of Codex's reaches. `signing_in`: only `hosts`, carried unopened. */
export type BoxReach = "home_network" | "internet_only" | "maker_only" | "nothing" | "signing_in"

export interface BoxRun {
  /** The volume with the sign-in. Only its one file is mounted, in Codex's folder at `at`. */
  volume: string
  at: string
  /**
   * What is laid into Codex's folder before it first runs there. The folder is a volume of the session's alone (`nebrio-box-home-<session>`), the same
   * one again when it is picked up; without a `session` an empty one that goes with the container. Only what isn't there is made: nothing is written
   * over, and no link followed.
   */
  own: { dirs: readonly string[]; files: Readonly<Record<string, string>> }
  env: Record<string, string>
  /** The words after `codex`, which is started by its own path as its maker ships it. */
  args: readonly string[]
  /** In a terminal, or with its input and output as they are. */
  terminal: boolean
  reach: BoxReach
  hosts?: readonly string[]
  /** The session that has been made ready: its folders, its door, its limits, its volume. Absent: nothing of anybody's is mounted. */
  session?: string
}

/** How Codex named the conversation of an isolated session. */
export interface NamedInside {
  /** Codex's own id, by which the session is known from now on: it names the folder the copy goes to. */
  sessionId: string
  /** Its file, from Codex's folder on (`sessions/…`). Absent: Codex didn't say, or named another place; then it is the one whose name ends with the id. */
  file?: string
}

/** The one place that speaks to the container program. */
export interface BoxContainers {
  /** Whether Codex can run in a container now, and else why not; undefined: there are no isolated sessions on this computer. */
  can(): Promise<{ ok: true } | { ok: false; says: string } | undefined>
  /** What the volume with the sign-in of the isolated sessions is called: it is made and deleted by this name alone. */
  readonly name: string
  /** Null: the container program didn't say. */
  volume(what: "delete" | "look" | "make", name: string): Promise<"not_there" | "there" | null>
  /** Makes the container ready, and says what to run here to be at Codex's input and output. */
  open(r: BoxRun): Promise<OpenedBox>
}
export interface OpenedBox {
  program: Program
  args: string[]
  env: FolderEnv
  /**
   * Codex has named itself: from now on this one conversation is copied from the session's volume to `less-reach/<sessionId>/agent/`, as it grows, and
   * nothing else of that volume. Its file may come only with the first turn. True: that has begun, and what there is can be read. Asked again after false.
   */
  named(at: NamedInside): Promise<boolean>
  /** Copies what is left of the conversation and takes the container away; harmless when done twice. */
  end(): Promise<void>
}

/** Whether the conversation of an isolated session that runs can be read. */
export type ConversationInside = { readable: true } | { readable: false; says: string }

export type TakenAway = { ok: true; already: boolean; signedOut: boolean; says: string } | { ok: false; says: string }

// ---- Claude Code's program ----

/**
 * Claude Code's own program, given by the piece that drives it: nothing here looks for it. `run` is for its commands that change its own setup; what they
 * print isn't given back, because some print values.
 */
export interface ClaudeProgram {
  /** Undefined: it isn't installed here. */
  program(): Promise<(Program & { env?: FolderEnv }) | undefined>
  run(words: readonly string[], o: { folder: string; timeoutMs: number }): Promise<{ code: number | null }>
}

// ---- the setup pages: reading the agents' files, and judging a change ----

export type Path = readonly (string | number)[]
export interface Edit {
  /** A place in a list that is as long as the list: at its end. */
  path: Path
  /** Absent: it is taken out. */
  value?: unknown
}
/** One piece of a text put in the place of another. */
export interface Span {
  from: number
  to: number
  put: string
}

/** Reads one kind of settings text, and says which pieces of it change. The one for JSON knows comments. */
export interface TextEditor {
  /** What it means. Throws when it can't be read whole. An empty text is an empty table. */
  read(text: string): Record<string, unknown>
  /** The spans that make `edits`, in the text's own style, touching nothing else. */
  spans(text: string, edits: readonly Edit[]): Span[]
}
export interface TextEditors {
  json: TextEditor
  toml: TextEditor
}

/** A cover as the page showed it, and what it stands for. */
export interface Cover {
  cover: string
  /** Where the text with the cover in it stands. */
  path: Path
  /** The piece of that text the cover took the place of. */
  hides: string
}

/** What the reader of the setup pages knows of a file. The same reader made the page the person sees. */
export interface SetupReading {
  /** Every cover of this file, numbered as when it was read for the page. */
  covers(agent: AgentName, level: SetupFile["level"], file: string, text: string): Cover[]
  /** Where the thing a change speaks of stands, or would stand, in the level's settings; undefined: that isn't known. */
  place(agent: AgentName, level: SetupFile["level"], of: PlaceOf, text: string): Path | undefined
}
export type PlaceOf =
  | { what: "rule"; id: string }
  | { what: "skill"; name: string }
  | { what: "plugin_option"; id: string; key: string }
  | { what: "everyday"; key: string; model?: string }

/** What a change comes to, so that it can be judged whole. */
export interface Judged {
  agent: AgentName
  level: SetupFile["level"]
  /** Absent: an undo. */
  change?: SetupChange
  folder?: string
  /** The settings file before and after; absent where the agent's own command makes the change. */
  file?: { path: string; before: Record<string, unknown>; after: Record<string, unknown> }
}
export type Verdict =
  | { kind: "fine" }
  /** Never from a device, whatever was agreed to. */
  | { kind: "forbidden"; says: string; field?: string }
  /** Only with a yes to exactly this. */
  | { kind: "ask"; says: string; confirmation: { says: string; command?: string } }
/** Whoever judges setup changes. Asked for every change and every undo, on what would really be written. */
export type Judge = (j: Judged) => Verdict

/** The last changes of an agent's settings, newest last. */
export interface SetupHistory {
  last(agent: AgentName): Promise<PastChange | undefined>
  add(agent: AgentName, c: PastChange): Promise<void>
  /** The last one was undone. */
  dropLast(agent: AgentName): Promise<void>
  /** A change was made that can't be taken back: what came before it isn't the last change any more. */
  clear(agent: AgentName): Promise<void>
}
export interface PastChange {
  at: number
  deviceId: string
  path: string
  /** The file as it was, every secret covered. */
  before: string
  afterSha256: string
  summary: string
}

// ---- what this part gives ----

export interface CodexBegin {
  folder: string
  model?: string
  effort?: string
  caution: Caution
  /** Pick up this conversation, or copy it (fork) up to an entry. */
  pickUp?: string
  branchOf?: { sessionId: string; upTo?: string }
  /** Words put before the conversation without running the model (a hand-over from the other agent). */
  background?: string
  /** Also show it in a terminal the server holds, so the person can open it at the computer. */
  showInTerminal: boolean
}

export type CodexOutcome = { outcome: "done" } | { outcome: "not_done"; why: string } | { outcome: "not_known"; why: string }

export interface Codex {
  /** Whether Codex can run here now, in plain words for what is missing. */
  ready(): Promise<{ ready: true; version: string } | { ready: false; says: string }>
  /** Starts or picks up a thread. Resolves once Codex has given its id. */
  start(o: CodexBegin): Promise<{ sessionId: string; terminalId?: string }>
  /** Whether this server can drive the session through Codex's server (it holds or joined the thread). */
  drives(sessionId: string): boolean
  send(sessionId: string, words: string, files: string[]): Promise<CodexOutcome & { queued?: boolean }>
  stop(sessionId: string): Promise<CodexOutcome>
  setModel(sessionId: string, model: string | null, effort: string | null): Promise<CodexOutcome & { turnUnderway?: "follows" | "keeps_old" }>
  setCaution(sessionId: string, caution: Caution): Promise<CodexOutcome>
  rename(sessionId: string, name: string): Promise<CodexOutcome>
  /** Lets go of the thread; Codex keeps its conversation. */
  end(sessionId: string): Promise<CodexOutcome>
  onNews(told: (news: AgentNews) => void): () => void
  /** What can't be told of any of its sessions, for `AwaitedList.cantSee`: neither the summary nor the state says it. */
  readonly cantSee: AwaitedList["cantSee"]
}
