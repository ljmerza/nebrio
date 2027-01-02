/**
 * What this part needs of the others and what it gives them, each as narrow as its use. The host hands them in; the tests have a stand-in
 * for each. Nothing here goes over the wire.
 */
import type { TaskKind } from "../../conversations/src/index.ts"
import type { Ask, QueuedMessage, SessionActivity, SessionMove, SessionSummary } from "../../codec/src/index.ts"

export type { HeldTerminal, ScreenSays, Terminals } from "../../terminals/src/index.ts"

// ---- the sessions ----

/** What an agent says of itself while it works, as a hook or Codex's own server tells it. */
export type AgentNews = { agent: "claude_code" | "codex"; sessionId: string; at: number; pid?: number; terminalId?: string; folder?: string; path?: string } & (
  | { kind: "began"; how: "cleared" | "condensed" | "new" | "picked_up"; model?: string }
  | { kind: "turn_began" }
  | { kind: "step"; tool: string; summary: string; helperId?: string }
  | { kind: "turn_ended"; how: "done" | "failed" | "stopped"; by?: "agent_software" | "other_session" | "person"; tasks?: ListedTask[] }
  | { kind: "helper_ended"; helperId: string; tasks?: ListedTask[] }
  /** A helper wanted to end and was sent back. */
  | { kind: "helper_goes_on"; helperId: string; tasks?: ListedTask[] }
  | { kind: "left" }
)

/**
 * One entry of the list Claude Code brings at a stop, its own and a helper's: what runs in the whole session at that moment (DESIGN §10.31). Handed on
 * as it is and judged by the sessions' piece. `tasks` is absent where there was no list or one that can't be read whole: that isn't an empty one.
 * The words are the agent's own, not guarded: secrets may be in them.
 */
export interface ListedTask {
  /** The agent's own number; a helper's is its `helperId`. */
  taskId: string
  /** `command`: up to 2.1.328 a watch, too. `other`: a kind this version doesn't know. */
  kind: TaskKind | "other"
  /** Not said to be over. A helper lists itself so even at its real end. */
  runs: boolean
  description?: string
  command?: string
  /** A workflow's. */
  name?: string
  /** A helper's. */
  agentType?: string
  /** Of an MCP server's call. */
  server?: string
  tool?: string
}

export interface Known {
  id: string
  summary: SessionSummary
  activity?: SessionActivity
  terminalId?: string
  pid?: number
  /** For a background job: the agent's own id for it. */
  jobId?: string
}

/** The parts of a session's summary that are this part's. The last value given stands until another is; null takes it away. */
export interface Parts {
  asks: Ask[]
  queue: QueuedMessage[]
  refusedCalls: number
  canEditQueued: boolean
}

export interface Sessions {
  hear(news: AgentNews): void
  get(sessionId: string): Known | undefined
  list(): Known[]
  onChange(told: (sessionId: string, now: Known | null) => void): () => void
  part<K extends keyof Parts>(sessionId: string, part: K, value: Parts[K] | null): void
  /** Where a session went, or null. Follows moves to the newest. */
  movedTo(sessionId: string): SessionMove | null
  /** The session this one began from by a clear, and when; null for any other. */
  clearedFrom?(sessionId: string): { from: string; at: number } | null
}

// ---- where a look-up leads (the piece for files and web) ----

export interface Folders {
  /**
   * Where a look-up at `path` really leads, every link followed. Null, a failure too, means that the person is asked: nothing is there, it can't be
   * told, or it touches a closed place (LISTS 1) or a secret name (LISTS 2). Of a folder that is searched by what is in its files (`reads`) all that
   * lies beneath counts.
   */
  looksInto(sessionId: string, look: { path: string; folder?: string; reads: boolean }): Promise<LookPlace | null>
}

export interface LookPlace {
  /** The folder itself, or the one the file lies in: what a yes would be for, with all beneath it. */
  within: string
  /** The home folder or one above it: a yes for that would be one to everything, and is never offered. */
  tooWide: boolean
}

// ---- the settings a session runs with (whoever starts it) ----

/** Which files Claude Code takes a session's permission rules from. Each is absent where the session hasn't got it: an isolated one has only `handedIn`. */
export interface RuleFiles {
  /** The agent's configuration folder it runs with, its account's (DESIGN §10.5). */
  agentFolder?: string
  /** The folder it works in, whose `.claude` counts. */
  projectFolder?: string
  /** The server's own settings file, given at the start. */
  handedIn?: string
}

// ---- Codex's own server ----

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
  /** The answer is a secret: its words go to the agent and nowhere else. */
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

export type CodexOutcome = { outcome: "done" } | { outcome: "not_done"; why: string } | { outcome: "not_known"; why: string }

