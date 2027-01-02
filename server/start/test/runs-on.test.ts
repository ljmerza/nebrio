/** What a session of Claude Code runs on, chosen for each and by hand (PROTOCOL §11.21): the ways that need this part's stand-in, and what each way refuses or asks. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { at, bench, daily, start } from "./kit/bench.ts"
import { until } from "./kit/helpers.ts"
import { codexSaid, job, watched } from "./kit/outside.ts"
import { refused } from "./kit/samples.ts"
import { after, anew, begin, card, endIt, refusal, talked, terminalOf, there, world, type Bench, type Session } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const PEARS = { base: "http://127.0.0.1:9/p", token: "made-up-key" }
const PLUMS = { base: "http://127.0.0.1:9/q", token: "made-up-plums" }
const TO_ANTHROPIC = { key: "made-up-anthropic" }
/** The usual one and "Work" are subscriptions; beside them an address, another one, and a key for Anthropic. */
async function three(t: Parameters<typeof world>[0], o: Parameters<typeof world>[1] = {}): Promise<Bench> {
  const w = await world(t, o)
  const [relay] = w.providers.list
  w.providers.list.push({ ...relay!, id: "prov-b", name: "Plum relay" }, { ...relay!, id: "prov-key", name: "Orchard key", kind: "anthropic_key" })
  w.providers.envs["prov-b"] = { ANTHROPIC_BASE_URL: PLUMS.base, ANTHROPIC_AUTH_TOKEN: PLUMS.token }
  w.providers.envs["prov-key"] = { ANTHROPIC_API_KEY: TO_ANTHROPIC.key }
  return w
}
const helloOf = (w: Bench, s: { pid: number }): Promise<any> => w.control.waitFor("hello", (e) => e.pid === s.pid)
const wentOf = async (w: Bench, s: { pid: number }): Promise<object> => (await helloOf(w, s)).went
const moveTo = (w: Bench, sessionId: string, runsOn: string) => w.app.ask("session.move_to", { sessionId, runsOn })
const moved = async (w: Bench, sessionId: string, runsOn: string, type = "session.move_to"): Promise<any> => {
  const a = await w.app.yes(type, { sessionId, runsOn })
  assert.ok(a.ok, JSON.stringify(a.refused))
  return a
}
const isLike = (r: any, name: string): void => {
  const want = refused(name)
  assert.deepEqual([r.cause, r.says, r.retry, r.field], [want.cause, want.says, want.retry, want.field])
}

test("TS-165, TS-166: a background job starts again with what it ran on", LIMIT, async (t) => {
  const w = await three(t)
  const own = await job(w)
  const plums = await job(w, "Weigh the plums")
  w.watcher.part(plums.id, "provider", { id: "prov-b", name: "Plum relay" })
  const again = async (id: string): Promise<any> => {
    const n = w.control.heard("job").length
    const a = await w.app.yes("session.restart", { sessionId: id })
    assert.ok(a.ok, JSON.stringify(a.refused))
    return (await until(() => w.control.heard("job").slice(n).find((e) => e.job === "bg"), "it to begin again")).went
  }
  assert.deepEqual(await again(plums.id), PLUMS)
  assert.deepEqual(await again(own.id), {}, "a subscription's has no key and no address")
  // Its provider was removed: it isn't stopped for a start that can't be.
  const n = w.control.heard("job").length
  w.providers.list = w.providers.list.filter((p) => p.id !== "prov-b")
  assert.equal(refusal(await w.app.yes("session.restart", { sessionId: plums.id })).says, SAYS.providerGone)
  assert.equal(w.control.heard("job").length, n)
})

test("TS-165, TS-166: from Codex to an entry of the list", LIMIT, async (t) => {
  const w = await three(t)
  for (const [runsOn, went, asks] of [["prov-b", PLUMS, ["hand_over", "paid_provider"]], ["acc-other", {}, ["hand_over"]]] as const) {
    const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: runsOn === "prov-b" ? "ask" : "accept_edits" })).ok.sessionId
    await codexSaid(w, id, "Weigh the parcels")
    const a = await w.app.yes("session.move_agent", { sessionId: id, tell: { what: "all" }, runsOn })
    assert.ok(a.ok, JSON.stringify(a.refused))
    assert.deepEqual(a.asked.map((q: any) => q.kind), asks)
    const s = await there(w, a.ok.sessionId)
    assert.deepEqual(await wentOf(w, s), went)
    assert.equal((await helloOf(w, s)).given, runsOn === "acc-other" ? w.other : null)
  }
})

