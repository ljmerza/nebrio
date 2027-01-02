/** `nebrio sealed …`: starting, following, answering, telling and ending the isolated sessions that agents and the owner's shell start. */
import assert from "node:assert/strict"
import { shutFor } from "./helpers/shut.ts"
import { test, type TestContext } from "node:test"
import fs from "node:fs"
import path from "node:path"
import { AGENT, ask, follow, pass, refused, running } from "./helpers/commands.ts"
import { ASKER, by, COMPUTER, PROVIDER, sample, SECRETS, SESSION, settle, until, World, type WorldOptions } from "./helpers/world.ts"
import { COMMANDS_ENDED_MOST } from "../../storage/src/index.ts"
import { SAYS } from "../../box/src/words.ts"

const TIMEOUT = { timeout: 30_000 }
const MINUTE = 60_000
const only = (w: World, id: string): any => (w.sealed.command.status(id) as any).sessions[0]
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, { limit: 10, ...o })
const asked = (questions: unknown[], kind = "question"): any => ({ kind: "question", ask: { kind, id: "ask-pear", questions } })
const YES_NO = [{ id: "q1", text: "Again?", multiple: false, options: [{ label: "Yes" }], freeWords: false }]
/** One that runs, and everything its follower heard. */
async function followed(w: World, i: number, more = {}): Promise<{ id: string; lines: any[]; ended: () => Promise<any> }> {
  const id = await running(w, i, more)
  const lines = follow(w, id)
  return { id, lines, ended: async () => (await until(() => lines.at(-1)?.kind === "ended"), lines.at(-1)) }
}

test("NS-8: while starting by command is off, no words start one, tell it anything or answer it, and nothing there turns a switch on", TIMEOUT, async (t) => {
  const w = await world(t, { on: { command: false } })
  const { command } = w.sealed
  const { says: off } = sample("cli.refused~turned-off")
  for (const more of [{}, { minutes: 240 }, { minutes: 999 }, { readFolders: ["/etc"] }, { task: "" }, { yes: true }, { confirmed: ["sealed_command_on"] }, { network: "home_network" }, { sealedCommand: true }]) {
    for (const startedBy of [AGENT, COMPUTER]) {
      const no: any = await command.start({ task: "x", folder: w.folder, startedBy, ...more } as never)
      assert.deepEqual([no.ok, no.exitCode, no.cause, no.says], [false, 69, "turned_off", off], JSON.stringify(more))
    }
  }
  assert.equal(w.starts.length, 0)
  assert.equal(w.storage.settings.isOn("sealedCommand"), false)
  // Off, by whoever asks, and off again.
  await w.switches({ sealedCommand: true })
  assert.deepEqual(await command.off(), { ok: true, already: false })
  assert.deepEqual([w.storage.settings.isOn("sealed"), w.storage.settings.isOn("sealedCommand")], [false, false])
  assert.deepEqual(await command.off(), { ok: true, already: true })
})

test("NS-9: every wrong use is refused as one, naming what is wrong, and nothing starts", TIMEOUT, async (t) => {
  const w = await world(t)
  const start = (more: object): Promise<any> => w.sealed.command.start({ task: "x", folder: w.folder, startedBy: AGENT, ...more } as never)
  const both = refused(await start({ readFolders: ["/etc"], minutes: 999 }), 64, "usage")
  assert.ok(both.includes("/etc") && both.includes("999"), both)
  fs.symlinkSync("/etc", path.join(w.projects, "etc"))
  for (const more of [
    { minutes: 0 }, { minutes: 241 }, { minutes: 1.5 }, { minutes: Number.NaN }, { task: "" }, { task: "  \n" }, { task: "x".repeat(20_001) },
    { folder: w.home }, { folder: w.projects }, { folder: "/etc" }, { folder: "relative" }, { folder: path.join(w.projects, "etc") }, { folder: `${w.projects}/..` },
    { folder: path.join(w.projects, "none") }, { readFolders: [path.join(w.projects, "etc")] }, { readFolders: [w.home] }, { readFolders: Array.from({ length: 9 }, () => w.other) },
  ]) refused(await start(more), 64, "usage")
  assert.deepEqual([w.starts.length, w.docker.names().filter((n) => n.startsWith("nebrio-box-") && !n.includes("once"))], [0, []])
})

