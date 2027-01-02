/**
 * Typing for one session: every key this part sends is meant for a session, and goes only while the terminal still shows
 * that session. The given typist asks `stillShows(terminalId)` before every key; this answers it from what this part is
 * typing now and which terminal the sessions say each is in.
 */
import type { MenuPress } from "../../codec/src/index.ts"
import type { Outcome, TypeRequest, Typist } from "../../terminals/src/index.ts"
import type { Sessions } from "./ports.ts"

export interface SessionTypist {
  /**
   * `still`: asked again up to the first key, for words that may go only while something holds (a Reply, NS-13). Once it says no before
   * a key went in, nothing is typed (`busy`); after the first key it isn't asked, so no words are left half typed in a box.
   */
  say(sessionId: string, terminalId: string, req: TypeRequest, still?: () => boolean): Promise<Outcome>
  /** Presses Enter on the words that stand in the box: `words` is their digest. */
  send(sessionId: string, terminalId: string, words: string): Promise<Outcome>
  press(sessionId: string, terminalId: string, showingId: string, press: MenuPress): Promise<Outcome>
  stop(sessionId: string, terminalId: string): Promise<Outcome>
}

export class Intents {
  readonly #sessions: Sessions
  readonly #by = new Map<string, Map<string, number>>()
  readonly #still = new Map<string, { still: () => boolean; asked: number }>()

  constructor(sessions: Sessions) {
    this.#sessions = sessions
  }

  /** For the given typist: keys go only while every session being typed to there is still the one it shows. */
  stillShows = (terminalId: string): boolean => {
    const m = this.#by.get(terminalId)
    if (!m || m.size === 0) return true
    for (const sid of m.keys()) if (this.#sessions.get(sid)?.terminalId !== terminalId) return false
    const s = this.#still.get(terminalId)
    // The given typist asks once when its turn comes and then before every key: the second time is right before the first.
    if (s && s.asked < 2) {
      if (!s.still()) return false
      s.asked++
    }
    return true
  }

  /** While `job` runs, `still` must hold up to the first key typed in this terminal. */
  async whileStill<T>(terminalId: string, still: () => boolean, job: () => Promise<T>): Promise<T> {
    const mine = { still, asked: 0 }
    this.#still.set(terminalId, mine)
    try {
      return await job()
    } finally {
      if (this.#still.get(terminalId) === mine) this.#still.delete(terminalId)
    }
  }

  async with<T>(sessionId: string, terminalId: string, job: () => Promise<T>): Promise<T> {
    const m = this.#by.get(terminalId) ?? new Map<string, number>()
    this.#by.set(terminalId, m)
    m.set(sessionId, (m.get(sessionId) ?? 0) + 1)
    try {
      return await job()
    } finally {
      const n = (m.get(sessionId) ?? 1) - 1
      if (n <= 0) m.delete(sessionId)
      else m.set(sessionId, n)
      if (m.size === 0) this.#by.delete(terminalId)
    }
  }
}

export function sessionTypist(typist: Typist, intents: Intents): SessionTypist {
  return {
    say: (sid, tid, req, still) =>
      intents.with(sid, tid, () => (still ? intents.whileStill(tid, still, () => typist.say(tid, req)) : typist.say(tid, req))),
    send: (sid, tid, words) => intents.with(sid, tid, () => typist.send(tid, words)),
    press: (sid, tid, showingId, press) => intents.with(sid, tid, () => typist.press(tid, showingId, press)),
    stop: (sid, tid) => intents.with(sid, tid, () => typist.stop(tid)),
  }
}
