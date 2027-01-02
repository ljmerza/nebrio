/**
 * Claude Code's trust question in the words it has had since 2.1.353:
 *
 *   ─────────────────────────────
 *    Trust this folder?
 *    /w/home/projects/orchard
 *    Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions
 *    ❯ No, exit
 *      Yes, I trust this folder
 *    enter to confirm · esc to cancel
 *
 * or the same of a repository, whose top it names. In some terminals `Learn more` is a link, without its address in the text.
 * Its words are all known but the path, and the path may hold any words, the question's own too. So it is read from its end upwards, every part whole and in its place: footer, choices, the sentence, and what is left is the path.
 *
 * A wrapped path can't be put together from the screen alone: a row may have ended at a space or in the middle of a name, and both look the
 * same. Then it is read only if its rows are the folder the terminal was started in, or for a repository one above it. Otherwise nothing is read.
 */
import path from "node:path"
import type { Line } from "./grid.ts"
import { finishMenu, isBlank, widthOf } from "./lists.ts"
import { clean } from "../guard.ts"
import { type OptionRead, type Reading } from "./reading.ts"

const TITLE = /^ Trust this (folder|repository)\?$/
const SENTENCES = ["Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions", "Files here can run code without asking. Learn more"]
const FOOTER = "enter to confirm · esc to cancel"
const NO = "No, exit"

/** One column in, as Claude Code draws it: what a conversation quotes stands two in. */
export function isTrustTitle(text: string): boolean {
  return TITLE.test(text)
}

/** The question whose rule is at `top` and whose last row is `end`; null when any part of it isn't there or isn't certain. */
export function readTrust(ls: Line[], top: number, end: number, folder?: string): Reading | null {
  const rows: number[] = []
  for (let r = top + 1; r <= end; r++) if (!isBlank(ls[r])) rows.push(r)
  const title = rows.shift() ?? -1
  const what = TITLE.exec(ls[title]?.text ?? "")?.[1] as "folder" | "repository" | undefined
  if (!what) return null

  /** Takes the last rows off, as many as hold exactly `words` however they are wrapped; null when they don't. */
  const takeLast = (words: string): number[] | null => {
    const want = withoutSpaces(words)
    let got = ""
    for (let i = rows.length - 1; i >= 0 && got.length < want.length; i--) {
      got = withoutSpaces(ls[rows[i]!]!.text) + got
      if (got.toLowerCase() === want.toLowerCase()) return rows.splice(i)
    }
    return null
  }
  if (!takeLast(FOOTER)) return null
  const yesWords = `Yes, I trust this ${what}`
  const options: OptionRead[] = []
  const cursors: number[] = []
  for (let k = 0; k < 2; k++) {
    let label: string | undefined
    let taken: number[] | null = null
    for (const [words, mark] of [[NO, ""], [NO, "❯"], [yesWords, ""], [yesWords, "❯"]] as const) {
      taken = takeLast(mark + words)
      if (!taken) continue
      label = words
      if (mark) cursors.push(taken[0]!)
      break
    }
    if (!taken || !label || !/^ [❯ ] \S/.test(ls[taken[0]!]!.text)) return null
    options.unshift({ label, current: false, row: taken[0]! })
  }
  const yes = options.findIndex((o) => o.label === yesWords)
  const no = options.findIndex((o) => o.label === NO)
  if (yes < 0 || no < 0 || cursors.length !== 1) return null
  let said: number[] | null = null
  const sentence = SENTENCES.find((x) => (said = takeLast(x)))
  if (sentence === undefined) return null
  const lastBefore = rows.at(-1) ?? -1

  const named = readPath(ls, rows, widthOf(ls[top]), what, folder)
  if (named === null) return null
  // Each part whole, as it is known, and not as this window wrapped it: the words' digest must be one at every width. A new line where a row is free.
  const apart = (above: number, below: number): string => (below - above > 1 ? "\n" : " ")
  const words = `Trust this ${what}?` + apart(title, rows[0]!) + clean(named).text + apart(lastBefore, said![0]!) + sentence
  const menu = finishMenu(ls, {
    which: "trust", readable: true, question: `Trust this ${what}? ${named} ${sentence}`, options, multiple: false, more: false, hasSubmit: false,
    keys: "list", top, bottom: end, cursorRow: cursors[0]!, trust: { yes, no, words, place: { what, path: named } },
  })
  return { says: { kind: "menu", which: "trust" }, menu }
}

/** The path on `rows`, or null when it isn't certain which it is. */
function readPath(ls: Line[], rows: number[], full: number, what: "folder" | "repository", folder: string | undefined): string | null {
  const first = rows[0]
  if (first === undefined || !/^ \//.test(ls[first]!.text)) return null
  // One block of rows: an empty row inside it means they aren't one path.
  if (rows.some((r, i) => r !== first + i)) return null
  const texts = rows.map((r) => ls[r]!.text.trim())
  // Shortened, or run to the window's edge and perhaps cut there: it may be the beginning of another.
  const maybeCut = texts.some((t) => /…|\.\.\./.test(t)) || widthOf(ls[rows.at(-1)!]) >= full - 1
  if (folder !== undefined) {
    const could = [folder]
    if (what === "repository" && !maybeCut) for (let p = folder; path.dirname(p) !== p; ) could.push((p = path.dirname(p)))
    const it = could.find((p) => isWrapped(p, texts))
    if (it !== undefined) return it
  }
  return maybeCut || texts.length > 1 ? null : texts[0]!
}

/** Whether `texts` are the rows of `whole`, with nothing but spaces lost between them. */
function isWrapped(whole: string, texts: string[]): boolean {
  let at = 0
  for (const t of texts) {
    while (whole[at] === " ") at++
    if (!whole.startsWith(t, at)) return false
    at += t.length
  }
  return whole.slice(at).trim() === ""
}

/** A row may have been broken at a space or without one, so the words are compared without any. */
function withoutSpaces(s: string): string {
  return s.replace(/\s/g, "")
}
