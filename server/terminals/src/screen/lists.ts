/**
 * Shared pieces of reading a menu: rules, the cursor, the rows of a list, and the menu's two hashes.
 */
import type { Line } from "./grid.ts"
import { regionText, sha, type MenuRead, type OptionRead } from "./reading.ts"

export function isLightRule(t: string, cols: number): boolean {
  // A row of ─ from the first column, perhaps with " name ─" at its end (recorded).
  return t.length >= Math.max(10, cols - 2) && t.startsWith("───") && /^─+(?: .+ ─)?$/.test(t)
}

export function isHeavyRule(t: string, cols: number): boolean {
  // A row of ▔, perhaps with a notice drawn into it near its end (recorded).
  return t.length >= Math.max(10, cols - 2) && t.startsWith("▔▔▔") && t.endsWith("▔")
}

export function isBlank(l: Line | undefined): boolean {
  return !l || l.text.trim() === ""
}

export function indentOf(t: string): number {
  const m = /^ */.exec(t)
  return m ? m[0].length : 0
}

/** The last row that isn't blank, at or above `from`. */
export function lastNonBlank(ls: Line[], from = ls.length - 1): number {
  for (let r = Math.min(from, ls.length - 1); r >= 0; r--) if (!isBlank(ls[r])) return r
  return -1
}

export interface ListRow {
  row: number
  /** Text from the label's column. */
  label: string
  /** Rows under it, further in (wrapped label or description), trimmed. */
  more: string[]
  cursor: boolean
  /** ↑ or ↓ drawn where the cursor goes: more above or below. */
  arrow: boolean
}

export interface ListScan {
  rows: ListRow[]
  cursorCol: number
  numbered: boolean
  /** A row that isn't an option has the cursor (Next/Submit/Enable selected, or a row we don't take as an option). */
  submitRow?: { row: number; label: string; cursor: boolean }
  /** Where the list stopped (the first row after it). */
  end: number
  more: boolean
}

/** What a list whose rows go on below what is shown ends with, where it says how many: `    ↓ 21 more` (recorded). */
const MORE_BELOW = /^ {4}↓ \d+ more$/

const SUBMIT_WORDS = new Set(["Enable selected", "Next", "Submit"])

/**
 * Reads a list between `from` and `to`, whose cursor is a mark (`❯` or `›`) before exactly one row. Returns null when
 * the cursor isn't there exactly once.
 */
export function scanList(
  ls: Line[],
  from: number,
  to: number,
  opts: { mark?: string; isOption?: (label: string) => boolean; maxCursorCol?: number } = {},
): ListScan | null {
  const mark = opts.mark ?? "❯"
  const maxCol = opts.maxCursorCol ?? 4
  const cursorRows: { row: number; col: number }[] = []
  for (let r = from; r <= to; r++) {
    const t = ls[r]?.text ?? ""
    const i = t.indexOf(mark)
    if (i >= 0 && i <= maxCol && t.slice(0, i).trim() === "" && (t[i + 1] === " " || t.length === i + 1)) cursorRows.push({ row: r, col: i })
  }
  if (cursorRows.length !== 1) return null
  const c = cursorRows[0]!.col
  const cursorRow = cursorRows[0]!.row
  const cursorLabel = (ls[cursorRow]?.text ?? "").slice(c + 2)
  let numbered = /^\d+\. /.test(cursorLabel)
  if (!numbered) {
    // The cursor may be on a Next/Submit row: the list is numbered if its first row at the label's column is.
    for (let r = from; r <= to; r++) {
      const t = ls[r]?.text ?? ""
      if (t.slice(0, c + 2).trim() === "" && t.length > c + 2 && t[c + 2] !== " ") {
        numbered = /^\d+\. /.test(t.slice(c + 2))
        break
      }
    }
  }
  const rows: ListRow[] = []
  let submitRow: ListScan["submitRow"]
  let more = false
  let end = to + 1
  let started = false
  for (let r = from; r <= to; r++) {
    const t = ls[r]?.text ?? ""
    if (t.trim() === "") continue
    if (MORE_BELOW.test(t)) {
      // Not a row of the list, though it stands where one would.
      more = true
      continue
    }
    const head = t.slice(0, c)
    const at = t[c] ?? " "
    const lead = head.trim() === "" && (at === mark || at === " " || at === "↑" || at === "↓") && t[c + 1] === " "
    const rest = t.slice(c + 2)
    const isCursor = r === cursorRow
    if (lead && SUBMIT_WORDS.has(rest.trim()) && indentOf(rest) >= 1 && (!numbered || !/^\d+\. /.test(rest))) {
      submitRow = { row: r, label: rest.trim(), cursor: isCursor }
      started = true
      continue
    }
    if (lead && rest.length > 0 && rest[0] !== " " && (!numbered || /^\d+\. /.test(rest)) && (!opts.isOption || opts.isOption(rest))) {
      rows.push({ row: r, label: rest, more: [], cursor: isCursor, arrow: at === "↑" || at === "↓" })
      if (at === "↑" || at === "↓") more = true
      started = true
      continue
    }
    if (isCursor) {
      // The cursor is on a row that isn't an option we know.
      submitRow = { row: r, label: rest.trim(), cursor: true }
      started = true
      continue
    }
    if (started && indentOf(t) > c + 2 && rows.length > 0) {
      rows[rows.length - 1]!.more.push(t.trim())
      continue
    }
    if (!started) continue
    if (indentOf(t) <= c + 1 || (numbered && indentOf(t) === c + 2)) {
      end = r
      break
    }
  }
  if (numbered) {
    // The numbers run on without a gap; a list caught half redrawn doesn't.
    const nums = rows.map((x) => Number(/^(\d+)\./.exec(x.label)?.[1] ?? NaN))
    for (let i = 1; i < nums.length; i++) if (nums[i] !== nums[i - 1]! + 1) return null
    if (nums.length > 0 && nums[0] !== 1 && !more) return null
  }
  return { rows, cursorCol: c, numbered, ...(submitRow ? { submitRow } : {}), end, more }
}