export interface Codex {
  /** Whether this server can drive the session through Codex's server. */
  drives(sessionId: string): boolean
  send(sessionId: string, words: string, files: string[]): Promise<CodexOutcome & { queued?: boolean }>
  stop(sessionId: string): Promise<CodexOutcome>
}

// ---- helpers that become isolated sessions ----

export type OutsideWhat = "helper" | "more_work" | "workflow"
export type OutsideNeed = "docker" | "home_network" | "real_folder" | "sign_in"

/** A call the gate holds until it is decided. */
export interface HeldCall {
  sessionId: string
  /** The agent's own id of the call: the same call asked twice is one. */
  callId: string
  /** The helper that asks; absent: the main agent. */
  askedBy?: string
  tool: "Agent" | "SendMessage" | "Workflow"
  input: Record<string, unknown>
  folder?: string
  /** The session's conversation file, in which the agent program lists its helper types. */
  conversation?: string
  /** For `SendMessage`: what the one it is for is, as far as the hooks saw it. */
  to?: "go_between" | "let_out" | "not_known" | "only_reads"
}

export type Decided =
  /** Nothing to say: it goes on as it is. */
  | { kind: "goes_on" }
  /** It goes on as it is, and the helper is held to reading. */
  | { kind: "only_reads" }
  /** It becomes an isolated session: `runner` is the type of the small helper that follows it; `model` false where the provider may not have the small one. */
  | { kind: "turned"; ticket: string; runner: string; model: boolean }
  /** The person is asked. `task` is what it would be told, whole. */
  | { kind: "outside"; what: OutsideWhat; need?: OutsideNeed; reason?: string; helperType?: string; task: string }
  /** Not at all, and why. */
  | { kind: "denied"; says: string }

/** How the isolated session in place of a helper stands. */
export interface Standing {
  /** The isolated session as `nebrio isolated watch` names it, once there is one. */
  isolatedId?: string
  /** It has come to an end, or won't begin: the record is final. */
  over: boolean
  /** The server's record, whole, as the asking agent gets it. */
  record: string
  /** How often its go-between was sent back: in a row without a step between, and in all. */
  sentBack: { inARow: number; inAll: number }
}

export interface Turned {
  /** "Always" is on for what starts now: Claude Code is given the gate. Only true for a version that can hold a helper back. */
  on(): boolean
  /** Agents have no workflows at all. */
  workflowsOff(): boolean
  /** A session begins, or goes on under this id: whether "always" holds for it is settled here. */
  begins(sessionId: string, how: "cleared" | "condensed" | "new" | "picked_up"): void
  /** Whether "always" holds for this session: on when it began, and not isolated itself. From memory. */
  holds(sessionId: string): boolean
  decide(call: HeldCall): Promise<Decided>
  /** Binds the ticket to the first helper that comes with it. False: not this session's, lapsed, or another helper's. */
  bind(ticket: string, helper: { sessionId: string; helperId: string }): Promise<boolean>
  /** A helper known from before, from what is kept on disk. */
  known(sessionId: string, helperId: string): { kind: "go_between"; ticket: string } | { kind: "let_out" } | undefined
  /** Whether a helper of this type is one that is left alone because it only reads. */
  onlyReads(sessionId: string, helperType: string): Promise<boolean>
  /** A helper runs on the computer with the person's yes. */
  letOut(sessionId: string, helperId: string, name?: string): Promise<void>
  standing(ticket: string): Standing | undefined
  countSentBack(ticket: string, counts: Standing["sentBack"]): Promise<void>
  /** Its go-between ended without handing the record over: from here on `toHandOver` has it. */
  goBetweenEnded(ticket: string): Promise<void>
  /** Tickets whose go-between has ended and whose record still has to reach the agent that asked: the main one, or a helper. */
  toHandOver(sessionId: string, askedBy?: string): string[]
  given(ticket: string, how: "beside" | "in_place"): Promise<void>
}

// ---- what this part gives ----

export interface Desk {
  /**
   * What Claude Code must be started with to tell this server what happens and to ask through it: the JSON for `--settings`, or null
   * while that is switched off.
   */
  claudeSettings(): Record<string, unknown> | null
  /** Codex's server hands in an ask. `answer` is called at most once. The handle says when Codex stopped waiting. */
  agentAsked(ask: AgentAsk, answer: (reply: AgentReply) => void): { gone(how: "agent" | "turn_ended"): void }
  /** Messages kept for this session go now if they can (after a start, a pick-up, a clear, a trust question answered). */
  flush(sessionId: string): void
  /** Messages kept or waiting for `from` follow to `to` (cleared, gone back, moved). */
  follow(from: string, to: string): void
}
