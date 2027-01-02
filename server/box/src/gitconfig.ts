/**
 * Git's settings read as data: no git is run, and nothing a file says is followed but the files it takes in.
 * What git would refuse to read ends the reading there: what came before still counts, as in a file half written.
 */

export interface Setting {
  /** Lower case. */
  section: string
  /** As written between the quotation marks; "" when there is none. */
  sub: string
  /** Lower case. */
  key: string
  /** Null: the key stands alone, which means yes. */
  value: string | null
}

/** A repository with a thousand branches has some three thousand; past this the rest isn't read. */
const SETTINGS_MAX = 5000

export function readGitConfig(text: string): Setting[] {
  const out: Setting[] = []
  const s = text.replace(/^\ufeff/, "").replace(/\r\n/g, "\n")
  let section = ""
  let sub = ""
  let i = 0
  while (i < s.length && out.length < SETTINGS_MAX) {
    const c = s[i]!
    if (/\s/.test(c)) i++
    else if (c === "#" || c === ";") i = lineEnd(s, i)
    else if (c === "[") {
      const m = /^\[([A-Za-z0-9.-]+)(?:[ \t]+"((?:[^"\\\n]|\\[^\n])*)")?\]/.exec(s.slice(i, i + 4096))
      if (!m) return out
      const dot = m[2] === undefined ? m[1]!.indexOf(".") : -1
      section = (dot < 0 ? m[1]! : m[1]!.slice(0, dot)).toLowerCase()
      sub = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : dot < 0 ? "" : m[1]!.slice(dot + 1).toLowerCase()
      i += m[0].length
    } else {
      const m = /^([A-Za-z][A-Za-z0-9-]*)[ \t]*/.exec(s.slice(i, i + 1024))
      if (!m || section === "") return out
      i += m[0].length
      const key = m[1]!.toLowerCase()
      if (s[i] !== "=") {
        if (i < s.length && !/[\n#;]/.test(s[i]!)) return out
        out.push({ section, sub, key, value: null })
        continue
      }
      const v = valueAt(s, i + 1)
      if (!v) return out
      out.push({ section, sub, key, value: v.value })
      i = v.end
    }
  }
  return out
}

const lineEnd = (s: string, i: number): number => (s.indexOf("\n", i) + 1 || s.length + 1) - 1

/** One value: quoted parts as they are, blanks at its ends dropped, a line that goes on after a backslash. */
function valueAt(s: string, from: number): { value: string; end: number } | null {
  let out = ""
  let kept = 0
  let quoted = false
  let i = from
  for (; i < s.length; i++) {
    const c = s[i]!
    if (c === "\n") {
      if (quoted) return null
      break
    }
    if (c === "\\") {
      const n = s[++i]
      if (n === "\n") continue
      const x = n === "n" ? "\n" : n === "t" ? "\t" : n === "b" ? "\b" : n === "\\" || n === '"' ? n : null
      if (x === null) return null
      out += x
      kept = out.length
    } else if (c === '"') {
      quoted = !quoted
      kept = out.length
    } else if (!quoted && (c === "#" || c === ";")) {
      i = lineEnd(s, i)
      break
    } else if (!quoted && /[ \t]/.test(c)) {
      if (out !== "") out += c
    } else {
      out += c
      kept = out.length
    }
  }
  return quoted ? null : { value: out.slice(0, kept), end: i }
}