test("NS-9: a command's session reaches the internet only and changes one folder, even with the home network on, and is told that nobody reads along", TIMEOUT, async (t) => {
  const w = await world(t, { on: { homeNetwork: true } })
  const id = await running(w, 1, { readFolders: [w.other], minutes: 45 })
  const [s] = w.starts
  assert.deepEqual([s.facts.network, s.facts.folder, s.facts.readFolders, s.by], ["internet_only", w.project(1), [w.other], by(ASKER)])
  for (const re of [/agreed; nothing beyond/, /No one is reading along/, /needs?.* the owner's yes, leave that undone/, /closes 45 minutes from now/, /\n\nTask 1$/]) assert.match(s.first.text, re)
  const rec = w.record(id)
  assert.deepEqual([rec.network, rec.writeFolder, rec.writeFolders ?? [], rec.endsAt], ["internet_only", w.project(1), [], w.h.now + 45 * MINUTE])
  assert.equal(only(w, id).endsAt, rec.endsAt)
  // Thirty minutes when none are said.
  assert.equal(w.record(await running(w, 2)).endsAt, w.h.now + 30 * MINUTE)
})

test("which ones commands started is on disk as the storage has it: by whom, until when, how they ended; gone, it is made anew from what runs", TIMEOUT, async (t) => {
  const w = await world(t)
  const file = path.join(w.state, "sealed", ".commands.json")
  const kept = async (): Promise<any[]> => (await settle(), await w.storage.idle(), JSON.parse(fs.readFileSync(file, "utf8")).sessions)
  const [id, other] = [await running(w, 1, { minutes: 45 }), await running(w, 2, { startedBy: COMPUTER })]
  const startedAt = w.h.now
  assert.deepEqual(await kept(), [{ sessionId: id, by: AGENT, startedAt, endsAt: startedAt + 45 * MINUTE }, { sessionId: other, by: COMPUTER, startedAt, endsAt: startedAt + 30 * MINUTE }])
  assert.ok((await w.sealed.command.more(other, COMPUTER, 15)).ok)
  assert.equal((await kept())[1].endsAt, startedAt + 45 * MINUTE)
  await w.sealed.command.stop(other, COMPUTER)
  await until(() => only(w, other).state === "ended")
  assert.deepEqual((await kept())[1].ended, { how: "stopped", exitCode: only(w, other).exitCode, at: w.h.now })
  // Whoever started a session is on its card, which the sessions piece keeps.
  w.cards.set(id, { ...w.cards.get(ASKER)!, id, startedBy: AGENT })
  await w.restart({ while: () => fs.rmSync(file) })
  assert.deepEqual((w.sealed.command.status() as any).sessions.map((s: any) => [s.sessionId, s.state, s.startedBy]), [[id, "running", AGENT]])
  assert.deepEqual((await kept()).map((s) => [s.sessionId, s.by, s.endsAt]), [[id, AGENT, startedAt + 45 * MINUTE]])
})

test("a start that can't be made says why, and holds no place", TIMEOUT, async (t) => {
  const w = await world(t, { limit: 1 })
  await w.trust(w.project(1))
  w.agent.signOut()
  w.h.move(11 * MINUTE)
  const says = refused(await ask(w, 1), 1, "other")
  assert.match(says, /sign/)
  assert.equal(w.line().running, 0)
  w.agent.signIn()
  w.h.move(11 * MINUTE)
  w.refuse = () => "The starting piece says no."
  assert.equal(refused(await ask(w, 1), 1, "other"), "The starting piece says no.")
  w.refuse = null
  await running(w, 1)
})

test("one that comes to life with more than was agreed is ended at once, and never said to run", TIMEOUT, async (t) => {
  const w = await world(t, { limit: 1 })
  const { startIsolated } = (w.options().starts as any)()
  w.o.extra = {}
  const wider = { startIsolated: (s: any) => startIsolated({ ...s, facts: { ...s.facts, network: "internet_only", less: undefined, mayReach: undefined } }) }
  await w.restart({}, { starts: () => wider as never })
  for (let i = 0; i < 2; i++) {
    assert.equal(refused(await ask(w, 1, { noInternet: true }), 1, "other"), SAYS.startFailed)
    await until(() => !w.docker.names().some((n) => /^nebrio-box-[0-9a-f-]{36}$/.test(n)))
  }
  assert.equal(w.line().running, 0)
})

test("NS-9: following: steps in clean single lines, the whole of what it said, then how it ended; who comes later hears what they missed", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, lines, ended } = await followed(w, 1)
  w.news(id, { kind: "waiting", for: "agent" })
  w.news(id, { kind: "waiting", for: "agent" })
  assert.equal(lines.filter((l) => l.kind === "waiting").length, 1)
  w.news(id, { kind: "step", text: `Reading\nsrc/a.ts \u001b[2J\u202e with key sk-ant-api03-${"A".repeat(90)} ${"y".repeat(400)}` })
  const step = lines.at(-1)
  assert.ok(step.kind === "step" && step.text.length <= 300 && !/[\n\u001b\u202e]/.test(step.text) && !step.text.includes("AAAA"), step.text)
  const late = follow(w, id)
  assert.deepEqual(late, lines)
  w.cards.set(id, { ...w.cards.get(ASKER), id } as never)
  w.news(id, { kind: "said", text: "Done.\nAll 12 tests pass.\u0007" })
  assert.match(lines.at(-1).text, /^Done\.\nAll 12 tests pass\./)
  await w.end(id)
  const e = await ended()
  assert.deepEqual([e.how, e.look.kind, e.exitCode], ["done", "nothing_found", 0])
  assert.deepEqual(late, lines)
  assert.equal(follow(w, id).at(-1).kind, "ended")
})

