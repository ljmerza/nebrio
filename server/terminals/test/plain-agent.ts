/**
 * A made-up program, never a real agent: it draws nothing of its own, so a test can compare every byte. It says what it
 * was started with (arguments, environment, folder, size), writes exactly the bytes it is told to, and reports every byte, size and signal
 * it gets.
 *
 * Driven over the Unix socket named in FAKE_CONTROL, one JSON object per line: `{ do: "write", hex }`, `{ do: "exit", code }`,
 * `{ do: "kill", signal }` (itself), `{ do: "default", signal }` (stops catching it), `{ do: "deaf", on }` (reads
 * nothing of what is typed, as one that is busy, until told otherwise). PLAIN_FIRST (hex) is written at once at the start, before
 * the control socket is there. PLAIN_COOKED=1 leaves the terminal as it was given (Ctrl+C is then a signal, not a byte).
 */
import { spawnSync } from "node:child_process"
import net from "node:net"

if (process.env.PLAIN_COOKED !== "1" && process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  spawnSync("/bin/stty", ["-opost"], { stdio: ["inherit", "ignore", "ignore"] })
}
if (process.env.PLAIN_FIRST) process.stdout.write(Buffer.from(process.env.PLAIN_FIRST, "hex"))

const early: object[] = []
let ctl: net.Socket | null = null
function report(o: object): void {
  if (ctl) ctl.write(JSON.stringify(o) + "\n")
  else early.push(o)
}

for (const s of ["SIGHUP", "SIGINT", "SIGQUIT", "SIGTERM", "SIGUSR2"] as const) process.on(s, () => {
  report({ signal: s })
  if (s === "SIGHUP") process.exit(0)
})
process.stdout.on("resize", () => report({ size: { cols: process.stdout.columns, rows: process.stdout.rows } }))
process.stdin.on("data", (d: Buffer) => report({ hex: d.toString("hex") }))

const sock = net.createConnection(process.env.FAKE_CONTROL ?? "/nonexistent")
sock.on("error", () => process.exit(9))
sock.on("connect", () => {
  ctl = sock
  report({
    ready: true, pid: process.pid, args: process.argv.slice(2), cwd: process.cwd(), env: process.env, umask: process.umask(),
    cols: process.stdout.columns, rows: process.stdout.rows, tty: [process.stdin.isTTY === true, process.stdout.isTTY === true, process.stderr.isTTY === true],
  })
  for (const o of early.splice(0)) report(o)
})
let buf = ""
sock.on("data", (d) => {
  buf += d.toString("utf8")
  let i: number
  while ((i = buf.indexOf("\n")) >= 0) {
    const c = JSON.parse(buf.slice(0, i)) as Record<string, any>
    buf = buf.slice(i + 1)
    if (c.do === "write") process.stdout.write(Buffer.from(c.hex, "hex"), () => report({ wrote: c.hex.length / 2 }))
    else if (c.do === "exit") process.exit(c.code)
    else if (c.do === "default") process.removeAllListeners(c.signal)
    else if (c.do === "deaf") {
      if (c.on) process.stdin.pause()
      else process.stdin.resume()
      report({ deaf: c.on })
    } else if (c.do === "kill") process.kill(process.pid, c.signal)
  }
})
