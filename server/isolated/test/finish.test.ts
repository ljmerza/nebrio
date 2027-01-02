/** When an isolated session ends: some minutes after its last word when nothing is open, or when its time is up; and more time. */
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { writeCli } from "../../codec/src/index.ts"
import { AGENT, follow, pass, refused, resting, running } from "./helpers/commands.ts"
import { ASKER2, by, COMPUTER, PHONE2, sample, SESSION, settle, until, World, type WorldOptions } from "./helpers/world.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { SAYS } from "../../box/src/words.ts"

const TIMEOUT = { timeout: 30_000 }
const MIN = 60_000
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, { limit: 10, ...o })
const status = (w: World, id: string): any => (w.sealed.command.status(id) as any).sessions[0]
const partOf = (w: World, id: string): any => w.parts.get(id)?.sealedRun ?? {}
const ended = (w: World, id: string) => until(() => status(w, id).state === "ended")
/** Its turn ends with its last word; `tasks` is what runs in the background, `null` that nothing is said of it. */
async function done(w: World, id: string, tasks: unknown = []): Promise<void> {
  await w.hook(id, "UserPromptSubmit")
  await w.hook(id, "Stop", tasks === null ? {} : { background_tasks: tasks })
}
const more = (w: World, sessionId: string, endsAt: number, device?: string): Promise<any> => w.ask("sealed.more_time", { sessionId, endsAt }, { device })
/** Its containers can't be taken away until `go`. */
function holdEnd(w: World): { (): void; there(): boolean } {
  let go!: () => void
  let there = false
  const held = new Promise<void>((r) => (go = r))
  w.step = (what) => {
    if (what !== "docker rm") return undefined
    there = true
    return held
  }
  return Object.assign(() => {
    w.step = null
    go()
  }, { there: () => there })
}

test("ten minutes after its last word it ends by itself: said beforehand, `finished`, exit code 0", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 60 })
  const lines = follow(w, id)
  await w.hook(id, "UserPromptSubmit")
  w.h.move(5 * MIN)
  assert.equal(status(w, id).finishesAt, undefined)
  await w.hook(id, "Stop", { background_tasks: [] })
  w.news(id, { kind: "said", text: "Done." })
  const at = w.h.now + 10 * MIN
  assert.deepEqual([status(w, id).finishesAt, partOf(w, id).finishesAt, lines.at(-1).finishesAt, w.record(id).finish], [at, at, at, { kind: "after", minutes: sample("session_changed~finishes-soon").session.sealed.finish.minutes }])
  w.h.move(10 * MIN - 1)
  await settle()
  assert.equal(status(w, id).state, "running")
  w.h.move(1)
  await ended(w, id)
  await until(() => lines.at(-1).kind === "ended")
  assert.deepEqual([lines.at(-1).how, lines.at(-1).exitCode, lines.at(-1).look.kind], ["finished", 0, "nothing_found"])
  assert.deepEqual([w.parts.get(id)!.sealedEnd.how, partOf(w, id).finishesAt, partOf(w, id).moreMinutes], ["finished", undefined, undefined])
  assert.equal(sample("session_changed~finished-by-itself").session.sealed.overBecause, "finished")
})

test("another number, or never; the time in all holds whatever finish says", TIMEOUT, async (t) => {
  const w = await world(t)
  const [soon, never] = [await running(w, 1, { finish: 1 }), await running(w, 2, { finish: "never", minutes: 30 })]
  for (const id of [soon, never]) await done(w, id)
  assert.equal(status(w, never).finishesAt, undefined)
  w.h.move(MIN)
  await ended(w, soon)
  assert.equal(status(w, soon).how, "finished")
  w.h.move(28 * MIN)
  await settle()
  assert.equal(status(w, never).state, "running")
  w.h.move(MIN)
  await ended(w, never)
  assert.deepEqual([status(w, never).how, status(w, never).exitCode, w.parts.get(never)!.sealedEnd.how], ["timed_out", 4, "timed_out"])
})

test("words to it take the end away; when they start nothing it begins anew, and a turn's end sets it again", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 200 })
  await done(w, id)
  w.h.move(9 * MIN)
  assert.ok((await w.sealed.command.tell(id, "The gate as well", COMPUTER)).ok)
  assert.equal(status(w, id).finishesAt, undefined)
  await w.hook(id, "UserPromptSubmit")
  w.h.move(30 * MIN)
  await settle()
  assert.equal(status(w, id).state, "running")
  await w.hook(id, "Stop", { background_tasks: [] })
  assert.equal(status(w, id).finishesAt, w.h.now + 10 * MIN)
  assert.ok((await w.sealed.command.tell(id, "Never read", COMPUTER)).ok)
  w.h.move(2 * MIN)
  assert.ok(status(w, id).finishesAt > w.h.now + 8 * MIN)
  w.h.move(10 * MIN)
  await ended(w, id)
})

