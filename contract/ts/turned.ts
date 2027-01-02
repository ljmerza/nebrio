/**
 * Helpers that become isolated sessions by themselves: with "always" on, an agent's call for a helper is turned into
 * a ticket for an isolated session, and a small go-between runs `nebrio isolated run` with it. What the asking agent gets back is
 * the server's own record. How: DESIGN.md §10.30; on the wire PROTOCOL.md §11.3. The app's side is `nebrio.model.sealed` (`TurnedCalls.kt`).
 */
import { obj, str, bool, open, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readAt, readShortText, type At, type HelperId, type SessionId, type ShortText } from "./common.ts"

/**
 * How it stands with a turned call, cut by what the asking agent does next (PROTOCOL.md §11.3). Said by the server from what it
 * knows; never taken from the go-between's words. Only `finished` means that it came to its end by itself.
 */
export const turnedOutcomes = ["asks", "failed", "finished", "nobody_waited", "not_known", "not_started", "out_of_time", "refused", "still_runs", "stopped"] as const
export type TurnedOutcome = (typeof turnedOutcomes)[number]

/** Who an isolated session is still running for. */
export type WaitsForIt =
  /** The agent that asked: its go-between follows it. */
  | { kind: "asker" }
  /** A person: it asks them something, or they wrote to it. It runs until its time is up or it is done. */
  | { kind: "person"; since: At }
  /** Nobody at this moment. It is ended at `endsAt` unless somebody comes back. */
  | { kind: "nobody"; endsAt: At }
export const readWaitsForIt: Reader<WaitsForIt | Unrecognised<string>> = union("kind", {
  asker: obj({ kind: lit("asker") }),
  person: obj({ kind: lit("person"), since: readAt }),
  nobody: obj({ kind: lit("nobody"), endsAt: readAt }),
} as never)

/** How the record reached the agent that asked. `in_place`: it stands where the go-between's words would. `beside`: those words differed and are there too. `to_come`: with the agent's next step. */
const givenHows = ["beside", "in_place", "to_come"] as const

/** `SessionSummary.sealed.inPlaceOf`: this session does the work an agent asked a helper for. */
export interface InPlaceOf {
  /** The asking agent's own few words for it. */
  askedAs: ShortText
  /** The kind of helper it asked for, by the agent's name for it. Absent: it named none. */
  helperType?: string
  /** The helper that asked. Absent: the main agent of the session in `startedBy`. */
  askedBy?: HelperId
  /** Absent once it has ended. */
  waits?: WaitsForIt | Unrecognised<string>
  /** What was handed back. Absent: nothing yet. */
  given?: { outcome: TurnedOutcome | Unlisted; at: At; how: (typeof givenHows)[number] | Unlisted }
}
export const readInPlaceOf: Reader<InPlaceOf> = obj(
  { askedAs: readShortText },
  { helperType: str({ max: 120 }), askedBy: str({ max: 128 }), waits: readWaitsForIt, given: obj({ outcome: open(turnedOutcomes), at: readAt, how: open(givenHows) }) },
) as Reader<InPlaceOf>

/** On a helper's entry in the chat: the isolated session that did its work. The entry opens that session, not the go-between. */
export interface TurnedInto {
  /** Absent: none was started (`outcome` says why not), or it waits for a place. */
  sessionId?: SessionId
  outcome?: TurnedOutcome | Unlisted
}
export const readTurnedInto: Reader<TurnedInto> = obj({}, { sessionId: str({ max: 128 }), outcome: open(turnedOutcomes) }) as Reader<TurnedInto>

// ---------------------------------------------------------------------------------------------------------------------
// What can't be done shut in.

/** What work needs that can't be shut in, as the agent claims. A closed list: any other word is no reason, and the call is turned like the rest. */
export const outsideNeeds = ["docker", "home_network", "real_folder", "sign_in"] as const
export type OutsideNeed = (typeof outsideNeeds)[number]
/** `helper`: one helper, on the computer itself. `workflow`: all the agents of one workflow. `more_work`: another message to a helper let through before, or to one the server can't place. */
export const outsideWhats = ["helper", "more_work", "workflow"] as const
export type OutsideWhat = (typeof outsideWhats)[number]

/** What the agent's own workflows do while "always" is on. `off`: there are none. */
export const isolatedWorkflows = ["ask", "off"] as const
export type IsolatedWorkflows = (typeof isolatedWorkflows)[number]

// ---------------------------------------------------------------------------------------------------------------------
// `nebrio isolated run|watch|report --json`, last line.

export interface TurnedRecord {
  outcome: TurnedOutcome | Unlisted
  /** Nothing more is to be done by whoever ran the command: `says` is the report. False: run `next`. */
  over: boolean
  /** The record, word for word as it is to be handed back. The session's own words in it begin with "│ ". */
  says: string
  sessionId?: SessionId
  /** The one command to run now. There exactly when `over` is false. */
  next?: string
}
export const readTurnedRecord: Reader<TurnedRecord> = obj({ outcome: open(turnedOutcomes), over: bool(), says: str({ min: 1, max: 100_000 }) }, { sessionId: str({ max: 128 }), next: str({ max: 200 }) }) as Reader<TurnedRecord>

export type { At }
