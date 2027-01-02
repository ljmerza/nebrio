/**
 * What Claude Code runs at `SessionStart`: it calls no address there, so a command asks the hooks' listener. Two files of the server's own in
 * `<state>/own`: the script, and beside it the address and the key (0600), written again at every start of the server. The command line names only
 * their paths, as others on this computer can read it.
 *
 * The script is the server's text, not a file of the program's folder: an update changes that folder's name, and the command also stands in the
 * owner's own settings.
 */
import fs from "node:fs"
import path from "node:path"
import { AGENT_PID_HEADER, BERTH_HEADER } from "../../asks/src/hooks/endpoint.ts"
import type { HooksAt } from "../../asks/src/hooks/settings.ts"
import { writeWhole } from "./installed.ts"
import { NOTE_WAIT_MS } from "./numbers.ts"

export const START_SCRIPT = "session-start.mjs"
export const START_AT = "session-start.json"

/** Posts its input as it is, prints an answer that says something, and is over within a second whatever happens. */
export const START_SCRIPT_TEXT = `// Made by the Nebrio server: Claude Code runs this when a session starts. It tells the server, and prints its note.
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"
const over = () => process.exit(0)
setTimeout(over, ${NOTE_WAIT_MS})
process.on("uncaughtException", over)
process.on("unhandledRejection", over)
process.stdout.on("error", over)
const SHELLS = new Set(["bash", "busybox", "dash", "fish", "ksh", "sh", "zsh"])
/** The Claude Code that ran this: past a shell in between, where that can be seen. */
function agentPid() {
  let pid = process.ppid
  for (let i = 0; i < 3; i++) {
    try {
      if (!SHELLS.has(fs.readFileSync("/proc/" + pid + "/comm", "utf8").trim())) break
      const stat = fs.readFileSync("/proc/" + pid + "/stat", "utf8")
      const up = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1])
      if (!Number.isInteger(up) || up <= 1) break
      pid = up
    } catch {
      break
    }
  }
  return pid
}
const at = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "${START_AT}"), "utf8"))
const input = []
for await (const c of process.stdin) input.push(c)
const body = Buffer.concat(input)
const berth = process.env.NEBRIO_BERTH
const req = http.request(at.url + "/SessionStart", { method: "POST", headers: {
  authorization: "Bearer " + at.key, "content-type": "application/json", "content-length": body.length,
  ...(berth && /^[\\w.-]{1,128}$/.test(berth) ? { "${BERTH_HEADER}": berth } : {}), "${AGENT_PID_HEADER}": String(agentPid()),
} }, (res) => {
  const got = []
  res.on("data", (d) => got.push(d))
  res.on("error", over)
  res.on("end", () => {
    const text = Buffer.concat(got).toString("utf8").trim()
    if (res.statusCode !== 200 || text === "" || text === "{}") return over()
    JSON.parse(text)
    process.stdout.write(text + "\\n", over)
  })
})
req.on("error", over)
req.end(body)
`

function q(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

export interface StartHook {
  /** The command for Claude Code's settings. Without the script (the state folder is gone) it does nothing, quietly. */
  command: string
  /** Where the listener is now, and its key; the port can change from one start of the server to the next. */
  listening(at: HooksAt): void
}

/** Puts the script in `folder` (made 0700 if missing). Null: it couldn't be written, and nothing asks at a start. */
export function makeStartHook(folder: string, node: string = process.execPath): StartHook | null {
  const script = path.join(folder, START_SCRIPT)
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    let now: string | null = null
    try {
      now = fs.readFileSync(script, "utf8")
    } catch {
      /* not there yet */
    }
    if (now !== START_SCRIPT_TEXT) writeWhole(script, START_SCRIPT_TEXT, 0o600)
  } catch {
    return null
  }
  let at: HooksAt | null = null
  const write = (): void => {
    if (!at) return
    try {
      writeWhole(path.join(folder, START_AT), JSON.stringify({ format: 1, ...at }), 0o600)
    } catch {
      /* no note, and the start isn't heard of; the session starts all the same */
    }
  }
  return {
    // `exec`: the script's parent is then Claude Code itself. A NODE_OPTIONS of the owner's could keep node from starting.
    command: `test ! -f ${q(script)} || exec /usr/bin/env -u NODE_OPTIONS ${q(node)} ${q(script)}`,
    listening({ url, key }) {
      at = { url, key }
      write()
    },
  }
}

/** Whether a hook command is this server's (of any state folder): its script, by name and place. */
export function isStartCommand(command: unknown): boolean {
  return typeof command === "string" && command.includes(`/own/${START_SCRIPT}'`)
}
