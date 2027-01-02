/**
 * Finds what a source file imports, with the place of each name in the text. It needs no package, so it also works before
 * anything is installed, and it sees imports of types, which are gone once Node has taken the types off.
 */

export type Found = {
  /** What stands between the quotes. */
  readonly target: string
  /** Where that begins and ends in the text. */
  readonly from: number
  readonly to: number
  readonly line: number
  /** `types`: `import type` or `export type`, gone when the program runs. `path`: `new URL("…", import.meta.url)`. */
  readonly kind: "code" | "path" | "types"
}

export type Imports = {
  readonly found: readonly Found[]
  /** Lines with an `import(…)` or `require(…)` whose target is only known when it runs. */
  readonly unreadable: readonly number[]
  /** Every other plain string and the words of templates, for whoever looks for paths put together by hand. */
  readonly strings: readonly { readonly text: string; readonly line: number }[]
}

type Token = {
  /** `piece`: the words of a template between its `${…}`. */
  readonly kind: "piece" | "sign" | "string" | "word" | "other"
  /** The word, the sign, or what stands between the quotes. */
  readonly text: string
  readonly from: number
  readonly to: number
}

/** After one of these words a `/` begins a regular expression; after any other word it divides. */
const BEFORE_AN_EXPRESSION = new Set([
  "await", "case", "delete", "do", "else", "extends", "in", "instanceof", "new", "of", "return", "throw", "typeof", "void", "yield",
])

