/**
 * Chat part: the entries of one conversation, how they are paged and followed. The app's side is `nebrio.model.chat`.
 *
 * Order: every entry has an `order`, an integer the server derives from the agent's append-only file (line number ×
 * 1000 + block index within the line). It is the same every time, so pages join without gap or repeat. Folding long
 * stretches of tool use is the app's work, from the facts on each `tool` entry.
 */
import { obj, str, int, bool, open, arr, lit, union, json, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readTurnedInto, type TurnedInto } from "./turned.ts"
import { readAt, readMoney, readShortText, readAskSettlement, type At, type Money, type EntryId, type MessageId, type HelperId, type SessionId, type ShortText, type AskSettlement } from "./common.ts"
import { readAttachmentRef, workflowStands, type AttachmentRef, type WorkflowStands } from "./sessions.ts"

/** Which conversation: a session's own, or one of its sub-agents' (read-only). */
export interface ConversationRef {
  sessionId: SessionId
  helperId?: HelperId
}
export const readConversationRef: Reader<ConversationRef> = obj({ sessionId: str({ max: 128 }) }, { helperId: str({ max: 128 }) }) as Reader<ConversationRef>

/** A long output, cut to its end when too long. */
export interface Output {
  text: string
  /** The beginning was cut off; `totalChars` is how long it really was. */
  cutAtStart: boolean
  totalChars?: number
}
export const readOutput: Reader<Output> = obj({ text: str(), cutAtStart: bool() }, { totalChars: int({ min: 0 }) }) as Reader<Output>

/** A change to a file, as added and removed lines with counts. */
export interface FileChange {
  path: string
  /** Only the first 2,000 lines are here. */
  cut: boolean
  hunks: { header: string; lines: string[] }[]
  added: number
  removed: number
}
export const readFileChange: Reader<FileChange> = obj({
  path: str(),
  cut: bool(),
  hunks: arr(obj({ header: str(), lines: arr(str(), { max: 2000 }) }), { max: 500 }),
  added: int({ min: 0 }),
  removed: int({ min: 0 }),
}) as Reader<FileChange>

/** The kind of work a tool step was, for one-line summaries and for folding. */
export type WorkKind = "edit" | "fetch" | "helper" | "read" | "run" | "search" | "todo" | "tool_server" | "write" | "other"
const workKinds = ["edit", "fetch", "helper", "read", "run", "search", "todo", "tool_server", "write", "other"] as const

interface EntryBase {
  id: EntryId
  order: number
  /** When it was written, if the agent recorded it. */
  at?: At
}
const base = { id: str({ max: 200 }), order: int({ min: 0 }) }
const baseOpt = { at: readAt }

export type ChatEntry =
  /** An ask, folded to its outcome once settled. `stillOpen` after Claude Code put it on its own screen. */
  | (EntryBase & { kind: "ask"; askId: string; askKind: "outside" | "plan" | "question" | "tool" | Unlisted; short: ShortText; settled?: AskSettlement; stillOpen: boolean })
  /** A chart the agent drew: a call of any MCP server's tool named `chart` that is given a `spec`; every other call is an ordinary step. `fallback` is the plain line to show when the spec can't be understood. */
  | (EntryBase & { kind: "chart"; spec: unknown; fallback: string })
  | (EntryBase & { kind: "command"; name: string; args?: string; output?: Output })
  /** Something that happened to the conversation. Never shown as the agent speaking. */
  | (EntryBase & {
      kind: "event"
      /**
       * `message_returned`: a message the agent never read. Without `says` it is back in the box; else it isn't, and `says` has why and its words.
       * `not_sent`: an entry couldn't be sent to the devices; `says` tells which.
       */
      what:
        | "account_notice" | "condensed" | "copied_from" | "limit_lifted" | "limit_reached" | "message_returned" | "model_changed"
        | "moved_from" | "not_sent" | "retrying" | "set_aside" | "started_again" | "stopped" | "went_back_here" | Unlisted
      /** For `stopped`: who. Absent when nobody recorded it — then the app says only that it was stopped. */
      by?: "agent_software" | "other_session" | "person" | Unlisted
      says?: string
    })
  | (EntryBase & {
      kind: "helper"
      helperId: HelperId
      purpose: ShortText
      state: "running" | "succeeded" | "failed" | "stopped" | "ended_unknown" | Unlisted
      /** Absent: the agent's files don't say when it began; never made up from its end. */
      startedAt?: At
      endedAt?: At
      /** The start of its report (masked). For one that was turned: of the server's record. */
      report?: ShortText
      /** Its work was done by an isolated session. */
      turnedInto?: TurnedInto
      /** What kind of sub-agent, in the agent's own word ("Explore"); absent: it named none. */
      helperType?: string
      /** What it used in all, and how often it used a tool, once it is over and the agent said so. */
      tokens?: number
      toolUses?: number
    })
  /** The person's own message. `messageId` is present when an app sent it, so the app recognises its own message. */
  | (EntryBase & {
      kind: "person"
      text: string
      attachments: (AttachmentRef | Unrecognised<string>)[]
      messageId?: MessageId
      from: "desktop" | "phone" | "scheduled" | "terminal" | Unlisted
      dictated?: boolean
    })
  /** The agent's words, Markdown. `writing` while it is still arriving. */
  | (EntryBase & { kind: "reply"; markdown: string; writing: boolean })
  | (EntryBase & { kind: "shell"; line: string; output?: Output })
  | (EntryBase & { kind: "thinking"; seconds?: number })
  | (EntryBase & {
      kind: "tool"
      change?: FileChange
      exitCode?: number
      /** The start of what went wrong. */
      failure?: ShortText
      /** The helper this step started, for `work: helper`. */
      helperId?: HelperId
      /** For `run`: the end of its output, how it ended. */
      output?: Output
      /** The file it was about, whole, for `read`, `edit` and `write`. Absent: none, or it may not be named. */
      path?: string
      /** For `read`: how much was read (never the file). */
      read?: { lines?: number; bytes?: number }
      seconds?: number
      /** A step whose turn ended unfinished is `stopped`, not `running`. */
      state: "failed" | "running" | "stopped" | "succeeded" | "unknown" | Unlisted
      /** What was done to what, in one line (masked, cut). */
      summary: ShortText
      tool: string
      work: WorkKind | Unlisted
    })
  | (EntryBase & { kind: "turn_end"; seconds?: number; cost?: { amount: Money; saidByAgent: boolean } })
  | (EntryBase & { kind: "workflow"; runId: string } & WorkflowStands)