export function stripNumber(label: string): string {
  return label.replace(/^\d+\.\s+/, "")
}

/** Splits "Label   description" at the first run of two or more spaces. */
export function splitColumns(label: string): { label: string; description?: string } {
  const m = /^(.*?\S)\s{2,}(\S.*)$/.exec(label)
  return m ? { label: m[1]!, description: m[2]! } : { label: label.trim() }
}

export function finishMenu(
  ls: Line[],
  m: Omit<MenuRead, "cursor" | "full" | "identity"> & { cursorRow?: number; cursorOther?: boolean; submitCursor?: boolean; cursorIndex?: number },
): MenuRead {
  const { cursorRow, cursorOther, submitCursor, cursorIndex, ...rest } = m
  let cursor: MenuRead["cursor"] = -1
  if (cursorIndex !== undefined) cursor = cursorIndex
  else if (submitCursor) cursor = "submit"
  else if (cursorOther) cursor = "other"
  else if (cursorRow !== undefined) {
    const i = m.options.findIndex((o) => o.row === cursorRow)
    cursor = i >= 0 ? i : "other"
  }
  const identity = sha(JSON.stringify([m.which, m.question, m.options.map((o) => [o.label, o.description ?? ""]), m.multiple, m.steps?.index ?? -1, m.steps?.titles ?? [], m.readable]))
  const full = sha(regionText(ls, m.top, m.bottom) + "\n" + JSON.stringify(m.options.map((o) => [o.current, o.checked ?? null])) + `\n${String(cursor)}`)
  return { ...rest, cursor, identity, full }
}

export function optionsFrom(scan: ListScan, f: (r: ListRow) => Omit<OptionRead, "row"> | null): { options: OptionRead[]; cursorRow?: number; cursorOther: boolean } {
  const options: OptionRead[] = []
  let cursorRow: number | undefined
  let cursorOther = false
  for (const r of scan.rows) {
    const o = f(r)
    if (!o) {
      if (r.cursor) cursorOther = true
      continue
    }
    options.push({ ...o, row: r.row })
    if (r.cursor) cursorRow = r.row
  }
  if (scan.submitRow?.cursor && !SUBMIT_WORDS.has(scan.submitRow.label)) cursorOther = true
  return { options, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther }
}

/** A row's width in columns. */
export function widthOf(l: Line | undefined): number {
  return l ? l.cells.reduce((n, c) => n + (c.w || 1), 0) : 0
}

/** The columns the first word of a row takes. */
function firstWordWidth(l: Line | undefined): number {
  const from = l?.cells.findIndex((c) => c.ch.trim() !== "") ?? -1
  if (from < 0) return 0
  const rest = l!.cells.slice(from)
  const to = rest.findIndex((c) => c.ch.trim() === "")
  return rest.slice(0, to < 0 ? undefined : to).reduce((n, c) => n + c.w, 0)
}

/**
 * An option's label and what is said under it. The agent draws both from the same column on, the label first, and breaks each at the last word that
 * fits its window (recorded). Nothing marks where the label ends. But a row that still had room for the next row's first word wasn't
 * broken for want of it: there the label was over.
 */
export function labelAndDetail(ls: Line[], r: ListRow, cols: number): { label: string; detail: string[] } {
  const below: Line[] = []
  for (let i = r.row + 1; below.length < r.more.length && i < ls.length; i++) if (!isBlank(ls[i])) below.push(ls[i]!)
  let own = 0
  for (let above = ls[r.row]; own < below.length && widthOf(above) + 1 + firstWordWidth(below[own]) > cols; own++) above = below[own]
  return { label: [r.label, ...r.more.slice(0, own)].join(" "), detail: r.more.slice(own) }
}

export function isSubmitWord(s: string): boolean {
  return SUBMIT_WORDS.has(s)
}
