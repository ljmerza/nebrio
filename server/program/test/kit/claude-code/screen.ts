/**
 * The stand-in's screen: what the server's reader takes for Claude Code's box, and no more. A rule, `❯` with what is typed, a rule, and the mode line
 * below it; a spinner above it while it works. Words come as a paste or as keys; Return sends them.
 */
const MODES: Record<string, string> = {
  default: "⏸ manual mode on", acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on", auto: "⏵⏵ auto mode on", bypassPermissions: "⏵⏵ bypass permissions on", dontAsk: "⏵⏵ don't ask on",
}

/** As the box shows it: a long paste folded into one word, a short one broken between words. */
function rowsOfBox(typed: string, width: number): string[] {
  const rows = typed.split("\n")
  if (rows.length > 3 || typed.length > 800) return [`[Pasted text #1 +${rows.length - 1} lines]`]
  return rows.flatMap((row) => {
    const out = [""]
    for (const w of row.split(" ")) {
      if (out.at(-1) !== "" && out.at(-1)!.length + 1 + w.length > width) out.push("")
      out[out.length - 1] += out.at(-1) === "" ? w : ` ${w}`
    }
    return out
  })
}

export function openScreen(o: { mode: string; sent(text: string): void; stop(): void }): { work(on: boolean): void; say(text: string): void } {
  let typed = ""
  let working = false
  let pasting = false
  const above: string[] = ["Welcome to the stand-in"]
  const draw = (): void => {
    const cols = process.stdout.columns || 80
    const rule = "─".repeat(cols)
    const rows = [...above.slice(-6).map((l) => l.slice(0, cols - 1)), "", ...(working ? ["✻ Thinking… (1s)", ""] : []), rule, ...rowsOfBox(typed, cols - 3).map((l, i) => `${i === 0 ? "❯" : " "} ${l}`), rule, `  ${MODES[o.mode] ?? MODES.default}${working ? " · esc to interrupt" : ""}`]
    process.stdout.write(`\x1b[?2026h\x1b[2J\x1b[H${rows.join("\r\n")}\x1b[?2026l`)
  }
  process.stdin.setRawMode?.(true)
  process.stdout.write("\x1b[?2004h")
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (d: string) => {
    for (const k of d.match(/\x1b\[20[01]~|\x1b\[[0-9;?]*[A-Za-z~]|[^]/g) ?? []) {
      if (k === "\x1b[200~") pasting = true
      else if (k === "\x1b[201~") pasting = false
      else if (pasting) typed += k === "\r" ? "\n" : k
      else if (k === "\r") {
        const text = typed
        typed = ""
        if (text.trim() !== "") {
          above.push(`> ${text.split("\n")[0]}`)
          o.sent(text)
        }
      } else if (k === "\x7f") typed = typed.slice(0, -1)
      else if (k === "\x15") typed = ""
      else if (k === "\x03") o.stop()
      else if (k >= " " && !k.startsWith("\x1b")) typed += k
    }
    draw()
  })
  process.stdout.on("resize", draw)
  draw()
  return {
    work(on) {
      working = on
      draw()
    },
    say(text) {
      above.push(...text.split("\n"))
      draw()
    },
  }
}