export const readChatEntry: Reader<ChatEntry | Unrecognised<string>> = union("kind", {
  ask: obj(
    { ...base, kind: lit("ask"), askId: str(), askKind: open(["outside", "plan", "question", "tool"] as const), short: readShortText, stillOpen: bool() },
    { ...baseOpt, settled: readAskSettlement },
  ),
  chart: obj({ ...base, kind: lit("chart"), spec: json(), fallback: str() }, baseOpt),
  command: obj({ ...base, kind: lit("command"), name: str() }, { ...baseOpt, args: str(), output: readOutput }),
  event: obj(
    {
      ...base,
      kind: lit("event"),
      what: open(["account_notice", "condensed", "copied_from", "limit_lifted", "limit_reached", "message_returned", "model_changed", "moved_from", "not_sent", "retrying", "set_aside", "started_again", "stopped", "went_back_here"] as const),
    },
    { ...baseOpt, by: open(["agent_software", "other_session", "person"] as const), says: str({ max: 2000 }) },
  ),
  helper: obj(
    { ...base, kind: lit("helper"), helperId: str(), purpose: readShortText, state: open(["running", "succeeded", "failed", "stopped", "ended_unknown"] as const) },
    { ...baseOpt, startedAt: readAt, endedAt: readAt, report: readShortText, turnedInto: readTurnedInto, helperType: str({ max: 120 }), tokens: int({ min: 0 }), toolUses: int({ min: 0 }) },
  ),
  person: obj(
    { ...base, kind: lit("person"), text: str(), attachments: arr(readAttachmentRef, { max: 12 }), from: open(["desktop", "phone", "scheduled", "terminal"] as const) },
    { ...baseOpt, messageId: str({ max: 64 }), dictated: bool() },
  ),
  reply: obj({ ...base, kind: lit("reply"), markdown: str(), writing: bool() }, baseOpt),
  shell: obj({ ...base, kind: lit("shell"), line: str() }, { ...baseOpt, output: readOutput }),
  thinking: obj({ ...base, kind: lit("thinking") }, { ...baseOpt, seconds: int({ min: 0 }) }),
  tool: obj(
    { ...base, kind: lit("tool"), state: open(["failed", "running", "stopped", "succeeded", "unknown"] as const), summary: readShortText, tool: str(), work: open(workKinds) },
    {
      ...baseOpt,
      change: readFileChange,
      exitCode: int(),
      failure: readShortText,
      helperId: str(),
      output: readOutput,
      path: str({ max: 4096 }),
      read: obj({}, { lines: int({ min: 0 }), bytes: int({ min: 0 }) }),
      seconds: int({ min: 0 }),
    },
  ),
  turn_end: obj({ ...base, kind: lit("turn_end") }, { ...baseOpt, seconds: int({ min: 0 }), cost: obj({ amount: readMoney, saidByAgent: bool() }) }),
  workflow: obj({ ...base, kind: lit("workflow"), runId: str(), ...workflowStands }, baseOpt),
} as never)

/** Text added to the end of an entry still being written (a `reply`'s markdown, or a running tool's output). */
export interface Append {
  id: EntryId
  /** Length in UTF-16 units the entry's text had before this; if the app's copy differs it follows again with its cursor. */
  from: number
  text: string
}
export const readAppend: Reader<Append> = obj({ id: str({ max: 200 }), from: int({ min: 0 }), text: str() }) as Reader<Append>

/**
 * Where an app's copy of a followed conversation stands. `epoch` changes when the server restarts or rebuilds its
 * view of the file; `revision` counts every change since. An app sends this back to catch up.
 */
export interface ChatCursor {
  epoch: string
  revision: number
  /** The highest `order` the app holds. */
  lastOrder: number
}
export const readChatCursor: Reader<ChatCursor> = obj({ epoch: str({ max: 64 }), revision: int({ min: 0 }), lastOrder: int({ min: 0 }) }) as Reader<ChatCursor>
