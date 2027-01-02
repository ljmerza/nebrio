/**
 * Reading Claude Code's screen (which wins).
 *
 * The box is a `─` rule, a row starting `❯` (or `!`), perhaps more rows two columns in, and another rule, with only
 * the status and mode lines below it. Without a box, the bottom of the screen is a dialog: from its top rule (`─` or
 * `▔`) to its footer. A dialog is read only when every part of it is there and in its place; anything else is
 * `unreadable`. Nothing is ever guessed: a menu whose rows don't add up is not a menu.
 */
import { lines, type Grid, type Line } from "./grid.ts"
import {
  finishMenu, isBlank, isHeavyRule, isLightRule, isSubmitWord, lastNonBlank, optionsFrom, scanList, splitColumns, stripNumber,
  labelAndDetail, widthOf, type ListRow, type ListScan,
} from "./lists.ts"
import { STARTING, UNREADABLE, linesOfRuns, type BoxRead, type MenuRead, type MenuWhich, type OptionRead, type Reading } from "./reading.ts"
import { isTrustTitle, readTrust } from "./trust.ts"

/** How the mode's line begins for each (recorded); no line fits two of them. */
const MODES: [RegExp, string][] = [
  [/^ {2}⏵⏵ accept edits on\b/, "acceptEdits"],
  [/^ {2}⏵⏵ auto mode on\b/, "auto"],
  [/^ {2}⏵⏵ bypass permissions on\b/, "bypassPermissions"],
  [/^ {2}⏸ manual mode on\b/, "default"],
  [/^ {2}⏵⏵ don['’]t ask on\b/, "dontAsk"],
  [/^ {2}⏸ plan mode on\b/, "plan"],
]

const SPINNER = /^([·✢*✶✻✽]) (.+?)…(?: \(.*)?$/

/**
 * The most rows below the box, blank ones and the command list aside: six of the person's own status line, two of the mode line on a narrow
 * window, and `main` with five agents under it. More is no foot of a box, and nothing is typed there.
 */
const BELOW_MOST = 6 + 2 + 6
/** A dialog has at most two rules of its own (recorded: its top, and one before "Chat about this"), and the text it shows, a plan for one, may bring two. */
const RULES_LOOKED_AT = 2 + 2

/** A row of the command list typing `/` opens: a command and what it does, or a description wrapped under its column. */
const COMMAND_LIST_ROW = /^ {2}(?:❯| ) \/\S+(?: {2,}\S.*)?$|^ {20,}\S/

export function readClaude(grid: Grid, folder?: string): Reading {
  const ls = lines(grid)
  const box = findBox(ls, grid.cols)
  if (box) return readBoxScreen(ls, box)
  const dialog = findDialog(ls, grid.cols, folder)
  if (dialog) return dialog
  return lonePages(ls) ?? (looksLikeStart(ls) ? STARTING : UNREADABLE)
}

// ---------------------------------------------------------------------------------------------------------------------
// The box

function findBox(ls: Line[], cols: number): BoxRead | null {
  // The lower rule is the last rule on the screen; only status, mode and agents rows may follow it.
  let r2 = -1
  for (let r = ls.length - 1; r >= 0; r--) {
    if (isLightRule(ls[r]!.text, cols)) {
      r2 = r
      break
    }
  }
  if (r2 < 2) return null
  let r1 = r2 - 1
  while (r1 >= 0 && !isLightRule(ls[r1]!.text, cols)) r1--
  if (r1 < 0 || r2 - r1 < 2) return null
  const first = ls[r1 + 1]!.text
  if (!/^[❯!](?:[  ]|$)/.test(first)) return null
  // A message already sent is drawn on a grey background (bg#373737); the box isn't.
  if (ls[r1 + 1]!.cells[0]?.bg) return null
  for (let r = r1 + 2; r < r2; r++) {
    const t = ls[r]!.text
    if (t !== "" && !t.startsWith("  ")) return null
  }
  // Below: no more than the person's status lines, the mode line and the agents' rows.
  // The ordinary look draws the command list here too, in place of the mode line (2.1.347): its rows don't count.
  const below = ls.slice(r2 + 1)
  if (below.filter((l) => !isBlank(l) && !COMMAND_LIST_ROW.test(l.text)).length > BELOW_MOST) return null
  if (below.some((l) => l.text.startsWith("❯") || isHeavyRule(l.text, cols))) return null
  // Everything Claude Code draws below its box starts two columns in. Words at the first column are the program's last ones after it
  // ended (`Resume this session with:`), under a box that no longer takes typing.
  if (below.some((l) => /^[^\s─]/.test(l.text))) return null
  // The trust question is short enough to pass for status lines, but it starts one column in: its rule is its own, not a box's.
  if (below.some((l) => isTrustTitle(l.text))) return null
  const shell = first.startsWith("!")
  const typed: string[] = []
  let hint = false
  for (let r = r1 + 1; r < r2; r++) {
    const row = ls[r]!.cells.slice(2)
    let s = ""
    for (let i = 0; i < row.length; i++) {
      const c = row[i]!
      if (c.dim) {
        if (c.ch.trim() !== "") hint = true
        continue
      }
      if (c.inverse) {
        // The cursor over a hint's first letter: a hint, not words (recorded).
        const next = row.slice(i + 1).find((x) => x.ch.trim() !== "")
        if (next?.dim) continue
      }
      s += c.ch
    }
    typed.push(s.replace(/[  ]+$/, ""))
  }
  while (typed.length > 0 && typed[typed.length - 1] === "") typed.pop()
  let words = typed.join("\n")
  if (words.replace(/[\s ]/g, "") === "") words = ""
  else hint = false
  if (shell) words = "!" + words
  return { ...(words ? { words } : {}), hint, shell, top: r1, bottom: r2 }
}

function readBoxScreen(ls: Line[], box: BoxRead): Reading {
  let mode: string | undefined
  let interrupt = false
  for (let r = box.bottom + 1; r < ls.length; r++) {
    const t = ls[r]!.text
    if (mode === undefined) for (const [re, m] of MODES) if (re.test(t)) mode = m
    if (/\besc to interrupt\b/.test(t)) interrupt = true
  }
  // The spinner is the last thing above the box, past a tip and a right-aligned notice.
  let workingWord: string | undefined
  for (let r = box.top - 1; r >= 0; r--) {
    const t = ls[r]!.text
    if (t.trim() === "" || /^ {2}⎿[  ]{2}Tip:/.test(t) || /^ {20,}\S/.test(t)) continue
    const m = SPINNER.exec(t)
    if (m) workingWord = m[2]!.trim()
    break
  }
  const working = interrupt || workingWord !== undefined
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
// Dialogs

function findDialog(ls: Line[], cols: number, folder: string | undefined): Reading | null {
  let end = lastNonBlank(ls)
  if (end < 0) return null
  // A named rule drawn under a dialog is its bottom, not its top.
  let underRule = false
  if (isLightRule(ls[end]!.text, cols)) {
    underRule = true
    end = lastNonBlank(ls, end - 1)
  }
  const tops: { row: number; heavy: boolean }[] = []
  for (let r = end; r >= 0 && tops.length < RULES_LOOKED_AT; r--) {
    const t = ls[r]!.text
    if (isLightRule(t, cols)) tops.push({ row: r, heavy: false })
    else if (isHeavyRule(t, cols)) tops.push({ row: r, heavy: true })
  }
  for (const top of tops) {
    const got = classify(ls, top.row, end, top.heavy, underRule, folder)
    if (got) return got
  }
  return null
}

type Classified = Reading | null

function classify(ls: Line[], top: number, end: number, heavy: boolean, underRule: boolean, folder: string | undefined): Classified {
  const body: { row: number; text: string }[] = []
  for (let r = top + 1; r <= end; r++) body.push({ row: r, text: ls[r]!.text })
  const nonBlank = body.filter((b) => b.text.trim() !== "")
  if (nonBlank.length === 0) return null
  const first = nonBlank[0]!
  // First of all: the path it names may hold the words of any other dialog. Not whole, it is nothing else either.
  if (isTrustTitle(first.text)) return readTrust(ls, top, end, folder) ?? UNREADABLE
  // The footer: the rows after the last blank row, joined (a narrow window wraps it).
  let fTop = end
  while (fTop - 1 > top && end - fTop < 2 && !isBlank(ls[fTop - 1]) && !/^\s*(?:[❯›]\s|\d+\.\s)/.test(ls[fTop - 1]!.text)) fTop--
  if (fTop - 1 > top && !isBlank(ls[fTop - 1])) fTop = end
  // Rows wrapped at words join with a space; a row that runs to the window's last column was wrapped by the terminal, mid-word.
  const full = widthOf(ls[top])
  let footer = ""
  for (let r = fTop; r <= end; r++) footer += (r > fTop && widthOf(ls[r - 1]) < full ? " " : "") + ls[r]!.text.trim()
  const has = (re: RegExp): { row: number; text: string } | undefined => body.find((b) => re.test(b.text))

  if (has(/^\s*Accessing workspace:/) || has(/Do you trust the files in this folder\?/)) return trust(ls, top, end, footer)
  if (/^\s*Ask(?: {2}| · )/.test(first.text)) return questionNew(ls, top, end, first.row, footer)
  if (/^\s?←\s+[☐☒✔]/.test(first.text)) return questionOld(ls, top, end, first.row, footer)
  if (has(/^\s*Do you want to /)) return permission(ls, top, end, footer)
  if (/^\s*What do you want to do\?$/.test(first.text)) return simpleList(ls, top, end, "limit", footer)
  if (/^\s*New MCP server found in this project: \S/.test(first.text)) return newServer(ls, top, end, footer)
  if (/new MCP servers? found in this project/.test(first.text)) return newServers(ls, top, end, footer)
  if (/^\s*Auto mode can't check actions/.test(first.text)) return waits("notice", ls, top, end)
  if (/^\s*We're changing auto mode to no longer charge for classifier requests\b/.test(first.text) && /\benter to continue\b/i.test(footer) && /\besc to cancel\b/i.test(footer)) {
    return waits("notice", ls, top, end)
  }
  if (/^\s*Your Claude Code trial has ended\./.test(first.text)) return waits("notice", ls, top, end)
  // What a command opens is told by its own title and its own footer, under either rule: from 2.1.347 its rule is `▔` in one look and
  // `─` in the other (recorded), so the rule tells nothing. Only the footer-less "Switch
  // model?" of 2.1.346 is read without a footer, and only under the `▔` it had then.
  const command = commandDialog(ls, top, end, heavy, underRule, footer, fTop, first.text.trim(), nonBlank[1]?.text.trim(), has)
  if (command !== undefined) return command
  return generic(ls, top, end, footer)
}

/**
 * The dialogs commands open (`/model`, `/effort`, `/mcp`, `/rewind`, `/resume`, `/login`, `/status`, and the plan's question), each told
 * by its title, the first row under its rule, and read only with its own footer. Undefined when the title is none of theirs.
 */
function commandDialog(
  ls: Line[], top: number, end: number, heavy: boolean, underRule: boolean, footer: string, fTop: number, title: string, second: string | undefined,
  has: (re: RegExp) => { row: number; text: string } | undefined,
): Classified | undefined {
  if (title === "Select model") return /\besc to cancel\b/i.test(footer) && /\benter to (?:save|set as default)\b/i.test(footer) ? readModels(ls, top, end, footer) : null
  if (title === "Switch model?" || title === "Change effort level?") return switchConfirm(ls, top, end, title === "Switch model?" ? "model" : "effort", heavy, underRule, footer, fTop)
  if (title === "Effort") return effortSlider(ls, top, end, footer)
  // The plan's question is recorded only as "Exit plan mode?" (both looks); a title merely holding "plan" stays read only under `▔`.
  if (/^Exit plan mode\?/.test(title) || (heavy && /plan/i.test(title))) return /\benter to confirm\b/i.test(footer) && /\besc to cancel\b/i.test(footer) ? simpleList(ls, top, end, "plan", footer) : null
  if (title === "Manage MCP servers" || title === "MCP servers") return serverList(ls, top, end, footer)
  if (/^Tools for /.test(title)) return simpleList(ls, top, end, "tool_servers", footer, { describe: true })
  if (second === "MCP server" || /^.+ MCP Server$/.test(title)) return simpleList(ls, top, end, "tool_servers", footer)
  if (has(/^\s*Full name:/)) return /\besc to go back\b/i.test(footer) ? waits("tool_servers", ls, top, end) : null
  if (title === "Resume session") return /\besc to close\b/i.test(footer) ? waits("pick_up", ls, top, end) : null
  if (title === "Rewind" || /^Restore the code and\/or conversation/.test(title)) return rewind(ls, top, end, footer)
  if (title === "Login" || has(/^\s*(?:Select login method:|How do you want to sign in\?|Paste code here if prompted)/)) {
    return /\besc to cancel\b/i.test(footer) ? waits("sign_in", ls, top, end) : null
  }
  if (/^Settings:?\s{1,}Status/.test(title)) return { says: { kind: "unreadable" } }
  return undefined
}

const FOOTER = /\b(?:enter|esc) to\b/i

function waits(which: MenuWhich, ls: Line[], top: number, end: number): Reading {
  const menu = finishMenu(ls, { which, readable: false, question: "", options: [], multiple: false, more: false, hasSubmit: false, keys: "list", top, bottom: end })
  return { says: { kind: "menu", which }, menu }
}

function menuReading(menu: MenuRead): Reading {
  return { says: { kind: "menu", which: menu.which }, menu }
}

/** The rows above a list, as one question. */
function textBetween(ls: Line[], from: number, to: number): string {
  const out: string[] = []
  for (let r = from; r < to; r++) {
    const t = ls[r]!.text.trim()
    if (t && !/^╌+$/.test(t)) out.push(t.replace(/^│ /, ""))
  }
  return out.join(" ")
}

/** The trust question in its older words, up to 2.1.352; the newer ones are in trust.ts. */
function trust(ls: Line[], top: number, end: number, footer: string): Classified {
  // The footer ends it: after a refusal the question stays on the screen with more words under it.
  if (!/to confirm/i.test(footer) || !/to cancel$/i.test(footer)) return null
  const scan = scanList(ls, top + 1, end - 1)
  if (!scan) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => ({ label: [r.label, ...r.more].join(" ").replace(/^\d+\.\s+/, ""), current: false }))
  const yes = options.findIndex((o) => /^Yes\b/.test(o.label))
  const no = options.findIndex((o) => /^No\b/.test(o.label))
  if (yes < 0 || no < 0) return null
  const firstOption = options[0]!.row
  // The question: everything from "Accessing workspace:" to the options, the folder included.
  const start = ls.findIndex((l, r) => r > top && /Accessing workspace:|Do you trust the files/.test(l.text))
  const question = textBetween(ls, start, firstOption).replace(/\s*Security guide$/, "")
  return menuReading(finishMenu(ls, {
    which: "trust", readable: true, question, options, multiple: false, more: scan.more, hasSubmit: false, keys: "list", top, bottom: end,
    ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther, trust: { yes, no, words: linesOfRuns(ls, start, firstOption) },
  }))
}

function permission(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!/esc to cancel/i.test(footer)) return null
  const scan = scanList(ls, top + 1, end - 1)
  if (!scan || !scan.numbered) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => ({ label: stripNumber([r.label, ...r.more].join(" ")), current: false }))
  if (options.length < 2 || !/^Yes\b/.test(options[0]!.label) || !/^No\b/.test(options[options.length - 1]!.label)) return null
  const firstOption = options[0]!.row
  const ask = ls.findIndex((l, r) => r > top && r < firstOption && /^\s*Do you want to /.test(l.text))
  if (ask < 0) return null
  // What is asked: the title, the command or file, and the question.
  const title = (ls[top + 1]?.text ?? "").trim().replace(/\s{2,}\d+ of \d+$/, "")
  const what = textBetween(ls, top + 2, ask).replace(/\s*(?:Ask rule|Permission rule|Hook) .*$/, "")
  const question = [title, what, textBetween(ls, ask, firstOption)].filter((s) => s).join(" — ")
  return menuReading(finishMenu(ls, {
    which: "permission", readable: true, question, options, multiple: false, more: scan.more, hasSubmit: false, keys: "list", top, bottom: end,
    ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/** A titled list of choices with a footer: plan, rate limit, server pages, rewind's choices, and the generic case. */
function simpleList(ls: Line[], top: number, end: number, which: MenuWhich, footer: string, o: { describe?: boolean } = {}): Classified {
  if (!FOOTER.test(footer)) return null
  const scan = scanList(ls, top + 1, end - 1)
  if (!scan) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const raw = stripNumber(r.label)
    const cols = o.describe || scan.numbered ? splitColumns(raw) : { label: raw.trim() }
    const desc = [cols.description, ...r.more].filter((s): s is string => !!s).join(" ")
    const current = / ✔$|\(current\)/.test(cols.label)
    return { label: cols.label.replace(/ ✔$/, ""), ...(desc ? { description: desc } : {}), current }
  })
  if (options.length === 0) return null
  const question = textBetween(ls, top + 1, options[0]!.row)
  return menuReading(finishMenu(ls, {
    which, readable: true, question, options, multiple: false, more: scan.more, hasSubmit: false, keys: "list", top, bottom: end,
    ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

function generic(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!FOOTER.test(footer)) return null
  // Only a numbered list is taken for choices here: unnumbered lists are pages with readers of their own (rewind, servers), and a list of
  // messages or files could pass for one.
  const scan = scanList(ls, top + 1, end - 1)
  if (!scan || !scan.numbered) return null
  return simpleList(ls, top, end, "other", footer)
}

/**
 * Claude Code's `/model` (recorded). Its rows have two columns, the name and what it is; a narrow window wraps each within its own
 * column and draws ✔ (the model in use) between them. So a row is read by columns: the description's column is where it starts on every
 * row that has one, and a wrapped row's part left of it continues the name. Rows that disagree about that column are not read.
 */
function readModels(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!/esc to cancel/i.test(footer)) return null
  const scan = scanList(ls, top + 1, end - 1)
  if (!scan || !scan.numbered) return null
  const labelAt = (r: ListRow): number => scan.cursorCol + 2 + (/^\d+\.\s+/.exec(r.label)?.[0].length ?? 0)
  const HEAD = /^(.*?\S)\s{2,}(?:(✔)\s{2,})?(?=\S)/
  let descCol: number | undefined
  for (const r of scan.rows) {
    const at = labelAt(r)
    const m = HEAD.exec(ls[r.row]!.text.slice(at))
    if (!m) continue
    const col = at + m[0].length
    if (descCol !== undefined && descCol !== col) return null
    descCol = col
  }
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const at = labelAt(r)
    const text = ls[r.row]!.text
    let label: string
    let current = false
    const desc: string[] = []
    if (descCol === undefined) {
      // No row has a second column: the name alone, ✔ after it, and what it is on the rows under it.
      const head = text.slice(at).trim()
      const mark = /^(.*?)\s+✔$/.exec(head)
      label = mark ? mark[1]! : head
      current = !!mark
      desc.push(...r.more)
    } else {
      const head = text.slice(at, descCol).trim()
      const mark = /^(.*?)\s*✔$/.exec(head)
      label = mark ? mark[1]! : head
      current = !!mark
      if (text.length > descCol) desc.push(text.slice(descCol).trim())
      // The rows under it: as many as the scan took, each split at the same columns.
      let k = 0
      for (let i = r.row + 1; k < r.more.length && i < ls.length; i++) {
        const t = ls[i]!.text
        if (t.trim() === "") continue
        k++
        const left = t.slice(at, descCol).trim()
        if (t.slice(0, at).trim() !== "") return null
        if (left) label += " " + left
        if (t.length > descCol && t.slice(descCol).trim()) desc.push(t.slice(descCol).trim())
      }
    }
    if (label === "") return null
    const d = desc.filter((x) => x).join(" ")
    return { label, ...(d ? { description: d } : {}), current }
  })
  if (options.length === 0 || options.length !== scan.rows.length || cursorOther) return null
  const lastRow = scan.rows[scan.rows.length - 1]!.row
  let effort: { level: string; isDefault: boolean } | undefined
  for (let r = lastRow + 1; r <= end; r++) {
    const m = /^\s*\S\s+([A-Za-z]+) effort( \(default\))?(?:\s+←\/→ to adjust)?$/.exec(ls[r]!.text)
    if (m && EFFORTS.includes(m[1]!.toLowerCase())) effort = { level: m[1]!.toLowerCase(), isDefault: !!m[2] }
  }
  const picker = { ...(effort ? { effort } : {}), sessionOnly: /\bs to use this session only\b/i.test(footer) }
  return menuReading(finishMenu(ls, {
    which: "model", readable: true, question: textBetween(ls, top + 1, options[0]!.row), options, multiple: false, more: scan.more,
    hasSubmit: false, keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther, picker,
  }))
}

/** From 2.1.347 the dialog has this footer; up to 2.1.346 it has none (recorded). */
const SWITCH_FOOTER = /^enter to confirm · esc to cancel$/

function switchConfirm(ls: Line[], top: number, end: number, which: "effort" | "model", heavy: boolean, underRule: boolean, footer: string, fTop: number): Classified {
  // With its footer (2.1.347): the two choices, then only blank rows down to the footer. Without one (up to 2.1.346): the two choices
  // must both be there and be the last rows. Either way the same menu is read.
  const footed = fTop > top + 1 && SWITCH_FOOTER.test(footer)
  if (!footed && !heavy) return null
  const last = footed ? fTop - 1 : end
  const scan = scanList(ls, top + 1, last)
  if (!scan || !scan.numbered || scan.rows.length !== 2) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => ({ label: stripNumber([r.label, ...r.more].join(" ")), current: false }))
  if (!/^Yes, switch to /.test(options[0]!.label) || !/^No, go back$/.test(options[1]!.label)) return null
  if (footed) {
    const lastChoiceRow = options[1]!.row + scan.rows[1]!.more.length
    if (lastChoiceRow >= fTop - 1) return null
    for (let r = lastChoiceRow + 1; r < fTop; r++) if (!isBlank(ls[r])) return null
  } else if (options[1]!.row !== end && !underRule) return null
  return menuReading(finishMenu(ls, {
    which, readable: true, question: textBetween(ls, top + 1, options[0]!.row), options, multiple: false, more: false, hasSubmit: false,
    keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/** From the least, as the slider has them. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"]

function effortSlider(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!/←\/→ to adjust/.test(footer) || !/esc to cancel/i.test(footer)) return null
  const markRow = ls.findIndex((l, r) => r > top && r < end && /─*▲─*/.test(l.text) && l.text.includes("▲"))
  if (markRow < 0) return null
  const wordsRow = markRow + 1
  const wt = ls[wordsRow]?.text ?? ""
  const at = [...ls[markRow]!.text].indexOf("▲")
  const options: OptionRead[] = []
  let nearest = -1
  let best = Infinity
  for (const w of EFFORTS) {
    const i = wt.search(new RegExp(`(?<![a-z])${w}(?![a-z])`))
    if (i < 0) return null
    const centre = i + Math.floor(w.length / 2)
    if (Math.abs(centre - at) < best) {
      best = Math.abs(centre - at)
      nearest = options.length
    }
    options.push({ label: w, current: false, row: wordsRow })
  }
  // The middles of two neighbours stand nine columns apart at least: a ▲ further off than half of that stands at none.
  if (nearest < 0 || best > 4) return null
  // The ▲ stands for both what is in force and where the cursor is.
  options[nearest] = { ...options[nearest]!, current: true }
  return menuReading(finishMenu(ls, {
    which: "effort", readable: true, question: "Effort", options, multiple: false, more: false, hasSubmit: false, keys: "slider",
    top, bottom: end, cursorIndex: nearest,
  }))
}

function serverList(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!FOOTER.test(footer)) return null
  const marks = /^[✔✘⚠◯…] |^… /
  // Those of the project's file that wait or were refused stand after the others, name first.
  const undecided = /^(\S.*?) · (◯ from this project's \.mcp\.json)$/
  const scan = scanList(ls, top + 1, end - 1, { isOption: (l) => marks.test(l) || undecided.test(l) })
  if (!scan) return null
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const waiting = undecided.exec(r.label)
    if (waiting) return { label: waiting[1]!, description: waiting[2]!, current: false }
    const s = splitColumns(r.label.replace(marks, ""))
    const state = r.label[0]
    const desc = [s.description ?? (state === "✘" ? "failed" : undefined), ...r.more].filter((x): x is string => !!x).join(" ")
    return { label: s.label, ...(desc ? { description: desc } : {}), current: false }
  })
  if (options.length === 0) return null
  return menuReading(finishMenu(ls, {
    which: "tool_servers", readable: true, question: (ls[top + 1]?.text ?? "").trim(), options, multiple: false, more: scan.more,
    hasSubmit: false, keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
  }))
}

/** One new server of the project: three choices, all of which must be there by their words. The mark starts at going on without it. */
const ONE_SERVER = ["Continue without using this MCP server", "Use this MCP server", "Use this and all future MCP servers in this project"]

function newServer(ls: Line[], top: number, end: number, footer: string): Classified {
  const got = simpleList(ls, top, end, "tool_servers", footer)
  const labels = got?.menu?.options.map((o) => [o.label, o.description ?? ""].join(" ").trim()) ?? []
  if (labels.length !== ONE_SERVER.length || ONE_SERVER.some((w) => !labels.includes(w))) return waits("tool_servers", ls, top, end)
  got!.menu!.options.forEach((o, i) => {
    o.label = labels[i]!
    delete o.description
  })
  return got
}

function newServers(ls: Line[], top: number, end: number, footer: string): Classified {
  if (!/esc to reject all/i.test(footer)) return null
  const scan = scanList(ls, top + 1, end - 1, { isOption: (l) => /^\[[ ✔xX]\] /.test(l) })
  if (!scan || !scan.submitRow) return null
  const { options, cursorRow } = optionsFrom(scan, (r) => ({ label: r.label.slice(4).trim(), current: false, checked: r.label[1] !== " " }))
  if (options.length === 0) return null
  return menuReading(finishMenu(ls, {
    which: "tool_servers", readable: true, question: textBetween(ls, top + 1, Math.min(options[0]!.row, scan.rows[0]!.row)), options,
    multiple: true, more: scan.more, hasSubmit: true, keys: "list", top, bottom: end,
    ...(cursorRow !== undefined ? { cursorRow } : {}), submitCursor: scan.submitRow.cursor,
  }))
}

function rewind(ls: Line[], top: number, end: number, footer: string): Classified {
  // The list of messages can't be told apart from the lines under each; only the numbered choices are read.
  const chooser = ls.findIndex((l, r) => r > top && /^\s*Restore to the point before you sent this message:/.test(l.text))
  // The list of messages: known by the words over it; its footer was never recorded for certain, `esc to cancel` or `to exit`.
  if (chooser < 0) {
    const listed = ls.some((l, r) => r > top && r < end && /^\s*Restore the code and\/or conversation to the point before/.test(l.text))
    return listed || (/\benter to continue\b/i.test(footer) && /\besc to cancel\b/i.test(footer)) ? waits("go_back", ls, top, end) : null
  }
  // The chooser's choices are numbered and its footer goes back; the list of messages has neither.
  const scan = scanList(ls, chooser + 1, end - 1)
  if (!/\besc to go back\b/i.test(footer)) return null
  if (!scan || !scan.numbered) return waits("go_back", ls, top, end)
  const got = simpleList(ls, top, end, "go_back", footer)
  return got ?? waits("go_back", ls, top, end)
}

// ---------------------------------------------------------------------------------------------------------------------
// Question forms

function questionNew(ls: Line[], top: number, end: number, tabRow: number, footer: string): Classified {
  if (!/esc to cancel/i.test(footer) || !/to navigate/i.test(footer)) return null
  const tabText = ls[tabRow]!.text
  let titles: string[] = []
  let stepIndex: number | undefined
  if (/^\s*Ask · /.test(tabText)) {
    titles = []
  } else {
    const parts = tabText.replace(/^\s*Ask {2}/, "").split(/ {2,}/).map((p) => p.trim()).filter((p) => p)
    titles = parts.map((p) => p.replace(/ ✔$/, ""))
    if (titles[titles.length - 1] !== "Submit") return null
    // The open tab is drawn inverse.
    const cells = ls[tabRow]!.cells
    const text = ls[tabRow]!.text
    let from = text.indexOf("Ask") + 3
    for (let i = 0; i < parts.length; i++) {
      const at = text.indexOf(parts[i]!, from)
      if (at < 0) return null
      if (cells[at]?.inverse) stepIndex = i
      from = at + parts[i]!.length
    }
  }
  const review = ls.some((l, r) => r > tabRow && r < end && /^\s*(?:❯ )?\s*1\. Submit answers$/.test(l.text))
  if (review) stepIndex = titles.length - 1
  const scan = scanList(ls, tabRow + 1, end - 1)
  if (!scan || !scan.numbered) return null
  const multiple = scan.rows.some((r) => /^\d+\. \[[ ✔]\] /.test(r.label))
  if (!uniform(scan, review)) return null
  const free = freeTextRow(scan, review)
  // The window's width: the dialog's rule spans it.
  const cols = widthOf(ls[top])
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const split = labelAndDetail(ls, r, Math.max(cols, widthOf(ls[r.row])))
    const label = stripNumber(split.label)
    if (r.row === free || /^(?:\[[ ✔]\] )?Type something(?: else)?\.?$/.test(label)) return null
    const box = /^\[([ ✔])\] (.*)$/.exec(label)
    const desc = split.detail.join(" ")
    return {
      label: (box ? box[2]! : label).trim(), ...(desc ? { description: desc } : {}), current: false,
      ...(box ? { checked: box[1] === "✔" } : {}),
    }
  })
  if (options.length === 0) return null
  const question = textBetween(ls, tabRow + 1, scan.rows[0]!.row)
  const steps = titles.length > 0 && stepIndex !== undefined ? { index: stepIndex, titles } : undefined
  return menuReading(finishMenu(ls, {
    which: "question", readable: true, question, options, multiple, more: scan.more, hasSubmit: !!scan.submitRow && isSubmitWord(scan.submitRow.label),
    ...(steps ? { steps } : {}), ...(titles.length > 0 ? { stepKeys: "arrows" as const } : {}),
    keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
    submitCursor: !!scan.submitRow?.cursor && isSubmitWord(scan.submitRow.label),
  }))
}

function questionOld(ls: Line[], top: number, end: number, tabRow: number, footer: string): Classified {
  // The review of the old look is drawn with no footer (recorded): it is whole only when both its choices are there and are the last rows.
  const reviewWhole = /^\s*(?:❯ )?\s*2\. Cancel$/.test(ls[end]!.text) && /^\s*(?:❯ )?\s*1\. Submit answers$/.test(ls[end - 1]?.text ?? "") &&
    ls.some((l, r) => r > tabRow && r < end && /^\s*Review your answers$/.test(l.text))
  const hasFooter = /esc to cancel/i.test(footer)
  if (!hasFooter && !reviewWhole) return null
  const tabText = ls[tabRow]!.text.trim()
  const titles = tabText.replace(/^←\s+/, "").replace(/\s+→$/, "").split(/\s*[☐☒✔]\s+/).map((s) => s.trim()).filter((s) => s)
  if (titles[titles.length - 1] !== "Submit") return null
  // Up to 2.1.337 a middle rule stands before "Chat about this"; the list ends at it.
  let listEnd = hasFooter ? end - 1 : end
  for (let r = tabRow + 1; r < end; r++) if (/^─{10,}$/.test(ls[r]!.text)) {
    listEnd = r - 1
    break
  }
  const reviewing = ls.some((l, r) => r > tabRow && r <= listEnd && /^\s*Review your answers$/.test(l.text))
  const scan = scanList(ls, tabRow + 1, listEnd)
  if (!scan || !scan.numbered) return null
  const multiple = scan.rows.some((r) => /^\d+\. \[[ ✔]\] /.test(r.label))
  if (!uniform(scan, reviewing)) return null
  const free = freeTextRow(scan, reviewing)
  const { options, cursorRow, cursorOther } = optionsFrom(scan, (r) => {
    const label = stripNumber(r.label)
    if (r.row === free || /^(?:\[[ ✔]\] )?Type something\.?$/.test(label) || label === "Chat about this") return null
    const box = /^\[([ ✔])\] (.*)$/.exec(label)
    const desc = r.more.filter((m) => !isSubmitWord(m)).join(" ")
    return { label: (box ? box[2]! : label).trim(), ...(desc ? { description: desc } : {}), current: false, ...(box ? { checked: box[1] === "✔" } : {}) }
  })
  if (options.length === 0) return null
  const question = textBetween(ls, tabRow + 1, scan.rows[0]!.row)
  const steps = reviewing ? { index: titles.length - 1, titles } : undefined
  return menuReading(finishMenu(ls, {
    which: "question", readable: true, question, options, multiple, more: scan.more,
    hasSubmit: !!scan.submitRow && isSubmitWord(scan.submitRow.label), ...(steps ? { steps } : {}), stepKeys: "tab",
    keys: "list", top, bottom: end, ...(cursorRow !== undefined ? { cursorRow } : {}), cursorOther,
    submitCursor: !!scan.submitRow?.cursor && isSubmitWord(scan.submitRow.label),
  }))
}

/** A question's choices are all boxes to tick or none are; a list that mixes them is two screens at once. */
function uniform(scan: ListScan, review: boolean): boolean {
  if (review) return !scan.rows.some((r) => /^\d+\. \[[ ✔]\] /.test(r.label))
  const boxed = scan.rows.map((r) => /^\d+\. \[[ ✔]\] /.test(r.label))
  return boxed.every((b) => b === boxed[0])
}

/**
 * A question always ends its list with a row for the person's own words: "Type something." until they type, then their
 * words. So the last numbered row of a whole list (not the review page) is that row, whatever it says.
 */
function freeTextRow(scan: ListScan, review: boolean): number {
  if (review || scan.more) return -1
  const last = scan.rows[scan.rows.length - 1]
  return last && scan.rows.length > 1 ? last.row : -1
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages with no rule

function lonePages(ls: Line[]): Reading | null {
  const all = ls.map((l) => l.text)
  if (all.some((t) => /Welcome to Claude Code/.test(t)) || all.some((t) => /^\s*Paste code here if prompted/.test(t)) || all.some((t) => /^\s*Select login method:/.test(t))) {
    const end = lastNonBlank(ls)
    return waits("sign_in", ls, 0, Math.max(0, end))
  }
  return null
}

function looksLikeStart(ls: Line[]): boolean {
  // Nothing yet but the banner, or nothing at all.
  return ls.every((l) => isBlank(l) || /[▐▛▜▝▘▌█▀]/.test(l.text) || /^\s*(?:Claude Code v|\/|~)/.test(l.text.trim()) || /API Usage Billing|Claude (?:Max|Pro)/.test(l.text))
}

