/** Refusals that need something to go wrong at just the right place: each is brought about there. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { LaunchRefused } from "../../terminals/src/index.ts"
import { typeCommand } from "../src/claude.ts"
import { Core } from "../src/core.ts"
import type { Driver } from "../src/drive.ts"
import { GoBack } from "../src/go-back.ts"
import { Isolated } from "../src/isolated.ts"
import { ModelAndMode } from "../src/model.ts"
import { ModelChoice } from "../src/model-from.ts"
import { SAYS } from "../src/says.ts"
import { Starting } from "../src/starting.ts"
import { until } from "./kit/helpers.ts"
import { refused } from "./kit/samples.ts"
import { begin, endIt, refusal, talked, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const start = (w: Bench, more: object = {}) => w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "ask", ...more })
const isolated = (sealed: object = {}) => ({ caution: "skip_asking", sealed: { network: "internet_only", readFolders: [], ...sealed } })
const says = (a: any): unknown[] => [a.refused?.cause, a.refused?.says]

test("no terminal can be opened, or not in that folder: said, each in its own words", LIMIT, async (t) => {
  const w = await world(t)
  for (const [why, cause, words] of [["folder_refused", "file_refused", SAYS.folderNotOpened], ["folder_gone", "folder_gone", SAYS.folderAway("desk-pc")], ["failed", "busy", SAYS.noTerminal]] as const) {
    w.terminals.start = () => Promise.reject(new LaunchRefused(why as never))
    assert.deepEqual(says(await start(w)), [cause, words])
  }
})

test("why a command wasn't typed: each has its cause, and what to do", LIMIT, async (t) => {
  const w = await world(t)
  const c = new Core(w.options)
  for (const [why, cause, words] of [
    ["gone", "gone", SAYS.terminalGone], ["words", "busy", SAYS.wordsInBox], ["menu", "busy", SAYS.answerFirst], ["not_this_session", "busy", SAYS.otherSessionThere],
    ["busy", "busy", SAYS.anotherChangeGoing], ["unreadable", "busy", SAYS.unreadable], ["not_known", "busy", SAYS.notSeen],
  ] as const) assert.deepEqual(says(c.notTyped("session.clear", why)), [cause, words])
  assert.deepEqual(w.log.filter((p) => p.kind === "not_known"), [{ kind: "not_known", request: "session.clear", why: "typed" }])
})

test("VS-23: keys go in only within a change that names its session, and only while the terminal shows that one", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const c = new Core(w.options)
  assert.equal(await c.d.keys(s.terminalId, ["x"]), "not_this_session", "no change is going on")
  assert.equal(await c.onTerminal(s.terminalId, "11111111-1111-4111-8111-111111111111", () => c.d.keys(s.terminalId, ["x"])), "not_this_session")
  assert.equal((await c.d.settled(s.terminalId))!.says.kind, "box")
  assert.equal((w.terminals.get(s.terminalId)!.screen as { words?: string }).words, undefined, "the box is empty")
  assert.equal(await c.onTerminal(s.terminalId, s.id, () => c.d.keys(s.terminalId, ["x"])), "done")
})

test("a session has gone on under another id: any request to the old one learns the new one and what happened (PROTOCOL §3.5)", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const next = (await w.app.ask("session.clear", { sessionId: s.id })).ok.sessionId
  await talked(w, await there(w, next), "On")
  for (const [type, fields] of [["session.move_agent", { tell: { what: "nothing" } }], ["session.tool_server.reconnect", { name: "db" }]] as const) {
    const r = refusal(await w.app.ask(type, { sessionId: s.id, ...fields }))
    assert.deepEqual([r.says, r.moved?.to ?? next], [refused("message.send.answer~moved-cleared").says, next], type)
  }
  const moved = await w.app.yes("session.move_agent", { sessionId: next, tell: { what: "nothing" } })
  assert.ok(moved.ok, JSON.stringify(moved))
  const codex = moved.ok.sessionId
  const r = refusal(await w.app.ask("session.end", { sessionId: next }))
  assert.deepEqual([r.cause, r.says, r.moved.to], ["moved", "Codex has taken this over. Continue in its session.", codex])
})

test("a conversation that can't be read is said, and nothing is guessed about it", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello", "Again")
  const file = (w.watcher.get(s.id)!.at as { path: string }).path
  fs.rmSync(file)
  for (const [type, fields, cause] of [["session.go_back.preview", { entryId: "e-1" }, "busy"], ["session.move_agent", { tell: { what: "all" } }, "machine_cannot"]] as const) assert.deepEqual(says(await w.app.ask(type, { sessionId: s.id, ...fields })), [cause, SAYS.conversationUnreadable], type)
})

test("the folder asks for trust anew when a session is started again for another way of working or provider: a restart puts it to the person", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const b = await talked(w, await begin(w, { effort: "high" }), "Hello")
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  assert.deepEqual(says(await w.app.yes("session.set_caution", { sessionId: s.id, caution: "refuse_unasked" })), ["busy", SAYS.trustAtRestart])
  const r = refusal(await w.app.yes("session.restart", { sessionId: s.id }))
  assert.equal(r.cause, "needs_trust")
  assert.deepEqual(says(await w.app.yes("session.move_provider", { sessionId: b.id, providerId: "prov-a" })), ["busy", SAYS.trustAtRestart])
})

test("\"Switch model?\" is gone as the yes is to go in: nothing is pressed, and it is said", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_SWITCH_ASKS: "1" } })
  const s = await talked(w, await begin(w), "Hello")
  const c = new Core(w.options)
  t.after(() => c.stopping.abort())
  const model = new ModelAndMode(c, { models: new ModelChoice(c), restarts: null as never, starts: null as never })
  const set = (yes: boolean) => model.setModel({ type: "session.set_model", requestId: "r", sessionId: s.id, model: "claude-haiku-5-5" } as never, { deviceId: "d-phone", requestId: "r", ask: (q: any) => (yes ? null : { refused: { cause: "needs_confirmation", says: q.says, retry: "no", confirmation: q } }) } as never)
  assert.equal(((await set(false)) as any).refused.cause, "needs_confirmation")
  c.typist.press = async () => ({ outcome: "not_done", why: "gone" }) as never
  assert.deepEqual(says(await set(true)), ["busy", SAYS.switchWent])
  model.stop()
})

test("an isolated Codex session can't be cleared from here", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await start(w, { agent: "codex", ...isolated() })).ok.sessionId
  const want = refused("session.clear.answer~machine-cannot")
  assert.deepEqual(says(await w.app.ask("session.clear", { sessionId: id })), [want.cause, want.says])
})

test("an isolated session's record that can't be written: nothing is made, and its copy goes", LIMIT, async (t) => {
  const w = await world(t)
  w.storage.isolatedSessions.create = () => Promise.reject(new Error("disk full"))
  assert.deepEqual(says(await start(w, isolated({ onCopy: true }))), ["server_broke", SAYS.recordFailed])
  assert.deepEqual([w.runner.ops("prepare").length, w.runner.ops("dropCopy").length, w.terminals.list().length], [0, 1, 0])
})

test("an isolated session whose copy or folder is gone doesn't come back, and is told which of the two it is", LIMIT, async (t) => {
  const w = await world(t)
  const one = async (sealed: object, folder: string): Promise<string> => {
    const { sessionId } = (await start(w, { folder, ...isolated(sealed) })).ok
    await endIt(w, await there(w, sessionId))
    return sessionId
  }
  const copy = await one({ onCopy: true }, w.folder)
  fs.rmSync(path.join(w.runner.dir, "copies", copy), { recursive: true })
  assert.deepEqual(says(await w.app.ask("session.pick_up", { sessionId: copy })), ["folder_gone", SAYS.copyGone])
  const ledger = w.project("ledger")
  const plain = await one({}, ledger)
  fs.rmSync(ledger, { recursive: true })
  assert.deepEqual(says(await w.app.ask("session.pick_up", { sessionId: plain })), ["folder_gone", SAYS.sessionFolderGone(ledger)])
})

test("words of a newer server in what is kept for later: none is passed over, nothing starts with a wider reach or another image; and no provider without internet (TS-113)", LIMIT, async (t) => {
  const w = await world(t)
  const it = new Isolated(new Core(w.options), null as never)
  const read = (sealed: object, more: object = {}) => it.read({ agent: "claude_code", folder: w.folder, attachments: [], sealed: { network: "internet_only", readFolders: [], ...sealed } as never, ...more } as never, w.folder, { kind: "schedule", deviceId: "d", scheduleId: "s" }) as any
  const less = { network: "maker_only", clean: "no" }
  for (const [sealed, field] of [
    [{ network: "less", less: { ...less, quiet: true } }, "sealed.less"], [{ network: "less" }, "sealed.less"], [{ less }, "sealed.less"], [{ network: "attic" }, "sealed.network"],
    [{ network: "less", less: { network: "places", clean: "no" } }, "sealed.less"], [{ finish: { kind: "at_dawn" } }, "sealed.finish"], [{ image: "huge" }, "sealed.image"],
  ] as const) assert.deepEqual([...says(read(sealed)), read(sealed).refused.field], ["invalid", SAYS.reachUnclear, field])
  assert.deepEqual(says(read({ network: "less", less }, { providerId: "prov-a" })), ["forbidden", SAYS.lessWithProvider("Basalt relay")])
  assert.equal(read({ network: "less", less }, { providerId: "subscription" }).less.network, "maker_only")
})

test("a screen that changes between reading and pressing: going back chooses nothing, and trust isn't given", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "One", "Two")
  const c = new Core(w.options)
  t.after(() => c.stopping.abort())
  c.typist.press = async () => ({ outcome: "not_done", why: "changed" }) as never
  const { ConversationReader } = await import("../../conversations/src/index.ts")
  const reader = new ConversationReader(w.watcher.get(s.id)!.at!, { keepEntries: true })
  await reader.readOnce()
  const entryId = reader.deriver.entries().filter((e) => e.kind === "person").at(-1)!.id
  reader.stop()
  assert.deepEqual(says(await new GoBack(c).goBack({ type: "session.go_back", requestId: "r", sessionId: s.id, entryId } as never, { deviceId: "d-phone", requestId: "r", ask: () => null } as never)), ["busy", SAYS.goBackChanged])
  assert.equal(w.control.heard("rewound").length, 0)

  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  const asked = refusal(await start(w, { effort: "low" }))
  assert.equal(asked.cause, "needs_trust")
  const { terminalId } = w.terminals.list().find((h) => !h.ended && h.terminalId !== s.terminalId)!
  const starting = new Starting(c)
  const sh = w.terminals.tracker(terminalId)!.showing!
  const waits = { key: "k", deviceId: "d-phone", says: "", command: "claude", before: () => null, then: async () => ({ kind: "slow" }) as never }
  const put = (await starting.asks(terminalId, w.folder, { kind: "trust", showingId: sh.id, words: sh.menu.trust!.words, yes: sh.menu.trust!.yes } as never, waits)) as any
  const { trust } = starting.refusalOf(put.wait).refused as any
  const r = (await starting.said({ questionId: trust.id, digest: trust.digest }, "k", { deviceId: "d-phone" } as never)) as any
  assert.deepEqual(says(r.reply), ["busy", SAYS.trustChanged])
  assert.ok(w.terminals.tracker(terminalId)?.ended !== undefined || !w.terminals.get(terminalId) || w.terminals.get(terminalId)!.ended, "nothing is left started")
})

test("the trust question is gone from its terminal when the yes comes: nothing is pressed, and the start is to be asked again", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const fields = { folder: w.folder, agent: "claude_code", caution: "ask" }
  const { trust } = refusal(await w.app.ask("session.start", fields))
  const [held] = w.terminals.list()
  w.control.tell(held!.pid!, { do: "close" })
  await until(() => w.terminals.tracker(held!.terminalId)?.showing === undefined || !w.terminals.tracker(held!.terminalId)!.showing!.menu.trust, "the question to go")
  assert.deepEqual(says(await w.app.ask("session.start", { ...fields, trust: { questionId: trust.id, digest: trust.digest } })), ["busy", SAYS.trustWent])
})

test("a terminal whose screen won't stand still is busy, and only one that is over has ended", async () => {
  const driver = (there: boolean) => ({ settled: async () => null, tracker: () => (there ? {} : undefined) }) as unknown as Driver
  assert.deepEqual(await typeCommand(driver(true), "t-1", "/clear"), { ok: false, why: "busy" })
  assert.deepEqual(await typeCommand(driver(false), "t-1", "/clear"), { ok: false, why: "gone" })
})
