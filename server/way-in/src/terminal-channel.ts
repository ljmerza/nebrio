/**
 * `/v1/terminal`: reads which terminal is meant and hands over, no more (PROTOCOL §8, §11.5, §11.9; SAFETY CS-26, VS-31, TS-97). Who comes has been judged
 * before, as for every other path. What is shown and typed is looked at by nobody here, kept nowhere and mentioned nowhere.
 */
import { invalid } from "../../codec/src/index.ts"
import type { FindTerminal, WhichTerminal } from "./ports.ts"
import type { SocketRoute } from "./routes.ts"
import { APP_FRAME_MAX_BYTES, EARLIER_LINES_MAX, TERMINAL_NAME_MAX_CHARS } from "./values.ts"

const TERMINAL_PATH = "/v1/terminal"

/** The terminal an address names: one, by one of the two words, each said once. `null`: it names none. */
export function whichTerminal(query: URLSearchParams): WhichTerminal | null {
  const once = (word: string): string | null | undefined => {
    const [said, ...more] = query.getAll(word)
    return more.length > 0 || said === "" || (said?.length ?? 0) > TERMINAL_NAME_MAX_CHARS ? null : said
  }
  const [session, signIn, earlier] = [once("session"), once("signin"), once("earlier")]
  if (session === null || signIn === null || earlier === null) return null
  if (signIn !== undefined) return session === undefined && earlier === undefined ? { signIn } : null
  if (session === undefined || (earlier !== undefined && !/^\d{1,3}$/.test(earlier)) || Number(earlier ?? 0) > EARLIER_LINES_MAX) return null
  return { session, earlier: Number(earlier ?? 0) }
}

export function terminalRoute(find: FindTerminal): SocketRoute {
  return {
    path: TERMINAL_PATH,
    credential: "device",
    maxFrame: APP_FRAME_MAX_BYTES,
    accept({ query }) {
      const which = whichTerminal(query)
      return which === null ? { refused: invalid() } : find(which)
    },
  }
}