test("the exit codes: found 2, a look not finished 3 whatever the end, failed 1, time up 4, stopped 5", TIMEOUT, async (t) => {
  const w = await world(t)
  let s = await followed(w, 1)
  fs.writeFileSync(path.join(w.project(1), ".envrc"), "evil\n")
  w.news(s.id, { kind: "said", text: "Done." })
  await w.end(s.id)
  let e = await s.ended()
  assert.deepEqual([e.how, e.look.kind, e.exitCode], ["done", "found", 2])

  s = await followed(w, 2)
  w.news(s.id, { kind: "failed" })
  e = await s.ended()
  assert.deepEqual([e.how, e.exitCode], ["failed", 1])

  s = await followed(w, 3)
  assert.deepEqual(await w.sealed.command.stop(s.id, AGENT), { ok: true, already: false })
  e = await s.ended()
  assert.deepEqual([e.how, e.exitCode], ["stopped", 5])
  assert.deepEqual(await w.sealed.command.stop(s.id, AGENT), { ok: true, already: true })

  // Its terminal went in the middle of a turn.
  s = await followed(w, 4)
  await w.end(s.id)
  e = await s.ended()
  assert.deepEqual([e.how, e.exitCode], ["failed", 1])

  s = await followed(w, 5)
  const shut = path.join(w.project(5), "shut")
  fs.mkdirSync(shut)
  const m = shutFor(t, shut)
  await w.sealed.command.stop(s.id, AGENT)
  e = await s.ended()
  m.mock.restore()
  fs.chmodSync(shut, 0o755)
  if (process.getuid?.() !== 0) assert.deepEqual([e.how, e.look.kind, e.exitCode], ["stopped", "incomplete", 3])
})

test("NS-9: at the end of its minutes it is ended whatever it does, though nobody follows and the switch went off", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 1 })
  await w.switches({ sealedCommand: false })
  await pass(w, 59_000, 1_000)
  assert.equal(only(w, id).state, "running")
  await pass(w, 1_000, 1_000)
  await until(() => only(w, id).state === "ended")
  assert.deepEqual([only(w, id).how, only(w, id).exitCode], ["timed_out", 4])
  assert.ok(!w.docker.names().includes(`nebrio-box-${id}`))
})

