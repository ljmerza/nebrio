import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { refused, sample } from "./kit/samples.ts"
import { after, anew, begin, card, endIt, givenTo, refusal, talked, terminalOf, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const ask = (w: Bench, what: string, sessionId: string, more: object = {}) => w.app.ask(`session.${what}`, { sessionId, ...more })

test("session.pick_up: the same conversation, its model, effort and way of working; pressed twice it is one, and one that runs is just that", LIMIT, async (t) => {
  const w = await world(t)
  const s = await endIt(w, await talked(w, await begin(w, { caution: "refuse_unasked", model: "haiku", effort: "low" }), "Count the rows"))
  const [a, b] = await Promise.all([ask(w, "pick_up", s.id), ask(w, "pick_up", s.id)])
  assert.deepEqual([a.ok, b.ok], [{ sessionId: s.id }, { sessionId: s.id }])
  const argv = await givenTo(w, await anew(w, s))
  assert.deepEqual([after(argv, "--resume"), after(argv, "--permission-mode"), after(argv, "--model")], [s.id, "dontAsk", "haiku"])
  assert.ok(!argv.includes("--fork-session"))
  assert.equal(w.control.heard("hello").length, 2)
  assert.deepEqual((await ask(w, "pick_up", s.id)).ok, { sessionId: s.id })
  assert.equal(w.control.heard("hello").length, 2)
  assert.ok(w.desk.flushed.includes(s.id), "what was kept for it may go now")
})

test("VS-8: one that didn't ask comes back asking, by picking up and by restarting; the freer way has its own yes each time", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { caution: "skip_asking" }), "Mow the lawn")
  assert.ok((await ask(w, "restart", s.id)).ok)
  const second = await anew(w, s)
  assert.equal(after(await givenTo(w, second), "--permission-mode"), "default")
  await endIt(w, second)
  const r = refusal(await ask(w, "pick_up", s.id, { caution: "skip_asking" }))
  assert.deepEqual([r.cause, r.says, r.confirmation.kind], ["needs_confirmation", SAYS.wontAsk, "skip_asking_mode"])
  assert.ok((await w.app.yes("session.pick_up", { sessionId: s.id, caution: "skip_asking" })).ok)
  assert.equal(after(await givenTo(w, await anew(w, second)), "--permission-mode"), "bypassPermissions")
})

test("session.pick_up: every no, and nothing is started", LIMIT, async (t) => {
  const w = await world(t)
  assert.equal(refusal(await ask(w, "pick_up", "00000000-0000-4000-8000-000000000000")).says, SAYS.sessionGone)
  const old = w.project("bookbus-old")
  const paid = await talked(w, await begin(w, { providerId: "prov-a", model: "free-one" }), "One")
  const s = await talked(w, await begin(w, { folder: old }), "Two")
  await endIt(w, paid)
  await endIt(w, s)
  const wrong = refusal(await ask(w, "pick_up", s.id, { caution: "read_only" }))
  assert.deepEqual([wrong.cause, wrong.field], ["invalid", "caution"])
  w.accounts.list[0]!.removed = true
  const gone = refused("session.pick_up.answer~account-gone")
  const r = refusal(await ask(w, "pick_up", s.id))
  assert.deepEqual([r.cause, r.says, r.field], [gone.cause, gone.says, gone.field])
  w.accounts.list[0]!.removed = false
  fs.rmdirSync(old)
  const f = refusal(await ask(w, "pick_up", s.id))
  const folder = refused("session.pick_up.answer~folder-gone")
  assert.deepEqual([f.cause, f.says], [folder.cause, folder.says.replace("/home/priya/code/bookbus-old", old)])
  w.providers.list = []
  assert.deepEqual([refusal(await ask(w, "pick_up", paid.id)).cause, refusal(await ask(w, "pick_up", paid.id)).says], ["machine_cannot", SAYS.providerGone], "AS-25: never with another in its place")
  assert.equal(w.control.heard("hello").length, 2)
})

test("AS-25: one with a provider comes back with that provider's address and key, and says so", LIMIT, async (t) => {
  const w = await world(t)
  const s = await endIt(w, await talked(w, await begin(w, { providerId: "prov-a", model: "free-one" }), "Hello"))
  assert.ok((await ask(w, "pick_up", s.id)).ok)
  const now = await anew(w, s)
  assert.ok((await w.control.waitFor("hello", (e) => e.pid === now.pid)).vars.includes("ANTHROPIC_AUTH_TOKEN"))
})

test("TS-20: a session comes back with its own account, whichever is in use by then", LIMIT, async (t) => {
  const w = await world(t)
  const s = await endIt(w, await talked(w, await begin(w), "Hello"))
  w.accounts.inUse.claude_code = "acc-other"
  assert.ok((await ask(w, "pick_up", s.id)).ok)
  const now = await anew(w, s)
  assert.equal((await w.control.waitFor("hello", (e) => e.pid === now.pid)).given, null)
})

