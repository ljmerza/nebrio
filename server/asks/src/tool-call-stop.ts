/**
 * `session.tool_call.stop` (PROTOCOL §11.14, SAFETY TS-101; how the agent takes it was measured): one call in the background is stopped by asking
 * the agent for it, in one message typed as the person's, that names the task by the agent's own number. That number is the set's, never a
 * device's. Typed once: asked again, by whichever device, it is `already`. Never kept: words about a call that has ended since would be wrong.
 */
import type { Refusal, Reply, RequestOf } from "../../codec/src/index.ts"
import type { AskBook } from "./asks.ts"
import type { Messages } from "./messages.ts"
import { REMEMBERED_MAX } from "./numbers.ts"
import { whyNotHere } from "./resolve.ts"
import type { Sessions } from "./ports.ts"
import { stopWords, typedName, type RunningToolCall, type ToolCallSet } from "./tool-calls.ts"
import type { Clock, Log } from "./util.ts"

export interface StopToolCallParts {
  sessions: Sessions
  asks: AskBook
  messages: Messages
  calls: ToolCallSet
  clock: Clock
  log: Log
  /** Calls asked about in words the agent never read, for a stop emptied its queue: these may be asked about once more. Kept here alone. */
  lost: Set<string>
}

export function stopToolCall(o: StopToolCallParts, req: RequestOf<"session.tool_call.stop">): Promise<Reply<"session.tool_call.stop">> {
  const { sessionId, callId } = req
  const { lost } = o
  const key = `${sessionId}\0${callId}`
  // One after the other with all that is sent there: two devices at once make one message.
  return o.messages.inTurn(sessionId, async () => {
    const now = o.calls.toolCall(sessionId, callId)
    if (!now) return ended(o, sessionId)
    if (now.stopAskedAt !== undefined && !lost.has(key)) return { ok: { done: true, already: true } }
    const words = howItIsCalled(now)
    if (words === undefined) return refused(WITH_THE_TURN)
    const known = o.sessions.get(sessionId)
    if (known?.summary.control !== "types" || known.terminalId === undefined) return refused(onlyWatched(now))
    if (asks(o, sessionId)) return refused(QUESTION)

    // Looked at again right before the first key: the very call, still in the background, and nothing asked meanwhile.
    const same = () => {
      const c = o.calls.toolCall(sessionId, callId)
      return c !== undefined && howItIsCalled(c) === words
    }
    const said = await o.messages.sayNow(sessionId, words, {
      still: () => same() && !asks(o, sessionId),
      lost: () => {
        lost.add(key)
        if (lost.size > REMEMBERED_MAX) lost.delete(lost.values().next().value!)
      },
    })
    switch (said.kind) {
      case "said":
        lost.delete(key)
        o.calls.toolCallStopAsked(sessionId, callId, o.clock.now())
        o.log({ event: "tool_call_stop_asked" })
        return { ok: { done: true, already: false } }
      case "words":
        return refused({ cause: "terminal_has_words", says: "Someone left words in the terminal's box.", retry: "no", ...(said.terminalWords ? { terminalWords: said.terminalWords } : {}) })
      case "question":
        return refused(QUESTION)
      case "ended":
        return ended(o, sessionId)
      case "no_terminal":
        return refused(onlyWatched(now))
      case "unreadable":
        return refused({ ...onlyWatched(now), says: "The terminal's screen can't be read well enough to type." })
      default: {
        const c = o.calls.toolCall(sessionId, callId)
        if (!c) return ended(o, sessionId)
        if (howItIsCalled(c) === undefined) return refused(WITH_THE_TURN)
        return refused(asks(o, sessionId) ? QUESTION : { cause: "busy", says: "The terminal is busy or shows another session now; nothing was typed.", retry: "later" })
      }
    }
  })
}

const WITH_THE_TURN: Refusal = { cause: "not_controllable", says: "The agent's turn is waiting for exactly this. Stop the turn, and both are over.", retry: "no" }
const QUESTION: Refusal = { cause: "busy", says: "Answer what this session asks: until then nothing is typed into its terminal.", retry: "later" }

const refused = (r: Refusal): Reply<"session.tool_call.stop"> => ({ refused: r }) as Reply<"session.tool_call.stop">

/** The message, or undefined for a call that no message stops alone. */
function howItIsCalled(c: RunningToolCall): string | undefined {
  if (!c.canStop || c.where !== "background" || c.taskId === undefined) return undefined
  return stopWords({ server: c.server.text, tool: c.tool.text, taskId: c.taskId })
}

const onlyWatched = (c: RunningToolCall): Refusal => ({
  cause: "not_controllable",
  says: "The server sees this session's terminal but can't type there.",
  retry: "no",
  howAtTerminal: `Tell the agent there to stop the ${typedName(c.server.text)} call.`,
})

const asks = (o: StopToolCallParts, sessionId: string): boolean => o.asks.anyOpen(sessionId) || o.sessions.get(sessionId)?.summary.menu !== undefined

/** It doesn't run in this session: it goes on where the session did, or it has ended. */
function ended(o: StopToolCallParts, sessionId: string): Reply<"session.tool_call.stop"> {
  const move = o.sessions.movedTo(sessionId)
  if (move && move.how !== "copied") return whyNotHere({ kind: "moved", move, toAgent: o.sessions.get(move.to)?.summary.agent }) as Reply<"session.tool_call.stop">
  if (!o.sessions.get(sessionId)) return whyNotHere({ kind: "gone" }) as Reply<"session.tool_call.stop">
  return refused({ cause: "gone", says: "This call has ended by now.", retry: "no" })
}
