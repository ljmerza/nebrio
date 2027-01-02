/**
 * What a session set going and waits for: how many of what, for the lists; which, for whoever taps; and what a script
 * announces of itself. The app's side is `nebrio.model.sessions` (`Awaited.kt`). How the server knows of each, and when one stops
 * counting: DESIGN.md §10.31. On the wire: PROTOCOL.md §11.18.
 */
import { obj, str, int, bool, open, arr, each, type Reader, type Unlisted } from "./read.ts"
import { readAt, readShortText, type At, type HelperId, type SessionId, type ShortText } from "./common.ts"

/**
 * In the order in which they are named to the person: agents first, then what a script says of itself, then what merely runs.
 * `helper`: the agent's own. `workflow`: one of the agent's, between two of its helpers. `isolated`: an isolated session, or its place in the line.
 * `agent_program`: an agent that a command started, and not the agent itself. `announced`: work a script named with `nebrio work`.
 * `command`: in the background. `tool_call`: a call to an MCP server that goes on in the background. `watch`: waits for news it will wake the agent with.
 */
export type AwaitedKind = "helper" | "workflow" | "isolated" | "agent_program" | "announced" | "command" | "tool_call" | "watch"
export const awaitedKinds = ["helper", "workflow", "isolated", "agent_program", "announced", "command", "tool_call", "watch"] as const

/** In `SessionSummary`. Absent: not known, or being read anew after the server's start; the app then says nothing of it, and never "none". */
export interface AwaitedNow {
  /**
   * What the session waits for, each kind at most once, in the order of `AwaitedKind`. Empty: for nothing. Something with others of
   * the list running under it isn't counted: they are.
   */
  counted: { kind: AwaitedKind | Unlisted; count: number }[]
  /** Runs too, but doesn't count (`AwaitedThing.whyNot`): in the shape and the order of `counted`. It never keeps a session at work. */
  alsoRuns: { kind: AwaitedKind | Unlisted; count: number }[]
  /** What ended since the person last wrote, all of it: the "12" of "2 of 12 failed". */
  ended: number
  /** How many of those failed, or ended without a word. Never more than `ended`. */
  endedBadly: number
}
export const readAwaitedNow: Reader<AwaitedNow> = obj({
  counted: arr(obj({ kind: open(awaitedKinds), count: int({ min: 1 }) }), { max: 8 }),
  alsoRuns: arr(obj({ kind: open(awaitedKinds), count: int({ min: 1 }) }), { max: 8 }),
  ended: int({ min: 0 }),
  endedBadly: int({ min: 0 }),
}) as Reader<AwaitedNow>

/** `in_line`: an isolated session that has no place yet. `asks_you`: it waits for the person. `ended_unknown`: over, and nobody said how; never shown as done. */
export type AwaitedState = "running" | "asks_you" | "in_line" | "succeeded" | "failed" | "stopped" | "ended_unknown"
export const awaitedStates = ["running", "asks_you", "in_line", "succeeded", "failed", "stopped", "ended_unknown"] as const

/** Why something that runs doesn't count. `person`: they said so of this one; kept until it ends or the server starts anew (PROTOCOL.md §11.18). `alike`: of one like it. `too_long`: PROTOCOL.md §9. `nobody_told`: left behind by a command that has ended; the agent never hears of its end. */
export type NotCounted = "alike" | "nobody_told" | "person" | "too_long"
export const notCounteds = ["alike", "nobody_told", "person", "too_long"] as const

export interface AwaitedThing {
  /** Made by the server; `session.awaited.count` names it. */
  thingId: string
  kind: AwaitedKind | Unlisted
  /** What it is, in the words the agent or the script gave it: somebody else's text, guarded, never shown as the program's own. */
  name: ShortText
  state: AwaitedState | Unlisted
  /** Absent: not known; then no duration is shown. */
  startedAt?: At
  endedAt?: At
  /** What it did or said last. Absent: nothing can be seen of it, or nothing yet. Of a command never its output. */
  last?: ShortText
  lastAt?: At
  /** How far it is, as the script said. */
  progress?: { done: number; of: number }
  /** The session waits for it, or for something under it; the numbers of `AwaitedNow` are of those with nothing under them that counts. False for everything that has ended. */
  counts: boolean
  /** There exactly when it hasn't ended and doesn't count. */
  whyNot?: NotCounted | Unlisted
  /** The person can say whether it counts. Never for a helper, a workflow or an isolated session: those are stopped where they are shown. */
  canSay: boolean
  /** What else their word can hold for, as it is compared: the command without its changing parts, or the script's name. Absent: for this one alone. */
  alike?: ShortText
  /** `thingId` of what it runs under, when that is in the list too. */
  under?: string
  /** For `agent_program`: which. */
  program?: "claude_code" | "codex" | "copilot" | Unlisted
  /** Where a tap leads: a helper's page, a session's, or the call that can be stopped. */
  helperId?: HelperId
  sessionId?: SessionId
  callId?: string
}
export const readAwaitedThing: Reader<AwaitedThing> = obj(
  { thingId: str({ min: 1, max: 64 }), kind: open(awaitedKinds), name: readShortText, state: open(awaitedStates), counts: bool(), canSay: bool() },
  {
    startedAt: readAt,
    endedAt: readAt,
    last: readShortText,
    lastAt: readAt,
    progress: obj({ done: int({ min: 0 }), of: int({ min: 1 }) }),
    whyNot: open(notCounteds),
    alike: readShortText,
    under: str({ min: 1, max: 64 }),
    program: open(["claude_code", "codex", "copilot"] as const),
    helperId: str({ max: 128 }),
    sessionId: str({ max: 128 }),
    callId: str({ min: 1, max: 64 }),
  },
) as Reader<AwaitedThing>

/** `session.awaited`: what hasn't ended first, the longest first; then what ended since the person last wrote, the latest first. */
export interface AwaitedList {
  /** At most 200; `total` counts all. */
  things: AwaitedThing[]
  total: number
  readAt: At
  /** What can't be seen for this session, so that an empty list isn't taken for "nothing runs". Empty: everything can. */
  cantSee: ("agent_programs" | "commands" | "left_running" | Unlisted)[]
}
export const readAwaitedList: Reader<AwaitedList> = obj({
  things: each(readAwaitedThing, { max: 200 }),
  total: int({ min: 0 }),
  readAt,
  cantSee: arr(open(["agent_programs", "commands", "left_running"] as const), { max: 8 }),
}) as Reader<AwaitedList>

/** `nebrio work begin <name> --json` prints this once. Without `--json`: `workId` alone, so that a script can keep it. */
export interface WorkBegun {
  /** Good only below the session it was begun in. */
  workId: string
  sessionId: SessionId
  at: At
}
export const readWorkBegun: Reader<WorkBegun> = obj({ workId: str({ min: 1, max: 64 }), sessionId: str({ max: 128 }), at: readAt }) as Reader<WorkBegun>
