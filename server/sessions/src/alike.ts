/**
 * What a thing is compared by when the person says that it, and everything like it, doesn't count (DESIGN §10.31): the command without the
 * parts that change from one time to the next, or the name a script gave. Never a guess from what a command looks like.
 *
 * One word too wide would call undone work done, so whatever can't be taken apart for sure is compared as it is.
 */
import { createHash } from "node:crypto"
import { LIKE_KEPT } from "./limits.ts"
import { mask } from "./guard.ts"

interface Token {
  /** `into`: a redirection; the word behind it is where to. */
  is: "and" | "behind" | "into" | "word" | "other"
  from: number
  to: number
}

/** The line's words and signs, or undefined where quotes don't close or something stands in it that this doesn't take apart. */
function tokens(line: string): Token[] | undefined {
  const out: Token[] = []
  let i = 0
  while (i < line.length) {
    if (/\s/.test(line[i])) {
      if (line[i] === "\n" || line[i] === "\r") return undefined // several lines, or a text handed in
      i++
      continue
    }
    const from = i
    const sign = /^(?:\d*(?:>>|>\||>&|<&|<>|[<>])|&>>?|&&|\|\||\|&|;;|[;&|()])/.exec(line.slice(i))?.[0]
    if (sign !== undefined) {
      i += sign.length
      if (/<$/.test(sign) && line[i] === "<") return undefined
      if (/[<>]$/.test(sign) && line[i] === "(") return undefined
      out.push({ is: /[<>]/.test(sign) ? "into" : sign === "&&" ? "and" : sign === "&" ? "behind" : "other", from, to: i })
      continue
    }
    for (; i < line.length && !/[\s;&|()<>]/.test(line[i]); i++) {
      const c = line[i]
      if (c === "`" || (c === "$" && line[i + 1] === "(")) return undefined
      if (c === "#" && i === from) return undefined // what follows is a remark
      if (c === "\\") {
        if (i + 1 >= line.length) return undefined
        i++
      } else if (c === "'") {
        i = line.indexOf("'", i + 1)
        if (i < 0) return undefined
      } else if (c === '"') {
        for (i++; line[i] !== '"'; i++) {
          if (i >= line.length || line[i] === "`" || (line[i] === "$" && line[i + 1] === "(")) return undefined
          if (line[i] === "\\") i++
        }
      }
    }
    out.push({ is: "word", from, to: i })
  }
  return out
}

/** A command as it is compared. */
export function likeCommand(command: string): string {
  const line = command.trim()
  let t = tokens(line)
  if (!t || t.length === 0) return command
  const text = (x: Token) => line.slice(x.from, x.to)
  for (;;) {
    if (t.length > 3 && t[0].is === "word" && text(t[0]) === "cd" && t[1].is === "word" && t[2].is === "and") t = t.slice(3)
    else if (t.length > 1 && t[0].is === "word" && t[1].is === "word" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(text(t[0]))) t = t.slice(1)
    else break
  }
  for (;;) {
    const last = t.at(-1)!
    if (t.length > 1 && last.is === "behind") t = t.slice(0, -1)
    else if (t.length > 2 && last.is === "word" && t.at(-2)!.is === "into") t = t.slice(0, -2)
    else break
  }
  return changing(line.slice(t[0].from, t.at(-1)!.to))
}

/** The name a script gave, as it is compared. It is no command: nothing is left off. */
export const likeName = (name: string): string => changing(name.trim())

const changing = (text: string): string => text.replace(/\s+/g, " ").replace(/[0-9]+/g, "#")

/**
 * The same as it is kept on disk and compared there: with its secrets covered, and no longer than needed. Where that takes something away, a
 * sum of the whole keeps two that differ apart.
 */
export function likeKept(like: string): string {
  const m = mask(like)
  if (!m.covered && like.length <= LIKE_KEPT) return like
  return `${m.text.slice(0, LIKE_KEPT)} ~${createHash("sha256").update(like).digest("hex").slice(0, 32)}`
}
