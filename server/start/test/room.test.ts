/** An isolated start for which memory is short, one that is to reach an internet there is none of, and what becomes of both (DESIGN §10.32, §10.34). */
import assert from "node:assert/strict"
import { test } from "node:test"
import { until } from "./kit/helpers.ts"
import { refused, sample } from "./kit/samples.ts"
import { refusal, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const NONE = { network: "less", less: { network: "maker_only", clean: "no" }, readFolders: [] }
const fields = (w: Bench, sealed: object = {}, more: object = {}) => ({
  folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [], ...sealed }, firstMessage: { messageId: "m-1", text: "Water the seedlings", attachments: [] }, ...more,
})
const made = (w: Bench): number => w.runner.ops("prepare").length
const heard = (w: Bench) => Object.assign(w.runner.line.values().next().value!, {})

test("a device's start for which there isn't memory waits in the line under the id it is given, makes nothing, and begins as it was agreed", LIMIT, async (t) => {
  const w = await world(t)
  w.runner.room = false
  const f = fields(w, { onCopy: true, disk: { kind: "up_to", gb: 5 } })
  const a = await w.app.yes("session.start", f)
  const { sessionId, waits } = a.ok
  assert.deepEqual({ ...a.ok, sessionId: "b2c3d4e5-wait", waits: { ...waits, waitId: "wait-12" } }, sample("session.start.answer~waits-for-memory").ok)
  assert.deepEqual([made(w), w.runner.ops("makeCopy").length, w.terminals.list().length, w.runner.holds], [0, 0, 0, []])
  assert.equal(await w.storage.isolatedSessions.open(sessionId), null)
  const waiting = heard(w)
  assert.deepEqual([waiting.type, waiting.deviceId, waiting.name, waiting.by], ["session.start", "d-phone", "Water the seedlings", { kind: "device", deviceId: "d-phone", deviceName: "Priya's phone" }])
  assert.deepEqual(waiting.fields, f, "without the id of the request or its yes")
  // The same press again is no second one.
  assert.deepEqual((await w.app.yes("session.start", f)).ok, a.ok)
  assert.equal(w.runner.ops("waitForMemory").length, 1)
  // Kept on disk as it is, and started from there.
  w.runner.room = true
  w.runner.line.clear()
  const began = await w.piece.startWaited({ ...JSON.parse(JSON.stringify(waiting)), may: () => true })
  assert.deepEqual(began, { ok: true, sessionId })
  assert.deepEqual([made(w), w.runner.ops("prepare")[0]!.record.sessionId, w.runner.ops("prepare")[0]!.record.disk, w.runner.ops("makeCopy")[0]!.disk], [1, sessionId, { kind: "up_to", gb: 5 }, { kind: "up_to", gb: 5 }])
  assert.equal(w.storage.kept.list(sessionId).length, 1, "its first words go with it")
  assert.deepEqual(w.runner.holds, [], "what was kept for it is free once it runs")
})

test("what waited is judged by what is so then: another question than was answered, or none that may go on, starts nothing", LIMIT, async (t) => {
  const w = await world(t)
  w.runner.room = false
  await w.app.yes("session.start", fields(w))
  const waiting = heard(w)
  w.runner.room = true
  w.runner.line.clear()
  const again = (more: object = {}) => w.piece.startWaited({ ...waiting, may: () => true, ...more })
  w.runner.signIn = "key_outside"
  const other = await again()
  assert.ok(!other.ok)
  assert.deepEqual([other.refused.cause, other.refused.confirmation], ["needs_confirmation", undefined], "nobody is there to be asked")
  w.runner.signIn = "box"
  const gone = await again({ may: () => false })
  assert.ok(!gone.ok && gone.withdrawn)
  w.runner.internet = false
  const off = await again()
  assert.ok(!off.ok)
  assert.equal(off.refused.cause, "internet_off")
  assert.equal(made(w), 0)
})

test("memory is held from the first step to the last, also of one that comes to nothing", LIMIT, async (t) => {
  const w = await world(t)
  let while_ = -1
  const prepare = w.runner.prepare.bind(w.runner)
  w.runner.prepare = async (p) => {
    while_ = w.runner.holds.length
    return prepare(p)
  }
  w.runner.says.prepare = "throws"
  assert.ok((await w.app.yes("session.start", fields(w))).refused)
  assert.deepEqual([while_, w.runner.holds], [1, []])
})

test("nobody waits for a schedule's or a command's start here: it is said that there was no memory", LIMIT, async (t) => {
  const w = await world(t)
  w.runner.room = false
  const facts = w.runner.facts({ agent: "claude_code", folder: w.folder, readFolders: [], writeFolders: [], onCopy: false, network: "internet_only", browser: false, by: { kind: "computer" } } as never)
  const r = await w.piece.startIsolated({ facts, deviceId: "d-phone", by: { kind: "computer" }, first: { messageId: "m-2", text: "Go", attachments: [] } as never, may: () => true })
  assert.deepEqual([r.ok, !r.ok && r.waits, w.runner.line.size], [false, "memory", 0])
})

/** One that ran and has ended. */
async function ended(w: Bench, sealed: object = {}): Promise<string> {
  const { sessionId } = (await w.app.yes("session.start", fields(w, sealed))).ok
  w.terminals.end((await there(w, sessionId)).terminalId)
  await until(() => w.runner.ops("over").length > 0, "its container to go")
  return sessionId
}