test("TS-165, TS-166: a restart with another account", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w), "Count the jars")
  const a = await w.app.yes("session.restart", { sessionId: s.id, accountId: "acc-other" })
  const now = await there(w, a.ok.sessionId)
  assert.deepEqual([(await helloOf(w, now)).given, await wentOf(w, now)], [w.other, {}])
  // The same as an entry of the list, and back.
  await talked(w, now, "And the lids")
  const back = await moved(w, now.id, "acc-usual", "session.restart")
  assert.deepEqual(back.asked.map((q: any) => q.kind), ["other_entry"])
  const home = await there(w, back.ok.sessionId)
  assert.deepEqual([(await helloOf(w, home)).given, await wentOf(w, home)], [null, {}])
})

test("a move in the same folder stays the session it is, with the other's key alone; the yes says who sees it and who is paid", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w, { runsOn: "prov-a" }), "Count the jars")
  assert.deepEqual(await wentOf(w, s), PEARS)
  const r = refusal(await moveTo(w, s.id, "prov-b"))
  assert.deepEqual([r.cause, r.confirmation.kind, r.confirmation.says, r.confirmation.warning], [
    "needs_confirmation", "other_entry",
    'The session moves from "Basalt relay" to "Plum relay". Claude Code starts again and reads the whole conversation again there. It stays the same session.',
    "Plum relay sees what is written. You pay Plum relay.",
  ])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid, "nothing has ended before the yes")
  assert.deepEqual((await moved(w, s.id, "prov-b")).ok, { sessionId: s.id })
  const now = await anew(w, s)
  assert.deepEqual(await wentOf(w, now), PLUMS)
  const gone = refusal(await moveTo(w, s.id, "gone-one"))
  assert.deepEqual([gone.cause, gone.says, gone.field], ["gone", SAYS.entryGone(undefined), "runsOn"])
})

test("a move to a folder of its own goes on as a new session, there first, then the old one ends; with the models of the one it moves to", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w, { model: "haiku" }), "Count the jars")
  const r = refusal(await moveTo(w, s.id, "prov-key"))
  assert.equal(r.confirmation.says, refused("session.move_to.answer~needs-confirmation").confirmation.says)
  const a = await moved(w, s.id, "prov-key")
  assert.notEqual(a.ok.sessionId, s.id)
  const now = await there(w, a.ok.sessionId)
  const hello = await helloOf(w, now)
  assert.deepEqual(hello.went, TO_ANTHROPIC)
  assert.match(hello.given, /key-prov-key$/, "a folder nobody is signed in to")
  assert.equal(after(hello.argv, "--model"), undefined, "which models are there is its own")
  assert.equal(terminalOf(w, s.id), undefined)
  assert.deepEqual([w.watcher.movedTo(s.id)!.how, w.watcher.movedTo(s.id)!.to], ["moved_provider", now.id])
  assert.equal((await w.app.yes("session.move_to", { sessionId: s.id, runsOn: "prov-key" })).ok.sessionId, now.id, "pressed again it is the same one")
  // Between two subscriptions it keeps its model.
  const o = await talked(w, await begin(w, { model: "haiku", caution: "accept_edits" }), "Sort them")
  const b = await there(w, (await moved(w, o.id, "acc-other")).ok.sessionId)
  assert.equal(after((await helloOf(w, b)).argv, "--model"), "haiku")
  assert.equal(w.watcher.movedTo(o.id)!.how, "moved_account")
})

test("TS-94: at a subscription's limit no other subscription is taken, whichever way; what the person pays for otherwise is theirs to choose, and nothing chooses it for them", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w), "Count the jars")
  w.accounts.limited.add("acc-usual")
  isLike(refusal(await moveTo(w, s.id, "acc-other")), "session.move_to.answer~at-a-limit")
  assert.equal(refusal(await w.app.ask("session.restart", { sessionId: s.id, runsOn: "acc-other" })).says, SAYS.otherAtLimit)
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
  assert.equal(w.control.heard("hello").length, 1, "nothing began by itself")
  const a = await moved(w, s.id, "prov-a")
  assert.deepEqual(await wentOf(w, await anew(w, s, a.ok.sessionId)), PEARS)
  // From something paid otherwise to a subscription there is no limit to go round.
  await moved(w, a.ok.sessionId, "acc-usual")
})

test("a session that works: moving says what stops, and nothing stops before the yes", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w), "Count the jars")
  w.control.tell(s.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
  const r = refusal(await moveTo(w, s.id, "prov-a"))
  assert.equal(r.confirmation.kind, "interrupt_work")
  assert.match(r.confirmation.says, /^Moving /)
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
  const a = await w.app.yes("session.move_to", { sessionId: s.id, runsOn: "prov-a" })
  assert.deepEqual(a.asked.map((q) => q.kind), ["interrupt_work", "other_entry"])
})

