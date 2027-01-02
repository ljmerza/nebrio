/**
 * The codes a WebSocket is closed with (PROTOCOL.md §3.6). The second digit says who acts next: 1 the app comes again by itself, 2 it
 * does something first, 3 the person must. For the last the close carries words of its own, which an app that doesn't know the code shows.
 */
import type { CloseCode } from "../../../contract/ts/server-model.ts"

export const CLOSE = {
  broke: 1011,
  certificateNeeded: 4220,
  credentialReplaced: 4210,
  removed: 4330,
  restarting: 4110,
  overAFrame: 1009,
  tooManyConnections: 4230,
  wayInOff: 4310,
} as const satisfies Record<string, CloseCode>

const WORDS: Partial<Record<number, string>> = {
  [CLOSE.wayInOff]: "Nebrio is running, but its way in for phones was turned off at the computer.",
  [CLOSE.removed]: "This device was removed at the computer. Pair it again to use it.",
}

/** The words that go with a code; empty where the app needs none. */
export const closeWords = (code: number): string => WORDS[code] ?? ""
