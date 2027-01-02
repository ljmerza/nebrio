/**
 * The words of one row of the agent's screen, without whatever stands before or behind them. An agent marks the
 * choice it stands on, the setting in force, both at once, and draws that otherwise from one version to the next. So no mark is known here
 * by its look: everything before the first letter or digit is one, in any number and order. What counts is the words, whole.
 */

export interface Row {
  /** Whole, with single spaces; empty: the row has none. */
  words: string
  /** Where they begin. */
  column: number
  /** `1.` or `2)` stood before them. */
  numbered: boolean
  /** Something else did that isn't the frame of a box. */
  marked: boolean
}

const FRAME = "\\s│|┃▌▐║╎┆"
const NUMBER = /^\d{1,2}(?:[.)](?=\s)|\uFE0F?\u20E3)/u
/** `[x]`, `( )`, `(•)`: something to tick. */
const BOX = /^(?:\[[^\]\p{Nd}]?\]|\((?:[^\p{L}\p{Nd})]|[xXoO])?\))/u
/** Signs that count as letters but belong to no script (`ℹ`) are marks too; what may begin words, quotes and brackets and a path, isn't. */
const MARK = /^(?:[^\p{L}\p{Nd}"'“‘\(\[\/]|[\p{L}&&\p{Script=Common}])/v
const IS_FRAME = new RegExp(`^[${FRAME}]`, "u")

/** What stands behind the words: signs by themselves, and those that are no punctuation right at the last word. */
function behindOff(t: string): string {
  const all = t.split(/\s+/).filter((x) => x !== "")
  while (all.length > 0 && !/[\p{L}\p{Nd}]/u.test(all.at(-1)!)) all.pop()
  const last = all.pop()
  if (last !== undefined) all.push(last.replace(/[^\p{L}\p{Nd}\p{P}]+$/u, ""))
  return all.join(" ")
}

/** `boxes`: something to tick is a mark as well. Where a choice may be pressed it isn't: it is left before the words, which then aren't known. */
export function marksOff(text: string, boxes = true): Row {
  let at = 0
  let numbered = false
  let marked = false
  for (;;) {
    const rest = text.slice(at)
    const number = NUMBER.exec(rest)
    const got = number ?? (boxes ? BOX.exec(rest) : null) ?? MARK.exec(rest)
    if (!got) break
    if (number) numbered = true
    else if (!IS_FRAME.test(got[0])) marked = true
    at += got[0].length
  }
  const words = behindOff(text.slice(at))
  return { words, column: at, numbered, marked: marked && words !== "" }
}
