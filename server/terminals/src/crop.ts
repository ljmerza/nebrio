/**
 * A terminal drawn in a window of another size. The program draws for one size only, so its bytes would come out broken in any other
 * window: here they go into an emulator of the terminal's size, and the window shows that grid, cut to what fits, always with the cursor in
 * it. Smaller terminals leave the rest of the window empty.
 */
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import { allowedAnswer } from "./berth/sequences.ts"
import type { ScreenMessage } from "./berth/protocol.ts"
import { styledRows } from "./screen/styled.ts"

const { Terminal } = xtermHeadless

export class Cropped {
  #term: TerminalType
  #top = 0
  #left = 0

  /** `answer`: what the program asks its terminal is answered by this emulator, in fixed shapes only: the window would answer for its own size. */
  constructor(cols: number, rows: number, answer: (s: string) => void) {
    this.#term = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
    this.#term.onData((d) => {
      const ok = allowedAnswer(d)
      if (ok) answer(ok)
    })
  }

  picture(s: ScreenMessage): void {
    this.#term.reset()
    this.#term.resize(s.cols, s.rows)
    this.#term.write(s.data)
  }

  output(data: Uint8Array): void {
    this.#term.write(data)
  }

  resize(cols: number, rows: number): void {
    this.#term.resize(cols, rows)
  }

  /** What draws the window now, once everything given so far is in. */
  draw(window: { cols: number; rows: number }, cursorHidden: boolean): Promise<string> {
    return new Promise((resolve) => this.#term.write("", () => {
      const t = this.#term
      const cur = t.buffer.active
      this.#top = start(cur.cursorY, t.rows, window.rows)
      this.#left = start(cur.cursorX, t.cols, window.cols)
      const rows = styledRows(t, { left: this.#left, width: window.cols }).slice(this.#top, this.#top + window.rows)
      let s = "\x1b[?2026h\x1b[?25l\x1b[0m"
      for (let y = 0; y < window.rows; y++) s += `\x1b[${y + 1};1H\x1b[2K${rows[y] ?? ""}`
      s += `\x1b[0m\x1b[${cur.cursorY - this.#top + 1};${Math.min(window.cols, cur.cursorX - this.#left + 1)}H`
      resolve(s + (cursorHidden ? "" : "\x1b[?25h") + "\x1b[?2026l")
    }))
  }

  /** The words left on the normal screen when the program ended, to be shown under the person's own; nothing from the alternate screen. */
  last(): Promise<string> {
    return new Promise((resolve) => this.#term.write("", () => {
      if (this.#term.buffer.active.type === "alternate") return resolve("")
      const rows = styledRows(this.#term)
      while (rows.length > 0 && !rows.at(-1)) rows.pop()
      resolve(rows.join("\r\n"))
    }))
  }

  /** Mouse reports count from the window's corner; the program counts from its own. */
  mouse(data: string): string {
    if (this.#top === 0 && this.#left === 0) return data
    return data.replace(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g, (_m, b, x, y, end) => `\x1b[<${b};${Number(x) + this.#left};${Number(y) + this.#top}${end}`)
  }

  dispose(): void {
    this.#term.dispose()
  }
}

/**
 * The first row (or column) shown: all from the start when it fits or the cursor is there, else far enough on to show the cursor and two more: under a box's
 * row these are its lower rule and the mode line. */
function start(cursor: number, size: number, window: number): number {
  if (size <= window || cursor < window) return 0
  return Math.min(size - window, cursor + 1 + 2 - window)
}

/** The modes a program sets that the window itself must have (the keyboard, the mouse, pasting), out of bytes that are otherwise drawn here. */
export function modesIn(data: string): string {
  let s = ""
  for (const m of data.matchAll(/\x1b\[(?:\?([0-9;]+)[hl]|[<>=][0-9;]*u|>[0-9;]*m)/g)) {
    if (m[1] === undefined || m[1].split(";").every((p) => WINDOW_MODES.has(p))) s += m[0]
  }
  return s
}
const WINDOW_MODES = new Set(["1", "1000", "1002", "1003", "1004", "1006", "2004", "2031", "9"])
