import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { job, watched } from "./kit/outside.ts"
import { sample } from "./kit/samples.ts"
import { after, refusal, terminalOf, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
/** The commands that were run, once there are `n` of them. */
const ran = async (w: Bench, n: number) => until(() => w.control.heard("job").length >= n && w.control.heard("job").map((e) => [e.job, e.argv] as const), `${n} commands`)

test("a background job ends by Claude Code's own command, after a yes that says what stops", LIMIT, async (t) => {
  const w = await world(t)
  const j = await job(w)
  const a = await w.app.yes("session.end", { sessionId: j.id })
  assert.deepEqual(a.asked.map((q) => q.kind), ["end_job"])
  assert.ok(a.ok)
  assert.deepEqual(await ran(w, 1), [["stop", ["stop", j.jobId]]])
  // Ended, it is listed as a job still, and is brought back like any other that ended: in a terminal of the server's.
  j.ends()
  await until(async () => (await w.watcher.refresh(), w.watcher.detail(j.id)?.alive === false), "its program to be gone")
  assert.ok((await w.app.ask("session.pick_up", { sessionId: j.id })).ok)
  await until(() => terminalOf(w, j.id), "a terminal with it")
  w.options.claude.env = { ...w.options.claude.env, STANDIN_JOB_FAILS: "stop" }
  const k = await job(w)
  const r = refusal(await w.app.yes("session.end", { sessionId: k.id }))
  assert.deepEqual([r.cause, r.says], ["machine_cannot", SAYS.jobNotStopped])
  await assert.rejects(w.piece.endJob(k.jobId, {}))
})

test("VS-8: a job starts again on the installed program, asking, with the settings and helpers every start gets (TS-130)", LIMIT, async (t) => {
  const w = await world(t)
  w.always.isOn = true
  const j = await job(w)
  assert.ok((await w.app.yes("session.restart", { sessionId: j.id })).ok)
  const [, [, argv]] = (await ran(w, 2)) as any
  assert.deepEqual(argv.slice(0, 3), ["--bg", "--resume", j.id])
  assert.equal(after(argv, "--permission-mode"), "default")
  assert.ok(after(argv, "--settings") && after(argv, "--agents"))
})

test("a job started again isn't told whose child the server itself is (LISTS 14)", LIMIT, async (t) => {
  const w = await world(t, { options: { serverEnv: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x", NEBRIO_BERTH: "h", COLUMNS: "20" } } })
  const j = await job(w)
  assert.ok((await w.app.yes("session.restart", { sessionId: j.id })).ok)
  await ran(w, 2)
  for (const { vars } of w.control.heard("job")) assert.deepEqual(vars.filter((v: string) => /^(CLAUDE|NEBRIO|COLUMNS)/.test(v)), [])
})

test("jobs.restart_behind: a yes that says how many, then one after the other; none behind asks nothing; pressed on two devices it is one round", LIMIT, async (t) => {
  const w = await world(t)
  assert.deepEqual((await w.app.ask("jobs.restart_behind", { agent: "claude_code" })).ok, { restarted: 0 })
  assert.deepEqual((await w.app.ask("jobs.restart_behind", { agent: "codex" })).ok, { restarted: 0 })
  const [a, b] = [await job(w), await job(w)]
  const first = refusal(await w.app.ask("jobs.restart_behind", { agent: "claude_code" }))
  assert.deepEqual([first.says, first.confirmation.kind, first.confirmation.says], [SAYS.behindShort, "restart_outdated_jobs", SAYS.behindSays(2)])
  const tablet = await w.phone("d-tablet")
  const its = refusal(await tablet.ask("jobs.restart_behind", { agent: "claude_code" }))
  const [x, y] = await Promise.all(([[w.app, first], [tablet, its]] as const).map(([app, r]) => app.ask("jobs.restart_behind", { agent: "claude_code" }, { confirmed: [r.confirmation.id] })))
  assert.deepEqual([x!.ok, y!.ok].map((r) => Object.keys(r)), [["restarted"], ["restarted"]])
  assert.deepEqual(x!.ok, { restarted: 2 })
  assert.deepEqual(Object.keys(sample("jobs.restart_behind.answer").ok), ["restarted"])
  const order = (await ran(w, 4)).map(([what, argv]) => `${what} ${what === "stop" ? argv[1] : argv[2]}`)
  const pairs = [[`stop ${a.jobId}`, `bg ${a.id}`], [`stop ${b.jobId}`, `bg ${b.id}`]]
  assert.deepEqual([...order].sort(), pairs.flat().sort())
  for (const [stop, bg] of pairs) assert.equal(order.indexOf(bg!), order.indexOf(stop!) + 1, "the next one only once this one is there")
  w.options.codex = () => null
  assert.equal(refusal(await w.app.ask("jobs.restart_behind", { agent: "codex" })).cause, "feature_off")
})

test("a job that can't be started again isn't counted, and one whose provider is gone isn't even stopped", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_JOB_FAILS: "bg" } })
  const j = await job(w)
  assert.deepEqual((await w.app.yes("jobs.restart_behind", { agent: "claude_code" })).ok, { restarted: 0 })
  assert.equal(refusal(await w.app.yes("session.restart", { sessionId: j.id })).says, SAYS.notSeen)
  w.accounts.list[0]!.removed = true
  const n = (await ran(w, 4)).length
  assert.equal(refusal(await w.app.yes("session.restart", { sessionId: j.id })).says, SAYS.accountRemoved)
  assert.equal((await ran(w, n)).length, n)
})

