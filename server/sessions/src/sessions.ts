/** What this part gives the others: the sessions, whole, and the ways the others tell it something. */
import type { Ask, Caution, QueuedMessage, SessionActivity, SessionMove, SessionStop, SessionSummary } from "../../codec/src/index.ts"
import type { AgentKind, ConversationAt } from "./ports.ts"

/**
 * What the agents say themselves (the asks from the hooks, Codex's part from its own server), handed in with `hear`. In any order, twice or
 * never: the end is the same.
 */
export type AgentNews = { agent: AgentKind; sessionId: string; at: number; pid?: number; terminalId?: string; folder?: string; path?: string } & (
  | { kind: "began"; how: "cleared" | "condensed" | "new" | "picked_up"; model?: string }
  | { kind: "turn_began" }
  | { kind: "step"; tool: string; summary: string; helperId?: string }
  | { kind: "turn_ended"; how: "done" | "failed" | "stopped"; by?: "agent_software" | "other_session" | "person" }
  | { kind: "helper_ended"; helperId: string }
  | { kind: "left" }
)

/** `mcp__<server>__<tool>` as Claude Code's hooks have it, or both apart, as Codex says them. */
export type ToolCallName = string | { server: string; tool: string }

/**
 * What is heard of a call to an MCP server from the hooks and from Codex's own server, handed in with `hearToolCall`. `callId` is the
 * agent's own. In any order, twice or never. The turn's and a helper's end, a clear and the program's end are told with `hear`.
 */
export type ToolCallNews = { agent: AgentKind; sessionId: string; at: number; pid?: number; terminalId?: string; path?: string } & (
  /** The hook before a call. Of any tool: one that is no MCP server's is passed over. */
  | { kind: "begins"; callId: string; name: ToolCallName; helperId?: string }
  /** A question about this very call is open. */
  | { kind: "waits"; callId: string }
  /** The person allowed it (or a rule given then). A no is `ended`. */
  | { kind: "yes"; callId: string }
  /**
   * The hook after a call, or that it failed or was refused. `text`: the first text of the answer, and only of a good one: that hook comes
   * also when the call is only moved to the background, and then begins with the agent's sentence about it. It is read for that sentence
   * alone and kept nowhere.
   */
  | { kind: "ended"; callId: string; text?: string }
  /** The agent was asked to stop this task and did: no other word of it follows. */
  | { kind: "task_ended"; taskId: string }
  /** The calls among the tasks that run, as the hook at a stop lists them: all of them, also when there is none. Whoever hands the whole list to `hearTasks` needs this no more. */
  | { kind: "tasks"; tasks: { taskId: string; server: string; tool: string }[] }
  /** All that run, from an agent's own server (Codex, after a start or picking up). Only from then on is anything said of its calls. */
  | { kind: "now"; calls: { callId: string; name: ToolCallName; startedAt: number; helperId?: string }[] }
  /** That can't be told any more: its server went away. */
  | { kind: "not_known" }
)

/** One entry of the list a hook gives at a stop (`background_tasks`), as the agent wrote it. */
export interface ListedTask {
  taskId: string
  /** The agent's own word for its kind: `subagent`, `workflow`, `shell`, `monitor`, `MCP task`… One nobody knows is passed over. */
  type: string
  status?: string
  description?: string
  command?: string
  server?: string
  tool?: string
}

/**
 * The whole list of what runs in the background, as the hook at a stop gives it, handed in with `hearTasks`. Where `tasks` is missing nothing is
 * known of what runs; only an empty list says that nothing does. In any order, late, twice or never.
 */
export interface TasksNews {
  agent: AgentKind
  sessionId: string
  at: number
  pid?: number
  terminalId?: string
  path?: string
  /** Whose stop it was, when a helper's. */
  helperId?: string
  tasks?: ListedTask[]
}

/** The parts of a session's card another part owns, given with `part`. */
export interface Parts {
  asks: Ask[]
  queue: QueuedMessage[]
  stop: SessionStop
  goOnSwitch: boolean
  refusedCalls: number
  provider: { id: string; name: string }
  caution: Caution
  canEditQueued: boolean
  modelFrom: "by_hand" | "standard"
  /** The account a session was started with, for as long as no file of its own says it: a new one of Codex's has none. */
  accountId: string
  sealed: NonNullable<SessionSummary["sealed"]>
  /**
   * The isolated sessions' piece's own word for how one ended: the board shows it, and without it the board says only what can be told from
   * here. `finished`: done, and nothing more was asked. The board has no word of its own for it: `done`.
   * `says`: the sentence for what ended it, where something broke or was changed from outside. It stands as the reason on the card.
   */
  sealedEnd: { how: "computer_full" | "done" | "failed" | "finished" | "gave_way" | "memory_used_up" | "room_used_up" | "server_lost" | "stopped" | "timed_out"; at: number; says?: string }
  /**
   * What changes while an isolated session runs and stands in no record, or gets there later: when it ends by itself, how much more time it
   * may have, what the door has counted, who waits for it, what it takes of the disk. Whole each time; what it took stays there after its end.
   */
  sealedRun: Pick<Parts["sealed"], "finishesAt" | "inPlaceOf" | "makerUnread" | "moreMinutes" | "reached" | "room" | "tried">
}

/** One session, listed. */
export interface Known {
  id: string
  at: ConversationAt | null
  summary: SessionSummary
  /** There while it is at work or waits for the person. */
  activity?: SessionActivity
  terminalId?: string
  pid?: number
  /** For a background job: the agent's own id for it. */
  jobId?: string
}

export interface Sessions {
  hear(news: AgentNews): void
  hearToolCall(news: ToolCallNews): void
  hearTasks(news: TasksNews): void
  get(sessionId: string): Known | undefined
  list(): Known[]
  onChange(told: (sessionId: string, now: Known | null) => void): () => void
  /** The last value given for a part stands until that piece gives another; null takes it away. */
  part<K extends keyof Parts>(sessionId: string, part: K, value: Parts[K] | null): void
  /** Where a session went, or null. Follows moves to the newest. */
  movedTo(sessionId: string): SessionMove | null
  move(from: string, move: SessionMove): Promise<void>
  takeOff(sessionId: string): Promise<void>
}

/** A session by its id, or by the terminal it was started in when nobody knows its id yet. */
export type StartedWho = { sessionId: string } | { terminalId: string }

/** Where the watcher puts what it knows: the live core's `Picture` is this. */
export interface PictureSink {
  setSession(session: SessionSummary): void
  setActivity(sessionId: string, activity: SessionActivity): boolean
  removeSession(sessionId: string, gone: { why: "deleted" | "ended" | "taken_off" } | { why: "moved"; moved: SessionMove }): boolean
}