const WORD = /[\p{ID_Start}$_#][\p{ID_Continue}$\u200c\u200d]*/uy
const NUMBER = /\d[\w.]*/y

function tokens(text: string): Token[] {
  const out: Token[] = []
  /** One entry for each open `${`: how many `{` are open inside it. */
  const holes: number[] = []
  let at = 0

  const closesAt = (quote: string): number => {
    let i = at + 1
    while (i < text.length && text[i] !== quote && text[i] !== "\n") i += text[i] === "\\" ? 2 : 1
    return Math.min(i, text.length)
  }
  /** From the first character of a template's text to its end or its next `${`. */
  const templateText = (opened: boolean): void => {
    const from = at
    while (at < text.length && text[at] !== "`" && !(text[at] === "$" && text[at + 1] === "{")) at += text[at] === "\\" ? 2 : 1
    if (text[at] === "$") {
      out.push({ kind: "piece", text: text.slice(from, at), from, to: at })
      out.push({ kind: "sign", text: "${", from: at, to: at + 2 })
      holes.push(0)
      at += 2
      return
    }
    const to = Math.min(at, text.length)
    out.push({ kind: opened ? "string" : "piece", text: text.slice(from, to), from, to })
    at = to + 1
  }
  /** Where a regular expression that begins here ends, or undefined if there is none on this line. */
  const expressionEnd = (): number | undefined => {
    let inSet = false
    for (let i = at + 1; i < text.length && text[i] !== "\n"; i++) {
      if (text[i] === "\\") i++
      else if (text[i] === "[") inSet = true
      else if (text[i] === "]") inSet = false
      else if (text[i] === "/" && !inSet) return i + 1
    }
    return undefined
  }

  while (at < text.length) {
    const c = text[at]!
    if (/\s/.test(c)) {
      at++
    } else if (text.startsWith("//", at) || (at === 0 && text.startsWith("#!"))) {
      const end = text.indexOf("\n", at)
      at = end < 0 ? text.length : end
    } else if (text.startsWith("/*", at)) {
      const end = text.indexOf("*/", at + 2)
      at = end < 0 ? text.length : end + 2
    } else if (c === '"' || c === "'") {
      const to = closesAt(c)
      out.push({ kind: "string", text: text.slice(at + 1, to), from: at + 1, to })
      at = to + 1
    } else if (c === "`") {
      at++
      templateText(true)
    } else if (c === "}" && holes.at(-1) === 0) {
      holes.pop()
      at++
      templateText(false)
    } else {
      if (c === "/") {
        const last = out.at(-1)
        const mayBegin = !last || (last.kind === "sign" && !")]}".includes(last.text)) || (last.kind === "word" && BEFORE_AN_EXPRESSION.has(last.text))
        const end = mayBegin ? expressionEnd() : undefined
        if (end !== undefined) {
          out.push({ kind: "other", text: "/", from: at, to: end })
          at = end
          continue
        }
      }
      WORD.lastIndex = NUMBER.lastIndex = at
      const word = WORD.exec(text)
      const number = word ? null : NUMBER.exec(text)
      if (word || number) {
        const s = (word ?? number)![0]
        out.push({ kind: word ? "word" : "other", text: s, from: at, to: at + s.length })
        at += s.length
      } else {
        if (holes.length && (c === "{" || c === "}")) holes[holes.length - 1]! += c === "{" ? 1 : -1
        out.push({ kind: "sign", text: c, from: at, to: at + 1 })
        at++
      }
    }
  }
  return out
}

export function importsOf(text: string): Imports {
  const all = tokens(text)
  const found: Found[] = []
  const unreadable: number[] = []
  const taken = new Set<Token>()

  const lineStarts = [0]
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1)
  const lineOf = (place: number): number => {
    let low = 0
    let high = lineStarts.length
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (lineStarts[middle]! <= place) low = middle
      else high = middle
    }
    return low + 1
  }

  const is = (i: number, ...texts: string[]): boolean => texts.every((t, k) => all[i + k]?.kind !== "string" && all[i + k]?.text === t)
  const take = (i: number, kind: Found["kind"]): void => {
    const t = all[i]!
    taken.add(t)
    found.push({ target: t.text, from: t.from, to: t.to, line: lineOf(t.from), kind })
  }
  /** `import(` and its like, with the token after the bracket at `i`. */
  const called = (i: number): void => {
    if (all[i]?.kind === "string" && (is(i + 1, ")") || is(i + 1, ","))) take(i, "code")
    else unreadable.push(lineOf(all[i]?.from ?? text.length))
  }

  for (let i = 0; i < all.length; i++) {
    const t = all[i]!
    if (t.kind !== "word" || is(i - 1, ".")) continue
    if (t.text === "import") {
      if (is(i + 1, "(")) called(i + 2)
      else if (is(i + 1, ".", "meta", ".", "resolve", "(")) called(i + 6)
      else if (all[i + 1]?.kind === "string") take(i + 1, "code")
      else if (all[i + 1]?.kind === "word" || is(i + 1, "{") || is(i + 1, "*")) {
        // `import type from "x"` brings in something called `type`.
        const types = is(i + 1, "type") && !is(i + 2, ",") && !(is(i + 2, "from") && all[i + 3]?.kind === "string")
        const at = fromAfter(i + 1)
        if (at !== undefined) take(at, types ? "types" : "code")
      }
    } else if (t.text === "export") {
      const types = is(i + 1, "type")
      const next = types ? i + 2 : i + 1
      if (is(next, "{") || is(next, "*")) {
        const at = fromAfter(next)
        if (at !== undefined) take(at, types ? "types" : "code")
      }
    } else if (t.text === "require" && is(i + 1, "(")) {
      called(i + 2)
    } else if (t.text === "new" && is(i + 1, "URL", "(") && all[i + 3]?.kind === "string" && is(i + 4, ",", "import", ".", "meta", ".", "url")) {
      take(i + 3, "path")
    }
  }

  /** The string after `from`, for a list of names that begins at `i`; undefined where the list ends without one. */
  function fromAfter(i: number): number | undefined {
    let open = 0
    for (let k = i; k < all.length; k++) {
      if (open === 0 && is(k, "from") && all[k + 1]?.kind === "string") return k + 1
      if (is(k, "{")) open++
      else if (is(k, "}")) {
        open--
        if (!is(k + 1, "from")) return undefined
      } else if (is(k, ";") || is(k, "=") || is(k, "(")) return undefined
    }
    return undefined
  }

  return {
    found,
    unreadable,
    strings: all.filter((t) => (t.kind === "string" && !taken.has(t)) || t.kind === "piece").map((t) => ({ text: t.text, line: lineOf(t.from) })),
  }
}

/** The package a name belongs to: `@xterm/headless/typings` is of `@xterm/headless`. */
export function packageOf(target: string): string {
  return target.split("/").slice(0, target.startsWith("@") ? 2 : 1).join("/")
}