test("TS-67: not ended while something is open, or can't be told to be over; its time in all ends it", TIMEOUT, async (t) => {
  const w = await world(t, { limit: "no_limit" })
  const cases: [string, object, unknown[]][] = [
    ["a command in the background", {}, [{ id: "b1", type: "shell", status: "running" }]],
    ["a background task of an unknown state", {}, [{ id: "b1" }]],
    ["a background that isn't told, and a card that can't tell", { backgroundCommands: { running: 0, cantTell: 1 } }, []],
    ["one that runs by the card", { backgroundCommands: { running: 1, cantTell: 0 } }, []],
    ["a question", { asks: [{ id: "ask-pear", kind: "question" }] }, []],
    ["a menu", { menu: { id: "m" } }, []],
    ["a message waiting", { queue: [{ id: "q" }] }, []],
    ["a stop at a limit", { stop: { wall: { kind: "other" } } }, []],
    ["a card that says it works", { state: { kind: "working" } }, []],
    ["a card that says it failed", { state: { kind: "at_rest", outcome: "failed" } }, []],
    ["a word for the state nobody knows", { state: { kind: "newer" } }, []],
  ]
  const ids: string[] = []
  for (const [i, [, card, tasks]] of cases.entries()) {
    const id = await running(w, i, { minutes: 12, finish: 1 })
    w.cards.set(id, resting(card as never))
    await done(w, id, tasks)
    ids.push(id)
  }
  w.h.move(11 * MIN)
  await settle()
  for (const [i, id] of ids.entries()) assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined], cases[i]![0])
  w.h.move(MIN)
  for (const [i, id] of ids.entries()) {
    await ended(w, id)
    assert.equal(status(w, id).how, "timed_out", cases[i]![0])
  }
})

test("TS-67: without a card its own hooks must say everything: one that doesn't name the background isn't one with none", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { finish: 1 })
  await done(w, id, null)
  w.h.move(5 * MIN)
  await settle()
  assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined])
  await w.hook(id, "Stop", { background_tasks: [{ id: "b", status: "completed" }] })
  assert.equal(status(w, id).finishesAt, w.h.now + MIN)
})

test("TS-67: a helper keeps it open while it works, and one that still lists itself at its own end doesn't", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { finish: 1 })
  const helper = (n: string) => ({ id: n, type: "subagent", status: "running" })
  await done(w, id, [helper("h1")])
  await w.hook(id, "PreToolUse", { agent_id: "h1", tool_name: "Bash" })
  assert.equal(status(w, id).finishesAt, undefined)
  await w.hook(id, "SubagentStop", { agent_id: "h1", background_tasks: [helper("h1"), helper("h2")] })
  assert.equal(status(w, id).finishesAt, undefined)
  await w.hook(id, "SubagentStop", { agent_id: "h2", background_tasks: [helper("h2")] })
  assert.equal(status(w, id).finishesAt, w.h.now + MIN)
})

test("TS-67: a turn that ended on an error, or one that never said a word, isn't done", TIMEOUT, async (t) => {
  const w = await world(t)
  const [failed, silent] = [await running(w, 1, { finish: 1 }), await running(w, 2, { finish: 1 })]
  await w.hook(failed, "UserPromptSubmit")
  await w.hook(failed, "StopFailure", { error: "overloaded" })
  w.h.move(10 * MIN)
  await settle()
  assert.deepEqual([failed, silent].map((id) => status(w, id).finishesAt), [undefined, undefined])
  // A card that is behind, and still says it is done, doesn't end it either.
  w.cards.set(failed, resting())
  w.h.move(5 * MIN)
  await settle()
  assert.equal(status(w, failed).finishesAt, undefined)
  // Nor is one done whose card knows of no last word, nor by the word of a helper.
  w.cards.set(silent, resting({ lastWords: undefined } as never))
  w.h.move(2 * MIN)
  await w.hook(silent, "Stop", { agent_id: "h1", background_tasks: [] })
  assert.equal(status(w, silent).finishesAt, undefined)
  w.cards.delete(failed)
  await done(w, failed)
  assert.equal(status(w, failed).finishesAt, w.h.now + MIN)
})

