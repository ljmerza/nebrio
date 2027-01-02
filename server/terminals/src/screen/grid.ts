/**
 * A screen as cells: what the readers look at, taken from the emulator in memory. How many columns a character takes is the emulator's word alone:
 * it drew the agent's bytes by it, so any other count would put a cell where none is.
 */
import type { Terminal } from "@xterm/headless"

export interface Cell {
  /** The character, or "" for the second half of a wide one. A never-written cell is " ". */
  ch: string
  /** Columns it takes: 1, 2, or 0 for the second half of a wide one. */
  w: number
  dim: boolean
  inverse: boolean
  bold: boolean
  /** Drawn on a background colour of its own. */
  bg: boolean
}

export interface Grid {
  cols: number
  rows: number
  /** `rows` rows of `cols` cells each. */
  cells: Cell[][]
  cursor: { row: number; col: number }
  alt: boolean
  /** Inside a synchronised-output block: the picture may be half drawn. */
  syncing?: boolean
}

export const BLANK: Cell = Object.freeze({ ch: " ", w: 1, dim: false, inverse: false, bold: false, bg: false })

/** A row as text and the cells behind each character (wide halves left out). Trailing spaces are kept out of `text`. */
export interface Line {
  text: string
  cells: Cell[]
}

export function line(grid: Grid, r: number): Line {
  const row = grid.cells[r]
  if (!row) return { text: "", cells: [] }
  const cells = row.filter((c) => c.w !== 0)
  let end = cells.length
  while (end > 0 && cells[end - 1]!.ch === " " && !cells[end - 1]!.inverse && !cells[end - 1]!.bg) end--
  const kept = cells.slice(0, end)
  return { text: kept.map((c) => c.ch || " ").join(""), cells: kept }
}

export function lines(grid: Grid): Line[] {
  const out: Line[] = []
  for (let r = 0; r < grid.rows; r++) out.push(line(grid, r))
  return out
}

/** The emulator's visible screen as a grid. Call only after a write's callback (recorded). */
export function gridFromTerminal(term: Terminal, syncing = false): Grid {
  const buf = term.buffer.active
  const cells: Cell[][] = []
  const probe = buf.getNullCell()
  for (let y = 0; y < term.rows; y++) {
    const l = buf.getLine(buf.viewportY + y)
    const row: Cell[] = []
    for (let x = 0; x < term.cols; x++) {
      const c = l?.getCell(x, probe)
      if (!c) {
        row.push(BLANK)
        continue
      }
      const w = c.getWidth()
      const ch = w === 0 ? "" : c.getChars() || " "
      row.push({ ch, w, dim: c.isDim() !== 0, inverse: c.isInverse() !== 0, bold: c.isBold() !== 0, bg: !c.isBgDefault() })
    }
    cells.push(row)
  }
  return { cols: term.cols, rows: term.rows, cells, cursor: { row: buf.cursorY, col: buf.cursorX }, alt: buf.type === "alternate", syncing }
}
