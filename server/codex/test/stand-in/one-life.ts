/**
 * A life of this part as a process of its own, for a test to watch from outside (TS-15): with the made-up `codex` as a real program, two
 * accounts are added, signed in to, asked, used; a session starts in each, is ended and picked up; settings are read; one account is removed.
 * Prints what it told: news, problems, lists. Its argument: an empty folder.
 */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { StandInAccounts } from "../accounts-stand-in.ts"
import { TEXTS } from "../texts.ts"
import { CodexAccounts, CodexServer } from "../../src/index.ts"

// Whatever goes wrong, it doesn't outlive the test that watches it.
setTimeout(() => process.exit(3), 30_000).unref()
process.on("exit", () => codex.close())
const dir = process.argv[2]!
const told: unknown[] = []
const usual = path.join(dir, "usual")
const folder = path.join(dir, "project")
for (const d of [usual, folder]) fs.mkdirSync(d, { mode: 0o700 })
const program = { command: process.execPath, args: [path.join(import.meta.dirname, "fake-codex.ts")], env: { CODEX_HOME: usual } }
const codex = new CodexServer({ texts: TEXTS, program, codexHome: usual, share: "private", desk: { agentAsked: () => ({ gone() {} }) }, sessions: { hear: (n) => void told.push(n) }, report: (p) => told.push(p) })
const words = new CodexAccounts({ texts: TEXTS, program, codexHome: usual, platform: "linux", answered: (f, as) => codex.accountAnswered(f, as) })
const over = new Set<string>()
const accounts = new StandInAccounts({
  agent: words, dir: path.join(dir, "accounts"),
  terminals: {
    async start(o) {
      execFileSync(o.program.command, [...(o.program.argsBefore ?? []), ...o.args], { env: { ...process.env, ...o.env }, stdio: "ignore" })
      over.add("t")
      return { terminalId: "t" }
    },
    ended: () => over.has("t"),
  },
})
const begin = async (o: object = {}): Promise<string> => {
  const { sessionId } = await codex.start({ folder, caution: "ask", showInTerminal: false, ...o })
  await codex.send(sessionId, "hello", [])
  while (told.filter((n) => (n as { sessionId?: string }).sessionId === sessionId).at(-1) === undefined || (told.filter((n) => (n as { sessionId?: string }).sessionId === sessionId).at(-1) as { kind: string }).kind !== "turn_ended") await new Promise((r) => setTimeout(r, 10))
  return sessionId
}
execFileSync(program.command, [...program.args, "login"], { env: { ...process.env, CODEX_HOME: usual }, stdio: "ignore" })
codex.useAccounts(accounts)
await codex.open()
const first = await begin()
const ids: string[] = []
for (const name of ["Work", "Third"]) ids.push(await accounts.add(name, () => {}))
accounts.use(ids[0]!)
await begin()
codex.wouldAsk(folder)
await words.cannot()
await codex.end(first)
await accounts.remove(ids[1]!)
told.push(await accounts.look())
codex.close()
process.stdout.write(`${JSON.stringify(told)}\n`)
