/**
 * The block of ours in `~/.bashrc` and `~/.zshrc` (DESIGN §9.2, STORAGE §2.8), as text only: the host reads and writes the files, and records in
 * `installed.json` exactly what it put there. What the person changed between the marks is theirs: it is left, and said.
 */
import path from "node:path"
import { quoted } from "./words.ts"

/** Said to whoever reads the file: whose the lines are, and what takes them out again. */
export const BLOCK_BEGINS = "# Nebrio wrote from here on"
export const BLOCK_ENDS = "# down to here (nebrio shell off takes it out)"

/** The block that sources the file `shellFile()` made, when it is there: without it the shell starts as if nothing were here. */
export function linesForShell(file: string): string {
  if (!path.isAbsolute(file) || /[\0\r\n]/.test(file)) throw new Error("shell block: the path must be absolute and on one line")
  return `${BLOCK_BEGINS}\nif [ -f ${quoted(file)} ]; then . ${quoted(file)}; fi\n${BLOCK_ENDS}\n`
}

export type BlockStands = "edited" | "off" | "on"

/** Whether `block` stands in the text, exactly once and as it was put there. */
export function blockStands(text: string, block: string): BlockStands {
  const marks = text.split("\n").filter((l) => l.trimEnd() === BLOCK_BEGINS || l.trimEnd() === BLOCK_ENDS).length
  if (marks === 0) return "off"
  return marks === 2 && at(text, block) >= 0 ? "on" : "edited"
}

/** The text with the block at its end; as it is when the block stands there; null when something else stands between the marks. */
export function withBlock(text: string, block: string): string | null {
  const stands = blockStands(text, block)
  if (stands !== "off") return stands === "on" ? text : null
  return text + (text === "" || text.endsWith("\n") ? "" : "\n") + block
}

/** The text without exactly that block; as it is when there is none; null when it was changed by hand. */
export function withoutBlock(text: string, block: string): string | null {
  const stands = blockStands(text, block)
  if (stands !== "on") return stands === "off" ? text : null
  const from = at(text, block)
  return text.slice(0, from) + text.slice(from + block.length)
}

/** Where the block begins, on a line of its own; -1 when it isn't there. */
function at(text: string, block: string): number {
  if (text.startsWith(block)) return 0
  const i = text.indexOf("\n" + block)
  return i < 0 ? -1 : i + 1
}
