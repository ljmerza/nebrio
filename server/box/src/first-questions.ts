/**
 * What the agent asks for itself before it works for the first time in a new folder (DESIGN §10.24, SAFETY TS-103, TS-104): its
 * words, whole, read off the screen of the very version that will run, in a container without a network, a sign-in or anybody's folder
 * (image/ask.py), always in the same terminal.
 *
 * Two questions are known, and the one about a folder. They count only when each was found in every part and when, with the marks the
 * answers become, the agent then asks nothing more: a version that asks something else, or keeps its answers elsewhere, gets nothing
 * written at all, and asks in the session's own terminal.
 *
 * Choices are known by their words alone, whole; how they are marked and where they stand says nothing (marks-off.ts).
 */
import { createRequire } from "node:module"
import type { Terminal as TerminalType } from "@xterm/headless"
import { gridFromTerminal, lines, type Grid } from "../../terminals/src/screen/grid.ts"
import { readScreen } from "../../terminals/src/screen/read.ts"
import { hasHiddenCharacters } from "../../codec/src/index.ts"
import type { OwnQuestionWord } from "../../../contract/ts/isolated-answers.ts"
import { marksOff } from "./marks-off.ts"
import { isObj, visible, type Json } from "./util.ts"

const { Terminal } = createRequire(import.meta.url)("@xterm/headless") as { Terminal: typeof TerminalType }

export interface FirstQuestion {
  question: OwnQuestionWord
  words: string
  choices?: { id: string; label: string }[]
}
export interface FirstQuestions {
  version?: string
  /** In the order they are asked. Empty: this version asks what isn't known here. */
  questions: FirstQuestion[]
  /** The question whether a folder is trusted, with `FOLDER` where its path stands. There exactly when `questions` has any. */
  trust?: string
}

/** Where the agent stands while it is asked; nobody's folder is called that. */
export const FOLDER = "/tmp/nebrio-asks/the-folder"
/** Wide enough that no line of theirs is broken, and high enough for the longest page. */
const COLS = 160
const ROWS = 60
/** Good for nothing: it is told to nobody but the made-up maker beside it. */
const KEY = "made-up-key-of-nebrio-that-opens-nothing"
/** The looks as the agent names them, and what it calls them in its settings. One it doesn't list here isn't offered. */
const LOOKS: ReadonlyMap<string, string> = new Map([
  ["auto (match terminal)", "auto"], ["dark mode", "dark"], ["light mode", "light"], ["dark mode (colorblind-friendly)", "dark-daltonized"], ["light mode (colorblind-friendly)", "light-daltonized"],
  ["dark mode (ansi colors only)", "dark-ansi"], ["light mode (ansi colors only)", "light-ansi"],
])
export const LOOK_IDS: ReadonlySet<unknown> = new Set(LOOKS.values())

