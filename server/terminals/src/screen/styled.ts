/**
 * The rows of a headless terminal as text with their colours and styles (SGR sequences), for `terminal.screen`'s `lines`.
 * Each row starts from plain style and ends with a reset, so rows can be drawn one by one. Trailing blank cells are left out.
 */
import type { IBufferCell, Terminal } from "@xterm/headless"

interface Style {
  fg: string
  bg: string
  flags: string
}

const PLAIN: Style = { fg: "", bg: "", flags: "" }

function styleOf(c: IBufferCell): Style {
  const flags =
    (c.isBold() ? "1;" : "") + (c.isDim() ? "2;" : "") + (c.isItalic() ? "3;" : "") + (c.isUnderline() ? "4;" : "") +
    (c.isBlink() ? "5;" : "") + (c.isInverse() ? "7;" : "") + (c.isInvisible() ? "8;" : "") + (c.isStrikethrough() ? "9;" : "")
  return { fg: colour(c, true), bg: colour(c, false), flags }
}

function colour(c: IBufferCell, fg: boolean): string {
  const v = fg ? c.getFgColor() : c.getBgColor()
  if (fg ? c.isFgRGB() : c.isBgRGB()) return `${fg ? 38 : 48};2;${(v >> 16) & 255};${(v >> 8) & 255};${v & 255}`
  if (fg ? c.isFgPalette() : c.isBgPalette()) {
    if (v < 8) return String((fg ? 30 : 40) + v)
    if (v < 16) return String((fg ? 90 : 100) + v - 8)
    return `${fg ? 38 : 48};5;${v}`
  }
  return ""
}

function sgr(s: Style): string {
  const parts = ["0"]
  if (s.flags) parts.push(s.flags.slice(0, -1))
  if (s.fg) parts.push(s.fg)
  if (s.bg) parts.push(s.bg)
  return `\x1b[${parts.join(";")}m`
}

function same(a: Style, b: Style): boolean {
  return a.fg === b.fg && a.bg === b.bg && a.flags === b.flags
}

/**
 * The visible rows, styled. Call after a write's callback. With `part`, only those columns (a window narrower than the terminal);
 * a wide character cut by the edge is left out as a space.
 */
export function styledRows(term: Terminal, part?: { left: number; width: number }): string[] {
  const probe = term.buffer.active.getNullCell()
  return Array.from({ length: term.rows }, (_, y) => styledRow(term, term.buffer.active.viewportY + y, probe, part))
}

/**
 * The rows that left the screen, oldest first: the newest `want` of them, or as many of the newest as take no more than `maxBytes` as JSON. None while the other screen is up: it has no rows above it.
 */
export function earlierRows(term: Terminal, want: number, maxBytes: number): string[] {
  const buf = term.buffer.active
  const probe = buf.getNullCell()
  return newestThatFit(Math.min(want, buf.baseY), (back) => styledRow(term, buf.baseY - back, probe), maxBytes)
}

/** Of `count` rows the newest that together take no more than `maxBytes` in a JSON list, oldest first. `row(1)` is the newest; no more are asked for than needed. */
export function newestThatFit(count: number, row: (back: number) => string, maxBytes: number): string[] {
  const out: string[] = []
  let left = maxBytes
  for (let back = 1; back <= count; back++) {
    const r = row(back)
    left -= Buffer.byteLength(JSON.stringify(r)) + 1
    if (left < 0) break
    out.push(r)
  }
  return out.reverse()
}

function styledRow(term: Terminal, y: number, probe: IBufferCell, part?: { left: number; width: number }): string {
  const line = term.buffer.active.getLine(y)
  if (!line) return ""
  const from = part?.left ?? 0
  const to = part ? Math.min(term.cols, part.left + part.width) : term.cols
  // Where the row's content ends: the last cell with a character or a background.
  let end = 0
  for (let x = 0; x < term.cols; x++) {
    const c = line.getCell(x, probe)
    if (!c) continue
    if ((c.getChars() !== "" && c.getChars() !== " ") || !c.isBgDefault() || c.isInverse()) end = x + 1
  }
  let s = ""
  let cur = PLAIN
  for (let x = from; x < Math.min(end, to); x++) {
    const c = line.getCell(x, probe)
    if (!c || (c.getWidth() === 0 && x > from)) continue
    const cut = c.getWidth() === 0 || x + c.getWidth() > to
    const st = styleOf(c)
    if (!same(st, cur)) {
      s += sgr(st)
      cur = st
    }
    s += cut ? " " : c.getChars() || " "
  }
  return same(cur, PLAIN) ? s : s + "\x1b[0m"
}
