/**
 * The one place where text read off a screen is made fit to be told (DESIGN §6.3, VS-17): secrets masked, then
 * invisible, control and direction characters made visible, then cut. Masking comes first so a half-cut secret is never
 * shown. Used for every word of a `TerminalMenu`. What a secret looks like is the one masker's to know (`Masker` in `ports.ts`).
 */
import { withoutPiles, type ShortText } from "../../codec/src/index.ts"
import { SHORT_TEXT_CHARS } from "./numbers.ts"
import type { Masker } from "./ports.ts"

/** A character told by its number, `⟨U+202E⟩`: this sign and no other, since an app may compare it (PROTOCOL §11.17). */
export function byNumber(ch: string): string {
  return `⟨U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`
}

// Direction marks, zero-width characters, tags, controls.
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u115f-\u1160\u17b4-\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]|\udb40[\udc00-\udc7f]/g

export function clean(text: string): { text: string; cleaned: boolean } {
  let cleaned = false
  let s = text.replace(/\t/g, " ").replace(/\r?\n/g, " ")
  s = s.replace(INVISIBLE, (ch) => {
    cleaned = true
    return byNumber(ch)
  })
  // Marks piled on one letter are shown as what they are.
  s = withoutPiles(s, (mark) => {
    cleaned = true
    return byNumber(mark)
  })
  return { text: s, cleaned }
}

/** Masks, cleans, then cuts to `max` characters (a cut text ends in "…"). */
export function guard(text: string, mask: Masker, max = SHORT_TEXT_CHARS): ShortText {
  const m = mask(text)
  const c = clean(m.text)
  const chars = [...c.text]
  const cut = chars.length > max
  return { text: cut ? chars.slice(0, Math.max(1, max - 1)).join("") + "…" : c.text, cut, covered: m.covered, cleaned: c.cleaned }
}
