/**
 * Asks Codex's server hands in (`Desk.agentAsked`). Codex waits until one client answers, however long that takes, and so does this: nothing here ends
 * an ask by a clock (VS-1). After a restart of the server Codex asks the same again, and it is taken up as the one it was.
 */
import type { Ask } from "../../codec/src/index.ts"
import { agentReplyFor, codexAsk } from "./ask-build.ts"
import type { AskBook } from "./asks.ts"
import { SHORT_PURPOSE } from "./numbers.ts"
import type { AgentAsk, AgentReply, Sessions } from "./ports.ts"
import { callKey, type RefusedCalls } from "./refused.ts"
import { newId, short, type Clock, type Log } from "./util.ts"

export interface CodexAsksOptions {
  asks: AskBook
  refused: RefusedCalls
  sessions: Sessions
  clock: Clock
  log: Log
  /** From when a device may sound for a question of this session asked at `at` (DESIGN §4.4). */
  soundsAt?(sessionId: string, at: number): number
}

export function fromCodex(o: CodexAsksOptions, a: AgentAsk, answer: (reply: AgentReply) => void): { gone(how: "agent" | "turn_ended"): void } {
  let answered = false
  const tell = (r: AgentReply): boolean => {
    if (answered) return false
    answered = true
    try {
      answer(r)
    } catch {
      o.log({ event: "codex_answer_failed" })
    }
    return true
  }
  const now = o.clock.now()
  const openedAt = Number.isFinite(a.at) && a.at > 0 && a.at <= now ? a.at : now
  const known = o.sessions.get(a.sessionId)
  const helper = a.helperId
    ? { id: a.helperId, purpose: known?.activity?.helpers.find((h) => h.helperId === a.helperId)?.purpose ?? short("A sub-agent", SHORT_PURPOSE) }
    : undefined
  const made = codexAsk(
    { id: newId("ask"), sessionId: a.sessionId, ...(helper ? { helper } : {}), openedAt, announceAt: o.soundsAt?.(a.sessionId, openedAt) ?? openedAt, silence: { then: "waits" } },
    a,
  )
  const was = o.asks.before(a.sessionId).find((b) => b.from === "codex" && b.callId === a.callId && b.ask.digest === made.digest)?.ask
  const ask: Ask = was ? { ...made, id: was.id, openedAt: was.openedAt, announceAt: was.announceAt } : made
  // The person let this very call through a moment ago (refused.let_through): their own earlier yes.
  const key = ask.kind === "tool" ? callKey(ask.tool, ask.action as never) : ""
  if (ask.kind === "tool" && o.refused.isLetThrough(a.sessionId, key)) {
    o.refused.useLetThrough(a.sessionId, key)
    tell({ kind: "allow" })
    return { gone() {} }
  }

  o.asks.add({
    ask,
    agent: "codex",
    source: "codex",
    callId: a.callId,
    deliver: async (reply) => {
      if (answered) return { ok: false, why: "already" }
      return tell(agentReplyFor(ask, reply)) ? { ok: true } : { ok: false, why: "already" }
    },
  })

  return {
    gone(how) {
      answered = true
      if (!o.asks.get(ask.id)) return
      // Answered in Codex's own window (the agent), or the turn ended without it.
      o.asks.settle(ask.id, "gone", how === "agent" ? { by: "computer" } : { by: "nobody" })
    },
  }
}