test("TS-67: what it waits for is what its card counts: what runs without counting holds nothing, a command nobody can tell anything of does", TIMEOUT, async (t) => {
  const w = await world(t)
  const none = { counted: [], alsoRuns: [], ended: 0, endedBadly: 0 }
  const listed = [{ id: "b1", type: "shell", status: "running" }]
  for (const [i, [what, card, tasks, open]] of ([
    ["one that counts", { awaited: { ...none, counted: [{ kind: "command", count: 1 }] } }, [], true],
    ["runs and doesn't count", { awaited: { ...none, alsoRuns: [{ kind: "command", count: 2 }] }, backgroundCommands: { running: 2, cantTell: 0 } }, [], false],
    ["can't be told", { awaited: none, backgroundCommands: { running: 0, cantTell: 1 } }, [], true],
    ["its hooks list one, and the card knows that it doesn't count", { awaited: { ...none, alsoRuns: [{ kind: "command", count: 1 }] }, backgroundCommands: { running: 1, cantTell: 0 } }, listed, false],
  ] as const).entries()) {
    const id = await running(w, i, { finish: 1, minutes: 60 })
    w.cards.set(id, resting(card as never))
    await done(w, id, tasks)
    if (tasks.length > 0) assert.equal(status(w, id).finishesAt, undefined, "the card may be behind for a minute")
    for (let k = 0; k < 14; k++) {
      w.h.move(10_000)
      await settle()
    }
    if (open) assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined], what)
    else await ended(w, id)
    await w.end(id)
  }
})

test("TS-67: a question to whoever started it, and isolated sessions it started itself, keep it open", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { finish: 1, minutes: 200 })
  await done(w, id)
  w.news(id, { kind: "question", ask: { id: "ask-pear", kind: "plan" } as never })
  w.h.move(3 * MIN)
  await settle()
  assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined])
  w.news(id, { kind: "settled", askId: "ask-pear" })
  await until(() => {
    w.h.move(5_000)
    return status(w, id).finishesAt !== undefined
  })
  const its = await running(w, 2, { startedBy: by(id), finish: "never", minutes: 200 })
  w.h.move(5 * MIN)
  await settle()
  assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined])
  await w.sealed.command.stop(its, COMPUTER)
  w.h.move(5_000)
  assert.ok(status(w, id).finishesAt > w.h.now)
})

test("TS-67: a message in the last moment: it stays, or the words come back whole", TIMEOUT, async (t) => {
  const w = await world(t)
  const [kept, late] = [await running(w, 1, { finish: 1 }), await running(w, 2, { finish: 1 })]
  for (const id of [kept, late]) await done(w, id)
  const go = holdEnd(w)
  w.h.move(MIN - 1)
  assert.equal(w.sealed.personWrote(kept), true)
  w.h.move(1)
  await settle()
  assert.equal(status(w, kept).state, "running")
  // The other one is being ended from that very moment on.
  assert.equal(w.sealed.personWrote(late), false)
  const told = w.told.length
  assert.equal(refused(await w.sealed.command.tell(late, "Whole words", COMPUTER), 1, "other"), CHOICE_SAYS.endedMeanwhile)
  assert.equal(w.told.length, told)
  go()
  await ended(w, late)
  assert.equal(w.sealed.personWrote(late), false)
  assert.equal(w.sealed.personWrote("one-that-isn't-isolated"), true)
  // The words never began a turn: it ends after all.
  await pass(w, 2 * MIN + 5_000)
  await ended(w, kept)
  assert.equal(status(w, kept).how, "finished")
})

test("TS-67: a turn that begins in the moment before its end keeps it, though the card is behind", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { finish: 1 })
  w.cards.set(id, resting())
  await done(w, id)
  w.h.move(MIN - 1)
  await w.hook(id, "UserPromptSubmit")
  w.h.move(30_000)
  await settle()
  assert.deepEqual([status(w, id).state, status(w, id).finishesAt], ["running", undefined])
})

test("after a restart its time begins anew, and only when it is known to be done; cut off while it ended it is still `finished`", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { finish: 3 })
  await done(w, id)
  await w.restart()
  assert.equal(status(w, id).finishesAt, undefined, "nothing is known yet")
  w.cards.set(id, resting())
  w.h.move(2_000)
  assert.equal(status(w, id).finishesAt, undefined, "a turn may go on that nobody has told of yet")
  w.h.move(62_000)
  const at = status(w, id).finishesAt
  assert.ok(at > w.h.now + 3 * MIN - 5_000 && at <= w.h.now + 3 * MIN, String(at - w.h.now))
  // Killed while it is taken down.
  const go = holdEnd(w)
  w.h.move(3 * MIN)
  // That it ends, and why, is on the disk before its containers go.
  await until(go.there)
  const back = w.moment()
  // The old one is in this same process: it is let go to its end first, or it would go on in the files of the new one.
  go()
  await ended(w, id)
  await back()
  await w.serve()
  await ended(w, id)
  assert.deepEqual([status(w, id).how, w.parts.get(id)!.sealedEnd.how], ["finished", "finished"])
})

