/**
 * The text that goes along when a conversation moves to the other agent (`session.move_agent`, PROTOCOL §6.5), or to one that can't open it: what the
 * person and the agent said, masked, as plain text. Read as the chat reads it, so that a message has the id it has there, and what was gone back over
 * isn't in it.
 */
import type { ChatEntry, ShortText } from "../../codec/src/index.ts"
import { maskOnly, shortText } from "./guard.ts"
import { HANDOVER, SHORT, WORDS_LINE_BYTES } from "./limits.ts"
import { ConversationReader } from "./reader.ts"
import type { ConversationAt } from "./said.ts"
import type { WentBack } from "./went-back.ts"

export interface Handover {
  text: string
  /** The first words of the person's message it begins with. */
  begins: ShortText
  /** How many messages are in it, of both. */
  messages: number
  /** Said before it and too long to go along; with a message named, only what was cut of that and what follows. */
  leftOutChars: number
}

export interface HandoverOptions {
  /** One of the person's messages. Absent: all that was said, or the earliest message from which it fits. */
  from?: string | undefined
  limit?: number
  wentBack?: WentBack | undefined
}

const headOf = (agent: ConversationAt["agent"]): string => `Said so far, with ${agent === "codex" ? "Codex" : "Claude Code"}:\n\n`

interface Part {
  entry: Extract<ChatEntry, { kind: "person" | "reply" }>
  text: string
  /** The size of all from here to the end. */
  toEnd: number
}

function partsOf(entries: readonly ChatEntry[]): Part[] {
  const parts: Part[] = []
  for (const entry of entries) {
    if (entry.kind !== "person" && entry.kind !== "reply") continue
    const words = (entry.kind === "person" ? entry.text : entry.markdown).trim()
    if (words) parts.push({ entry, text: `${entry.kind === "person" ? "Person" : "Agent"}:\n${maskOnly(words)}\n\n`, toEnd: 0 })
  }
  let toEnd = 0
  for (const p of [...parts].reverse()) p.toEnd = toEnd += p.text.length
  return parts
}

/** Null: there is no such file. `"no_message"`: what was named isn't a message of the person's in it, or nothing was said yet. */
export async function handover(at: ConversationAt, o: HandoverOptions = {}): Promise<Handover | "no_message" | null> {
  const limit = o.limit ?? HANDOVER
  const reader = new ConversationReader(at, { keepEntries: true, wentBack: o.wentBack, tail: { pollMs: 0, maxLineBytes: WORDS_LINE_BYTES } })
  await reader.readOnce()
  if (!reader.exists) return null
  const parts = partsOf(reader.deriver.entries())
  const head = headOf(at.agent)
  const messages = parts.filter((p) => p.entry.kind === "person")
  const wanted = o.from === undefined ? messages[0] : messages.find((p) => p.entry.id === o.from)
  if (!wanted) return "no_message"
  // Of what is too long the end goes along, from a message on; where even the last with its answer is too long, only its own end.
  const room = limit - head.length
  const from = messages.slice(messages.indexOf(wanted)).find((p) => p.toEnd <= room) ?? messages.at(-1)!
  const going = parts.slice(parts.indexOf(from))
  let said = going.map((p) => p.text).join("")
  if (said.length > room) said = `…${said.slice(1 - room).replace(/^[\uDC00-\uDFFF]/, "")}`
  return { text: head + said, begins: shortText((from.entry as Extract<ChatEntry, { kind: "person" }>).text, SHORT.start), messages: going.length, leftOutChars: wanted.toEnd - said.length }
}
