/**
 * The `https` addresses a screen shows, each whole or not at all (TS-97): for the page an agent's own sign-in asks to open. What can't be
 * read for certain is left out; the person sees it in the terminal all the same.
 *
 * An address stands between blanks (or in quotes or brackets), in characters an address can have: one with a letter that merely looks right, a
 * hidden character or a part nobody can see is none. It is left out while the cursor stands at its end (it may still be being written), when its
 * beginning has left the screen, and when the program itself may have broken it over two rows. Rows the terminal wrapped are joined.
 */
import type { Terminal } from "@xterm/headless"

/** A line as the program wrote it, over all the rows it wrapped to. */
interface Line {
  /** Each character, a cell's own, and the cell it stands in (counted from the line's first). */
  text: string
  at: number[]
  /** The cell the cursor stands in, when it stands on this line. */
  cursor: number
  /** Its first row has scrolled away. */
  headless: boolean
}

function linesOn(term: Terminal): Line[] {
  const buf = term.buffer.active
  const probe = buf.getNullCell()
  const out: Line[] = []
  let line: Line | undefined
  let row = 0
  for (let y = 0; y < term.rows; y++) {
    const l = buf.getLine(buf.baseY + y)
    if (!l) break
    if (!line || !l.isWrapped) {
      line = { text: "", at: [], cursor: -1, headless: l.isWrapped }
      out.push(line)
      row = 0
    }
    for (let x = 0; x < term.cols; x++) {
      const c = l.getCell(x, probe)
      if (!c || c.getWidth() === 0) continue
      // What is there and can't be seen makes no address.
      const chars = c.isInvisible() ? "\ufffd" : c.getChars() || " "
      for (let i = 0; i < chars.length; i++) line.at.push(row * term.cols + x)
      line.text += chars
    }
    if (y === buf.cursorY) line.cursor = row * term.cols + buf.cursorX
    row++
  }
  return out
}

/** Oldest (topmost) first. Call in a write's callback. */
export function addressesOn(term: Terminal): string[] {
  const lines = linesOn(term)
  const out: string[] = []
  lines.forEach((l, i) => {
    if (l.headless) return
    // One unbroken piece alone on the next line may be the rest of what ends this one.
    const maybeBroken = /^\s*\S+\s*$/.test(lines[i + 1]?.text ?? "")
    for (const m of l.text.matchAll(/\S+/g)) {
      const end = m.index + m[0].length
      if (l.cursor === l.at[end - 1]! + 1) continue
      if (maybeBroken && l.text.slice(end).trim() === "") continue
      const address = /^["'(<[{]*(https:\/\/[\x21-\x7e]+)$/.exec(m[0])?.[1]?.replace(/["')>\]}.,;:!?]+$/, "")
      if (address && address.length > "https://".length) out.push(address)
    }
  })
  return out
}
