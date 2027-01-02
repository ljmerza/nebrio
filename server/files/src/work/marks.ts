/**
 * Why a file of a copy's work comes first and starts left out (PROTOCOL §11.2, LISTS.md 11): by the project's own list as it was when
 * the session began, by the server's list of what runs or is obeyed, and by what the file is.
 */
import type { WorkMark } from "../../../codec/src/index.ts"
import { ignored, readIgnore, type Rules } from "../changes/ignore.ts"
import { obeyedBy } from "../names.ts"
import { WORK } from "../values.ts"
import type { Protects, WorkRow } from "./types.ts"

/** The project's list, at the top of its repository. It protects itself. */
export const PROTECTED_LIST = ".nebrio/protected"
const PROTECTED = "The project says this must not be changed."
const LEADS_OUT_OF_FOLDER = "A link that leads out of the folder."
const MORE_RIGHTS = "It would run with another user's rights."
const REPOSITORY_INSIDE = "git takes the folder it is in for a repository, and may run what its settings name."
const PICTURE_TAKEN = "A picture the session's browser took."
/** Where the session's own browser puts its pictures (DESIGN §10.19). */
const PICTURES = "nebrio-pictures/"

/** The patterns of the list: one on each line, without empty ones and comments. */
export const patternsOf = (lines: readonly string[]): string[] => lines.map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"))

/** `.gitignore`'s own way of fitting, but without regard to letter case: `license` is the same file on many a disk. */
export class ProtectedBy {
  readonly #rules: { rule: string; fits: Rules }[]
  readonly #folders = new Map<string, string | null>()
  readonly #all: boolean

  constructor(p: Protects) {
    this.#all = p.kind === "all"
    // There is no `!` in this list: a line that begins with one names a file that does.
    this.#rules = [PROTECTED_LIST, ...(p.kind === "patterns" ? patternsOf(p.lines) : [])].map((rule) => ({ rule, fits: readIgnore(rule.toLowerCase().replace(/^!/, "\\!"), "") }))
  }

  /** The line that protects this file or a folder it is in; `""` when all are; undefined when none does. */
  rule(file: string): string | undefined {
    if (this.#all) return ""
    const f = file.toLowerCase()
    for (let cut = f.indexOf("/"); cut > 0; cut = f.indexOf("/", cut + 1)) {
      const dir = f.slice(0, cut)
      let had = this.#folders.get(dir)
      if (had === undefined) this.#folders.set(dir, (had = this.#fit(dir, true) ?? null))
      if (had !== null) return had
    }
    return this.#fit(f, false)
  }

  #fit(p: string, folder: boolean): string | undefined {
    return this.#rules.find((r) => ignored(p, folder, [r.fits]))?.rule
  }
}

export function marksOf(row: Omit<WorkRow, "marks">, by: ProtectedBy): WorkMark[] {
  const marks: WorkMark[] = []
  const paths = row.from !== undefined ? [row.path, row.from] : [row.path]
  for (const p of paths) {
    const rule = by.rule(p)
    if (rule === undefined) continue
    marks.push({ kind: "protected", says: PROTECTED, ...(rule !== "" ? { rule: rule.slice(0, WORK.ruleLetters) } : {}) })
    break
  }
  for (const o of obeyedBy(row.path)) marks.push({ kind: o.atThePlace ? "runs_at_the_place" : o.kind, says: o.says })
  if (row.inRepository || row.repository) marks.push({ kind: "runs_by_itself", says: REPOSITORY_INSIDE })
  if (row.moreRights) marks.push({ kind: "more_rights", says: MORE_RIGHTS })
  if (row.leadsOut) marks.push({ kind: "link_out", says: LEADS_OUT_OF_FOLDER })
  if (row.path.toLowerCase().startsWith(PICTURES)) marks.push({ kind: "picture_taken", says: PICTURE_TAKEN })
  return marks.filter((m, i) => marks.findIndex((x) => x.kind === m.kind && x.says === m.says) === i).slice(0, WORK.marks)
}