test("session.restart: at rest it asks nothing; at work it says what stops; never when that changed since", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  assert.deepEqual((await ask(w, "restart", s.id)).ok, sample("session.restart.answer").ok)
  const now = await anew(w, s)
  await until(() => w.terminals.get(s.terminalId)?.ended ?? !w.terminals.get(s.terminalId), "the old one to end")
  w.control.tell(now.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
  const r = refusal(await ask(w, "restart", s.id))
  assert.deepEqual([r.cause, r.says, r.confirmation.kind, r.confirmation.says], ["needs_confirmation", SAYS.restartShort([]), "interrupt_work", SAYS.restartSays([])])
  assert.equal(terminalOf(w, s.id)!.pid, now.pid, "nothing ends before the yes")
  assert.ok((await w.app.yes("session.restart", { sessionId: s.id })).ok)
  await anew(w, now)
})

test("began to work while the standard model was asked for: it isn't stopped without a yes to that", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.models.switchOn = true
  let on!: () => void
  w.models.before = new Promise<void>((r) => (on = r))
  const going = ask(w, "restart", s.id)
  w.control.tell(s.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
  on()
  const r = refusal(await going)
  assert.deepEqual([r.cause, r.says, r.retry], ["busy", SAYS.beganToWork, "now"])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("restarted from two devices at once it is one restart, and a slow one is heard of by the next press", LIMIT, async (t) => {
  // Short only once the first is there: the start before isn't what is tried.
  let answerMs = 60_000
  const w = await world(t, { options: { timing: Object.defineProperty({}, "startAnswerMs", { enumerable: true, get: () => answerMs }) } })
  const s = await talked(w, await begin(w), "Hello")
  answerMs = 500
  w.options.claude.env = { ...w.options.claude.env, STANDIN_START_MS: "1200" }
  const tablet = await w.phone("d-tablet")
  const [a, b] = await Promise.all([ask(w, "restart", s.id), tablet.ask("session.restart", { sessionId: s.id })])
  for (const x of [a, b]) assert.equal(refusal(x).says, SAYS.stillStarting)
  await until(async () => (await ask(w, "restart", s.id)).ok, "the answer")
  assert.equal(w.control.heard("hello").length, 2)
})

test("its agent asks about the folder as it comes back: the question goes to the person, and the yes brings it back", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  const r = refusal(await ask(w, "restart", s.id))
  assert.deepEqual([r.cause, r.says], ["needs_trust", refused("session.restart.answer~needs-trust").says])
  const again = refusal(await ask(w, "restart", s.id))
  assert.equal(again.trust.id, r.trust.id)
  assert.ok((await ask(w, "restart", s.id, { trust: { questionId: r.trust.id, digest: r.trust.digest } })).ok)
  assert.equal(after(await givenTo(w, await anew(w, s)), "--resume"), s.id)
})

test("a restart whose question only the computer may answer says so as `busy` (PROTOCOL §11.17)", LIMIT, async (t) => {
  const w = await world(t)
  fs.mkdirSync(path.join(w.project("vineyard"), ".git"))
  const folder = w.project("vineyard/tools")
  const s = await talked(w, await begin(w, { folder }), "Hello")
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "repo" }
  const r = refusal(await ask(w, "restart", s.id))
  assert.deepEqual([r.cause, r.howAtTerminal], ["busy", SAYS.trustAt(`claude --resume ${s.id}`, folder)])
  assert.ok(r.says.startsWith(SAYS.trustReaches("")))
})

test("session.end: a yes that names what stops, then its program ends and the conversation stays; the second press finds it done", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const r = refusal(await ask(w, "end", s.id))
  assert.deepEqual([r.says, r.confirmation.kind, r.confirmation.says], [SAYS.endShort, "end_job", SAYS.endSays("claude_code", [])])
  assert.deepEqual((await w.app.yes("session.end", { sessionId: s.id })).ok, sample("session.end.answer").ok)
  assert.equal(terminalOf(w, s.id), undefined)
  assert.deepEqual((await ask(w, "end", s.id)).ok, { done: true, already: true })
  assert.ok((await ask(w, "pick_up", s.id)).ok)
})

test("session.end pressed again while the ended session is off the watcher's list for a moment: it looks once more, and finds it done", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  assert.ok((await w.app.yes("session.end", { sessionId: s.id })).ok)
  // What a busy computer shows between a program's end and the next look at the folders.
  const { get, detail, refresh } = w.watcher
  let looked = false
  Object.assign(w.watcher, {
    get: (id: string) => (looked ? get.call(w.watcher, id) : null), detail: (id: string) => (looked ? detail.call(w.watcher, id) : null),
    refresh: async () => (await refresh.call(w.watcher), void (looked = true)),
  })
  assert.deepEqual((await ask(w, "end", s.id)).ok, { done: true, already: true })
})

