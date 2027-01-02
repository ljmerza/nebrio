/**
 * What of a message may stand in the server's log: names of the contract, ids, places of fields, numbers and lengths. Never a
 * word somebody wrote, a path, a key or an error's own text (SAFETY.md CS-55, CS-58). Whoever writes the log takes these
 * lines and nothing else of a frame.
 */
import type { DispatchProblem } from "./dispatch.ts"
import type { Handled } from "./dispatch.ts"
import type { Inbound } from "./inbound.ts"

/** A text for the log: only how long it is (CS-58). */
export const lengthOf = (text: string): string => `len=${text.length}`

/** A name of ours, short and plain; anything else is only counted. */
const plainName = (s: string): string => (/^[a-z][a-z0-9_.]{0,63}$/.test(s) ? s : lengthOf(s))
/** An id an app made: letters, digits and dashes as ours are. One that looks like anything else may hold anything. */
const plainId = (s: string): string => (/^[A-Za-z0-9-]{1,40}$/.test(s) ? s : lengthOf(s))
/**
 * A field's place. Of a key that isn't one of the contract's only the place where it stood is left: a dictionary's keys and
 * an unknown field's name are somebody's words.
 */
const place = (path: string): string => {
  const parts = path.split(/(?=[.[])/)
  const plain = parts.every((p) => p === "$" || /^\.[a-z][A-Za-z]{0,30}$/.test(p) || /^\[(?:\d{1,6}|\?)\]$/.test(p))
  return plain ? path : `${parts[0] === "$" ? "$" : ""}…(${lengthOf(path)})`
}

/** One line for what became of a frame that was read. */
export function lineOfInbound(inbound: Inbound): string {
  switch (inbound.kind) {
    case "request": {
      const { extras, ignored } = inbound.notes
      return `request ${plainName(inbound.request.type)} ${plainId(inbound.request.requestId)}${extras.length ? ` unknown_fields=${extras.length}` : ""}${ignored.length ? ` left_out=${ignored.map(place).join(",")}` : ""}`
    }
    case "refused":
      return `refused ${plainName(inbound.to)} ${plainId(inbound.requestId)} ${inbound.refusal.cause}${inbound.at === undefined ? "" : ` at=${place(inbound.at)}`}`
    case "dropped":
      return `dropped ${inbound.why}${inbound.at === undefined ? "" : ` at=${place(inbound.at)}`}`
    case "hello":
      return `hello unknown_words=${inbound.notes.unknownWords.length}`
    default:
      return inbound.kind
  }
}

/** One line for an answer: whether it was done, or why not. */
export function lineOfAnswer(answer: Extract<Handled, { kind: "answer" }>): string {
  const { to, requestId, reply } = answer
  return `answer ${plainName(to)} ${plainId(requestId)} ${reply.refused === undefined ? "ok" : plainName(reply.refused.cause)}`
}

/** One line for what went wrong while answering. An error is named by its kind and the length of its words. */
export function lineOfProblem(problem: DispatchProblem): string {
  const type = plainName(problem.type)
  switch (problem.kind) {
    case "threw": {
      const e = problem.error
      return `threw ${type} ${e instanceof Error ? `${/^[A-Za-z]{1,40}$/.test(e.name) ? e.name : "Error"} ${lengthOf(String(e.message))}` : typeof e}`
    }
    case "no_answer":
      return `no_answer ${type} after=${problem.afterMs}ms`
    case "bad_reply":
      return `bad_reply ${type} at=${place(problem.path)} ${problem.reason}`
    case "cause_not_listed":
      return `cause_not_listed ${type} ${plainName(problem.cause)}`
    default:
      return `${problem.kind} ${type}`
  }
}
