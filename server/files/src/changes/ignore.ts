/**
 * Which files git isn't told of: `.gitignore` in each folder and the repository's own `info/exclude`. The patterns are
 * the folder's words, so matching never goes back over itself more than once a star (no pattern can take for ever, NS-3).
 * The owner's own list outside the repository (`core.excludesFile`) isn't read: nothing outside is.
 */
import { REPO } from "../values.ts"

interface Rule {
  not: boolean
  folderOnly: boolean
  /** Matched against the path from the list's folder; otherwise against the name alone. */
  whole: boolean
  parts: string[]
}

export type Rules = { base: string; rules: Rule[] }

export function readIgnore(text: string, base: string): Rules {
  const rules: Rule[] = []
  for (let l of text.split("\n")) {
    if (rules.length >= REPO.ignoreLines) break
    if (l.length > REPO.ignoreLetters) continue
    l = l.replace(/\r$/, "").replace(/(?<!\\) +$/, "")
    if (l === "" || l[0] === "#") continue
    const not = l[0] === "!"
    if (not) l = l.slice(1)
    if (l.startsWith("\\#") || l.startsWith("\\!")) l = l.slice(1)
    const folderOnly = l.endsWith("/")
    if (folderOnly) l = l.slice(0, -1)
    if (l === "") continue
    const whole = l.includes("/")
    if (l.startsWith("/")) l = l.slice(1)
    rules.push({ not, folderOnly, whole, parts: l.split("/") })
  }
  return { base, rules }
}

/** Whether a path is left out, by the lists from the nearest folder up; the last rule that fits decides. */
export function ignored(p: string, folder: boolean, lists: readonly Rules[]): boolean {
  const name = p.slice(p.lastIndexOf("/") + 1)
  for (let i = lists.length - 1; i >= 0; i--) {
    const { base, rules } = lists[i]!
    const rel = base === "" ? p : p.slice(base.length + 1)
    let parts: string[] | undefined
    for (let k = rules.length - 1; k >= 0; k--) {
      const r = rules[k]!
      if (r.folderOnly && !folder) continue
      if (r.whole ? matchParts(r.parts, (parts ??= rel.split("/"))) : matchName(r.parts[0]!, name)) return !r.not
    }
  }
  return false
}

/** `**` stands for any number of folders. Two pointers and one place to go back to: never more than pattern × path. */
function matchParts(pat: string[], parts: string[]): boolean {
  let p = 0
  let s = 0
  let star = -1
  let mark = 0
  while (s < parts.length) {
    if (p < pat.length && pat[p] === "**") {
      // At the end it stands for everything inside, not for the folder itself.
      if (p === pat.length - 1) return true
      star = p++
      mark = s
    } else if (p < pat.length && matchName(pat[p]!, parts[s]!)) {
      p++
      s++
    } else if (star >= 0) {
      p = star + 1
      s = ++mark
    } else return false
  }
  while (p < pat.length && pat[p] === "**" && p < pat.length - 1) p++
  return p === pat.length
}

/** One name against `*`, `?`, `[…]` and `\x`. */
function matchName(pat: string, name: string): boolean {
  let p = 0
  let s = 0
  let star = -1
  let mark = 0
  while (s < name.length) {
    const c = pat[p]
    if (c === "*") {
      star = p++
      mark = s
      continue
    }
    let ok = false
    let next = p + 1
    if (c === "?") ok = true
    else if (c === "[") {
      const r = inClass(pat, p, name.charCodeAt(s))
      if (r) {
        ok = r.ok
        next = r.next
      } else ok = name[s] === "["
    } else if (c === "\\" && p + 1 < pat.length) {
      ok = pat[p + 1] === name[s]
      next = p + 2
    } else ok = c !== undefined && c === name[s]
    if (ok) {
      p = next
      s++
    } else if (star >= 0) {
      p = star + 1
      s = ++mark
    } else return false
  }
  while (pat[p] === "*") p++
  return p >= pat.length
}

function inClass(pat: string, at: number, ch: number): { ok: boolean; next: number } | undefined {
  let i = at + 1
  const not = pat[i] === "!" || pat[i] === "^"
  if (not) i++
  let hit = false
  let first = true
  while (i < pat.length && (first || pat[i] !== "]")) {
    first = false
    if (pat[i] === "\\" && i + 1 < pat.length) i++
    const lo = pat.charCodeAt(i++)
    let hi = lo
    if (pat[i] === "-" && i + 1 < pat.length && pat[i + 1] !== "]") {
      hi = pat.charCodeAt(i + 1)
      i += 2
    }
    if (ch >= lo && ch <= hi) hit = true
  }
  if (i >= pat.length) return undefined
  return { ok: hit !== not, next: i + 1 }
}
