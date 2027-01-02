import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { TestClock } from "./kit/clock.ts"
import { until } from "./kit/helpers.ts"
import { refused, sample } from "./kit/samples.ts"
import { after, anew, begin, card, endIt, givenTo, refusal, talked, waitsFor, world, type Session, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const model = (w: Bench, s: Session, fields: object) => w.app.ask("session.set_model", { sessionId: s.id, ...fields })
const caution = (w: Bench, id: string, to: string) => w.app.ask("session.set_caution", { sessionId: id, caution: to })
const restarted = async (w: Bench, s: Session): Promise<[any, Session]> => {
  const a = await w.app.yes("session.restart", { sessionId: s.id })
  return [a, await anew(w, s)]
}

test("session.set_model: model and effort for this session only, by the pages Claude Code has for it; never by the words that save it for new ones", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const a = await model(w, s, { model: "haiku", effort: "high" })
  assert.deepEqual(a.ok, { turnUnderway: "follows" })
  const said = w.control.heard("only")
  assert.deepEqual(said.map((e) => [e.model ?? e.effort, e.only]), [["haiku", "session"], ["high", "session"]])
  assert.deepEqual(w.control.heard("command").map((e) => e.command), ["/model", "/effort"])
  assert.equal((await card(w, s.id, (c) => c.modelFrom === "by_hand")).modelFrom, "by_hand")
  assert.deepEqual((await model(w, s, { effort: null })).ok, { turnUnderway: "follows" })
  assert.equal(w.control.heard("effort").at(-1)!.effort, "medium", "null is what Claude Code goes by where nobody chose")
  assert.deepEqual((await model(w, s, { model: null })).ok, { turnUnderway: "follows" })
  assert.equal((await card(w, s.id, (c) => c.modelFrom === "standard")).modelFrom, "standard")
  assert.equal(sample("session.set_model.answer").ok.turnUnderway, "keeps_old")
})

test("a picker that offers no choice for this session only, one that saves it all the same, and a cursor that slips: never told as done", LIMIT, async (t) => {
  for (const [env, mayChange] of [["STANDIN_PICKER_NO_SESSION", false], ["STANDIN_S_SAVES", true], ["STANDIN_PICKER_SLIPS", false]] as const) {
    const w = await world(t, { env: { [env]: "1" }, defaultMayChange: mayChange, options: { timing: { commandMs: 900 } } })
    const s = await begin(w)
    const r = refusal(await model(w, s, { model: "haiku" }))
    assert.deepEqual([r.cause, r.says], ["busy", SAYS.notSeen], env)
    assert.ok(w.log.some((p) => p.kind === "not_known" && p.request === "session.set_model"), env)
    assert.deepEqual(w.control.heard("only").map((e) => e.only), mayChange ? ["default"] : [], env)
  }
})

test("Claude Code's own question about reading everything again goes to the person in its words, and gets their yes; without one it is answered no", LIMIT, async (t) => {
  const c = new TestClock(Date.now())
  const w = await world(t, {
    env: { STANDIN_SWITCH_ASKS: "1" },
    clock: c.clock, timer: c.timer,
  })
  const s = await talked(w, await begin(w), "Hello")
  const want = refused("session.set_model.answer~reread")
  const r = refusal(await model(w, s, { model: "haiku" }))
  assert.deepEqual([r.cause, r.says, r.confirmation.kind], [want.cause, want.says, "reread_conversation"])
  assert.match(r.confirmation.says, /^Switch model\?\n\n?[^]*re-read/)
  assert.equal(w.control.heard("switch").length, 0)
  const a = await w.app.ask("session.set_model", { sessionId: s.id, model: "haiku" }, { confirmed: [r.confirmation.id] })
  assert.deepEqual(a.ok, { turnUnderway: "follows" })
  assert.deepEqual(w.control.heard("switch").map((e) => e.switch), ["yes"])
  refusal(await model(w, s, { model: "sonnet" }))
  await c.on(30 * 24 * 3_600_000, async () => {})
  assert.equal(w.control.heard("switch").length, 1, "no time answers it")
  assert.deepEqual(w.control.heard("only").map((e) => e.model), ["haiku"])
})

