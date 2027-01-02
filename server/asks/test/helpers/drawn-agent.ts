/**
 * A made-up agent for the held terminals: it draws a box and dialogs as Claude Code was recorded to do, takes keys, and
 * tells the test what it took. Never a real one. The test talks to it over the socket in FAKE_CONTROL, one JSON object a line.
 */
import net from "node:net"

export interface Menu {
  /** The rows between the rule and the choices. */
  rows: string[]
  options: string[]
  cursor?: number
  footer?: string
}

const ESC = "\x1b"
let words = ""
let working = false
let menu: (Menu & { at: number }) | undefined
let queue: string[] = []
const ctl = net.createConnection(process.env.FAKE_CONTROL!)
const report = (o: object) => ctl.write(JSON.stringify(o) + "\n")
ctl.on("error", () => {})
ctl.on("connect", () => report({ ready: true, pid: process.pid }))
let came = ""
ctl.on("data", (d) => {
  came += d.toString("utf8")
  for (let i = came.indexOf("\n"); i >= 0; i = came.indexOf("\n")) {
    const c = JSON.parse(came.slice(0, i))
    came = came.slice(i + 1)
    if (c.do === "words") words = c.text
    if (c.do === "work") {
      working = c.on
      if (!working) queue = []
    }
    if (c.do === "menu") menu = { ...c.menu, at: c.menu.cursor ?? 0 }
    if (c.do === "close") menu = undefined
    draw()
  }
})

function rows(): string[] {
  const rule = "─".repeat(process.stdout.columns || 100)
  if (menu) {
    return [rule, ...menu.rows, ...menu.options.map((o, i) => ` ${i === menu!.at ? "❯" : " "} ${i + 1}. ${o}`), "", ` ${menu.footer ?? "enter to confirm · esc to cancel"}`]
  }
  const [first = "", ...more] = words.split("\n")
  return [...(working ? ["✻ Pondering… (3s)", ""] : ["● Done.", ""]), rule, `❯ ${first}`, ...more.map((l) => `  ${l}`), rule, `  ⏸ manual mode on${working ? " · esc to interrupt" : " · ? for shortcuts"}`]
}

function draw(): void {
  const r = process.stdout.rows || 30
  const all = rows().slice(-r)
  while (all.length < r) all.unshift("")
  process.stdout.write(`${ESC}[?2026h${all.map((t, i) => `${ESC}[${i + 1};1H${ESC}[2K${t}`).join("")}${ESC}[?2026l`)
}

function key(k: string): void {
  if (menu) {
    if (k === `${ESC}[A`) menu.at = Math.max(0, menu.at - 1)
    else if (k === `${ESC}[B`) menu.at = Math.min(menu.options.length - 1, menu.at + 1)
    else if (k === "\r" || k === ESC) {
      report({ picked: k === ESC ? null : menu.options[menu.at] })
      menu = undefined
    }
    return
  }
  if (k === "\r" && words !== "") {
    report(working ? { queued: words } : { sent: words })
    if (working) queue.push(words)
    words = ""
  } else if (k === "\x15") words = words.split("\n").slice(0, -1).join("\n")
  else if (k === ESC && working) {
    working = false
    report({ interrupted: true, lost: queue })
    queue = []
  }
}

process.stdin.setRawMode?.(true)
process.stdin.resume()
process.stdin.on("data", (d: Buffer) => {
  const s = d.toString("utf8")
  for (const m of s.matchAll(/\x1b\[200~([\s\S]*?)\x1b\[201~|\x1b\[[A-Z]|[\s\S]/g)) {
    if (m[1] !== undefined) {
      if (!menu) words += m[1].replace(/\r\n?/g, "\n")
      report({ pasted: m[1] })
    } else key(m[0])
  }
  draw()
})
process.stdout.on("resize", draw)
process.on("SIGHUP", () => process.exit(129))
process.stdout.write(`${ESC}[?1049h${ESC}[?2004h`)
draw()