/** The marks the person's answers become: in the agent's own two files, by the names its maker documents. */
export function marksOf(o: { look: string; folder: string; word?: string }): { ".claude.json": Json; "settings.json": Json } {
  return {
    ".claude.json": {
      hasCompletedOnboarding: true, projects: { [o.folder]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
      ...(o.word !== undefined ? { customApiKeyResponses: { approved: [o.word.slice(-20)], rejected: [] } } : {}),
    },
    "settings.json": { theme: o.look, skipDangerousModePermissionPrompt: true },
  }
}

/** Of one asking: its greeting has two pages. What the contract carries of the words, and of a version. */
const PAGES_MAX = 5
const WORDS_MAX = 8000
const VERSION_CHARS = 40

const UNASKED = ["--dangerously-skip-permissions"]
/** What image/ask.py is told. */
export function whatToAsk(program: string): object {
  const all = marksOf({ look: "dark", folder: FOLDER, word: KEY })
  const { customApiKeyResponses } = all[".claude.json"]
  const { projects: _p, ...greeted } = all[".claude.json"]
  return {
    program, folder: FOLDER, cols: COLS, rows: ROWS, key: KEY,
    runs: [
      // Its own first look is taken, to get to its notes on safety; it is gone with the folder it was taken in.
      { name: "welcome", files: { ".claude.json": { customApiKeyResponses } }, args: [], keys: ["\r", "\r"] },
      { name: "works_unasked", files: { ".claude.json": all[".claude.json"], "settings.json": { theme: "dark" } }, args: UNASKED, keys: [] },
      { name: "trust", files: { ".claude.json": greeted, "settings.json": all["settings.json"] }, args: [], keys: [] },
      { name: "nothing", files: all, args: UNASKED, keys: [] },
    ],
  }
}

async function drawnFrom(b64: unknown): Promise<Grid | null> {
  if (typeof b64 !== "string") return null
  const term = new Terminal({ cols: COLS, rows: ROWS, allowProposedApi: true, scrollback: 0 })
  try {
    await new Promise<void>((done) => term.write(Buffer.from(b64, "base64"), done))
    return gridFromTerminal(term)
  } finally {
    term.dispose()
  }
}

const FOOT = /^(press )?(enter|return)\b.*\b(confirm|continue|select)\b|^press enter\b|\besc to (cancel|exit)\b/i
const said = (t: string): string => t.replace(/^[\s│|┃▌▐]+|[\s│|┃▌▐]+$/g, "")
/** Without what is drawn before its first word. */
const barsOff = (row: string): string => said(row).replace(/^[^\p{L}\p{N}("'“‘]+(?=[\p{L}\p{N}])/u, "")
/** The words of a page: one line for each run of rows that belong together, an empty line where the page has one. Pictures and rules aren't words. */
function wordsIn(rows: string[]): string {
  const out: string[] = []
  let open = false
  for (const raw of rows) {
    const t = barsOff(raw).replace(/\s{2,}/g, " ")
    if (!/[\p{L}\p{N}]/u.test(t) || FOOT.test(t) || /[█▓▒░▀▄▌▐▛▜▙▟]/.test(t)) {
      if (out.length > 0 && t === "" && out.at(-1) !== "") out.push("")
      open = false
      continue
    }
    if (open && !/^(\d+[.)]|[-•*])\s/.test(t) && !/[.:?!]$/.test(out.at(-1)!)) out[out.length - 1] += ` ${t}`
    else out.push(t)
    open = true
  }
  // Its number isn't part of what it asks: it changes each time, and the words don't.
  return out.join("\n").replace(/ ?\bv\d+\.\d+\.\d+\b/g, "").replace(/\n{3,}/g, "\n\n").trim()
}

/** The words about a folder as PROTOCOL §11.17 has them: one line for each run of rows that nothing parts. The choices don't stand among them. */
function runsIn(rows: string[]): string {
  const runs: string[][] = [[]]
  rows.forEach((r, i) => {
    const { words } = marksOff(r)
    if (words === "") runs.push([])
    else runs.at(-1)!.push(i === 0 || words === FOLDER ? words : barsOff(r))
  })
  return runs.filter((r) => r.length > 0).map((r) => r.join(" ").replace(/\s+/g, " ")).join("\n")
}

/** A row that says which keys there are, wherever in it that stands. */
const KEYS = /\b(enter|return|esc|escape|tab|space|arrows?|arrow keys)\b.*\bto\b/i
const wordless = (r: string | undefined): boolean => r === undefined || marksOff(r).words === ""
type Choices = { before: string[]; labels: string[] }

/** The page's list of looks, by their names: whatever stands before them, and at any column. Null: there is none, or it can't be told which. */
function looksIn(rows: string[]): Choices | null {
  const all = rows.map((r) => marksOff(r))
  const known = all.flatMap((r, i) => (LOOKS.has(r.words.toLowerCase()) ? [i] : []))
  let first = known[0]
  const last = known.at(-1)
  if (first === undefined || last === undefined || new Set(known.map((i) => all[i]!.words.toLowerCase())).size !== known.length) return null
  // One list: nothing but choices between its first and its last.
  if (rows.slice(first, last + 1).some(wordless)) return null
  // One that nobody knows may stand above: with a number it is plainly one of them. Without, it stays among the words the person sees.
  if (all[first]!.numbered) while (first > 0 && all[first - 1]!.numbered && !wordless(rows[first - 1])) first--
  return { before: rows.slice(0, first), labels: all.slice(first, last + 1).map((r) => r.words) }
}

/** The page's one yes and one no, right under each other, in either order. Null: they aren't there, or a third choice is beside them. */
function yesNoIn(rows: string[], yes: RegExp): Choices | null {
  const all = rows.map((r) => marksOff(r))
  const no = /^no\b/i
  const at = all.flatMap((r, i) => {
    const next = all[i + 1]
    return next && ((no.test(r.words) && yes.test(next.words)) || (yes.test(r.words) && no.test(next.words))) ? [i] : []
  })
  if (at.length !== 1) return null
  const [a, b] = [all[at[0]!]!, all[at[0]! + 1]!]
  const numbered = a.numbered && b.numbered
  const choice = (i: number): boolean => {
    const r = all[i]!
    return numbered ? r.numbered : r.marked || r.numbered || r.column === a.column || r.column === b.column
  }
  const other = (i: number): boolean => !wordless(rows[i]) && !KEYS.test(all[i]!.words) && choice(i)
  // Above them it may be a sentence as well: where the two don't stand in one column, that says nothing, and it stays among the words the person sees.
  const above = at[0]! - 1
  if (above >= 0 && other(above) && (numbered || all[above]!.marked || all[above]!.numbered || a.column === b.column)) return null
  for (let i = at[0]! + 2; i < rows.length && !wordless(rows[i]); i++) if (other(i)) return null
  return { before: rows.slice(0, at[0]!), labels: [a.words, b.words] }
}

/** The agent's prompt, whatever it begins with: a row between two rules over the whole width, and below them its own words for working unasked. */
function promptIn(rows: string[]): boolean {
  const rules = rows.flatMap((r, i) => (/^[─━]+$/.test(r.trim()) && r.trim().length >= COLS - 2 ? [i] : []))
  const [top, bottom] = [rules.at(-2), rules.at(-1)]
  if (top === undefined || bottom === undefined || bottom - top < 2 || bottom - top > 4) return false
  return /^[^\p{L}\p{N}\s]/u.test(rows[top + 1]!) && marksOff(rows[top + 1]!).words === "" && rows.slice(bottom + 1).some((r) => /^bypass permissions on\b/i.test(marksOff(r).words))
}

function printedBy(printed: string): (Json & { runs: Json }) | null {
  try {
    const got = printed.trim().split("\n")
    const one: unknown = got.length === 1 ? JSON.parse(got[0]!) : null
    return isObj(one) && one.v === 1 && isObj(one.runs) ? (one as Json & { runs: Json }) : null
  } catch {
    return null
  }
}
const numberIn = (v: Json): string | undefined => /\b\d+\.\d+\.\d+[\w.-]{0,20}/.exec(typeof v.version === "string" ? v.version : "")?.[0]
/** Whether it was tried in there and didn't even say its number: its program doesn't run there. */
export function cannotRunThere(printed: string): boolean {
  const v = printedBy(printed)
  return v !== null && numberIn(v) === undefined
}

/** What it was found to ask. Null: nothing that could be read came out, which says nothing of the version. */
export async function readFirstQuestions(printed: string): Promise<FirstQuestions | null> {
  const v = printedBy(printed)
  if (!v) return null
  const number = numberIn(v)
  // It didn't even say its number: it can't be run there at all.
  if (number === undefined) return null
  const none: FirstQuestions = { version: number, questions: [] }
  const pages = async (name: string): Promise<{ rows: string[]; grid: Grid }[]> => {
    const r = v.runs[name]
    const seen = isObj(r) && Array.isArray(r.seen) ? r.seen : []
    const out: { rows: string[]; grid: Grid }[] = []
    for (const b of seen.slice(0, PAGES_MAX)) {
      const grid = await drawnFrom(b)
      if (grid) out.push({ grid, rows: lines(grid).map((l) => l.text) })
    }
    return out
  }

  const greeting = await pages("welcome")
  const looks = greeting.map((p) => looksIn(p.rows)).find((l) => l !== null)
  const choices = (looks?.labels ?? []).flatMap((label) => {
    const id = LOOKS.get(label.toLowerCase())
    return id === undefined ? [] : [{ id, label }]
  })
  const notes = greeting.map((p) => p.rows).find((rows) => rows.some((r) => /security notes/i.test(r)))
  if (!looks || choices.length < 2 || !notes) return none
  const welcome = `${wordsIn(looks.before)}\n\n${wordsIn(notes.slice(notes.findIndex((r) => /security notes/i.test(r))))}`

  const unasked = (await pages("works_unasked"))[0]
  const may = unasked && yesNoIn(unasked.rows, /^yes\b.*\baccept\b/i)
  if (!may || !may.before.some((r) => /bypass permissions mode/i.test(r))) return none

  const folder = (await pages("trust"))[0]
  const trusts = folder && yesNoIn(folder.rows, /^yes\b.*\btrust\b/i)
  const title = trusts?.before.findIndex((r) => /^trust this (folder|repository)\?$/i.test(marksOff(r).words)) ?? -1
  if (!trusts || title < 0) return none
  const after = trusts.before.slice(title + 1)
  const its = after.findIndex((r) => marksOff(r).words === FOLDER)
  if (its < 0) return none
  const trust = runsIn(trusts.before.slice(title))

  const then = (await pages("nothing"))[0]
  if (!then || (readScreen("claude_code", then.grid).says.kind !== "box" && !promptIn(then.rows))) return none
  const questions: FirstQuestion[] = [{ question: "welcome", words: welcome, choices }, { question: "works_unasked", words: wordsIn(may.before) }]
  // What the app would have to show as it isn't is no question it can be asked.
  if ([...questions.map((q) => q.words), trust].some((w) => w.length === 0 || w.length > WORDS_MAX || hasHiddenCharacters(w))) return none
  return { version: number.slice(0, VERSION_CHARS), questions, trust }
}

/** The words about one folder; null: nothing is known of how this version asks. */
export const trustWords = (q: FirstQuestions, folder: string): string | null => (q.trust === undefined ? null : q.trust.replace(FOLDER, () => visible(folder)))

/** As kept on disk. */
export function firstQuestionsFrom(v: unknown): FirstQuestions | null {
  if (!isObj(v) || !Array.isArray(v.questions) || (v.version !== undefined && typeof v.version !== "string")) return null
  const ok = v.questions.every((q) => isObj(q) && (q.question === "welcome" || q.question === "works_unasked") && typeof q.words === "string" && (q.choices === undefined || (Array.isArray(q.choices) && q.choices.every((c) => isObj(c) && LOOK_IDS.has(c.id) && typeof c.label === "string"))))
  if (!ok || (v.questions.length > 0) !== (typeof v.trust === "string" && v.trust.includes(FOLDER))) return null
  return v as unknown as FirstQuestions
}