test("AS-25: a model its provider charges for has a yes with its price", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { providerId: "prov-a", model: "free-one" }), "Hello")
  await card(w, s.id, (c) => c.provider.id === "prov-a")
  const want = refused("session.set_model.answer~paid")
  assert.equal(SAYS.paidModel("basalt/large", { in: 2.4, out: 11 }, "Basalt relay"), want.confirmation.says)
  const r = refusal(await model(w, s, { model: "haiku" }))
  assert.deepEqual([r.cause, r.says, r.confirmation.kind, r.confirmation.says], [want.cause, want.says, "paid_model", want.confirmation.says.replace("basalt/large", "haiku")])
  assert.equal(w.control.heard("command").length, 0)
  assert.ok((await w.app.yes("session.set_model", { sessionId: s.id, model: "haiku" })).ok)
})

test("session.set_model: every no", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const no = async (fields: object, cause: string, says: string): Promise<void> => {
    const r = refusal(await model(w, s, fields))
    assert.deepEqual([r.cause, r.says], [cause, says])
  }
  await no({}, "invalid", SAYS.sayWhich)
  await no({ model: "gpt-5.6-sol" }, "machine_cannot", SAYS.notOffered("desk-pc"))
  await no({ effort: "enormous" }, "machine_cannot", SAYS.noSuchEffort)
  // The picker's row for the family is another version: that one isn't set in its place.
  await no({ model: "claude-haiku-5-6" }, "machine_cannot", SAYS.notOffered("desk-pc"))
  assert.equal(w.control.heard("only").length, 0)
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "box", "the picker to be left")
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  await no({ model: "haiku" }, "busy", SAYS.answerFirst)
  assert.equal(refusal(await caution(w, s.id, "accept_edits")).says, SAYS.answerFirst)
  await endIt(w, s)
  await no({ model: "haiku" }, "not_controllable", SAYS.notRunning)
  assert.equal(refusal(await caution(w, s.id, "accept_edits")).says, SAYS.notRunning)
  assert.equal(w.control.heard("command").length, 1)
})

test("a model named with the version the picker has is set", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  assert.ok((await model(w, s, { model: "claude-haiku-5-5" })).ok)
  assert.deepEqual(w.control.heard("only").map((e) => e.model), ["haiku"])
})

test("Codex takes both through its server, and says from when", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  assert.deepEqual((await w.app.ask("session.set_model", { sessionId: id, model: "gpt-5.6-luna", effort: null })).ok, { turnUnderway: "keeps_old" })
  assert.deepEqual((await caution(w, id, "refuse_unasked")).ok, { turnUnderway: "follows" })
  assert.deepEqual(w.codex.calls, [`model ${id} gpt-5.6-luna null`, `caution ${id} refuse_unasked`])
  w.codex.outcome = { outcome: "not_done", why: "no" }
  assert.deepEqual(refusal(await w.app.ask("session.set_model", { sessionId: id, model: "x" })).says, SAYS.codexNotTaken)
  w.codex.outcome = { outcome: "not_known", why: "no" }
  assert.deepEqual(refusal(await w.app.ask("session.set_model", { sessionId: id, model: "x" })).says, SAYS.notSeen)
  assert.deepEqual(refusal(await caution(w, id, "ask")).says, SAYS.notSeen)
})

