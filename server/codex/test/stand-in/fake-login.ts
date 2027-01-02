/**
 * A made-up `codex` that only signs an MCP server in, as Codex 0.169.0 was measured to do it: `codex mcp login <name> [--no-browser]` prints the page's
 * address, waits for the address the browser ended on to be typed in, and ends 0 or 1. It keeps what it was started with and was typed in
 * FAKE_LOGIN_LOG, and never opens or fetches anything. FAKE_LOGIN: `ok`, `no-flag` (doesn't know --no-browser), `asks-nothing`.
 */
import fs from "node:fs"
import readline from "node:readline"

const log = process.env.FAKE_LOGIN_LOG ?? ""
const note = (o: unknown) => fs.appendFileSync(log, JSON.stringify(o) + "\n")
const args = process.argv.slice(2)
if (args[0] === "--version") {
  process.stdout.write("codex-cli 0.169.0\n")
  process.exit(0)
}
note({ args, cwd: process.cwd(), pid: process.pid })
const how = process.env.FAKE_LOGIN ?? "ok"
if (how === "no-flag" && args.includes("--no-browser")) {
  process.stderr.write("error: unexpected argument '--no-browser' found\n")
  process.exit(2)
}
if (how === "asks-nothing") process.exit(0)
const state = "st-91"
// Too long for one line of the terminal, for that is how they come.
const url = `https://tools.example/oauth/authorize?client_id=${"abc".repeat(250)}&state=${state}&redirect_uri=${encodeURIComponent("http://localhost:43117/callback")}`
process.stdout.write(`\x1b[1mAuthorize \`${args[2]}\`\x1b[0m by opening this address in your browser:\n\x1b[36m${url}\x1b[0m\n\nPaste the address it ended on: `)
const rl = readline.createInterface({ input: process.stdin })
rl.on("line", (line) => {
  note({ typed: line })
  process.exit(new URL(line).searchParams.get("code") === "c0de" ? 0 : 1)
})
