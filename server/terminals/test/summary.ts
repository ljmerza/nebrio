/** A short, stable summary of a reading, for comparing with what a screen is known to show. */
import type { Reading } from "../src/screen/reading.ts"

export function summary(r: Reading): string {
  const s = r.says
  if (s.kind === "box") {
    return ["box", s.working ? "working" : "", s.mode ? `mode=${s.mode}` : "", s.workingWord ? `word=${s.workingWord}` : "", s.words !== undefined ? `words=${JSON.stringify(s.words)}` : ""].filter(Boolean).join(" ")
  }
  if (s.kind !== "menu") return s.kind
  const m = r.menu!
  if (!m.readable) return `menu ${m.which} unreadable`
  const opts = m.options.map((o) => o.label + (o.checked === undefined ? "" : o.checked ? "[x]" : "[ ]") + (o.current ? "*" : "")).join("|")
  return [`menu ${m.which}`, `cursor=${m.cursor}`, m.steps ? `step=${m.steps.index}/${m.steps.titles.join(",")}` : "", m.multiple ? "multiple" : "", m.more ? "more" : "", m.hasSubmit ? "submit" : "", `[${opts}]`].filter(Boolean).join(" ")
}

const choices = (r: Reading): string => JSON.stringify(r.menu?.options.map((o) => [o.label, o.description ?? ""]))

/**
 * What a part of a screen may read as, given what the whole reads as. `sameMenu` is how strictly a menu must match: by identity (question,
 * options, steps) for a screen cut short, by its choices for two screens mixed (a question's text or title over another's options can't be
 * told from one picture; the tracker's settled double read and the synchronised-output block keep that from ever being believed).
 */
export function allowedPart(part: Reading, whole: Reading[], sameMenu: "choices" | "identity" = "identity"): boolean {
  const s = part.says
  if (s.kind === "unreadable" || s.kind === "starting") return true
  if (s.kind === "menu") {
    // The same menu as one of the wholes, or one that only says something waits.
    if (!part.menu!.readable) return true
    return whole.some((w) => (sameMenu === "identity" ? w.menu?.identity === part.menu!.identity : w.menu && choices(w) === choices(part)))
  }
  // A box: its words must be one of the wholes' words; never words made of two screens.
  return whole.some((w) => w.says.kind === "box" && w.says.words === s.words) || s.words === undefined && whole.some((w) => w.says.kind === "box")
}
