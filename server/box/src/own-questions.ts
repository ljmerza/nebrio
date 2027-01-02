/**
 * Questions of the agent program's own that were answered with nobody there (`answeredAlone` of an isolated session's record, PROTOCOL §11.1,
 * SAFETY TS-13): those its settings answered before they came up. A record may name others too, `after_waiting`: it is read and never written.
 */
import type { AnsweredAlone } from "../../codec/src/index.ts"
import { shortText } from "../../conversations/src/index.ts"

/** As long as the card carries. */
const QUESTION_CHARS = 300
const CHOICE_CHARS = 200

/** The project's MCP servers the person didn't approve: the session goes on without them. */
export function answeredBeforehand(unapproved: readonly string[], at: number): AnsweredAlone[] {
  if (unapproved.length === 0) return []
  return [{ question: shortText(`New MCP servers in this project: ${unapproved.join(", ")}`, QUESTION_CHARS), choice: shortText("Continue without them", CHOICE_CHARS), at, how: "beforehand" }]
}
