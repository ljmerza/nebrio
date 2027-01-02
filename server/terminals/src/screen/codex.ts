/**
 * Reads a Codex screen (0.169.0, recorded).
 *
 * - The box is the lowest row starting `›` (or `!` in shell mode) at column 0 with no background, followed by a blank row and at most a status
 *   row and a footer. Its placeholder ("Ask Codex to do anything") is dim; words are the cells that aren't.
 * - Menus are told by their footers: approvals ("Press enter to confirm or esc to cancel"), questions ("enter to submit answer"), pickers
 *   ("enter select · esc back"), pages ("enter/esc confirm"), the trust question, and pages that can't be read (resume, rewind, find).
 * - Working shows as a "Working (…)" row, "esc to interrupt" or the "tab to queue message" footer. Codex says little on screen; whoever needs
 *   more asks its server (recorded).
 */
import { lines, type Grid, type Line } from "./grid.ts"
import { finishMenu, isBlank, lastNonBlank, optionsFrom, scanList, splitColumns, stripNumber } from "./lists.ts"
import { STARTING, UNREADABLE, type BoxRead, type MenuRead, type MenuWhich, type Reading } from "./reading.ts"

export function readCodex(grid: Grid): Reading {
  const ls = lines(grid)
  const end = lastNonBlank(ls)
  if (end < 0) return STARTING
  const footer = ls[end]!.text.trim()
  const menu = readMenu(ls, end, footer)
  if (menu) return menu
  const box = findBox(ls, end, grid.cursor)
  if (box) return readBoxScreen(ls, box, end)
  if (looksLikeStart(ls)) return STARTING
  return UNREADABLE
}

// ---------------------------------------------------------------------------------------------------------------------
// The box

function findBox(ls: Line[], end: number, cursor: { row: number; col: number }): BoxRead | null {
  // Codex draws its composer at the foot of the screen: its last row is the screen's last row.
  if (end !== ls.length - 1) return null
  // Below the box: a blank row, then no more than a status row, a footer and a find row.
  for (let r = end; r >= 0 && r >= end - 6; r--) {
    const l = ls[r]!
    if (!/^[›!](?: |$)/.test(l.text) || /^› \d+\. /.test(l.text)) continue
    // A message already sent is drawn on a grey background; the box isn't.
    if (l.cells[0]?.bg || l.cells[2]?.bg) return null
    // The chosen row of a command list above the box is drawn inverse; the box's own mark isn't.
    if (l.cells[0]?.inverse) continue
    let bottom = r
    while (bottom + 1 <= end && !isBlank(ls[bottom + 1]) && ls[bottom + 1]!.text.startsWith("  ")) bottom++
    // An empty last line of the box is blank but holds the cursor.
    if (cursor.row === bottom + 1 && isBlank(ls[bottom + 1]) && bottom + 2 <= end && isBlank(ls[bottom + 2])) bottom++
    // Exactly one blank row parts the box from what is under it (on every screen seen); more means this `›` row is something else.
    if (bottom + 2 <= end && isBlank(ls[bottom + 2])) return null
    const after = ls.slice(bottom + 1, end + 1).filter((x) => !isBlank(x))
    if (bottom + 1 <= end && !isBlank(ls[bottom + 1])) return null
    // At least the status row or a footer must be there: without it the box may be only half drawn.
    if (after.length === 0 || after.length > 3) return null
    const shell = l.text.startsWith("!")
    const typed: string[] = []
    let hint = false
    for (let row = r; row <= bottom; row++) {
      let s = ""
      for (const c of ls[row]!.cells.slice(2)) {
        if (c.dim) {
          if (c.ch.trim() !== "") hint = true
          continue
        }
        s += c.ch
      }
      typed.push(s.replace(/[  ]+$/, ""))
    }
    // The placeholder stands alone in an empty box: words under it are another screen's.
    if (hint && typed[0] === "" && typed.slice(1).some((x) => x !== "")) return null
    while (typed.length > 0 && typed[typed.length - 1] === "") typed.pop()
    let words = typed.join("\n")
    if (words.replace(/[\s ]/g, "") === "") words = ""
    else hint = false
    if (shell) words = "!" + words
    return { ...(words ? { words } : {}), hint, shell, top: r, bottom }
  }
  return null
}