test("a session in somebody's own terminal: every change says how to do it there, and nothing is typed or ended", LIMIT, async (t) => {
  const w = await world(t)
  const id = await watched(w)
  const want = sample("session.set_caution.answer~not-controllable").refused
  const c = refusal(await w.app.ask("session.set_caution", { sessionId: id, caution: "plan_first" }))
  assert.deepEqual([c.cause, c.says, c.howAtTerminal], [want.cause, want.says, want.howAtTerminal])
  for (const [type, fields, how] of [
    ["session.set_model", { model: "haiku" }, "Type /model in its terminal, choose Haiku and press s."], ["session.set_model", { effort: "high" }, "Type /effort in its terminal, choose high and press s."],
    ["session.clear", {}, "Type /clear in its terminal."], ["session.side_question", { questionId: "q-1", text: "hm" }, "Type /btw hm in its terminal."], ["session.end", {}, "Type /exit in its terminal."],
    ["session.tool_server.reconnect", { name: "tiny" }, "Type /mcp reconnect tiny in its terminal."], ["session.restart", {}, undefined],
  ] as const) {
    const r = refusal(await w.app.ask(type, { sessionId: id, ...fields }))
    assert.deepEqual([type, r.cause, r.says, r.howAtTerminal], [type, "not_controllable", SAYS.watched, how])
  }
  assert.equal(w.terminals.list().length, 0)
})

test("a message to a watched session goes on in a copy, which is of the same conversation and leaves the first as it is", LIMIT, async (t) => {
  const w = await world(t)
  const id = await watched(w)
  const [a, b] = await Promise.all([w.piece.copy(id, "d-phone"), w.piece.copy(id, "d-phone")])
  assert.ok(a.ok && b.ok && a.sessionId === b.sessionId && a.sessionId !== id)
  const { argv } = await w.control.waitFor("hello")
  assert.deepEqual([after(argv, "--resume"), after(argv, "--session-id"), argv.includes("--fork-session")], [id, a.sessionId, true])
  assert.equal(w.watcher.movedTo(id)!.old, "still_there")
  assert.equal((await w.piece.copy("00000000-0000-4000-8000-000000000000", "d-phone")).ok, false)
})

test("TS-150: a job is looked at before it is stopped: one whose folder would send its sign-in elsewhere goes on as it is, and why is said", LIMIT, async (t) => {
  const w = await world(t)
  const j = await job(w)
  w.accounts.refuses = "Not started: this folder's settings would send Claude Code elsewhere."
  const r = refusal(await w.app.yes("session.restart", { sessionId: j.id }))
  assert.equal(r.says, w.accounts.refuses)
  assert.deepEqual((await w.app.yes("jobs.restart_behind", { agent: "claude_code" })).ok, { restarted: 0 })
  assert.deepEqual(w.control.heard("job"), [], "neither stopped nor started")
})