test("fifteen more minutes: on disk before it is answered, on the card, and the end moves", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 30, finish: "never" })
  const was = w.record(id).endsAt
  assert.equal(partOf(w, id).moreMinutes, 210)
  const { ok } = await more(w, id, was)
  assert.deepEqual(ok, { endsAt: was + 15 * MIN, moreMinutes: sample("sealed.more_time.answer").ok.moreMinutes })
  assert.deepEqual([w.record(id).endsAt, partOf(w, id).moreMinutes, status(w, id).endsAt], [ok.endsAt, 195, ok.endsAt])
  w.h.move(44 * MIN)
  await settle()
  assert.equal(status(w, id).state, "running")
  await w.restart()
  assert.equal(status(w, id).endsAt, ok.endsAt)
  w.h.move(MIN)
  await ended(w, id)
  assert.equal(status(w, id).how, "timed_out")
})

test("TS-68: two taps at once from two devices: 15 minutes once, and the second is stale and says when it ends", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 30 })
  const { endsAt } = w.record(id)
  const [a, b] = await Promise.all([more(w, id, endsAt), more(w, id, endsAt, PHONE2)])
  const [one, two] = a.ok ? [a, b] : [b, a]
  assert.equal(one.ok.endsAt, endsAt + 15 * MIN)
  const at = new Date(one.ok.endsAt)
  const hm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`
  assert.deepEqual([two.refused.cause, two.refused.retry, two.refused.says], ["stale", "no", sample("sealed.more_time.answer~given-already").refused.says.replace("11:25", hm)])
  assert.equal(w.record(id).endsAt, endsAt + 15 * MIN)
})

test("TS-68: 240 minutes in all, for a device and the owner's shell: the last gives what is left, then none", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 230, startedBy: COMPUTER })
  const a = await more(w, id, w.record(id).endsAt)
  assert.deepEqual([a.ok.endsAt - w.h.now, a.ok.moreMinutes], [240 * MIN, sample("sealed.more_time.answer~the-last-there-is").ok.moreMinutes])
  const b = await more(w, id, a.ok.endsAt)
  assert.deepEqual([b.refused.cause, b.refused.says], ["forbidden", sample("sealed.more_time.answer~no-more").refused.says])
  assert.equal(refused(await w.sealed.command.more(id, COMPUTER, 1), 69, "other"), b.refused.says)
})

test("TS-68: an agent gives time only to its own session and up to what agents may; asked twenty times it stops there", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.change({ kind: "agents_most_minutes", minutes: 100 }, { yes: ["isolated_wider"] })
  const [id, others] = [await running(w, 1, { minutes: 30 }), await running(w, 2, { minutes: 30, startedBy: by(ASKER2) })]
  const { command } = w.sealed
  const end = w.record(id).endsAt
  for (const who of [by(ASKER2), { kind: "?" }, undefined, { kind: "session" }] as never[]) refused(await command.more(id, who), 77, "other")
  refused(await command.more(others, AGENT), 77, "other")
  assert.equal(w.record(id).endsAt, end)
  const said: any[] = await Promise.all(Array.from({ length: 20 }, () => command.more(id, AGENT)))
  assert.deepEqual(said.map((a) => a.ok), [...Array(5).fill(true), ...Array(15).fill(false)])
  for (const a of said) if (a.ok) writeCli("cli.sealed.started", a.started)
  assert.equal(w.record(id).endsAt, end + 70 * MIN)
  assert.equal(refused(said.at(-1), 69, "not_yours_to_choose"), CHOICE_SAYS.moreTime.agentsMost(100))
  // The owner may go on to 240.
  const own: any = await command.more(id, COMPUTER, 140)
  assert.deepEqual([own.started?.endsAt, own.moreMinutes], [end + 210 * MIN, 0])
  for (const n of [0, -5, 241, 1.5, "9", Number.NaN] as never[]) refused(await command.more(others, COMPUTER, n), 64, "usage")
  // Lowered after it began: not a minute more.
  await w.change({ kind: "agents_most_minutes", minutes: 20 })
  refused(await command.more(others, by(ASKER2)), 69, "not_yours_to_choose")
})

test("TS-68: ended, ending, over its time, without an end by time or not known: no time is given", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 5, finish: 1 })
  const { endsAt } = w.record(id)
  await done(w, id)
  const go = holdEnd(w)
  w.h.move(MIN)
  const during = await more(w, id, endsAt)
  assert.deepEqual([during.refused.cause, during.refused.says], ["gone", sample("sealed.more_time.answer~ended").refused.says])
  refused(await w.sealed.command.more(id, AGENT), 1, "other")
  go()
  await ended(w, id)
  assert.equal((await more(w, id, endsAt)).refused.cause, "gone")
  assert.equal((await more(w, "nobody", endsAt)).refused.cause, "gone")
  refused(await w.sealed.command.more("nobody", AGENT), 1, "not_found")
  await w.begin()
  const none = await more(w, SESSION, 1)
  assert.deepEqual([none.refused.cause, none.refused.says, partOf(w, SESSION).moreMinutes], ["invalid", sample("sealed.more_time.answer~no-end").refused.says, undefined])
})

test("more time that can't be written isn't given: the end stays", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 30 })
  const { endsAt } = w.record(id)
  w.step = (what) => {
    if (what.startsWith("disk rename")) throw Object.assign(new Error("no room"), { code: "ENOSPC" })
  }
  const a = await more(w, id, endsAt)
  w.step = null
  assert.equal(a.refused.cause, "server_broke")
  assert.deepEqual([w.record(id).endsAt, status(w, id).endsAt], [endsAt, endsAt])
  assert.ok((await more(w, id, endsAt)).ok)
})

test("the word ten minutes before the end comes again after more time, and isn't typed to one that is done", TIMEOUT, async (t) => {
  const w = await world(t)
  const words = (id: string) => w.told.filter((x) => x.sessionId === id && x.words === SAYS.command.tenLeft).length
  const id = await running(w, 1, { minutes: 30, finish: "never" })
  w.h.move(20 * MIN + 15_000)
  await until(() => w.record(id).endToldAt !== undefined)
  assert.equal(words(id), 1)
  assert.ok((await more(w, id, w.record(id).endsAt)).ok)
  assert.equal(w.record(id).endToldAt, undefined)
  w.h.move(15 * MIN)
  await until(() => words(id) === 2)
  // Given before the word was due, it doesn't come at the old time.
  const early = await running(w, 3, { minutes: 30, finish: "never" })
  assert.ok((await more(w, early, w.record(early).endsAt)).ok)
  w.h.move(21 * MIN)
  await settle()
  assert.equal(words(early), 0)
  w.h.move(15 * MIN)
  await until(() => words(early) === 1)
  // One that will end by itself before that isn't woken.
  const quiet = await running(w, 2, { minutes: 12, finish: 11 })
  await done(w, quiet)
  w.h.move(3 * MIN)
  await settle()
  assert.equal(words(quiet), 0)
})

test("one a device started with minutes has the same: finishing, its word, more time", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin({ minutes: 30, finish: { kind: "after", minutes: 25 } })
  const { endsAt, finish } = w.record()
  assert.deepEqual([endsAt - w.h.now, finish, partOf(w, SESSION).moreMinutes], [30 * MIN, { kind: "after", minutes: 25 }, 210])
  w.h.move(20 * MIN + 15_000)
  await until(() => w.told.length === 1)
  assert.equal((await more(w, SESSION, endsAt)).ok.moreMinutes, 195)
  w.cards.set(SESSION, resting())
  w.h.move(2_000)
  assert.ok(partOf(w, SESSION).finishesAt > w.h.now)
  w.h.move(25 * MIN)
  await until(() => w.parts.get(SESSION)?.sealedEnd !== undefined)
  assert.equal(w.parts.get(SESSION)!.sealedEnd.how, "timed_out")
})

test("TS-68: killed between any two writes of giving more time: it ends as before or 15 minutes later, by every file the same", TIMEOUT, async (t) => {
  const w = await world(t)
  const id = await running(w, 1, { minutes: 30, finish: "never" })
  const { endsAt } = w.record(id)
  const moments: (() => Promise<void>)[] = []
  w.step = (what) => void (what.startsWith("disk") && moments.push(w.moment()))
  assert.ok((await more(w, id, endsAt)).ok)
  w.step = null
  moments.push(w.moment())
  assert.ok(moments.length >= 2)
  for (const back of moments) {
    await back()
    await w.serve()
    const now = w.record(id).endsAt
    assert.ok([endsAt, endsAt + 15 * MIN].includes(now))
    assert.deepEqual([partOf(w, id).moreMinutes, status(w, id).endsAt], [now === endsAt ? 210 : 195, now])
  }
  assert.equal(w.record(id).endsAt, endsAt + 15 * MIN)
})
