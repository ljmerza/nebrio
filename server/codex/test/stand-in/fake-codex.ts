/**
 * A made-up `codex` program for the tests (never the real one): run as `node fake-codex.ts …`.
 *
 *   --version                         `codex-cli <FAKE_CODEX_VERSION>` (default 0.169.0)
 *   app-server daemon version         the line of JSON Codex prints, running or not
 *   app-server daemon start           starts the shared stand-in server, detached, on a socket whose path has a space
 *   app-server                        a private stand-in server on stdin/stdout
 *   resume --remote unix://S --cd F ID
 *                                     a terminal client joined to thread ID on the shared server: it prints what it
 *                                     sees, logs every frame to FAKE_CODEX_DIR/tui-<pid>.jsonl, and answers approvals
 *                                     with FAKE_TUI_ANSWER after FAKE_TUI_DELAY ms when that is set
 *   login, logout                     (4) with CODEX_HOME: writes `auth.json` with FAKE_SIGN_IN and whose it is beside it; or takes both away
 *   daemon-run                        (internal) the shared server itself
 *
 * Its state lives in FAKE_CODEX_DIR. FAKE_SERVER_VERSION is the shared server's version (default: the CLI's).
 */
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { WebSocket } from "ws"
import { StandIn } from "./server.ts"
import { serverState } from "./state.ts"

const SELF = fileURLToPath(import.meta.url)
const DIR = process.env.FAKE_CODEX_DIR ?? ""
const VERSION = process.env.FAKE_CODEX_VERSION ?? "0.169.0"
const SERVER_VERSION = process.env.FAKE_SERVER_VERSION ?? VERSION
const CODEX_HOME = process.env.CODEX_HOME
const args = process.argv.slice(2)

function whose(): string | null {
  try {
    return fs.readFileSync(path.join(CODEX_HOME!, "whose"), "utf8")
  } catch {
    return null
  }
}

function daemonFile(): string {
  return path.join(DIR, "daemon.json")
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  if (args[0] === "--version") {
    process.stdout.write(`codex-cli ${VERSION}\n`)
    return
  }
  if (args[0] === "app-server" && args[1] === "daemon" && args[2] === "version") {
    let d: { pid: number; socketPath: string; version: string } | undefined
    try {
      d = JSON.parse(fs.readFileSync(daemonFile(), "utf8"))
    } catch {
      d = undefined
    }
    const running = d && alive(d.pid) && fs.existsSync(d.socketPath) ? d.version : undefined
    process.stdout.write(serverState({ running, folder: CODEX_HOME ?? path.join(DIR, ".codex"), socketPath: path.join(DIR, "app server", "s.sock"), cliVersion: VERSION }))
    return
  }
  if (args[0] === "app-server" && args[1] === "daemon" && args[2] === "start") {
    const child = spawn(process.execPath, [SELF, "daemon-run"], { detached: true, stdio: "ignore", env: process.env })
    child.unref()
    return
  }
  if (args[0] === "daemon-run") {
    const run = path.join(DIR, "app server")
    fs.mkdirSync(run, { recursive: true })
    const socketPath = path.join(run, "s.sock")
    const s = new StandIn({ version: SERVER_VERSION, slowMs: 30 })
    await s.listen(socketPath)
    fs.writeFileSync(daemonFile(), JSON.stringify({ pid: process.pid, socketPath, version: SERVER_VERSION }))
    const stop = () => {
      void s.close().finally(() => process.exit(0))
    }
    process.on("SIGTERM", stop)
    process.on("SIGINT", stop)
    return
  }
  if (args[0] === "login") {
    fs.writeFileSync(path.join(CODEX_HOME!, "auth.json"), process.env.FAKE_SIGN_IN ?? "")
    fs.writeFileSync(path.join(CODEX_HOME!, "whose"), "pia@orchard.example")
    return
  }
  if (args[0] === "logout") {
    for (const f of ["auth.json", "whose"]) fs.rmSync(path.join(CODEX_HOME!, f), { force: true })
    return
  }
  if (args[0] === "app-server" && args.length === 1) {
    const s = new StandIn({ version: SERVER_VERSION, slowMs: 30, ...(CODEX_HOME ? { home: CODEX_HOME, account: whose() } : {}) })
    s.attachStdio(process.stdin, process.stdout)
    process.stdin.on("end", () => process.exit(0))
    return
  }
  if (args[0] === "resume") return tui(args.slice(1))
  process.stderr.write("No such device or address (os error 6)\n")
  process.exitCode = 1
}

/** A terminal client: what Codex's own terminal interface does on the shared server, reduced to what the tests look at. */
async function tui(rest: string[]): Promise<void> {
  let remote = ""
  let cd = ""
  let id = ""
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--remote") remote = rest[++i] ?? ""
    else if (rest[i] === "--cd") cd = rest[++i] ?? ""
    else id = rest[i]!
  }
  const log = DIR ? path.join(DIR, `tui-${process.pid}.jsonl`) : ""
  const note = (o: unknown) => {
    if (log) fs.appendFileSync(log, JSON.stringify(o) + "\n")
  }
  note({ started: { remote, cd, id } })
  const socketPath = remote.replace(/^unix:\/\//, "")
  const ws = new WebSocket("ws://localhost/rpc", { createConnection: () => net.createConnection({ path: socketPath }), perMessageDeflate: false })
  let n = 0
  const send = (o: unknown) => ws.send(JSON.stringify(o))
  ws.on("open", () => {
    send({ id: `tui-${++n}`, method: "initialize", params: { clientInfo: { name: "codex-tui", version: VERSION }, capabilities: { experimentalApi: true } } })
    send({ method: "initialized" })
    send({ id: `tui-${++n}`, method: "thread/resume", params: { threadId: id } })
    process.stdout.write(`Codex (stand-in) joined ${id} in ${cd}\r\n`)
  })
  ws.on("message", (data) => {
    const m = JSON.parse(String(data))
    note(m)
    if (typeof m.method === "string") process.stdout.write(`${m.method}\r\n`)
    const answer = process.env.FAKE_TUI_ANSWER
    if (answer && typeof m.method === "string" && m.method.endsWith("requestApproval") && m.id !== undefined) {
      setTimeout(() => send({ id: m.id, result: { decision: answer } }), Number(process.env.FAKE_TUI_DELAY ?? "0"))
    }
  })
  ws.on("close", () => process.exit(0))
  ws.on("error", () => process.exit(1))
  process.stdin.on("data", (d) => {
    if (String(d).includes("q")) ws.close()
  })
}

void main()
