/**
 * Text from outside, made fit to be shown, logged or sent: everything goes through the one masker (DESIGN §6.3), which is the conversations', and
 * is then cleaned and cut by the terminals' guard. Here only the forms this part needs of it.
 */
import type { ShortText } from "../../../codec/src/index.ts"
import { HIDDEN, mask } from "../../../conversations/src/guard.ts"
import { clean, guard as guardWith } from "../../../terminals/src/guard.ts"

export { clean, HIDDEN, mask }

/** The lengths texts are cut to, in characters. */
export const LENGTHS = {
  /** A name on a card: two lines of it. */
  name: 72,
  /** A tool's, a skill's or a plugin's description: three lines. */
  description: 300,
  /** A sentence of an agent's or a server's own. */
  says: 500,
} as const

/** Masked, cleaned, then cut to `max` characters. */
export const guard = (text: string, max: number): ShortText => guardWith(text, mask, max)

/** The guarded words alone, for a field that is a plain string. */
export const guardPlain = (text: string, max: number = LENGTHS.says): string => guard(text, max).text

/** A name somebody else gave: on one line, nothing hidden in it, a secret in it covered. */
export const shownName = (text: string, max: number = LENGTHS.name): string => guardPlain(text, max)

/** What a terminal's colours and movements look like. */
const TERMINAL = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g

/** Lines of a program's output, each masked, cleaned and cut; empty ones left out; the last `most` of them. */
export function shownLines(text: string, most: number, chars: number): string[] {
  // Masked as a whole first: what looks like a secret may run over a line's end.
  return mask(text.replace(TERMINAL, ""))
    .text.split(/\r?\n|\r/)
    .map((l) => guardPlain(l, chars))
    .filter((l) => l.trim() !== "")
    .slice(-most)
}

export type { ShortText }
