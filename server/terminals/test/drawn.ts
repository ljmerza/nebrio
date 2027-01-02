/** Screens drawn from rows of text instead of an agent's bytes, and two of them cut together as a half-done redraw leaves them. */
import xterm from "@xterm/headless"
import { BLANK, type Cell, type Grid } from "../src/screen/grid.ts"

/** The emulator's own count, asked directly: a test that drew by another one would test a screen that can't be. */
const counts = (new xterm.Terminal({ allowProposedApi: true }) as unknown as { _core: { unicodeService: { wcwidth(codePoint: number): 0 | 1 | 2 } } })._core.unicodeService

export function charWidth(ch: string): number {
  return counts.wcwidth(ch.codePointAt(0) ?? 0)
}

export interface Mark {
  row: number
  from: number
  to: number
  dim?: boolean
  inverse?: boolean
  bold?: boolean
  bg?: boolean
}

/** A grid from rows of text, with marked cells (by column). */
export function gridFromText(rowsText: string[], cols: number, rows: number, marks: Mark[] = [], cursor = { row: 0, col: 0 }, alt = true): Grid {
  const cells: Cell[][] = []
  for (let r = 0; r < rows; r++) {
    const row: Cell[] = []
    for (const ch of rowsText[r] ?? "") {
      if (row.length >= cols) break
      const w = charWidth(ch)
      if (w === 0) {
        // One that takes no column stands with the character before it, as in the emulator.
        const at = row.findLastIndex((c) => c.w !== 0)
        if (at >= 0) row[at] = { ...row[at]!, ch: row[at]!.ch + ch }
        continue
      }
      row.push({ ...BLANK, ch, w })
      if (w === 2) row.push({ ...BLANK, ch: "", w: 0 })
    }
    while (row.length < cols) row.push({ ...BLANK })
    cells.push(row.slice(0, cols))
  }
  for (const m of marks) {
    const row = cells[m.row]
    if (!row) continue
    for (let x = m.from; x <= m.to && x < cols; x++) {
      const c = row[x]!
      row[x] = { ...c, dim: c.dim || !!m.dim, inverse: c.inverse || !!m.inverse, bold: c.bold || !!m.bold, bg: c.bg || !!m.bg }
    }
  }
  return { cols, rows, cells, cursor, alt }
}

/** The grid with every row from `from` on blank: a screen cut at that row. */
export function cutAt(grid: Grid, from: number): Grid {
  return { ...grid, cells: grid.cells.map((row, r) => (r < from ? row : row.map(() => BLANK))) }
}

/** Rows above `from` of one grid over the rest of another of the same size: a redraw caught half way. */
export function mixAt(top: Grid, bottom: Grid, from: number): Grid {
  return { ...bottom, cells: bottom.cells.map((row, r) => (r < from ? top.cells[r] ?? row : row)) }
}
