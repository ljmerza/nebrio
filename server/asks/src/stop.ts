/**
 * `session.stop` (PROTOCOL §6.5): stops the turn; the session stays ready. In a held terminal: Esc, only while the agent
 * works and no dialog is open (a dialog open is refused first, as the person's no). Through Codex's server: its stop.
 * Elsewhere refused `not_controllable` with how to do it at the terminal, where there is one. If stopping emptied the agent's queue, each
 * message comes back (`message_returned`, `queue_emptied_by_stop`).
 */
import type { RequestOf, Reply } from "../../codec/src/index.ts"
import type { AskBook } from "./asks.ts"
import type { Messages } from "./messages.ts"
import { whyNotHere, ownTurnRuns, whichSession } from "./resolve.ts"
import { STOP_LOOK_MS, STOP_SETTLE_MS } from "./numbers.ts"
import type { Codex, Sessions } from "./ports.ts"
import type { SessionTypist } from "./typing.ts"
import type { Clock, Log, Timer } from "./util.ts"

export interface StopOptions {
  sessions: Sessions
  asks: AskBook
  messages: Messages
  typist?: SessionTypist
  codex?: Codex
  clock: Clock
  timer: Timer
  log: Log
}

const AT_TERMINAL = "Press Esc in the terminal where the session runs."

export async function stopSession(o: StopOptions, req: RequestOf<"session.stop">, who: { deviceId: string; deviceName: string }): Promise<Reply<"session.stop">> {
  const r = whichSession(o.sessions, o.clock, req.sessionId, { followCleared: false })
  if (r.kind !== "here") return whyNotHere(r)
  const k = r.known
  // Nobody is sent to a terminal that isn't there: of one that stood in a helper's place and has ended there is none.
  const howAtTerminal = k.summary.howToStop ?? (k.summary.place === "server" ? undefined : AT_TERMINAL)
  const notControllable = (): Reply<"session.stop"> => ({
    refused: { cause: "not_controllable", says: "This session can't be stopped from here.", retry: "no", ...(howAtTerminal !== undefined ? { howAtTerminal } : {}) },
  })

  if (o.codex?.drives(r.id)) {
    const out = await o.codex.stop(r.id)
    if (out.outcome === "not_done") return notControllable()
    o.messages.emptiedByStop(r.id)
    o.log({ event: "stopped", by: "codex" })
    return { ok: { done: true, already: false } }
  }

  const tid = k.terminalId
  if (!tid || !o.typist || k.summary.control !== "types") return notControllable()

  // A dialog open: Esc would only close it. The person stops the turn, so what it asked is refused first.
  for (const a of o.asks.of(r.id)) {
    if (a.ask.helper) continue
    await o.asks.refuseFor(a.ask.id, "The person stopped the turn.", who)
  }

  const until = o.clock.now() + STOP_SETTLE_MS
  for (;;) {
    const out = await o.typist.stop(r.id, tid)
    if (out.outcome === "done" || out.outcome === "not_known") {
      o.messages.emptiedByStop(r.id)
      o.log({ event: "stopped", by: "terminal", outcome: out.outcome })
      return { ok: { done: true, already: false } }
    }
    if (out.why === "gone") return whyNotHere({ kind: "gone" })
    if (out.why === "stale") {
      const now = o.sessions.get(r.id)
      // Its own turn is over (and no dialog): there is none to stop, whatever it set going.
      if (!now || (!ownTurnRuns(now) && !now.summary.menu && !o.asks.anyOpen(r.id))) return { ok: { done: true, already: true } }
      if (o.clock.now() < until) {
        await new Promise<void>((res) => o.timer.after(STOP_LOOK_MS, res))
        continue
      }
      // Still not a box that works: whatever shows needs the person at the terminal.
      if (now.summary.menu) return notControllable()
      return { ok: { done: true, already: true } }
    }
    return notControllable()
  }
}
