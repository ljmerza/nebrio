/**
 * A stand-in for the program's one cleaner and masker: what it has to do, in the smallest way. Threads load this module by its address,
 * tests that run a job straight call `useGuard` with it.
 */
import type { ShortText } from "../../../codec/src/index.ts"

// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb]/gu
const SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{12,}|glpat-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,})|(?<=\btoken=)\S{8,}/gi

export function clean(text: string, as: "line" | "text"): { text: string; cleaned: boolean } {
  const mark = (s: string): string => s.replace(HIDDEN, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`)
  const plain = as === "text" ? text.replaceAll("\r\n", "\n") : text.replace(/[\t\n]/g, (c) => (c === "\t" ? "⟨U+0009⟩" : "⟨U+000A⟩"))
  const out = mark(plain.toWellFormed())
  return { text: out, cleaned: out !== text }
}

export const mask = (text: string): string => text.replace(SECRET, "⟦hidden⟧")

export function shortText(text: string, max: number): ShortText {
  const covered = mask(text)
  const c = clean(covered, "text")
  const letters = [...c.text]
  return { text: letters.length > max ? letters.slice(0, max).join("") : c.text, cut: letters.length > max, covered: covered !== text, cleaned: c.cleaned }
}
