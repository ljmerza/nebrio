import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { claudeArgs } from "../src/claude.ts"
import { until } from "./kit/helpers.ts"
import { after, begin, givenTo, refusal, talked, world } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const MARK = "zebrafinch"

test("the owner's log has fixed words, ids and lengths, and no word anybody wrote: marked ones planted in everything taken in are in none of it", LIMIT, async (t) => {
  const w = await world(t, { options: { timing: { commandMs: 500, agentThereMs: 4_000 } } })
  const folder = w.project(`${MARK}-folder`)
  const words = (n: number) => `${MARK} words ${n}`
  // What goes well.
  const s = await talked(w, await begin(w, { folder, firstMessage: { messageId: "m-1", text: words(1), attachments: [] } }), words(2), words(3))
  await w.app.ask("session.side_question", { sessionId: s.id, questionId: "q", text: words(4) })
  await until(() => w.app.news("side_answer").some((e) => e.state !== "answering"), "the answer")
  await w.app.ask("session.tool_server.reconnect", { sessionId: s.id, name: `${MARK}-server` })
  await w.app.yes("session.set_model", { sessionId: s.id, model: `${MARK}-model` })
  await w.app.yes("session.go_back", { sessionId: s.id, entryId: `${MARK}-entry` })
  await w.app.yes("schedule.put", { scheduleId: "sch-watering", what: { kind: "message", sessionId: s.id, text: words(5), attachments: [] }, when: { kind: "daily", time: "08:30" } })
  await w.app.yes("session.move_agent", { sessionId: s.id, tell: { what: "all" } })
  // What goes wrong, with words in it.
  w.codex.fails = { why: "refused", says: words(7) }
  await w.app.ask("session.start", { folder, agent: "codex", caution: "ask", firstMessage: { messageId: "m-2", text: words(8), attachments: [] } })
  w.codex.fails = undefined
  w.runner.weigh = () => Promise.reject(new Error(words(9)))
  await w.app.yes("session.start", { folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } })
  w.accounts.neverRules = () => Promise.reject(new Error(words(10)))
  await w.app.ask("session.start", { folder, agent: "claude_code", caution: "plan" })
  w.accounts.neverRules = async () => [`Bash(${MARK}:*)`]
  w.terminals.start = () => Promise.reject(new Error(words(11)))
  await w.app.ask("session.start", { folder, agent: "claude_code", caution: "accept_edits" })
  w.storage.schedules.update = () => Promise.reject(new Error(words(12)))
  await w.app.ask("schedule.put", { scheduleId: "sch-more-water", what: { kind: "message", sessionId: s.id, text: words(13), attachments: [] }, when: { kind: "daily", time: "08:40" } })
  const mine = w.log.filter((p) => ["not_known", "schedule_failed", "start_failed", "store_failed"].includes(p.kind))
  assert.ok(mine.length >= 4, JSON.stringify(mine))
  assert.equal(JSON.stringify(w.log).includes(MARK), false)
  for (const p of mine) for (const v of Object.values(p)) assert.match(String(v), /^[A-Za-z0-9_.-]{1,60}$/)
})

test("AS-19: a new session's way of working is always said to the agent, so a default of never asking, set at the keyboard, doesn't count", LIMIT, async (t) => {
  const w = await world(t)
  fs.writeFileSync(path.join(w.config, "settings.json"), JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } }))
  assert.equal(after(await givenTo(w, await begin(w)), "--permission-mode"), "default")
  assert.equal(refusal(await w.app.ask("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking" })).cause, "needs_confirmation")
})

/** The words of its command line that Claude Code documents and this part uses (as of 2026-12-16). */
const DOCUMENTED = [
  "--agent", "--agents", "--append-system-prompt", "--disallowedTools", "--effort", "--fork-session", "--model", "--permission-mode", "--resume", "--session-id", "--setting-sources", "--settings",
]

test("TS-95: Claude Code is run by its own path with documented words only, and gets no variable beside the account's folder and the provider's", LIMIT, async (t) => {
  const line = { mode: "default", settingsFile: "f", model: "m", effort: "e", helperType: "a", agents: "{}", settingSources: "user", told: "t", without: ["WebFetch"] }
  const used = [claudeArgs({ ...line, sessionId: "s" }), claudeArgs({ ...line, resume: "r", fork: "f" })].flat().filter((a) => a.startsWith("--"))
  assert.deepEqual([...new Set(used)].sort(), DOCUMENTED)
  const w = await world(t)
  const seen: any[] = []
  const start = w.terminals.start.bind(w.terminals)
  w.terminals.start = (o) => (seen.push(o), start(o))
  await begin(w, { providerId: "prov-a", model: "free-one" })
  w.accounts.inUse.claude_code = "acc-other"
  await begin(w)
  const names = seen.map((o) => Object.keys(o.env).filter((k) => !k.startsWith("STANDIN_")).sort())
  assert.deepEqual(names, [["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"], ["CLAUDE_CONFIG_DIR"]])
  assert.ok(seen.every((o) => o.program === w.options.claude.program))
})
