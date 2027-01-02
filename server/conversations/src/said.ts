/**
 * What this part says of a conversation, for the other parts of the server. Never sent to an app as it is.
 *
 * Absent always means "not known", never "no" or "none".
 */

/** One conversation's own file. */
export interface ConversationAt {
  agent: "claude_code" | "codex"
  sessionId: string
  path: string
}

/** Text here is as the agent wrote it, not yet guarded. Whoever shows it guards it (`shortText`). */
export interface Said {
  at: ConversationAt
  folder?: string
  title?: { text: string; source: "agent" | "given" }
  /** What the person wrote first, blanks aside; a slash command isn't that. */
  firstMessage?: string
  /** The first slash command with whatever stood behind it, as long as the person has written no message: a conversation that is commands alone gets its name from it. */
  openedWith?: string
  lastWords?: { text: string; at?: number }
  lastReadableAt?: number
  stirredAt?: number
  model?: string
  /** When that model last answered, or was last named by the agent. */
  modelHeardAt?: number
  /**
   * The latest time the model was set in the conversation itself, as the agent wrote it down: its standard one, or one chosen by hand.
   * Absent: the record doesn't say. `modelFrom` puts it together with the start's own choice.
   */
  modelChosen?: { from: "by_hand" | "standard"; model?: string; at?: number }
  effort?: string
  /** The agent's own word for how freely it acts. */
  mode?: string
  agentVersion?: string
  turn: SaidTurn
  /** Tool calls begun and not answered in the file. */
  open: { callId: string; tool: string; summary: string; startedAt?: number; helperId?: string }[]
  /** The to-do list as `SessionActivity.todo` has it. */
  todo?: { now?: string; next: string[]; later: number }
  /** Roughly what was written this turn. */
  tokensWritten?: number
  helpers: SaidHelper[]
  workflows: { runId: string; name: string; stage: string; running: number; done: number; failed: number }[]
  backgroundCommands: { id: string; command: string; startedAt?: number; ended?: { exitCode?: number } }[]
  /** What the agent itself holds in its queue, oldest first. */
  queued: { text: string; at?: number }[]
  /** The agent stopped because it couldn't be answered: a limit, the sign-in, a provider. Its own words, for another part to judge. */
  wall?: { says: string; code?: string; at?: number }
  /** This file was left for another conversation, when the files say so. */
  leftFor?: { sessionId: string; how: "cleared" | "copied" | "went_back" }
  /** The conversation this one began as a copy of, when its lines say so. `cameFrom` says whether that was with another account. */
  copiedFrom?: string
}

export type SaidTurn =
  | { kind: "none" }
  | { kind: "open"; startedAt?: number; by: "agent" | "person" }
  | {
      kind: "closed"
      startedAt?: number
      endedAt?: number
      how: "done" | "failed" | "stopped" | "wall"
      failure?: string
      /** The agent ended by asking the person something in words. */
      question?: string
    }

export interface SaidHelper {
  helperId: string
  /** The agent's own id of the call that started it, where the session's own file has it. */
  callId?: string
  purpose: string
  /** The session's id for its own helpers, the helper's id for a helper's helper. Absent: who started it isn't known. */
  parent?: string
  startedAt?: number
  endedAt?: number
  state: "running" | "succeeded" | "failed" | "stopped" | "ended_unknown"
  /** Its turn is over and it waits for work of its own, as the agent says: it runs, though a hook tells of its stop. */
  waits?: true
  tokens?: number
  /** Of one that is given up (`ended_unknown`): when its file was last written. */
  signOfLifeAt?: number
}

export interface Conversations {
  /** Keeps up with a conversation. Tells at once, then after each change, joined to at most four times a second. Returns how to stop. */
  watch(at: ConversationAt, told: (said: Said) => void): () => void
  /** The same once, reading no more than it needs. Null when there is no such file. */
  look(at: ConversationAt): Promise<Said | null>
}
