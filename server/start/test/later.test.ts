/** Schedules with everything behind them: real sessions in held terminals, their queues on disk, and starts, with a clock of the test's own. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { TestClock } from "./kit/clock.ts"
import { until } from "./kit/helpers.ts"
import { watched } from "./kit/outside.ts"
import { after, begin, card, endIt, givenTo, talked, there, world, type Bench } from "./kit/world.ts"
import type { TestContext } from "node:test"

const LIMIT = { timeout: 60_000 }
const ID = "sch-watering"
const daily = { kind: "daily", time: "08:30" }
const message = (sessionId: string, more: object = {}) => ({ kind: "message", sessionId, text: "Water the seedlings", attachments: [], ...more })
const start = (w: Bench, more: object = {}) => ({ kind: "start", folder: w.folder, agent: "claude_code", caution: "ask", firstMessage: { text: "Go.", attachments: [] }, ...more })
const shown = (w: Bench, id = ID): any => w.app.news("schedules_changed").at(-1)?.schedules.find((x: any) => x.id === id)

async function timed(t: TestContext, o: Parameters<typeof world>[1] = {}): Promise<{ w: Bench; time: TestClock; to(iso: string): Promise<void> }> {
  const time = new TestClock("2026-12-18T08:00Z", "UTC")
  const w = await world(t, { ...o, clock: time.clock, timer: time.timer })
  return { w, time, to: async (iso) => { time.jump(iso); w.piece.look(); await w.piece.idle() } }
}
const put = async (w: Bench, what: object, when: object = daily): Promise<void> => {
  const a = await w.app.yes("schedule.put", { scheduleId: ID, what, when })
  assert.ok(a.ok, JSON.stringify(a.refused))
}
/** The asks' piece has sent it. */
async function sent(w: Bench, sessionId: string): Promise<void> {
  const [m] = w.storage.kept.list(sessionId)
  await w.storage.kept.take(sessionId, m!.queued.messageId)
  await w.storage.kept.laterWent({ sessionId, messageId: m!.queued.messageId, sentAt: Date.now(), heldBecause: "ask_open" })
  w.piece.look()
  await w.piece.idle()
}

test("VS-11, TS-114: a message goes into its session's queue once, with whose it is and when it was set for, waits while a dialog is open, and went once the queue says so", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const s = await talked(w, await begin(w), "Hello")
  await put(w, message(s.id))
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "a dialog")
  await card(w, s.id, (c) => c.asks.length > 0 || c.menu || c.state.kind === "asks_you").catch(() => {})
  await to("2026-12-18T08:30:01Z")
  const [m] = w.storage.kept.list(s.id)
  assert.deepEqual([m!.deviceId, m!.queued.text, m!.queued.scheduleId, m!.queued.later], ["d-phone", "Water the seedlings", ID, { kind: "at", at: Date.parse("2026-12-18T08:30Z") }])
  assert.deepEqual(w.desk.flushed.filter((x) => x === s.id).length > 0, true)
  assert.deepEqual([shown(w).state.kind, w.control.heard("sent").length], ["due", 1], "no key goes behind a dialog")
  await to("2026-12-18T08:31Z")
  assert.equal(w.storage.kept.list(s.id).length, 1)
  await sent(w, s.id)
  await until(() => shown(w).last?.result === "sent", "it to have gone")
  assert.equal(shown(w).last.sessionId, s.id)
})

test("a message for a session that has ended picks it up first; one that is only watched is told so", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const s = await endIt(w, await talked(w, await begin(w), "Hello"))
  await put(w, message(s.id))
  await to("2026-12-18T08:30:01Z")
  const again = await there(w, s.id)
  assert.equal(after(await givenTo(w, again), "--resume"), s.id)
  assert.equal(w.storage.kept.list(s.id).length, 1)
  const id = await watched(w)
  await w.app.yes("schedule.put", { scheduleId: "sch-watched", what: message(id), when: { kind: "daily", time: "08:40" } })
  await to("2026-12-18T08:40:01Z")
  assert.deepEqual([shown(w, "sch-watched").last.result, shown(w, "sch-watched").last.says], ["failed", SAYS.watched])
})

