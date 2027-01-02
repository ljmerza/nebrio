/**
 * Helpers that only carry an isolated session's report (PROTOCOL §3.3, §11.3): for the moment of the start such a one is the one row; once its
 * session or its entry in the line is there it is left out, by the ticket of the call and never by its name, and what it used counts with that session.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { SaidHelper } from "../src/ports.ts"
import { World, uuid } from "./helpers/world.ts"

type Json = any
const SEC = 1_000

async function inWorld(fn: (w: World, s: { id: string; f: string; path: string }) => Promise<void>) {
  const w = await World.make()
  try {
    const f = await w.makeFolder("choirbook")
    await w.claudeRunning(5001, uuid(1), f, { status: "busy" })
    const path = await w.claudeConvo(uuid(1), f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.start()
    await fn(w, { id: uuid(1), f, path })
  } finally {
    await w.close()
  }
}
const helper = (w: World, helperId: string, o: Partial<SaidHelper> = {}): SaidHelper => ({ helperId, purpose: "Repair the tuner", state: "running", startedAt: w.time.now, ...o })
const ticket = (w: World, o: Json = {}) => w.storage.turnedCalls.make({ ticket: "tk-1", toolUseId: "toolu_pear", askedIn: uuid(1), askedAs: "Repair the tuner", task: "Repair it", ...o })
const active = (w: World) => (w.app!.activity.get(uuid(1))?.helpers ?? []).map((h) => h.helperId)
const rows = async (w: World) => ((await w.ask("session.board", { sessionId: uuid(1) })).ok.rows as Json[]).map((r) => `${r.kind} ${r.helperId ?? r.sessionId ?? r.waitId}`)
/** The isolated session of the turned call, as whoever runs it makes it known. */
async function isolated(w: World, s: { id: string; f: string }, n = 2) {
  await w.claudeRunning(5000 + n, uuid(n), s.f, { status: "busy" })
  await w.claudeConvo(uuid(n), s.f, { turn: { kind: "open", startedAt: w.time.now, by: "person" }, firstMessage: "Repair it" })
  await w.watcher.startedBy({ sessionId: uuid(n) }, { kind: "session", sessionId: s.id })
  await w.storage.turnedCalls.change("tk-1", (c) => void (c.sessionId = uuid(n)))
}

test("T-18.1: the one row for the moment of the start; then its session alone, in the activity and on the board, also when both are over", () =>
  inWorld(async (w, s) => {
    await ticket(w)
    await w.say(s.path, { helpers: [helper(w, "h1", { callId: "toolu_pear" } as Json)] })
    await w.advance(1_100)
    assert.deepEqual([active(w), await rows(w)], [["h1"], ["helper h1"]])
    assert.deepEqual(w.appState(s.id), { kind: "under_way", because: "main" })
    await w.storage.turnedCalls.bind("tk-1", s.id, "h1")
    assert.deepEqual(await rows(w), ["helper h1"], "used, and nothing there yet")
    await isolated(w, s)
    await w.advance(4 * SEC)
    assert.deepEqual([active(w), await rows(w)], [[], [`isolated ${uuid(2)}`]])
    await w.say(s.path, { helpers: [helper(w, "h1", { state: "succeeded", endedAt: w.time.now })] })
    await w.advance(1_100)
    assert.deepEqual([active(w), await rows(w)], [[], [`isolated ${uuid(2)}`]])
  }))

test("while its session waits in the line it is left out for that entry; taken out of the line without a session it is a row again", () =>
  inWorld(async (w, s) => {
    await ticket(w)
    await w.storage.turnedCalls.bind("tk-1", s.id, "h1")
    await w.storage.turnedCalls.change("tk-1", (c) => void (c.waitId = "wait-1"))
    await w.say(s.path, { helpers: [helper(w, "h1")] })
    await w.advance(1_100)
    assert.deepEqual(active(w), ["h1"], "its entry isn't there yet")
    w.line.add("wait-1", { kind: "session", sessionId: s.id }, w.time.now)
    await w.look()
    assert.deepEqual([active(w), await rows(w)], [[], ["waiting wait-1"]])
    w.line.entries = []
    await w.look()
    assert.deepEqual([active(w), await rows(w)], [["h1"], ["helper h1"]])
  }))

test("never by its name: another helper called the same, one of the agent's own kind for it, and another session's ticket stay in sight", () =>
  inWorld(async (w, s) => {
    await ticket(w)
    await w.storage.turnedCalls.bind("tk-1", s.id, "h1")
    await ticket(w, { ticket: "tk-2", toolUseId: "toolu_9", askedIn: uuid(7), sessionId: uuid(2) })
    await w.storage.turnedCalls.bind("tk-2", uuid(7), "h3")
    await isolated(w, s)
    await w.say(s.path, { helpers: [helper(w, "h1"), helper(w, "h2"), helper(w, "h3", { purpose: "nebrio-isolated" }), helper(w, "h4", { callId: "toolu_9" } as Json)] })
    await w.look()
    assert.deepEqual(active(w), ["h2", "h3", "h4"])
    assert.equal((await rows(w)).length, 4)
  }))

test("what it used counts with the session it brought, and nowhere else", () =>
  inWorld(async (w, s) => {
    await ticket(w)
    await w.storage.turnedCalls.bind("tk-1", s.id, "h1")
    await isolated(w, s)
    await w.say(s.path, { helpers: [helper(w, "h1", { state: "succeeded", endedAt: w.time.now }), helper(w, "h2", { state: "succeeded", endedAt: w.time.now })] })
    await w.look()
    await rows(w)
    assert.deepEqual(w.uses.asked.map((u) => [u.at.sessionId, (u.with ?? []).map((x) => [x.at.sessionId, x.helperId])]), [[uuid(2), [[s.id, "h1"]]]])
    assert.deepEqual(w.helperRows.asked.at(-1)!.map((h) => h.helperId), ["h2"])
  }))

test("its own turn over: the session is at work because of the isolated one, not because of the helper that waits for its report", () =>
  inWorld(async (w, s) => {
    await ticket(w)
    await w.storage.turnedCalls.bind("tk-1", s.id, "h1")
    await w.say(s.path, { helpers: [helper(w, "h1")], turn: { kind: "closed", how: "done", endedAt: w.time.now } })
    await w.processFile(5001, { sessionId: s.id, cwd: s.f, procStart: String(5001 * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
    await w.look()
    assert.deepEqual(w.appState(s.id), { kind: "under_way", because: "helpers" })
    await isolated(w, s)
    await w.look()
    assert.deepEqual(w.appState(s.id), { kind: "under_way", because: "isolated" })
  }))