test("what can't be moved says why: the same one, one that is only watched, Codex, one nobody is signed in to, and the isolated sign-in outside", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w), "Count the jars")
  const same = refusal(await moveTo(w, s.id, "acc-usual"))
  assert.deepEqual([same.cause, same.says, same.field], ["invalid", SAYS.runsOnThis("Home"), "runsOn"])
  assert.equal(refusal(await moveTo(w, await watched(w), "prov-a")).cause, "not_controllable")
  const c = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  await codexSaid(w, c, "Weigh the parcels")
  const codex = refusal(await moveTo(w, c, "prov-a"))
  assert.deepEqual([codex.cause, codex.says], ["machine_cannot", SAYS.onlyClaudeRunsOn])
  w.accounts.signedOut.add("acc-other")
  const out = refusal(await w.app.yes("session.move_to", { sessionId: s.id, runsOn: "acc-other" }))
  assert.deepEqual([out.cause, out.says], ["invalid", SAYS.entrySignedOut("Work")])
  assert.equal(refusal(await moveTo(w, s.id, "isolated")).says, SAYS.onlyIsolated)
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("where what counts in that folder leads elsewhere, it is said at the choice and not after the yes", LIMIT, async (t) => {
  const w = await three(t)
  const s = await talked(w, await begin(w), "Count the jars")
  w.accounts.refuses = "Not started: ~/code/orchard/.claude/settings.json brings ANTHROPIC_AUTH_TOKEN."
  const r = refusal(await moveTo(w, s.id, "prov-a"))
  assert.deepEqual([r.cause, r.says, r.field], ["forbidden", w.accounts.refuses, "runsOn"])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("side by side: each session has what was picked for it, whatever new ones start on, and keeps it when it is picked up; without a word it is the one for new sessions", LIMIT, async (t) => {
  const w = await three(t)
  const [a, b, c] = [await begin(w, { runsOn: "acc-usual" }), await begin(w, { runsOn: "acc-other" }), await begin(w, { runsOn: "prov-key" })] as [Session, Session, Session]
  assert.deepEqual(await Promise.all([a, b, c].map((s) => wentOf(w, s))), [{}, {}, TO_ANTHROPIC])
  assert.equal((await helloOf(w, b)).given, w.other)
  w.accounts.newOn = "prov-b"
  const d = await begin(w)
  assert.deepEqual(await wentOf(w, d), PLUMS)
  await endIt(w, await talked(w, b, "Hello"))
  assert.ok((await w.app.ask("session.pick_up", { sessionId: b.id })).ok)
  const again = await anew(w, b)
  assert.deepEqual([(await helloOf(w, again)).given, await wentOf(w, again)], [w.other, {}])
  await endIt(w, again)
  const other = await moved(w, b.id, "prov-a", "session.pick_up")
  assert.deepEqual(await wentOf(w, await anew(w, again, other.ok.sessionId)), PEARS)
})

test("a schedule on what costs: the yes is given when it is set and holds for that; without it nothing starts, and it says so", LIMIT, async (t) => {
  const b = await bench(t)
  const judge = b.does.judge.bind(b.does)
  let pays = true
  b.does.judge = async (what, by) => {
    const j = await judge(what, by)
    return "questions" in j && pays ? { ...j, questions: [...j.questions, { kind: "paid_provider", says: "Plum relay charges for this session." }] as never } : j
  }
  const on = (id: string) => ({ ...start(), runsOn: id })
  const asked = await b.put("sch-a", on("prov-b"), daily(), { yes: false })
  assert.equal(asked.refused.confirmation.kind, "paid_provider")
  assert.ok((await b.put("sch-a", on("prov-b"), daily())).ok)
  await b.to("2026-12-18T09:00Z")
  assert.deepEqual([b.last("sch-a")!.result, b.does.started.length, b.does.started[0]!.at], ["started", 1, at("2026-12-18T08:30Z")])
  // It cost nothing when it was set, and does by now.
  pays = false
  const put = await b.put("sch-b", on("prov-a"), daily("10:00"))
  assert.ok(put.ok, JSON.stringify(put));
  pays = true
  await b.to("2026-12-18T10:30Z")
  assert.equal(b.last("sch-b")!.result, "failed")
  assert.match(b.last("sch-b")!.says!, /charges for a session, and you haven't agreed to that for this schedule/)
  assert.equal(b.does.started.length, 1)
})
