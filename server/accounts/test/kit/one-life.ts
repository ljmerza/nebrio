/** Run under strace by `agent-accounts.test.ts` (TS-15): one server's life with two accounts, and the search for the marked words. */
import fs from "node:fs"
import { execFileSync } from "node:child_process"
import { PEOPLE, add, named, use } from "./many.ts"
import { makeWorld, until } from "./world.ts"

/** What the test itself does with a sign-in file it does from another process: this one is watched. */
const elsewhere = (code: string, ...args: string[]): string => execFileSync(process.execPath, ["-e", code, ...args], { encoding: "utf8" })
const FILE = `process.argv[1] + "/.credentials.json"`

let w = await makeWorld({
  standin: { perFolder: true, people: PEOPLE },
  before: (dir) => elsewhere(`fs.writeFileSync(${FILE}, process.argv[2])`, dir, JSON.stringify({ word: "MARKED-home-0123456789abcdef", ...PEOPLE.homecode0001 })),
})
await until(() => named(w, "Usual")?.askedAt !== undefined, 40_000, "asked")
await add(w)
await use(w, "Work")
await w.app.ask("activity.report", { period: "fortnight" })
const frames = [...w.app.frames]
const logs: unknown[] = [...w.problems, ...w.notices]
w = await w.restart()
await until(() => named(w, "Work")?.askedAt !== undefined, 40_000, "asked again")
const words = [w.configDir, named(w, "Work").folder].map((d) => JSON.parse(elsewhere(`process.stdout.write(fs.readFileSync(${FILE}))`, d)).word as string)
await use(w, "Usual")
const r = await w.app.askConfirmed("accounts.remove", { agent: "claude_code", accountId: named(w, "Work").accountId })
if (!r.answer.ok) throw new Error(JSON.stringify(r.answer))
const said = JSON.stringify([frames, w.app.frames, logs, w.problems, w.notices, w.accounts.agentAccounts.list(), fs.readFileSync(`${w.dir}/state/agent-folders/index.json`, "utf8")])
const secrets = [...words.map((x) => x.replace("MARKED-", "")), "priya@", "pascha@"]
for (const x of secrets) for (let i = 0; i + 6 <= x.length; i++) if (said.includes(x.slice(i, i + 6))) throw new Error("a piece of a sign-in got out")
await w.close()
console.log("lived")
process.exit(0)