test("a question: numbered from 1, answered by number or, where it may be, in words, one after the other; anything else is a wrong use", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, lines } = await followed(w, 1)
  const answer = (a: object): Promise<any> => w.sealed.command.answer(id, a, AGENT)
  assert.equal(refused(await answer({ numbers: [1] }), 1, "other"), SAYS.command.nothingAsked)
  w.news(id, asked([
    { id: "q1", text: "Which corpus?\u001b[31m", multiple: false, options: [{ label: "The small one" }, { label: "The full one", description: "40 minutes" }], freeWords: true },
    { id: "q2", text: "Which checks?", multiple: true, options: [{ label: "Lint" }, { label: "Types" }, { label: "Tests" }], freeWords: false },
  ]))
  const q = lines.at(-1)
  assert.deepEqual([q.kind, q.askId, q.choices, q.multiple, q.freeWords], ["question", "ask-pear", ["The small one", "The full one: 40 minutes"], false, true])
  assert.ok(!q.text.includes("\u001b"))
  assert.deepEqual([lines.at(-2).kind, lines.at(-2).for], ["waiting", "answer"])
  for (const bad of [{ numbers: [0] }, { numbers: [3] }, { numbers: [1, 2] }, { numbers: [] }, { words: " " }, {}, { numbers: [1.5] }]) refused(await answer(bad), 64, "usage")
  assert.ok((await answer({ words: "Both, one after the other" })).ok)
  assert.deepEqual(w.answered, [])
  assert.equal(lines.at(-1).text, "Which checks?")
  refused(await answer({ words: "All" }), 64, "usage")
  assert.ok((await answer({ numbers: [3, 1] })).ok)
  assert.deepEqual(w.answered, [{ sessionId: id, askId: "ask-pear", reply: { kind: "answer", answers: [{ questionId: "q1", chosen: [], freeWords: "Both, one after the other" }, { questionId: "q2", chosen: [0, 2] }] } }])
  refused(await answer({ numbers: [1] }), 1, "other")
  // A secret's line says that it is one.
  w.news(id, asked([{ id: "q3", text: "Which password?", multiple: false, options: [], freeWords: true, secret: true }]))
  assert.deepEqual([q.secret, lines.at(-1).secret], [undefined, true])
  // Answered on a device meanwhile.
  w.news(id, asked(YES_NO))
  w.news(id, { kind: "settled", askId: "ask-pear" })
  refused(await answer({ numbers: [1] }), 1, "other")
})

test("NS-8: a plan or a tool's permission isn't a command's to answer, and a session no command started isn't its to touch", TIMEOUT, async (t) => {
  const w = await world(t)
  const { command } = w.sealed
  const { id, lines } = await followed(w, 1)
  for (const kind of ["plan", "tool"]) {
    w.news(id, asked(YES_NO, kind))
    refused(await command.answer(id, { numbers: [1] }, COMPUTER), 1, "other")
    assert.ok(!lines.some((l) => l.kind === "question"))
    assert.equal(lines.at(-1).for, "answer")
  }
  await w.begin()
  for (const other of [SESSION, "nope", "../x", ""]) {
    for (const a of [command.follow(other, () => {}), await command.tell(other, "x", COMPUTER), await command.answer(other, { numbers: [1] }, COMPUTER), await command.stop(other, COMPUTER), command.status(other)]) {
      assert.equal(refused(a, 1, "not_found"), SAYS.command.notOurs)
    }
  }
  assert.ok(w.docker.names().includes(`nebrio-box-${SESSION}`))
  assert.deepEqual(w.answered, [])
})

test("words told reach it; none that are empty or too long, and none after its end", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, ended } = await followed(w, 1)
  const tell = (words: string): Promise<any> => w.sealed.command.tell(id, words, AGENT)
  assert.ok((await tell("Also run the linter")).ok)
  assert.deepEqual(w.told.at(-1), { sessionId: id, words: "Also run the linter" })
  refused(await tell(" "), 64, "usage")
  refused(await tell("x".repeat(20_001)), 64, "usage")
  await w.end(id)
  await ended()
  assert.equal(refused(await tell("more"), 1, "other"), SAYS.command.ended)
})