test("a start at its time is a session with its first words waiting, that says a schedule began it", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  await put(w, start(w, { model: "opus", effort: "high" }))
  await to("2026-12-18T08:30:01Z")
  const { last } = await until(() => (shown(w).last ? shown(w) : null), "the run")
  assert.equal(last.result, "started")
  const s = await there(w, last.sessionId)
  const argv = await givenTo(w, s)
  assert.deepEqual([after(argv, "--model"), after(argv, "--effort"), after(argv, "--permission-mode")], ["opus", "high", "default"])
  assert.deepEqual(w.storage.kept.list(s.id).map((m) => [m.queued.text, m.queued.scheduleId]), [["Go.", ID]])
  assert.deepEqual((await card(w, s.id, (c) => c.startedBy?.kind === "schedule")).startedBy, { kind: "schedule", scheduleId: ID })
  await to("2026-12-18T08:31Z")
  assert.equal(w.terminals.list().length, 1)
})

test("NS-17, VS-12: the folder's trust question at that moment fails the run, nobody answers it, and nothing is left started", LIMIT, async (t) => {
  const { w, to } = await timed(t, { env: { STANDIN_TRUST: "1" } })
  await put(w, start(w))
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.deepEqual([shown(w).last.result, shown(w).last.says], ["failed", SAYS.ranTrust])
  assert.equal(w.terminals.list().filter((h) => !h.ended).length, 0)
  assert.equal(w.control.heard("sent").length, 0)
})

test("NS-17: a project's MCP servers nobody approved, asked about at that moment, fail the run", LIMIT, async (t) => {
  const { w, to } = await timed(t, { env: { STANDIN_NEW_SERVERS: "1" } })
  await put(w, start(w))
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.deepEqual([shown(w).last.result, shown(w).last.says], ["failed", SAYS.ranServers])
  assert.equal(w.terminals.list().filter((h) => !h.ended).length, 0)
})

test("a message for a session whose question about its folder is open waits for nobody: it failed, and nothing is answered", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const s = await endIt(w, await talked(w, await begin(w), "Hello"))
  await put(w, message(s.id))
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  // Picked up with the other account, whose Claude Code has a list of trusted folders of its own.
  assert.equal((await w.app.yes("session.pick_up", { sessionId: s.id, accountId: "acc-other" })).refused.cause, "needs_trust")
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.deepEqual([shown(w).last.result, shown(w).last.says], ["failed", SAYS.ranTrustOpen])
  assert.equal(w.control.heard("trust").length, 0)
})

test("NS-17: a message whose session must be picked up first: the folder's question fails the run and leaves nothing standing, a folder that is gone ends the schedule", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const folder = w.project("ledger")
  const s = await endIt(w, await talked(w, await begin(w, { folder }), "Hello"))
  await put(w, message(s.id))
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.deepEqual([shown(w).last.result, shown(w).last.says, w.storage.kept.list(s.id).length], ["failed", SAYS.ranTrust, 0])
  assert.equal(w.terminals.list().filter((h) => !h.ended).length, 0)
  // The next day comes at once here: the program of the first run has to be seen gone before it.
  await until(async () => (await w.watcher.refresh(), w.watcher.detail(s.id)?.alive !== true), "its program to be gone")
  fs.rmSync(folder, { recursive: true })
  await to("2026-12-19T08:30:01Z")
  await until(() => shown(w).state.kind === "ended", "its end")
  assert.deepEqual([shown(w).state.why, shown(w).last.says], ["folder_gone", SAYS.ranFolderGone])
})

test("Codex starts at its time through its own server, with nobody to ask; what it would ask about the folder isn't set at all", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const codex = start(w, { agent: "codex", caution: "refuse_unasked", model: "gpt-5.6-sol" })
  w.codex.asksAbout = { cause: "would_ask" } as never
  const r = (await w.app.ask("schedule.put", { scheduleId: ID, what: codex, when: daily })).refused
  assert.deepEqual([r.cause, r.wouldAsk, r.says], ["would_ask", "trust", SAYS.scheduleTrust("codex")])
  w.codex.asksAbout = null as never
  await put(w, codex)
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.equal(shown(w).last.result, "started")
  assert.deepEqual(w.codex.started.map((x: any) => [x.how, x.caution, x.model, x.accountId]), [["alone", "refuse_unasked", "gpt-5.6-sol", "acc-codex"]])
  assert.deepEqual(w.storage.kept.list(shown(w).last.sessionId).map((m) => m.queued.text), ["Go."])
  w.codex.fails = { why: "refused", says: "Codex won't." }
  await to("2026-12-19T08:30:01Z")
  await until(() => shown(w).last.result === "failed", "the next one")
  assert.equal(shown(w).last.says, "Codex won't.")
})

