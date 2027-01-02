/**
 * What this part needs of others, typed here by the one who asks. Each is handed in; without the piece behind it the tests use a fake
 * (`test/fakes.ts`). Absent, or `undefined` as an answer, always means "not known".
 */
import type { ChatEntry, ConversationRef, HistoryItem, SessionMove, SessionSummary } from "../../codec/src/index.ts"
import type { ChatUpdate } from "./chat.ts"
import type { ConversationAt } from "./said.ts"

export interface Clock {
  now(): number
}
export interface Timer {
  /** Calls `fn` once after `ms`; what it gives back cancels that. */
  after(ms: number, fn: () => void): () => void
}

// ---- The live connection

/** What one connection follows: what is sent on it goes out numbered, and only after the answer to the request that opened it. */
export interface Channel {
  send(update: ChatUpdate): void
  /** Told once when it ends: unfollowed, followed anew, or the connection closed. */
  onEnd(ended: () => void): void
  readonly open: boolean
}
/** The one that asks, as a handler gets it. */
export interface Caller {
  /** Opens a channel; one already open under that name ends first. */
  follow(name: string): Channel
  /** Says whether there was one. */
  unfollow(name: string): boolean
}
export type { ConversationRef }

// ---- The accounts: the agents' folders, a list alone

/** One account's folder: the agent's own configuration folder. */
export interface AccountFolder {
  agent: ConversationAt["agent"]
  accountId: string
  /** Its name now; of a removed one the last it had. */
  name: string
  /** Absolute. */
  folder: string
  usual: boolean
  removed: boolean
}
export interface AccountPlaces {
  /** Every folder, removed accounts' too, in an order that stays (the usual one first). */
  folders(agent?: ConversationAt["agent"]): readonly AccountFolder[]
}

// ---- The sessions

/** What the server itself knows of a session that isn't on the list, beside the agent's file. */
export interface KeptOfSession {
  /** The name a person gave it here. */
  name?: string
  /** The task a command started it with: its first message has the server's own words before it. */
  task?: string
  outcome?: HistoryItem["outcome"]
  /** The project's folder, where the conversation's own word for it is a folder of a container's. */
  folder?: string
}

export interface KnownSessions {
  /** The row as the list shows it now; undefined when it isn't on the list. */
  listed(sessionId: string): SessionSummary | undefined
  /** One step only: the app looks the new one up in turn. */
  movedTo(sessionId: string): SessionMove | undefined
  kept(sessionId: string): KeptOfSession | undefined
  /** The session that started this one, as far as it is known. */
  starterOf(sessionId: string): string | undefined
  /**
   * The agent's program that runs this session, and since when. Undefined: none runs. A command left behind by an earlier one can't be
   * told any more.
   */
  runsSince(sessionId: string): number | undefined
  /** The session runs with a provider that isn't the agent's own: then it has neither plan nor list price. */
  paidElsewhere(sessionId: string): boolean
  /** The plan's windows apply to it. */
  usesPlanWindows(sessionId: string): boolean
}

// ---- Look-ups the server makes with the agent: never shown as sessions (SAFETY AS-34)

export interface HiddenLookUps {
  has(sessionId: string): boolean
}

// ---- Helpers that became isolated sessions

/** What a helper's entry says of the isolated session that did its work. */
export type TurnedInto = NonNullable<Extract<ChatEntry, { kind: "helper" }>["turnedInto"]>

/** One helper's call that was turned, as the server knows it. Without a `sessionId`: none was started, or it waits for a place. */
export interface TurnedCall extends TurnedInto {
  /** The server's record as it was handed back; its start stands in the chat. */
  record?: string
  endedAt?: number
}
export interface TurnedCalls {
  /** By the agent's own id of the call (`tool_use_id`). Undefined: not turned. */
  get(sessionId: string, callId: string): TurnedCall | undefined
  /** Told of a session of which something changed. */
  onChange(told: (sessionId: string) => void): () => void
}
