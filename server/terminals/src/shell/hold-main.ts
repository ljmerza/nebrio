/**
 * The program the shell line calls: `node hold-main.ts <door> <claude|codex> <program> -- [arguments…]`. On descriptor 3 it
 * writes `held` once the agent runs in a berth; without that word the shell starts the agent itself. Its own exit code counts only after it.
 * `over` follows when the terminal has been put back: without it the shell does that.
 */
import fs from "node:fs"
import { holdHere } from "./hold.ts"

const [door, name, program, dashes, ...args] = process.argv.slice(2)
const env: Record<string, string | undefined> = { ...process.env }
// The shell takes NODE_OPTIONS away from this process (a folder's could load code into it) and hands it on for the agent.
delete env.NEBRIO_NODE_OPTIONS
delete env.NODE_OPTIONS
if (process.env.NEBRIO_NODE_OPTIONS?.startsWith("=")) env.NODE_OPTIONS = process.env.NEBRIO_NODE_OPTIONS.slice(1)

function say(word: "held" | "over"): void {
  try {
    fs.writeSync(3, word)
  } catch {
    /* started by hand, with nobody listening */
  }
}

if (!door || !program || dashes !== "--" || (name !== "claude" && name !== "codex")) process.exit(64)
holdHere({ door, agent: name === "codex" ? "codex" : "claude_code", program, args, env }, () => say("held")).then(
  (code) => {
    if (code !== null) say("over")
    process.exit(code ?? 1)
  },
  () => process.exit(1),
)
