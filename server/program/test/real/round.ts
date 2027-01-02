/**
 * In which order the real program's modes follow one another under Shift+Tab, for `tools/try-real.ts`: the guard in `terminals/src/typing.ts` rests on it,
 * and a version that has another order would take a session at work through a mode nobody asked for. The program runs at rest in a terminal of its own
 * and is asked nothing, so nothing is sent.
 *
 * One argument as JSON: the program, its folder, and whether bypass is allowed. It gets the environment the agent is to have, and prints one line of
 * JSON: the round as it goes, from the mode it started in, and as the guard believes it, without those this start hasn't (`auto` can be shut by a setting).
 */
import xterm from "@xterm/headless"
import { spawn } from "node-pty"
import { gridFromTerminal } from "../../../terminals/src/screen/grid.ts"
import { readScreen } from "../../../terminals/src/screen/read.ts"
import { ROUND } from "../../../terminals/src/typing.ts"

const o = JSON.parse(process.argv[2]!) as { claude: string; folder: string; bypass: boolean }
/** A real start with a cold disk takes some ten seconds; a mode line changes a moment after the key. */
const START_MS = 45_000
const KEY_MS = 5_000
const SIZE = { cols: 120, rows: 40 }

const screen = new xterm.Terminal({ ...SIZE, allowProposedApi: true })
const agent = spawn(o.claude, ["--permission-mode", "default", ...(o.bypass ? ["--allow-dangerously-skip-permissions"] : [])], { ...SIZE, cwd: o.folder, env: process.env as Record<string, string>, name: "xterm-256color" })
let over = false
agent.onExit(() => (over = true))
agent.onData((d) => screen.write(d))
// It asks its terminal what it is, and may wait for that.
screen.onData((d) => !over && agent.write(d))

const lines = (): string => Array.from({ length: SIZE.rows }, (_, i) => screen.buffer.active.getLine(screen.buffer.active.baseY + i)?.translateToString(true) ?? "").join("\n").trim()
async function modeOtherThan(was: string | undefined, ms: number): Promise<string> {
  for (const end = Date.now() + ms; Date.now() < end && !over; await new Promise((r) => setTimeout(r, 50))) {
    const r = readScreen("claude_code", gridFromTerminal(screen))
    const mode = r.says.kind === "box" ? r.says.mode : undefined
    if (mode !== undefined && mode !== was) return mode
  }
  throw new Error(`${was === undefined ? "no mode is shown" : `nothing follows ${was}`}${over ? ", and it has ended" : ""}:\n${lines()}`)
}

try {
  const goes = [await modeOtherThan(undefined, START_MS)]
  for (;;) {
    agent.write("\x1b[Z")
    const next = await modeOtherThan(goes.at(-1), KEY_MS)
    if (goes.includes(next)) {
      if (next !== goes[0]) throw new Error(`after ${goes.join(", ")} comes ${next} again`)
      break
    }
    goes.push(next)
  }
  process.stdout.write(`${JSON.stringify({ goes, believed: ROUND.filter((m) => m !== "auto" || goes.includes(m)).filter((m) => m !== "bypassPermissions" || o.bypass) })}\n`)
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`)
  process.exitCode = 1
} finally {
  if (!over) agent.kill("SIGKILL")
  // The terminal's own handles would keep this alive for seconds more.
  process.exit()
}