test("session.set_caution: by Shift+Tab where its round has it, else started again in place at rest, with a yes for the one that doesn't ask", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  assert.deepEqual((await caution(w, s.id, "accept_edits")).ok, sample("session.set_caution.answer").ok)
  assert.equal(w.control.heard("mode").filter((e) => e.pid === s.pid && !e.ready).at(-1)!.mode, "acceptEdits")
  assert.equal((await card(w, s.id, (c) => c.caution === "accept_edits")).caution, "accept_edits")
  assert.equal(w.control.heard("hello").length, 1)
  w.control.tell(s.pid, { do: "work", on: true })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).working, "it to work")
  assert.equal(refusal(await caution(w, s.id, "refuse_unasked")).says, SAYS.stopFirst)
  w.control.tell(s.pid, { do: "work", on: false })
  await until(() => !(w.terminals.get(s.terminalId)!.screen as any).working, "it to rest")
  assert.deepEqual((await caution(w, s.id, "refuse_unasked")).ok, { turnUnderway: "follows" })
  const now = await anew(w, s)
  assert.deepEqual([after(await givenTo(w, now), "--permission-mode"), after(await givenTo(w, now), "--resume")], ["dontAsk", s.id])
  const a = await w.app.yes("session.set_caution", { sessionId: s.id, caution: "skip_asking" })
  assert.deepEqual(a.asked.map((q) => q.kind), ["skip_asking_mode"], "VS-8")
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.equal(after(await givenTo(w, await anew(w, now)), "--permission-mode"), "bypassPermissions")
  const r = refusal(await caution(w, s.id, "read_only"))
  assert.deepEqual([r.cause, r.field], ["invalid", "caution"])
})

test("session.set_caution: never through a mode that asks less than both, while a turn runs or something it began could start one", LIMIT, async (t) => {
  const w = await world(t)
  // Started so that bypass is in its round, then taken to plan: from bypass every way is free, in a turn too.
  const s = await talked(w, await begin(w, { caution: "skip_asking" }), "Hello")
  const modes = (pid: number): string[] => w.control.heard("mode").filter((e) => e.pid === pid && !e.ready).map((e) => e.mode as string)
  const working = (): boolean => (w.terminals.get(s.terminalId)!.screen as any).working === true
  w.control.tell(s.pid, { do: "work", on: true })
  await until(working, "it to work")
  assert.ok((await caution(w, s.id, "plan_first")).ok)
  const before = modes(s.pid)
  assert.equal(before.at(-1), "plan")
  await card(w, s.id, (c) => c.caution === "plan_first")
  assert.equal(refusal(await caution(w, s.id, "own_judgement")).says, SAYS.stopFirst, "bypass lies between")
  assert.equal(refusal(await caution(w, s.id, "ask")).says, SAYS.stopFirst, "bypass and auto lie between")
  w.control.tell(s.pid, { do: "work", on: false })
  await until(() => !working(), "it to rest")
  assert.deepEqual(modes(s.pid), before, "no key went in")
  // At rest, but a command it left behind will wake it: asked, and started again in the mode that is wanted.
  const undo = waitsFor(w, s.id, "set_going", [{ kind: "command", count: 1 }])
  const a = await w.app.yes("session.set_caution", { sessionId: s.id, caution: "own_judgement" })
  undo()
  assert.deepEqual([a.asked.map((q) => q.kind), a.ok], [["interrupt_work"], { turnUnderway: "follows" }])
  assert.deepEqual(modes(s.pid), before, "no key went in")
  const now = await anew(w, s)
  assert.equal(after(await givenTo(w, now), "--permission-mode"), "auto")
  // At rest with nothing that could begin the keys go round.
  await card(w, s.id, (c) => c.awaited?.counted.length === 0 && c.caution === "own_judgement")
  assert.deepEqual((await caution(w, s.id, "plan_first")).ok, { turnUnderway: "follows" })
  await card(w, s.id, (c) => c.caution === "plan_first")
  assert.deepEqual((await caution(w, s.id, "ask")).ok, { turnUnderway: "follows" })
  assert.deepEqual(modes(now.pid), ["default", "acceptEdits", "plan", "auto", "default"])
})

test("an isolated session's way of working isn't changed: it is held by its container", LIMIT, async (t) => {
  const w = await world(t)
  const a = await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } })
  const r = refusal(await caution(w, a.ok.sessionId, "ask"))
  assert.deepEqual([r.cause, r.says], ["forbidden", SAYS.isolatedNeverAsks])
})

