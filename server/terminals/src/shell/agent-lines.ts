/**
 * An agent's words printed under a command of ours that follows it (SAFETY NS-22). Each of its lines comes after `│ `, and nothing in them moves the
 * cursor, wipes or colours: control characters, escape sequences and carriage returns show as signs of their own, hidden and direction characters
 * by their number. A line too long for the window is cut into several, each after `│ `, since the window's own turn of the line would begin the
 * next row with the agent's words. How it ended is never read from here: the exit code is the server's.
 */
import { isPile } from "../../../codec/src/index.ts"
import { byNumber, clean } from "../guard.ts"
import { AGENT_SAYS } from "../names.ts"
import { SIZE_MIN, SIZE_START } from "../numbers.ts"

/** The signs Unicode has for control characters stand in the same order from here (U+2400); DEL has one at the end. */
const SIGNS = 0x2400
const DEL_SIGN = "\u2421"

function visible(ch: string): string {
  const c = ch.codePointAt(0)!
  if (c < 0x20) return String.fromCharCode(SIGNS + c)
  if (c === 0x7f) return DEL_SIGN
  return clean(ch).text
}

export class AgentLines {
  readonly #room: number
  #line = ""
  /** The marks since the last letter. */
  #marks = ""
  #wide = 0

  /** `cols`: how wide the window is. */
  constructor(cols: number = SIZE_START.cols) {
    this.#room = Math.max(SIZE_MIN.cols, cols) - AGENT_SAYS.length
  }

  /** What to print now: whole lines only. */
  feed(data: string): string {
    let out = ""
    for (const ch of data) {
      if (ch === "\n") {
        out += this.#flush()
        continue
      }
      // A pile of marks would be drawn over the letters around, and a mark at a line's beginning over the bar. Of a pile no more than its end is kept.
      this.#marks = /\p{M}/u.test(ch) ? `${this.#marks}${ch}`.slice(-16) : ""
      const shown = this.#marks !== "" && (this.#line === "" || isPile(this.#marks)) ? byNumber(ch) : visible(ch)
      for (const s of shown === ch ? [ch] : [...shown]) {
        const w = cells(s)
        if (this.#wide + w > this.#room) out += this.#flush()
        this.#line += s
        this.#wide += w
      }
    }
    return out
  }

  /** The last line, when it had no end. */
  end(): string {
    return this.#line === "" ? "" : this.#flush()
  }

  #flush(): string {
    const s = `${AGENT_SAYS}${this.#line}\n`
    this.#line = ""
    this.#wide = 0
    return s
  }
}

/** How many cells a character takes; two where terminals differ, so that a line is rather cut too early. */
function cells(ch: string): number {
  if (ch.codePointAt(0)! < 0x300) return 1
  if (/\p{M}/u.test(ch)) return 0
  return NARROW.test(ch) ? 1 : 2
}
/** Letters and signs every terminal draws one cell wide: the alphabets before the East Asian ones, and what `visible` itself puts in. */
const NARROW = /^[\u0300-\u10ff\u1200-\u20ff\u2400-\u2426\u2500-\u259f\u27e8\u27e9]$/