test("picked up without memory for it: it waits, once however often it is pressed, and then goes back into the same conversation", LIMIT, async (t) => {
  const w = await world(t)
  const id = await ended(w)
  w.runner.room = false
  const a = await w.app.yes("session.pick_up", { sessionId: id })
  const want = sample("session.pick_up.answer~waits-for-memory").ok
  assert.deepEqual({ ...a.ok, waits: { ...a.ok.waits, waitId: want.waits.waitId } }, { ...want, sessionId: id })
  assert.deepEqual((await w.app.yes("session.pick_up", { sessionId: id })).ok, a.ok)
  assert.equal(w.runner.ops("waitForMemory").length, 1)
  const waiting = heard(w)
  w.runner.room = true
  w.runner.line.clear()
  assert.deepEqual(await w.piece.startWaited({ ...waiting, may: () => true }), { ok: true, sessionId: id })
  const back = w.runner.ops("prepare").at(-1)!
  assert.ok(back.claudeArgs.includes("--resume") && back.claudeArgs.includes(id))
})

test("one that gave way is brought back by words alone, as it was; any other end asks for its yes again (DESIGN §10.34)", LIMIT, async (t) => {
  const w = await world(t)
  const id = await ended(w)
  assert.equal(refusal(await w.app.ask("session.pick_up", { sessionId: id })).cause, "needs_confirmation")
  assert.ok(!(await w.piece.pickUp(id, "d-phone")).ok)
  await (await w.storage.isolatedSessions.open(id))!.update((d) => void ((d as { overBecause?: string }).overBecause = "gave_way"))
  const before = w.runner.ops("prepare").at(-1)!.record
  assert.deepEqual(await w.piece.pickUp(id, "d-phone"), { ok: true })
  const back = w.runner.ops("prepare").at(-1)!
  assert.deepEqual([made(w), back.record.network, back.record.writeFolder, back.claudeArgs.includes("--resume")], [2, before.network, before.writeFolder, true])
})

test("one that had the internet isn't brought back while there is none; without it, by a person's own word, it is, and for good (PROTOCOL §11.19)", LIMIT, async (t) => {
  const w = await world(t)
  const id = await ended(w, { less: { network: "internet_only", clean: "own_left_out" }, network: "less", disk: { kind: "no_limit" } })
  w.runner.internet = false
  const no = refusal(await w.app.ask("session.pick_up", { sessionId: id }))
  assert.deepEqual(no, refused("session.pick_up.answer~internet-off"))
  assert.equal(made(w), 1)
  assert.ok((await w.app.yes("session.pick_up", { sessionId: id, noInternet: true })).ok)
  const { record } = w.runner.ops("prepare").at(-1)!
  assert.deepEqual([made(w), record.network, record.less, record.mayReach, record.disk], [2, "less", { network: "maker_only", clean: "own_left_out" }, undefined, { kind: "no_limit" }])
  const kept = (await w.storage.isolatedSessions.open(id))!.get() as { network: string; less: object }
  assert.deepEqual([kept.network, kept.less], ["less", { network: "maker_only", clean: "own_left_out" }])
  // Turned on again it stays without.
  w.terminals.end((await there(w, id)).terminalId)
  await until(() => w.runner.ops("over").length > 1, "its container to go")
  w.runner.internet = true
  assert.ok((await w.app.yes("session.pick_up", { sessionId: id })).ok)
  assert.equal(w.runner.ops("prepare").at(-1)!.record.less.network, "maker_only")
})

test("a no to the yes takes nothing from it: only what is agreed to is written down", LIMIT, async (t) => {
  const w = await world(t)
  const id = await ended(w)
  w.runner.internet = false
  assert.equal(refusal(await w.app.ask("session.pick_up", { sessionId: id, noInternet: true })).cause, "needs_confirmation")
  assert.equal((await w.storage.isolatedSessions.open(id))!.get()!.network, "internet_only")
})

test("with the internet off a start that names it is refused at its field, and so are a restart and a schedule; one without it goes", LIMIT, async (t) => {
  const w = await world(t)
  const runs = (await w.app.yes("session.start", fields(w))).ok.sessionId
  await there(w, runs)
  w.runner.internet = false
  assert.deepEqual(refusal(await w.app.ask("session.start", fields(w))), refused("session.start.answer~internet-off"))
  assert.equal(refusal(await w.app.ask("session.restart", { sessionId: runs })).cause, "internet_off")
  const put = refusal(await w.app.ask("schedule.put", { scheduleId: "sch-backup-1", what: { kind: "start", ...fields(w), firstMessage: { text: "Go", attachments: [] } }, when: { kind: "daily", time: "23:40" } }))
  assert.deepEqual({ ...put, says: put.says.replace("desk-pc", "attic-box") }, refused("schedule.put.answer~internet-off"))
  assert.ok((await w.app.yes("session.start", fields(w, NONE))).ok)
  assert.equal(made(w), 2)
  assert.ok((await there(w, runs)).terminalId, "the one that runs goes on")
})

test("a restart for which there is no memory after its end waits in the line like any other, and loses nothing", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await w.app.yes("session.start", fields(w))).ok.sessionId
  await there(w, id)
  w.runner.room = false
  const r = await w.app.yes("session.restart", { sessionId: id })
  assert.deepEqual(r.ok, { done: true, already: false })
  assert.deepEqual([heard(w).type, heard(w).sessionId], ["session.pick_up", id])
})