test("T-4.1: one on the standard model goes over to the one that is standard now at a restart, says so, and stays one on the standard; only with the switch on", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  w.models.now.claude_code = "claude-opus-5-6"
  const [off, two] = await restarted(w, s)
  assert.deepEqual(off.ok, { done: true, already: false })
  assert.equal(after(await givenTo(w, two), "--model"), "claude-opus-5-5", "it keeps what it had")
  w.models.switchOn = true
  const [on, three] = await restarted(w, two)
  assert.deepEqual(on.ok, sample("session.restart.answer~moved-to-newest").ok)
  assert.equal(after(await givenTo(w, three), "--model"), "claude-opus-5-6")
  assert.equal((await card(w, s.id)).modelFrom, "standard")
  // Nothing was answered since, so the card still has the name of the model before: that isn't one to go over from.
  assert.equal((await card(w, s.id)).model?.label, "Opus 5.5")
  const [unasked, four] = await restarted(w, three)
  assert.equal(unasked.ok.modelNow, undefined, "it is there already, before its first answer")
  assert.equal(after(await givenTo(w, four), "--model"), "claude-opus-5-6")
  await talked(w, four, "Again")
  await card(w, s.id, (c) => c.model?.label === "Opus 5.6")
  const [same] = await restarted(w, four)
  assert.equal(same.ok.modelNow, undefined, "it is there already")
})

test("T-4.1: the model of a card and the standard one are the same by their label, whatever word either list has for its id (PROTOCOL §11.17)", LIMIT, async (t) => {
  const w = await world(t)
  w.models.switchOn = true
  let s = await talked(w, await begin(w), "Hello")
  let a
  w.models.standard = async () => ({ id: "opus", label: "Opus 5.5" })
  ;[a, s] = await restarted(w, s)
  assert.equal(a.ok.modelNow, undefined)
  await talked(w, s, "Again")
  w.models.standard = async () => ({ id: "opus", label: "Opus 5.6" })
  ;[a, s] = await restarted(w, s)
  assert.deepEqual(a.ok.modelNow, { id: "opus", label: "Opus 5.6" })
  assert.equal(after(await givenTo(w, s), "--model"), "opus")
})

test("T-4.1: one chosen by hand never goes over: chosen at the start, in the app since, or typed at the computer", LIMIT, async (t) => {
  const w = await world(t, { defaultMayChange: true })
  w.models.switchOn = true
  w.models.now.claude_code = "claude-opus-5-6"
  const s = await talked(w, await begin(w, { model: "haiku" }), "Hello")
  const [a, two] = await restarted(w, s)
  assert.equal(a.ok.modelNow, undefined)
  assert.equal(after(await givenTo(w, two), "--model"), "haiku")
  const o = await talked(w, await begin(w), "Hello")
  assert.ok((await model(w, o, { model: "sonnet" })).ok)
  assert.equal((await restarted(w, o))[0].ok.modelNow, undefined)
  const p = await talked(w, await begin(w, { effort: "low" }), "Hello")
  w.terminals.tracker(p.terminalId)!.client.input("/model haiku\r")
  await w.control.waitFor("model", (e) => e.pid === p.pid && e.only === "default")
  await card(w, p.id, (c) => c.modelFrom === "by_hand")
  assert.equal((await restarted(w, p))[0].ok.modelNow, undefined)
})

test("T-4.2: nothing goes over where today's model isn't known or doesn't come in time, or for a session with a provider; the restart is made all the same", LIMIT, async (t) => {
  const w = await world(t, { options: { timing: { standardMs: 200 } } })
  w.models.switchOn = true
  let s = await talked(w, await begin(w), "Hello")
  w.models.now.claude_code = null
  let a
  ;[a, s] = await restarted(w, s)
  assert.deepEqual(a.ok, { done: true, already: false })
  w.models.now.claude_code = "claude-opus-5-6"
  w.models.before = new Promise(() => {})
  ;[a, s] = await restarted(w, s)
  assert.deepEqual(a.ok, { done: true, already: false })
  w.models.before = Promise.resolve()
  const p = await talked(w, await begin(w, { providerId: "prov-a", model: "free-one" }), "Hello")
  assert.equal((await restarted(w, p))[0].ok.modelNow, undefined, "AS-25")
})
