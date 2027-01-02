import assert from "node:assert/strict"
import { test } from "node:test"
import { systemClock } from "../../live/src/index.ts"
import type { Clock } from "../src/ports.ts"
import { SAYS } from "../src/says.ts"
import { CLEAR_FOLLOWED_FOR } from "../src/values.ts"
import { watched } from "./kit/outside.ts"
import { anew, begin, card, endIt, refusal, talked, terminalOf, there, world, type Bench } from "./kit/world.ts"

// The one a clear or a copy left behind (PROTOCOL §3.5): meant itself while it is on the list, once nothing follows the clear any more.
const LIMIT = { timeout: 60_000 }
const later = (): Clock & { on(ms: number): void } => {
  let by = 0
  return { ...systemClock, now: () => systemClock.now() + by, timeZone: () => "UTC", on: (ms: number) => void (by += ms) } as never
}
const cleared = async (w: Bench): Promise<{ old: string; s: Awaited<ReturnType<typeof begin>>; to: string }> => {
  const s = await talked(w, await begin(w), "Hello")
  const to = (await w.app.ask("session.clear", { sessionId: s.id })).ok.sessionId
  await talked(w, await there(w, to), "On")
  return { old: s.id, s, to }
}

test("two minutes after a clear the old conversation is itself meant and can be picked up beside the new one; off the list it has moved", LIMIT, async (t) => {
  const clock = later()
  const w = await world(t, { clock })
  const { old, s, to } = await cleared(w)
  await card(w, old)
  clock.on(CLEAR_FOLLOWED_FOR - 60_000)
  assert.deepEqual([refusal(await w.app.ask("session.pick_up", { sessionId: old })).cause], ["moved"], "what is meant for it still follows the clear")
  clock.on(60_000)
  assert.equal(refusal(await w.app.ask("session.set_model", { sessionId: old, effort: "low" })).says, SAYS.notRunning)
  assert.deepEqual((await w.app.ask("session.pick_up", { sessionId: old })).ok, { sessionId: old })
  assert.notEqual((await there(w, old)).pid, s.pid)
  assert.equal(terminalOf(w, to)!.pid, s.pid, "the new one stays where it is")
  await endIt(w, await there(w, old))
  await w.watcher.takeOff(old)
  const get = w.watcher.get.bind(w.watcher)
  w.watcher.get = (id) => (id === old ? undefined : get(id))
  const r = refusal(await w.app.ask("session.pick_up", { sessionId: old }))
  assert.deepEqual([r.cause, r.moved.to], ["moved", to])
})

test("one a copy was made of is itself meant while it is listed; off the list, the copy is named", LIMIT, async (t) => {
  const w = await world(t)
  const from = await watched(w)
  const copy = await w.piece.copy(from, "d-phone") as { sessionId: string }
  assert.equal(refusal(await w.app.ask("session.set_model", { sessionId: from, effort: "low" })).says, SAYS.watched)
  const get = w.watcher.get.bind(w.watcher)
  w.watcher.get = (id) => (id === from ? undefined : get(id))
  const r = refusal(await w.app.ask("session.set_model", { sessionId: from, effort: "low" }))
  assert.deepEqual([r.cause, r.moved.to], ["moved", copy.sessionId])
})

test("a schedule goes along when its conversation is cleared after it was set, however long ago that is", LIMIT, async (t) => {
  const clock = later()
  const w = await world(t, { clock })
  const s = await talked(w, await begin(w), "Hello")
  await card(w, s.id)
  const at = new Date(clock.now() + 60 * 60_000).toISOString().slice(11, 16)
  const set = await w.app.yes("schedule.put", { scheduleId: "sch-watering", what: { kind: "message", sessionId: s.id, text: "Water them", attachments: [] }, when: { kind: "daily", time: at } })
  assert.ok(set.ok, JSON.stringify(set.refused))
  clock.on(1000)
  const to = (await w.app.ask("session.clear", { sessionId: s.id })).ok.sessionId
  await talked(w, await there(w, to), "On")
  clock.on(61 * 60_000)
  w.piece.look()
  await w.piece.idle()
  assert.deepEqual([w.storage.kept.list(to).length, w.storage.kept.list(s.id).length], [1, 0])
})

test("the server started anew: a terminal cleared before holds the new conversation, one that picked the old one up holds that", LIMIT, async (t) => {
  const clock = later()
  const w = await world(t, { clock })
  const a = await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } })
  const id = a.ok.sessionId as string
  const s = await there(w, id)
  await talked(w, s, "Hello")
  const to = "99999999-9999-4999-8999-999999999999"
  await w.storage.isolatedSessions.create({ ...(w.runner.ops("prepare")[0]!.record as object), sessionId: to } as never)
  await w.watcher.move(id, { to, how: "cleared", old: "still_there", at: Date.now() })
  await endIt(w, s)
  clock.on(CLEAR_FOLLOWED_FOR)
  await card(w, id)
  const r = await w.app.yes("session.pick_up", { sessionId: id })
  assert.ok(r.ok, JSON.stringify(r.refused))
  const back = await anew(w, s, id)
  await w.stopServer()
  const next = await world(t, { over: w, clock })
  next.terminals.end(back.terminalId)
  await next.piece.idle()
  const over = async (): Promise<string | undefined> => next.runner.ops("over").at(-1)?.sessionId
  for (let i = 0; i < 100 && (await over()) !== id; i++) await new Promise((x) => setTimeout(x, 50))
  assert.equal(await over(), id)
})
