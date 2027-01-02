/**
 * A server in a process of its own, for the restart tests: it starts the made-up agent through `Terminals.start`, says what it started,
 * takes the typing lock as if half way through typing, and then waits to be killed.
 *
 *   node test/server-child.ts <dir> <fake control socket> <fake agent path>
 */
import { createTerminals } from "../src/terminals.ts"
import { mask } from "./helpers.ts"

const [dir, control, fake] = process.argv.slice(2) as [string, string, string]
const t = createTerminals({ mask, dir })
const held = await t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [fake, "claude"], env: { FAKE_CONTROL: control }, lingerMs: 300 })
const tr = t.tracker(held.terminalId)!
process.stdout.write(JSON.stringify({ id: held.terminalId, pid: tr.client.info.pid, berthPid: tr.client.info.berthPid }) + "\n")
await tr.client.lock(15_000)
tr.client.input("\x1b[200~half a paste")
process.stdout.write("locked\n")
setInterval(() => {}, 1_000)