test("TS-114: the server ended while its agent was starting: the next one finds the session it became, and starts no second", LIMIT, async (t) => {
  const { w, time, to } = await timed(t)
  await put(w, start(w))
  await to("2026-12-18T08:30:01Z")
  const { sessionId } = (await until(() => shown(w).last, "the run")) as { sessionId: string }
  await card(w, sessionId, (c) => c.startedBy?.kind === "schedule")
  await w.stopServer()
  // As it stood while the agent came up.
  const file = path.join(w.dir, "state", "schedules.json")
  const d = JSON.parse(fs.readFileSync(file, "utf8"))
  const at = Date.parse("2026-12-18T08:30Z")
  delete d.schedules[0].schedule.last
  d.schedules[0].run = { moment: at, begunAt: at, messageId: "m-x" }
  d.schedules[0].schedule.state = { kind: "due", since: at, waitingFor: "agent_not_ready" }
  fs.writeFileSync(file, JSON.stringify(d))
  const next = await world(t, { over: w, clock: time.clock, timer: time.timer })
  await until(async () => (next.piece.look(), await next.piece.idle(), next.app.news("schedules_changed").at(-1)?.schedules[0]?.last ?? next.app.frames.find((f) => f.type === "snapshot")?.schedules?.[0]?.last), "how it came out")
  const s = next.storage.schedules.list()[0]!.schedule
  assert.deepEqual([s.last!.result, s.last!.sessionId, next.terminals.list().filter((h) => !h.ended).length], ["started", sessionId, 1])
})

test("TS-20: at its limit a start waits, and the account in use stays the one it was; a signed-out one is waited for and then said", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  w.accounts.limited.add("acc-usual")
  await put(w, start(w))
  await to("2026-12-18T08:30:01Z")
  assert.deepEqual([shown(w).state.waitingFor, w.accounts.inUse.claude_code, w.terminals.list().length], ["limit", "acc-usual", 0])
  w.accounts.limited.clear()
  w.accounts.signedOut.add("acc-usual")
  await to("2026-12-18T10:20Z")
  assert.equal(shown(w).state.waitingFor, "agent_not_ready")
  await to("2026-12-18T10:31Z")
  assert.deepEqual([shown(w).last.result, shown(w).last.says, w.terminals.list().length], ["failed", "Nobody is signed in to this account.", 0])
})

test("TS-47: an isolated start gets exactly the reach its yes was for, or doesn't start: the runner's no is said, never a wider one tried", LIMIT, async (t) => {
  const { w, to } = await timed(t)
  const sealed = { network: "less", readFolders: [], onCopy: true, less: { network: "maker_only", clean: "no" } }
  await put(w, start(w, { caution: "skip_asking", sealed }))
  w.runner.says.weigh = { refused: { cause: "not_shut", says: "It can't be shut.", retry: "no" } }
  await to("2026-12-18T08:30:01Z")
  await until(() => shown(w).last, "the run")
  assert.deepEqual([shown(w).last.result, shown(w).last.says, w.runner.ops("prepare").length], ["failed", "It can't be shut.", 0])
  delete w.runner.says.weigh
  await to("2026-12-19T08:30:01Z")
  await until(() => shown(w).last.result === "started", "the next one")
  const { record } = w.runner.ops("prepare")[0]!
  assert.deepEqual([record.network, record.less, !!record.copy], ["less", sealed.less, true])
})

test("NS-15: the device that set it is removed while its agent is being started: no terminal stays", LIMIT, async (t) => {
  const { w, time } = await timed(t, { env: { STANDIN_START_MS: "600" } })
  let devices = ["d-phone", "d-tablet"]
  w.options.schedules.devices = () => devices
  await put(w, start(w))
  time.jump("2026-12-18T08:30:01Z")
  w.piece.look()
  await until(() => w.terminals.list().length === 1, "its terminal")
  devices = ["d-tablet"]
  w.piece.look()
  await w.piece.idle()
  assert.equal(w.terminals.list().filter((h) => !h.ended).length, 0)
  w.piece.look()
  await w.piece.idle()
  assert.deepEqual([shown(w).state.kind, shown(w).state.why], ["stopped", "setter_removed"])
})
