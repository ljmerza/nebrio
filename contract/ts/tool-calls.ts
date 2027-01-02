/**
 * Calls to MCP servers that run now: how many, for the list; which, for how long, for whoever taps. The app's
 * side is `nebrio.model.sessions` (`ToolCalls.kt`).  * What a call was given and what it gave back never stands here, not even cut or covered: only the names of server and tool.
 * How the number is come to, and why it can't stay where it was: DESIGN.md §10.23.
 */
import { obj, str, int, bool, open, arr, partOf, type Reader, type Unlisted } from "./read.ts"
import { readAt, readShortText, type At, type HelperId, type ShortText } from "./common.ts"

/**
 * Beside `SessionSummary.backgroundCommands`. Both 0: none runs. Absent: an agent whose calls can't be told, or
 * one being counted anew after the server's start; the app then says nothing, and never "none".
 */
export interface ToolCallsNow {
  /** All that run and have run for three seconds, helpers' too. One that waits for the person's yes doesn't run yet. */
  running: number
  /** Those of them the agent has moved to the background: they go on after the turn. */
  background: number
}
export const readToolCallsNow: Reader<ToolCallsNow> = partOf(obj({ running: int({ min: 0 }), background: int({ min: 0 }) }) as Reader<ToolCallsNow>, "background", "running")

export interface ToolCallNow {
  /** Made by the server for this one call; `session.tool_call.stop` names it. */
  callId: string
  /** Names as the agent has them: whoever made the server chose them, so guarded, and never shown as the program's words. */
  server: ShortText
  tool: ShortText
  /** When it began to run: after the yes, where one was asked for. */
  startedAt: At
  /** `turn`: the turn waits for it and ends it when it is stopped. `background`: it goes on by itself. */
  where: "background" | "turn" | Unlisted
  /** A helper's. Absent: the session's own. */
  helperId?: HelperId
  /** The agent can be asked to stop this one. Always false for `turn`: there the turn is stopped. */
  canStop: boolean
  /** Somebody asked the agent to stop it. It runs on until the agent has done so. */
  stopAskedAt?: At
}
export const readToolCallNow: Reader<ToolCallNow> = obj(
  { callId: str({ min: 1, max: 64 }), server: readShortText, tool: readShortText, startedAt: readAt, where: open(["background", "turn"] as const), canStop: bool() },
  { helperId: str({ max: 128 }), stopAskedAt: readAt },
) as Reader<ToolCallNow>

/** `session.tool_calls`: longest first. */
export interface ToolCallsList {
  /** At most 50; `total` counts all. */
  calls: ToolCallNow[]
  total: number
  readAt: At
}
export const readToolCallsList: Reader<ToolCallsList> = obj({ calls: arr(readToolCallNow, { max: 50 }), total: int({ min: 0 }), readAt }) as Reader<ToolCallsList>