function readBoxScreen(ls: Line[], box: BoxRead, end: number): Reading {
  let working = false
  let workingWord: string | undefined
  let mode: string | undefined
  for (let r = box.bottom + 1; r <= end; r++) {
    const t = ls[r]!.text
    if (/\btab to queue message\b|\besc to interrupt\b/.test(t)) working = true
    if (/\bPlan mode \(shift\+tab to cycle\)/.test(t)) mode = "plan"
  }
  // The working row sits just above the box, past a blank row or two.
  for (let r = box.top - 1, seen = 0; r >= 0 && seen < 4; r--, seen++) {
    const t = ls[r]!.text
    if (t.trim() === "") continue
    const m = /^\S? ?(Working)\b.*\((?:.*\besc to interrupt\b.*|\d+[ms]?.*)\)/.exec(t)
    if (m) {
      working = true
      workingWord = m[1]!
    }
    break
  }
  return {
    says: {
      kind: "box", working,
      ...(box.words !== undefined ? { words: box.words } : {}),
      ...(mode !== undefined ? { mode } : {}),
      ...(workingWord !== undefined ? { workingWord } : {}),
    },
    box,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Menus

function menuReading(menu: MenuRead): Reading {
  return { says: { kind: "menu", which: menu.which }, menu }
}

function waits(which: MenuWhich, ls: Line[], top: number, end: number): Reading {
  return menuReading(finishMenu(ls, { which, readable: false, question: "", options: [], multiple: false, more: false, hasSubmit: false, keys: "list", top, bottom: end }))
}

function textBetween(ls: Line[], from: number, to: number): string {
  const out: string[] = []
  for (let r = from; r < to; r++) {
    const t = ls[r]!.text.trim()
    if (t) out.push(t)
  }
  return out.join(" ")
}

/** Where a block of rows begins: walking up from `from` until `blanks` blank rows in a row or a row that `stop` says ends it. */
function blockTop(ls: Line[], from: number, blanks: number): number {
  let r = from
  let run = 0
  while (r - 1 >= 0) {
    if (isBlank(ls[r - 1])) {
      run++
      if (run >= blanks) break
    } else run = 0
    r--
  }
  while (r < from && isBlank(ls[r])) r++
  return r
}

/** A menu's footer is there but the menu can't be read (half drawn, or not as known): something waits, nothing is guessed. */
function orUnreadable(r: Reading | null): Reading {
  return r ?? UNREADABLE
}

function readMenu(ls: Line[], end: number, footer: string): Reading | null {
  if (/^Press enter to confirm or esc to cancel$/i.test(footer)) return orUnreadable(approval(ls, end))
  if (/\benter to submit answer\b/.test(footer)) return orUnreadable(question(ls, end))
  if (/^enter select · esc back$/.test(footer)) return orUnreadable(picker(ls, end))
  if (/^enter\/esc confirm\b/.test(footer)) return orUnreadable(page(ls, end, "notice"))
  if (ls.some((l) => /^\s*Trust this folder\?/.test(l.text)) && /enter to confirm/i.test(footer)) return orUnreadable(page(ls, end, "trust"))
  if (/^\s*enter resume\b/.test(ls[end - 1]?.text ?? "") || /\benter resume\b/.test(footer)) return waits("pick_up", ls, blockTop(ls, end, 30), end)
  if (/^Browsing · /.test(footer) && /\brewind\b/.test(footer)) return waits("go_back", ls, end, end)
  if (/^Find: /.test(ls[end - 1]?.text.trim() ?? "") || /^No matches · .*esc cancel$/.test(footer)) return UNREADABLE
  return null
}

function approval(ls: Line[], end: number): Reading | null {
  const ask = findLast(ls, end, (t) => /^\s*Would you like to /.test(t))
  if (ask < 0) return null
  const scan = scanList(ls, ask + 1, end - 1, { mark: "›", maxCursorCol: 0 })
  if (!scan || !scan.numbered) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => ({ label: stripNumber([r.label, ...r.more].join(" ")).trim().replace(/\s+\((?:[a-z]|esc)\)$/, ""), current: false }))
  if (options.length < 2 || !/^Yes\b/.test(options[0]!.label) || !/^No\b/.test(options[options.length - 1]!.label)) return null
  const top = blockTop(ls, ask, 2)
  return menuReading(finishMenu(ls, {
    which: "permission", readable: true, question: textBetween(ls, ask, options[0]!.row), options, multiple: false, more: scan.more,
    hasSubmit: false, keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

function question(ls: Line[], end: number): Reading | null {
  const head = findLast(ls, end, (t) => /^\s*Question \d+\/\d+\b/.test(t))
  if (head < 0) return null
  const m = /Question (\d+)\/(\d+)/.exec(ls[head]!.text)!
  const index = Number(m[1]) - 1
  const count = Number(m[2])
  if (index < 0 || index >= count) return null
  const scan = scanList(ls, head + 1, end - 1, { mark: "›", maxCursorCol: 2 })
  if (!scan || !scan.numbered) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const s = splitColumns(stripNumber(r.label))
    const desc = [s.description, ...r.more].filter((x): x is string => !!x).join(" ")
    return { label: s.label, ...(desc ? { description: desc } : {}), current: false }
  })
  if (options.length === 0) return null
  const steps = count > 1 ? { index, titles: Array.from({ length: Math.min(count, 10) }, (_, i) => `Question ${i + 1}`) } : undefined
  return menuReading(finishMenu(ls, {
    which: "question", readable: true, question: textBetween(ls, head + 1, options[0]!.row), options, multiple: false, more: scan.more,
    ...(steps ? { steps } : {}), hasSubmit: false, keys: "list", top: head, bottom: end,
    ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/** A titled list ending "enter select · esc back": the model and effort pickers, permissions, and others. */
function picker(ls: Line[], end: number): Reading | null {
  const titleRow = listTitle(ls, end)
  if (titleRow < 0) return null
  const scan = scanList(ls, titleRow + 1, end - 1, { mark: "›", maxCursorCol: 0 })
  if (!scan || !scan.numbered) return null
  const title = ls[titleRow]!.text.trim()
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const s = splitColumns(stripNumber(r.label))
    const current = /\s*\(current\)$/.test(s.label)
    const desc = [s.description, ...r.more].filter((x): x is string => !!x).join(" ")
    return { label: s.label.replace(/\s*\(current\)$/, ""), ...(desc ? { description: desc } : {}), current }
  })
  if (options.length === 0) return null
  const which: MenuWhich = /^Select Model\b/.test(title) ? "model" : /\b(?:Reasoning|Effort)\b/i.test(title) ? "effort" : "other"
  return menuReading(finishMenu(ls, {
    which, readable: true, question: textBetween(ls, titleRow, titleRow + 1), options, multiple: false, more: scan.more, hasSubmit: false,
    keys: "list", top: titleRow, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/** A page with a few numbered choices: a notice about a model, or the trust question. */
function page(ls: Line[], end: number, which: MenuWhich): Reading | null {
  const top = blockTop(ls, end, 3)
  if (!isTitle(ls, top)) return null
  const scan = scanList(ls, top, end - 1, { mark: "›", maxCursorCol: 0 })
  if (!scan || !scan.numbered) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => ({ label: stripNumber([r.label, ...r.more].join(" ")).trim(), current: false }))
  if (options.length === 0) return null
  return menuReading(finishMenu(ls, {
    which, readable: true, question: textBetween(ls, top, options[0]!.row), options, multiple: false, more: scan.more, hasSubmit: false,
    keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/**
 * The title over a list whose footer is at `end`: walking up from the cursor's row over options, the rows under them and short gaps,
 * the first row that is none of those.
 */
function listTitle(ls: Line[], end: number): number {
  const cursor = findLast(ls, end - 1, (t) => /^› \d+\. /.test(t))
  if (cursor < 0) return -1
  let gap = 0
  for (let r = cursor - 1; r >= 0; r--) {
    const t = ls[r]!.text
    if (t.trim() === "") {
      if (++gap > 2) return -1
      continue
    }
    gap = 0
    if (/^ {2}\d+\. /.test(t) || /^ {4,}\S/.test(t)) continue
    return isTitle(ls, r) ? r : -1
  }
  return -1
}

/**
 * A row that can start a page or head a list: words two columns in (or Codex's `> You are in` line), with two blank rows or the top of
 * the screen above it. Anything else there (a frame, another screen's rows) means the page isn't all drawn: it isn't read.
 */
function isTitle(ls: Line[], r: number): boolean {
  const t = ls[r]?.text ?? ""
  if (!/^(?: {2}[\p{L}\p{N}]|> \S)/u.test(t)) return false
  // Codex leaves two blank rows between the conversation and its bottom pane (on every screen seen); at the top of the screen, all above is blank.
  for (let i = Math.max(0, r - 2); i < r; i++) if (!isBlank(ls[i])) return false
  return true
}

function findLast(ls: Line[], from: number, test: (t: string) => boolean): number {
  for (let r = Math.min(from, ls.length - 1); r >= 0; r--) if (test(ls[r]!.text)) return r
  return -1
}

function looksLikeStart(ls: Line[]): boolean {
  // The banner (braille art) and nothing else yet.
  return ls.every((l) => isBlank(l) || /^[\s⠀-⣿]*$/.test(l.text) || /^\s*>_ OpenAI Codex\b/.test(l.text))
}
