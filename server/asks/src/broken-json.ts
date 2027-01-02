/**
 * What is wrong in a settings file that is no JSON, in words of this part's and with its line (`session.rules` `notRead`, SAFETY VS-21). The parser's
 * own message isn't used: it repeats a piece of the file.
 */

const BLANK = /[ \t\r\n]*/y
const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y
const NUMBER_OR_WORD = /(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?![\w.+-])/y
/** A name without its quotation marks. */
const BARE_NAME = /[A-Za-z_][\w-]*[ \t]*["']?[ \t]*:/y

/**
 * The first thing that is wrong, as the beginning of a sentence: "A comma is missing in line 14". Only for a text that `JSON.parse` refuses.
 * It goes through the text once, and by a list of what is open instead of calling itself, so that no file is too deep for it.
 */
export function whatIsWrong(text: string): string {
  let at = 0
  /** Where what was read last ends: there a comma or a colon is missing, and not where the next thing stands. */
  let end = 0
  const open: ("[" | "{")[] = []
  const inLine = (says: string, where: number): string => {
    let line = 1
    for (let i = text.indexOf("\n"); i >= 0 && i < where; i = text.indexOf("\n", i + 1)) line++
    return `${says} in line ${line}`
  }
  const take = (what: RegExp): boolean => {
    what.lastIndex = at
    if (!what.test(text)) return false
    at = what.lastIndex
    return true
  }
  const next = (): string | undefined => (take(BLANK), text[at])
  const other = (): string => {
    if (at >= text.length && open.length > 0) return "A closing bracket is missing at the end"
    if (text.startsWith("//", at) || text.startsWith("/*", at)) return inLine("There is a comment", at)
    if (text[at] === '"' && !closed(text, at)) return inLine("A quotation mark is missing", at)
    return inLine("Something isn't written as it must be", at)
  }

  /** What may come: a value, a name in braces, or what stands behind a value. `first`: right behind the bracket that opened. */
  let want: "behind" | "name" | "value" = "value"
  let first = false
  let comma = 0
  for (;;) {
    const c = next()
    if (want === "behind") {
      const inside = open.at(-1)
      if (inside === undefined) return c === undefined || c === "/" ? other() : inLine("Something stands behind the end", at)
      if (c === ",") {
        comma = at++
        want = inside === "{" ? "name" : "value"
        first = false
      } else if (c === "}" || c === "]") {
        if ((c === "}") !== (inside === "{")) return inLine("The wrong bracket stands", at)
        open.pop()
        end = ++at
      } else if (c !== undefined && /["\w{[-]/.test(c)) return inLine("A comma is missing", end)
      else return other()
      continue
    }
    // A bracket that closes: right for an empty one, behind a comma one comma too many.
    const inside = open.at(-1)
    if (inside !== undefined && (c === "}" || c === "]") && (want === "name" || inside === "[")) {
      if (!first) return inLine("There is a comma too many", comma)
      if ((c === "}") !== (inside === "{")) return inLine("The wrong bracket stands", at)
      open.pop()
      end = ++at
      want = "behind"
      continue
    }
    if (c === "," && inside !== undefined && (want === "name" || inside === "[")) return inLine("There is a comma too many", at)
    if (want === "name") {
      const from = at
      if (!take(STRING)) return take(BARE_NAME) ? inLine("A quotation mark is missing", from) : other()
      end = at
      const colon = next()
      if (colon !== ":") return colon === undefined || colon === "/" ? other() : inLine("A colon is missing", end)
      at++
      want = "value"
      first = false
      // No bracket may close here: a value has to come.
      const value = next()
      if (value === "}" || value === "]" || value === ",") return other()
    }
    const v = text[at]
    if (v === "{" || v === "[") {
      open.push(v)
      at++
      want = v === "{" ? "name" : "value"
      first = true
    } else if (take(STRING) || take(NUMBER_OR_WORD)) {
      end = at
      want = "behind"
    } else return other()
  }
}

/** Whether the string that begins here has its second mark in the same line. */
function closed(text: string, from: number): boolean {
  for (let i = from + 1; i < text.length && text[i] !== "\n"; i++) {
    if (text[i] === "\\") i++
    else if (text[i] === '"') return true
  }
  return false
}