test("session.clear: a new conversation in the same program, which keeps how it works; pressed twice it is the same one, and what waited follows", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { caution: "accept_edits" }), "Hello")
  const a = await ask(w, "clear", s.id)
  assert.deepEqual(Object.keys(a.ok), Object.keys(sample("session.clear.answer").ok))
  const to = a.ok.sessionId
  assert.notEqual(to, s.id)
  assert.deepEqual((await ask(w, "clear", s.id)).ok, { sessionId: to })
  assert.equal(terminalOf(w, to)!.pid, s.pid)
  assert.deepEqual(w.desk.followed, [[s.id, to]])
  assert.equal(w.watcher.movedTo(s.id)!.how, "cleared")
  assert.equal((await card(w, to)).caution, "accept_edits")
  assert.deepEqual(w.piece.addedFolders(to), [])
})

test("VS-23: nothing is typed over somebody's words, at work, or where another session shows by now", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.control.tell(s.pid, { do: "words", text: "the stop at the mill is" })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).words, "the words")
  assert.equal(refusal(await ask(w, "clear", s.id)).says, SAYS.wordsInBox)
  w.control.tell(s.pid, { do: "words", text: "" })
  w.control.tell(s.pid, { do: "work", on: true })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).working, "it to work")
  assert.equal(refusal(await ask(w, "clear", s.id)).says, SAYS.stopFirst)
  w.control.tell(s.pid, { do: "work", on: false })
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  assert.equal(refusal(await ask(w, "clear", s.id)).says, SAYS.answerFirst)
  w.control.tell(s.pid, { do: "close" })
  // Cleared at the computer, a moment before this server knows.
  const file = path.join(w.config, "sessions", `${s.pid}.json`)
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), sessionId: "99999999-9999-4999-8999-999999999999" }))
  const keys = w.control.heard("keys").length
  assert.ok(refusal(await ask(w, "clear", s.id)))
  assert.equal(w.control.heard("keys").length, keys)
  assert.equal(w.control.heard("cleared").length, 0)
})

test("session.clear and session.end for Codex: a new conversation with the same way of working, then the old one ends", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "refuse_unasked" })).ok.sessionId
  const a = await ask(w, "clear", id)
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.equal(w.codex.started.at(-1)!.caution, "refuse_unasked")
  assert.deepEqual(w.codex.calls, [`end ${id}`])
  assert.ok((await w.app.yes("session.end", { sessionId: a.ok.sessionId })).ok)
  assert.deepEqual(w.codex.calls.at(-1), `end ${a.ok.sessionId}`)
})

test("a session cleared at the computer is known under its new name: what it was given holds", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.terminals.tracker(s.terminalId)!.client.input("/clear\r")
  const { cleared } = await w.control.waitFor("cleared")
  // The agent's own hook says so at once, through the asks' piece.
  w.watcher.hear({ sessionId: cleared.to, agent: "claude_code", at: Date.now(), pid: s.pid, kind: "began", how: "cleared" } as never)
  assert.deepEqual(await until(() => w.piece.addedFolders(cleared.to), "its folders"), [])
})

test("TS-45: an isolated one goes back only by its record: a yes again, the same reach and the same copy; a lost record starts nothing", LIMIT, async (t) => {
  const w = await world(t, { options: { timing: { commandMs: 700 } } })
  const a = await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "less", less: { network: "maker_only", clean: "no" }, readFolders: [], onCopy: true } })
  const id = a.ok.sessionId
  const s = await until(() => terminalOf(w, id), "it")
  const first = w.runner.ops("prepare")[0]!.record
  const r = await w.app.yes("session.restart", { sessionId: id })
  assert.ok(r.ok, JSON.stringify(r.refused))
  assert.ok(r.asked.some((q) => q.kind === "sealed_start"))
  const back = await anew(w, s)
  const [, second] = w.runner.ops("prepare")
  assert.deepEqual([second!.record.writeFolder, second!.record.less, second!.record.copy], [first.writeFolder, first.less, first.copy])
  assert.equal(w.runner.ops("makeCopy").length, 1)
  assert.equal(after(second!.claudeArgs, "--resume"), id)
  const c = await ask(w, "clear", id)
  assert.ok(c.refused, "the runner alone can say which conversation it has now")
  const { cleared } = await w.control.waitFor("cleared")
  w.runner.cleared(cleared.from, cleared.to)
  await endIt(w, back)
  for (const f of fs.readdirSync(path.join(w.dir, "state", "sealed"), { recursive: true, withFileTypes: true })) if (f.isFile()) fs.writeFileSync(path.join(f.parentPath, f.name), "{")
  await w.stopServer()
  const next = await world(t, { over: w })
  const lost = refusal(await ask(next, "pick_up", id))
  assert.deepEqual([lost.cause, lost.says], ["not_shut", SAYS.recordLost])
  assert.equal(w.runner.ops("prepare").length, 2)
})
