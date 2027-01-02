/** What the watcher is to the parts that typed their own needs of it: the conversations (`KnownSessions`) and the terminals (`SessionsInTerminals`). */
import { refuse } from "../../codec/src/index.ts"
import { movedSays, type KeptOfSession, type KnownSessions } from "../../conversations/src/index.ts"
import type { SessionsInTerminals } from "./ports.ts"
import { SAYS } from "./says.ts"
import type { Watcher } from "./watcher.ts"

/** For the look-ups, the history and the use of a session. */
export function knownSessions(w: Watcher): KnownSessions {
  return {
    listed: (id) => w.get(id)?.summary,
    movedTo: (id) => w.stepFrom(id),
    kept(id) {
      const out: KeptOfSession = {}
      const outcome = w.leftHow(id)
      if (outcome) out.outcome = outcome
      const folder = w.under(id)?.sealed?.copy?.real
      if (folder !== undefined) out.folder = folder
      const task = w.taskOf(id)
      if (task !== undefined) out.task = task
      return Object.keys(out).length > 0 ? out : undefined
    },
    starterOf: (id) => w.starterOf(id),
    runsSince: (id) => w.runsSince(id),
    paidElsewhere: (id) => w.paidElsewhere(id),
    usesPlanWindows: (id) => !w.paidElsewhere(id),
  }
}

/** For the screen of a session's own terminal. */
export function sessionsInTerminals(w: Watcher): SessionsInTerminals {
  return {
    terminalOf(id) {
      const k = w.get(id)
      if (k) return k.terminalId === undefined ? refuse("not_controllable", SAYS.watchedOnly) : { terminalId: k.terminalId }
      const moved = w.wentOn(id)
      return moved ? refuse("moved", movedSays(moved.how, toCodex(w, moved.to)), "no", { moved }) : refuse("gone", SAYS.gone)
    },
    onOtherSession: (terminalId, told) => w.onOtherSession(terminalId, told),
  }
}

export function toCodex(w: Watcher, sessionId: string): boolean | undefined {
  const agent = w.whichAgent(sessionId)
  return agent === undefined ? undefined : agent === "codex"
}