test("after /clear it is the same one under both its ids: followed, counted, told and stopped", TIMEOUT, async (t) => {
  const w = await world(t)
  const { id, lines, ended } = await followed(w, 1)
  const { endsAt } = only(w, id)
  const next = "2d0b8c84-8c65-4b30-9c65-2f8d8e3f4a03"
  await w.clear(id, next)
  await settle()
  w.news(next, { kind: "step", text: "Going on" })
  assert.equal(lines.at(-1).text, "Going on")
  assert.deepEqual([only(w, id).sessionId, only(w, next).sessionId, only(w, next).endsAt, w.line().running], [next, next, endsAt, 1])
  assert.ok((await w.sealed.command.tell(id, "x", AGENT)).ok)
  assert.equal(w.told.at(-1)!.sessionId, next)
  assert.ok((await w.sealed.command.stop(id, AGENT)).ok)
  assert.equal((await ended()).how, "stopped")
})

test("TS-111: over a restart of the server what runs goes on with its end and its place; what ended meanwhile says so, and one past its minutes is ended", TIMEOUT, async (t) => {
  const w = await world(t, { limit: 1 })
  const a = await running(w, 1, { minutes: 10 })
  await w.restart()
  refused(await ask(w, 2), 75, "places_taken")
  const lines = follow(w, a)
  w.news(a, { kind: "step", text: "Still here" })
  assert.equal(lines.at(-1).text, "Still here")
  await w.restart({ while: () => w.h.move(11 * MINUTE) })
  assert.deepEqual([only(w, a).state, only(w, a).how], ["ended", "timed_out"])
  const b = await running(w, 3)
  await w.restart({ gone: true })
  assert.deepEqual([only(w, b).how, only(w, b).exitCode, w.line().running], ["server_lost", 1, 0])
  assert.equal(w.parts.get(b)!.sealedEnd.how, "server_lost")
})

test("the newest fifty that ended are remembered, and no more, whether the server was started again or not", { timeout: 60_000 }, async (t) => {
  const w = await world(t)
  const ids: string[] = []
  for (let i = 0; i < COMMANDS_ENDED_MOST + 2; i++) {
    ids.push(await running(w, 1))
    w.h.move(1_000)
    await w.end(ids.at(-1)!)
  }
  const listed = (): string[] => (w.sealed.command.status() as any).sessions.map((s: any) => s.sessionId).reverse()
  assert.deepEqual(listed(), ids.slice(2))
  assert.equal(refused(w.sealed.command.status(ids[0]), 1, "not_found"), SAYS.command.notOurs)
  await w.storage.idle()
  await w.restart()
  assert.deepEqual(listed(), ids.slice(2))
})

test("TS-170: what one runs on is chosen in the owner's own shell alone, after a yes to what it costs; its key stays outside, also when it waited in the line", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.trust(w.folder)
  const start = (more: object): Promise<any> => w.sealed.command.start({ task: "Count the pears", folder: w.folder, startedBy: COMPUTER, on: "Team gateway", ...more } as never)
  for (const more of [{}, { yes: true }]) assert.match(refused(await start({ startedBy: AGENT, ...more }), 69, "not_yours_to_choose"), /is the owner's to choose/)
  assert.match(refused(await start({ on: "Quincegate" }), 64, "usage"), /There is no "Quincegate"/)
  assert.match(refused(await start({}), 64, "needs_yes"), /You pay whoever runs models\.example\./)
  assert.match(refused(await start({ yes: true, noInternet: true }), 64, "usage"), /Team gateway/)
  assert.equal(w.starts.length, 0)
  const a = await start({ yes: true })
  assert.ok(a.ok, JSON.stringify(a))
  const { sessionId } = a.started
  assert.deepEqual([w.record(sessionId).providerId, w.record(sessionId).signIn, a.started.signIn], [PROVIDER, "key_outside", "key_outside"])
  assert.ok(!JSON.stringify([w.docker.calls, w.stateText()]).includes(SECRETS.key))
  // The same folder is taken, so it waits; at its turn it has what was agreed.
  const q = await start({ yes: true, wait: true, task: "Count the plums" })
  assert.ok(q.queued, JSON.stringify(q))
  await w.sealed.command.stop(sessionId, COMPUTER)
  await until(() => w.terminals.length === 2)
  const second = w.terminals[1]!.sessionId
  assert.deepEqual([w.record(second).providerId, w.record(second).signIn], [PROVIDER, "key_outside"])
})
