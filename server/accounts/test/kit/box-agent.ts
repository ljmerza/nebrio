/**
 * A made-up agent for sessions that are typed to: Claude Code's box between its two rules (recorded), and nothing behind it. What is
 * sent, and every Esc, is written down as a line of `$BOX_LOG`.
 */
import fs from "node:fs"

const log = (o: Record<string, unknown>): void => fs.appendFileSync(process.env.BOX_LOG!, `${JSON.stringify(o)}\n`)
let words = ""

function draw(): void {
  const cols = process.stdout.columns || 100
  const rows: string[] = []
  for (let left = words; rows.length === 0 || left !== ""; left = left.slice(cols - 4)) rows.push(`${rows.length === 0 ? "❯\u00a0" : "  "}${left.slice(0, cols - 4)}`)
  process.stdout.write(`\x1b[2J\x1b[H${["", " Claude Code v2.1.345", "", "─".repeat(cols), ...rows, "─".repeat(cols), "  ? for shortcuts"].join("\r\n")}`)
}

process.stdout.write("\x1b[?2004h")
draw()
if (process.stdin.isTTY) process.stdin.setRawMode(true)
process.stdin.setEncoding("utf8")
process.stdin.on("data", (d: string) => {
  for (const part of d.split(/(\x1b\[200~[\s\S]*?\x1b\[201~)/)) {
    if (part.startsWith("\x1b[200~")) {
      words += part.slice(6, -6)
      continue
    }
    for (const ch of part) {
      if (ch === "\x03") process.exit(0)
      else if (ch === "\x1b") log({ esc: true })
      else if (ch === "\x15") words = ""
      else if (ch === "\r") {
        if (words !== "") log({ sent: words })
        words = ""
      } else words += ch
    }
  }
  draw()
})
process.stdout.on("resize", draw)
