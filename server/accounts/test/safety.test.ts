/** The rules of the tests themselves, and what is nowhere in the code. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LIMIT, STANDIN, guardedRunner, makeWorld, ranPrograms } from "./kit/world.ts"
import { CLAUDE_HOSTS } from "../src/agent-accounts/claude.ts"

const ROOT = path.resolve(import.meta.dirname, "..")
const filesIn = (dir: string): [string, string][] =>
  fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => [`${dir}/${f}`, fs.readFileSync(path.join(ROOT, dir, f), "utf8")])

test("no real agent is ever run: every program was node with the stand-in, by its own path", { timeout: 60_000 }, async () => {
  const from = ranPrograms.length
  const w = await makeWorld()
  try {
    await w.app.ask("account.check", { agent: "claude_code" })
    await w.app.ask("models.list", { agent: "claude_code" })
    const ran = ranPrograms.slice(from)
    assert.ok(ran.length > 0)
    for (const r of ran) assert.deepEqual([r.command, r.argsBefore], [process.execPath, [STANDIN]])
    for (const command of ["/opt/x/claude", "claude", "codex"]) assert.throws(() => guardedRunner.run({ command }, ["--version"], {} as never), /refused/)
  } finally {
    await w.close()
  }
})

test("TS-90: the makers' sign-in addresses stand in the list of allowed hosts alone, by the alphabet, and nothing here asks one of them for anything", LIMIT, () => {
  // LISTS 15, by the alphabet.
  assert.deepEqual([...CLAUDE_HOSTS], ["claude.ai", "claude.com", "platform.claude.com"])
  for (const [f, text] of filesIn("src")) {
    if (f === "src/agent-accounts/claude.ts") continue
    for (const h of CLAUDE_HOSTS) assert.doesNotMatch(text, new RegExp(`https?://${h.replaceAll(".", "\\.")}`), f)
    assert.doesNotMatch(text, /oauth\/(token|authorize)|refresh_token|grant_type/, f)
  }
})

test("TS-106: no start tells an agent not to ask its maker, and no file of the maker's or an organisation's is written", LIMIT, () => {
  for (const [f, text] of filesIn("src")) assert.doesNotMatch(text, /NONESSENTIAL_TRAFFIC|remote-settings|policy-limits/, f)
})

test("AS-35: settings, MCP servers and health are answered to a paired device's live connection alone: nothing here opens a way in of its own", LIMIT, () => {
  for (const [f, text] of filesIn("src")) assert.doesNotMatch(text, /createServer|createSecureServer|\.listen\(|WebSocketServer|dgram/, f)
})
