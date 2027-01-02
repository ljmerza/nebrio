/**
 * From a reader's menu to the contract's `TerminalMenu`, and the showing ids that name one showing of a menu.
 *
 * Every word from the screen goes through `guard` (masked, cleaned, cut): a menu's words are screen content and may hold secrets or somebody
 * else's words. Limits are the contract's: at most 30 options, at most 10 step titles of at most 80 characters.
 */
import { randomBytes } from "node:crypto"
import { blockedDigest, type TerminalMenu } from "../../codec/src/index.ts"
import { clean, guard } from "./guard.ts"
import type { Masker } from "./ports.ts"
import type { MenuRead } from "./screen/reading.ts"
import { MAX_OPTIONS, STEPS_IN_A_MENU, MAX_STEP_TITLE, WHAT_MAX } from "./numbers.ts"

const B32 = "abcdefghijklmnopqrstuvwxyz234567"

/**
 * What the id of a menu that can't be read begins with (PROTOCOL §11.17): it can't be pressed. On the wire the session's `shortId` follows, which only
 * whoever watches the sessions knows and puts there; no press with either id reaches a terminal.
 */
const UNREADABLE = "unreadable-"

/** A fresh id for one showing of a menu: `show-`, or `unreadable-`, and 16 base-32 letters. */
export function newShowingId(readable: boolean): string {
  let s = readable ? "show-" : UNREADABLE
  for (const b of randomBytes(16)) s += B32[b & 31]
  return s
}

/** What was blocked as it is told: whole, with secrets covered and nothing hidden. The digest is over exactly that. */
export function blockedAs(m: MenuRead, mask: Masker): { what: string; cleaned: boolean; digest: string } | null {
  if (!m.blocked) return null
  const { text, covered } = mask(m.blocked.what)
  const what = text.split("\n").map((l) => clean(l))
  const words = what.map((l) => l.text).join("\n")
  if (covered || words.length > WHAT_MAX || words.trim() === "") return null
  return { what: words, cleaned: what.some((l) => l.cleaned), digest: blockedDigest(words, m.blocked.by) }
}

export function toTerminalMenu(showingId: string, m: MenuRead, mask: Masker): TerminalMenu {
  if (m.blocked) {
    const b = blockedAs(m, mask)
    // Not whole, or with a secret in it that can't be shown: whoever says yes must see exactly what they allow.
    if (!b) return { kind: "unreadable", showingId }
    const { once, this_session, always } = m.blocked.keys
    return {
      kind: "allow_blocked", showingId, ...b, blockedBy: m.blocked.by,
      choices: [...(once ? ["once" as const] : []), ...(this_session ? ["this_session" as const] : []), ...(always ? ["always" as const] : []), "leave"],
    }
  }
  if (!m.readable || m.options.length === 0) return { kind: "unreadable", showingId }
  const options = m.options.slice(0, MAX_OPTIONS).map((o) => ({
    label: guard(o.label, mask),
    ...(o.description ? { description: guard(o.description, mask) } : {}),
    current: o.current,
    ...(o.checked !== undefined ? { checked: o.checked } : {}),
  }))
  let steps: { index: number; titles: string[] } | undefined
  if (m.steps && m.steps.titles.length > 0) {
    const titles = m.steps.titles.slice(0, STEPS_IN_A_MENU).map((t) => cutTitle(guard(t, mask, MAX_STEP_TITLE).text))
    // An index past what can be listed can't be shown truthfully; the steps are left out rather than wrong.
    if (m.steps.index >= 0 && m.steps.index < titles.length) steps = { index: m.steps.index, titles }
  }
  return {
    kind: "choices", showingId, question: guard(m.question, mask), options, multiple: m.multiple,
    ...(steps ? { steps } : {}), more: m.more || m.options.length > MAX_OPTIONS,
  }
}

function cutTitle(t: string): string {
  const chars = [...t]
  return chars.length > MAX_STEP_TITLE ? chars.slice(0, MAX_STEP_TITLE - 1).join("") + "…" : t
}
