/**
 * Whether what the tree gives as a reason is there: every pointer to a section of one of the contract's documents and to a rule of its
 * SAFETY.md leads to one. What a section says is for eyes; that it is there is for this.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type Files = ReadonlyMap<string, () => Buffer>
/** Text of a document by its path from the tree's root, or undefined where it isn't there. */
/** `open`: what an unfinished tree may lack; nothing is followed then. */
export type Judged = { wrong: string[]; open: string[] }
export type Read = (path: string) => string | undefined

/** The names a document goes by in comments and notes, and where it lies. */
const DOCUMENTS: Record<string, string> = Object.fromEntries(["DECISIONS", "DESIGN", "LISTS", "PROTOCOL", "SAFETY", "STORAGE"].map((d) => [d, `contract/${d}.md`]))
/** Its entries are numbered through. */
const COUNTED = "DECISIONS"
const RULES = "contract/SAFETY.md"
const RULE = /\b(?:AS|CS|NS|TS|VS)-\d+\b/g

const NUMBER = String.raw`[1-9]\d{0,2}(?:\.\d{1,3})*`
const names = Object.keys(DOCUMENTS).sort((a, b) => b.length - a.length).join("|")
/** `PROTOCOL.md §6.10, §7 and §8`, `LISTS 19.3`: a document, then one section or several. */
const POINTER = new RegExp(String.raw`(?<![\w/-])(?:contract/)?(${names})(\.md)?` + "`?" + String.raw`,? (§?)(${NUMBER})(?![\w%])((?:(?:, | and | to |–)§?${NUMBER}(?![\w%]|[.,]\d))*)`, "g")
/** Behind a pointer, the words the place begins with or has: a sign, a number, a blank and words in quotes. */
const QUOTED = /^ "([^"]+)"/
/**
 * What can be pointed at in a document: the numbers of its headings, and of what is numbered below one without a heading of its own.
 * `counted`: a document whose entries are numbered through, and pointed at by that number alone.
 */
export function sectionsOf(text: string, counted = false): Set<string> {
  const found = new Set<string>()
  let under = ""
  for (const line of text.split("\n")) {
    const heading = new RegExp(String.raw`^#{1,6} (?:§)?(${NUMBER})\.?(?:\s|$)`).exec(line)
    if (heading) {
      under = heading[1]!
      found.add(under)
    } else if (/^#{1,6} /.test(line)) under = ""
    const item = new RegExp(String.raw`^(?:- )?(?:\| |\*\*)?(${NUMBER})(?:\.|\*\*| \|)`).exec(line)
    if (!item) continue
    if (counted || item[1]!.includes(".")) found.add(item[1]!)
    if (under) found.add(`${under}.${item[1]!}`)
  }
  return found
}

/** What stands under one number: its heading's part of the text with everything below it. */
export function underOf(text: string, section: string): string {
  const out: string[] = []
  let level = 0
  for (const line of text.split("\n")) {
    const heading = new RegExp(String.raw`^(#{1,6}) (?:§)?(${NUMBER})?`).exec(line)
    if (heading && level && heading[1]!.length <= level) level = 0
    if (heading?.[2] === section) level = heading[1]!.length
    if (level) out.push(line)
  }
  return out.join("\n")
}

export interface Pointer {
  line: number
  document: string
  section: string
  /** The words that are said to stand there. */
  words?: string
}

/** Every pointer in one text, with the line it stands on. */
export function pointersIn(text: string): Pointer[] {
  const found: Pointer[] = []
  for (const [i, line] of text.split("\n").entries()) {
    for (const m of line.matchAll(POINTER)) {
      const [, document, , , first, more] = m
      const words = more ? undefined : QUOTED.exec(line.slice(m.index + m[0].length))?.[1]
      if (words) {
        found.push({ line: i + 1, document: document!, section: first!, words })
        continue
      }
      for (const section of [first!, ...[...more!.matchAll(new RegExp(NUMBER, "g"))].map((x) => x[0])]) found.push({ line: i + 1, document: document!, section })
    }
  }
  return found
}

const SPEAKS = /\.(?:css|kt|kts|md|mjs|mts|py|sh|toml|ts|tsv|xml|yml)$/

/** `skip`: files that point at sections which aren't meant to be there, such as this check's own test. */
export function judgePointers(files: Files, read: Read, skip: readonly string[] = []): Judged {
  const wrong: string[] = []
  const text = Object.fromEntries(Object.entries(DOCUMENTS).map(([name, path]) => [name, read(path)]))
  const open = Object.entries(DOCUMENTS).filter(([name]) => text[name] === undefined).map(([, path]) => `${path}: isn't there`)
  if (open.length) return { wrong, open }
  const sections = Object.fromEntries(Object.entries(text).map(([name, t]) => [name, sectionsOf(t!, name === COUNTED)]))
  const rules = new Set([...text.SAFETY!.matchAll(RULE)].map((m) => m[0]))
  for (const [path, body] of files) {
    if (!SPEAKS.test(path) || skip.includes(path)) continue
    const said = body().toString("utf8")
    for (const { line, document, section, words } of pointersIn(said)) {
      if (!sections[document]!.has(section)) wrong.push(`${path}:${line} points to ${document} §${section}, which isn't there`)
      else if (words !== undefined && document !== COUNTED) {
        const under = underOf(text[document]!, section)
        if (under && !under.includes(words.replace(/…$/, ""))) wrong.push(`${path}:${line} says that ${document} §${section} has the words "${words}", and it hasn't`)
      }
    }
    for (const [i, line] of said.split("\n").entries()) for (const m of line.matchAll(RULE)) if (!rules.has(m[0])) wrong.push(`${path}:${i + 1} names the rule ${m[0]}, which ${RULES} doesn't have`)
  }
  return { wrong, open }
}

/** Everything of this file, on the tree under `root`. */
export const judgeSources = (root: string, files: Files, skip: readonly string[] = []): Judged =>
  judgePointers(files, (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined), skip)
