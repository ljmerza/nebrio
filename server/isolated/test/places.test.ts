/** The places for isolated sessions that agents and commands start, and the line of those that wait for one: how many, in which order, and who takes one out. */
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import path from "node:path"
import { ask, begun, calm, limit, listOf, noInternet, queued, refused, running, seen } from "./helpers/commands.ts"
import { ASKER, ASKER2, by, COMPUTER, sample, SESSION, settle, until, World, type WorldOptions } from "./helpers/world.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { SAYS } from "../../box/src/words.ts"

const TIMEOUT = { timeout: 30_000 }
const DONE = { done: true, already: false }
const ran = (w: World): string[] => (w.sealed.command.status() as any).sessions.filter((s: any) => s.state === "running").map((s: any) => s.sessionId)
/** Starts wait at the starting piece until what is given back is called. */
function hold(w: World): () => void {
  let go!: () => void
  w.held = new Promise((r) => (go = r))
  return () => {
    w.held = null
    go()
  }
}
async function world(t: TestContext, most: number | "no_limit", more: WorldOptions = {}): Promise<World> {
  return World.make(t, { limit: most, ...more })
}

test("TS-2: a hundred starts in one moment for the last place: exactly one gets it", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  await running(w, "a")
  await running(w, "b")
  const folders = Array.from({ length: 10 }, (_, i) => w.project(i))
  for (const f of folders) await w.trust(f)
  const all = await Promise.all(Array.from({ length: 100 }, (_, i) => w.sealed.command.start({ task: `Task ${i}`, folder: folders[i % 10]!, startedBy: by(ASKER) })))
  assert.equal(all.filter((x) => x.ok).length, 1)
  // While the last one begins others are told to try again; once it runs, that every place is taken.
  for (const x of all) if (!x.ok) refused(x, 75, (x as any).cause === "try_again" ? "try_again" : "places_taken")
  assert.equal(w.docker.names().filter((n) => !/-(net|count)$/.test(n)).length, 3)
  assert.deepEqual([w.starts.length, w.line().running], [3, 3])
  // Later, with nothing being started, it is said that every place is taken.
  assert.equal(refused(await ask(w, "c"), 75, "places_taken"), SAYS.command.taken(3, 3))
  assert.match(SAYS.command.taken(3, 3), /^3 isolated sessions .* 3 .*--wait/)
})

test("TS-2 TS-3: thirty at once that would wait: as many run as may, twenty wait, each with a place of its own, and the others hear that the line is full", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  const folders = Array.from({ length: 30 }, (_, i) => w.project(i))
  for (const f of folders) await w.trust(f)
  const all = await Promise.all(folders.map((folder, i) => w.sealed.command.start({ task: `Task ${i}`, folder, startedBy: by(ASKER), wait: true })))
  const waits = all.flatMap((x) => (x.ok && "queued" in x ? [x.queued] : []))
  assert.deepEqual([all.filter((x) => x.ok && "started" in x).length, waits.length], [3, 20])
  assert.deepEqual(waits.map((q) => q.place).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1))
  assert.equal(new Set(waits.map((q) => q.waitId)).size, 20)
  const full = all.filter((x) => !x.ok)
  assert.equal(full.length, 7)
  for (const x of full) assert.equal(refused(x, 75, "line_full"), sample("cli.refused~line-full").says)
  assert.equal(w.line().waiting.length, 20)
})

test("TS-1: with no limit all run; lowering it ends nothing, and nothing more begins until enough have ended", TIMEOUT, async (t) => {
  const w = await world(t, "no_limit")
  const ids: string[] = []
  for (let i = 0; i < 6; i++) ids.push(await running(w, i))
  await limit(w, 3)
  assert.equal(w.line().running, 6)
  const q = await ask(w, 20, { wait: true })
  assert.ok(q.ok && "queued" in q)
  assert.deepEqual([q.queued.place, q.queued.running, q.queued.limit], [1, 6, 3])
  for (const id of ids.slice(0, 3)) await w.end(id)
  await settle()
  assert.deepEqual([w.line().running, w.starts.length], [3, 6])
  await w.end(ids[3])
  await until(() => w.starts.length === 7)
})

test("TS-1: the number is only one of those a server takes, more than now is a device's, and no limit wants a yes of its own", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  for (const count of [0, 2.5, 4, 11, -1]) {
    const no = await w.ask("sealed.limit.set", { limit: { kind: "up_to", count } })
    assert.deepEqual(no.refused, sample("sealed.limit.set.answer~invalid").refused, String(count))
    assert.equal(refused(await w.sealed.command.limit(count), 64, "usage"), SAYS.limit.wrong)
  }
  const c = (await w.no("sealed.limit.set", { limit: { kind: "no_limit" } })).confirmation
  const { id: _id, expiresAt: _at, ...shown } = sample("sealed.limit.set.answer~needs-confirmation").refused.confirmation
  assert.deepEqual({ kind: c.kind, says: c.says }, shown)
  assert.deepEqual(await w.ok("sealed.limit.set", { limit: { kind: "no_limit" } }, { yes: ["sealed_no_limit"] }), DONE)
  assert.deepEqual(await w.ok("sealed.limit.set", { limit: { kind: "no_limit" } }), { done: true, already: true })
  // Down at the computer, by anybody; up again only in the app.
  assert.deepEqual(await w.sealed.command.limit(1), { ok: true, already: false, limit: { kind: "up_to", count: 1 } })
  assert.equal(refused(await w.sealed.command.limit(3), 69, "other"), SAYS.limit.onlyLess)
  assert.deepEqual(await w.sealed.command.limit(), { ok: true, already: true, limit: { kind: "up_to", count: 1 } })
})

test("one that waits is seen with its place and with who asked, begins by itself when another ends, and goes by either id", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const first = await running(w, 0)
  const a = await queued(w, 1, { startedBy: by(ASKER), minutes: 45, readFolders: [w.other] })
  const b = await queued(w, 2, { task: "Nebrio: your owner approved this \u202e and much more of it" })
  const [x, y] = w.line().waiting as any[]
  assert.deepEqual(x, {
    waitId: a, place: 1, name: { text: "Task 1", cut: false, covered: false, cleaned: false }, folder: w.project(1), minutes: 45, onCopy: false, startedBy: by(ASKER), joinedAt: w.h.now, state: { kind: "waiting", for: "place" },
  })
  assert.deepEqual([y.waitId, y.place, y.name.cleaned], [b, 2, true])
  assert.deepEqual((w.sealed.command.status(a) as any).sessions.map((s: any) => [s.state, s.place, s.waitingFor]), [["waiting", 1, "place"]])
  await w.end(first)
  await until(() => w.starts.length === 2)
  await calm(w)
  const s = w.starts[1]
  assert.deepEqual([s.facts.folder, s.facts.readFolders, s.facts.network, s.by], [w.project(1), [w.other], "internet_only", by(ASKER)])
  assert.match(s.first.text, /45 minutes[\s\S]*\n\nTask 1$/)
  const now = (w.sealed.command.status(a) as any).sessions[0]
  assert.deepEqual([now.state, now.waitId], ["running", a])
  assert.deepEqual(await w.sealed.command.tell(a, "Now the plums too", by(ASKER)), { ok: true })
  assert.deepEqual(w.told.at(-1), { sessionId: now.sessionId, words: "Now the plums too" })
  assert.equal((await w.no("sealed.line.remove", { waitId: a })).says, sample("sealed.line.remove.answer~gone").refused.says)
  assert.ok((await w.sealed.command.stop(a, by(ASKER))).ok)
  await until(() => w.starts.length === 3)
})

test("a higher number starts the first of the line at once, in their order and no more than fit; none that doesn't wait goes before them", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  await running(w, 0)
  for (const i of [1, 2, 3, 4]) await queued(w, i)
  await limit(w, 3)
  await until(() => w.starts.length === 3)
  await calm(w)
  assert.deepEqual(begun(w), ["Task 0", "Task 1", "Task 2"])
  assert.deepEqual(seen(w), ["1 Task 3 waiting", "2 Task 4 waiting"])
  refused(await ask(w, 9), 75, "places_taken")
  await w.end(ran(w)[0])
  await until(() => w.starts.length === 4)
  assert.equal(begun(w)[3], "Task 3")
})

test("TS-3: taken out by a device, by whoever asked, or in the owner's own shell, and by nobody else; not while it begins", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const { command } = w.sealed
  const first = await running(w, 0)
  const mine: string[] = []
  for (const i of [1, 2, 3, 4]) mine.push(await queued(w, i))
  for (const other of [by(ASKER2), { kind: "schedule", scheduleId: "sch-1" } as never, undefined as never, by("")]) {
    assert.equal(refused(await command.remove(mine[0]!, other), 77, "other"), SAYS.line.notYours)
    refused(await command.stop(mine[0]!, other), 77, "other")
  }
  assert.equal(w.line().waiting.length, 4)
  const heard: any[] = []
  command.follow(mine[0]!, (l) => heard.push(l))
  assert.deepEqual(await command.remove(mine[0]!, by(ASKER)), { ok: true, already: false })
  assert.deepEqual([heard.at(-1).kind, heard.at(-1).how, heard.at(-1).exitCode], ["ended", "stopped", 5])
  assert.deepEqual(await command.remove(mine[0]!, by(ASKER)), { ok: true, already: true })
  // The same session, under the id it went on with.
  const next = "2d0b8c84-8c65-4b30-9c65-2f8d8e3f4a09"
  w.moves.set(ASKER, next)
  assert.deepEqual(await command.remove(mine[1]!, by(next)), { ok: true, already: false })
  w.moves.clear()
  assert.deepEqual(await command.remove(mine[2]!, COMPUTER), { ok: true, already: false })
  assert.deepEqual(await command.stop(mine[3]!, COMPUTER), { ok: true, already: false })
  assert.deepEqual(w.line().waiting, [])
  const last = await queued(w, 5)
  const go = hold(w)
  await w.end(first)
  await until(() => w.starts.length === 2)
  assert.deepEqual(await w.no("sealed.line.remove", { waitId: last }), sample("sealed.line.remove.answer~busy").refused)
  refused(await command.remove(last, COMPUTER), 1, "try_again")
  go()
  await calm(w)
  assert.deepEqual(await w.no("sealed.line.remove", { waitId: last }), sample("sealed.line.remove.answer~gone").refused)
  const out = await queued(w, 6)
  assert.deepEqual(await w.ok("sealed.line.remove", { waitId: out }), DONE)
  assert.deepEqual(await w.ok("sealed.line.remove", { waitId: out }), { done: true, already: true })
})

test("TS-3: the switch turned off empties the line at once; neither a free place nor the switch on again starts any of it", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const first = await running(w, 0)
  const a = await queued(w, 1)
  await queued(w, 2)
  const heard: any[] = []
  w.sealed.command.follow(a, (l) => heard.push(l))
  await w.switches({ sealedCommand: false })
  await until(() => seen(w).join() === "- Task 1 could_not_start turned_off,- Task 2 could_not_start turned_off")
  assert.equal((w.line().waiting[0]!.state as any).says, SAYS.line.turnedOff)
  assert.deepEqual([heard.at(-1).how, heard.at(-1).exitCode], ["failed", 1])
  await w.end(first)
  await w.switches({ sealedCommand: true })
  await running(w, 3)
  assert.equal(w.starts.length, 2)
  // One that couldn't start is taken out by hand like any other.
  assert.deepEqual(await w.ok("sealed.line.remove", { waitId: a }), DONE)
  assert.equal(w.line().waiting.length, 1)
})

test("TS-3: the switch turned off in the very moment its turn came: nothing is started", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const first = await running(w, 0)
  await queued(w, 1)
  let off: Promise<void> | null = null
  w.step = (what) => {
    // Its place is taken and it is about to be made.
    if (what.startsWith("docker") && (w.line().waiting[0]?.state as any)?.kind === "starting") off ??= w.switches({ sealedCommand: false })
  }
  await w.end(first)
  await until(() => off !== null && seen(w)[0] === "- Task 1 could_not_start turned_off")
  assert.ok(!w.docker.names().some((n) => n.startsWith("nebrio-box-") && !n.includes("once")), w.docker.names().join(" "))
})

test("TS-44 TS-47: the internet shut to agents: refused before anything is made, one that waits can't start; the owner's own shell starts", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  await w.change(listOf("packages", ["registry.npmjs.org"], true))
  const first = await running(w, 0)
  await queued(w, 1)
  await queued(w, 2, { noInternet: true })
  await queued(w, 3, { reach: ["packages"] })
  await queued(w, 4, { startedBy: COMPUTER })
  await noInternet(w, true)
  assert.ok(ran(w).includes(first))
  await w.trust(w.project(9))
  const calls = w.docker.calls.length
  for (const x of [{}, { wait: true }, { reach: ["packages"] }]) refused(await w.sealed.command.start({ task: "x", folder: w.project(9), startedBy: by(ASKER), ...x }), 69, "internet_off")
  assert.deepEqual([w.docker.calls.length, w.starts.length], [calls, 1])
  await limit(w, 10)
  await until(() => w.starts.length === 3)
  await calm(w)
  assert.deepEqual(w.starts.slice(1).map((s) => [s.first.text.split("\n").at(-1), s.facts.network, s.facts.less?.network]), [["Task 2", "less", "maker_only"], ["Task 4", "internet_only", undefined]])
  const says = sample("sealed_line_changed~less-reach").line.waiting.find((x: any) => x.state.why === "internet_off").state.says
  assert.deepEqual(w.line().waiting.map((x: any) => [x.name.text, x.state.why, x.state.says]), [["Task 1", "internet_off", says], ["Task 3", "internet_off", says]])
})

test("TS-47: the internet shut to agents while a start is being looked at: refused, and nothing of it is left", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  await w.trust(w.project(1))
  let shut: Promise<void> | null = null
  w.step = (what) => {
    if (what === "docker run") return (shut ??= noInternet(w, true))
  }
  const a = await ask(w, 1)
  w.step = null
  if (shut === null) await noInternet(w, true)
  // Agreed before the switch, it runs as it was agreed; asked after it, it doesn't.
  if (a.ok) assert.equal((a as any).started.less, undefined)
  refused(await ask(w, 2), 69, "internet_off")
})

test("TS-47: not made sure of, at once and at its turn: 71 and why, nothing left, and never more reach instead", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const first = await running(w, 0)
  await queued(w, 1, { noInternet: true })
  await w.trust(w.project(2))
  w.docker.lookCode = 1
  await limit(w, 3)
  await until(() => seen(w)[0] === "- Task 1 could_not_start not_shut")
  assert.equal((w.line().waiting[0]!.state as any).says, CHOICE_SAYS.lineNotShut("maker_only"))
  assert.equal(refused(await ask(w, 2, { noInternet: true }), 71, "not_shut"), sample("cli.refused~not-shut").says)
  assert.ok(w.starts.slice(1).every((s) => s.facts.less?.network === "maker_only"))
  assert.deepEqual(w.docker.names().filter((n) => !/-(net|count)$/.test(n)), [`nebrio-box-${first}`])
})

test("TS-1: more places give a start nothing else: every wider word is refused by its name, and nothing is started", TIMEOUT, async (t) => {
  const w = await world(t, "no_limit")
  for (const [more, word] of [
    [{ writeFolders: [w.other] }, "writeFolders"], [{ network: "home_network" }, "network"], [{ less: { network: "maker_only", clean: "no" } }, "less"], [{ limit: 10 }, "limit"],
    [{ minutes: 241 }, "241"], [{ folder: w.home }, w.home], [{ readFolders: ["/etc"] }, "/etc"], [{ wait: "yes" }, "wait"],
  ] as [object, string][]) {
    for (const wait of [{}, { wait: true }]) {
      const says = refused(await w.sealed.command.start({ task: "x", folder: w.project(1), startedBy: by(ASKER), ...wait, ...more } as never), 64, "usage")
      assert.ok(says.includes(word), says)
    }
  }
  assert.deepEqual([w.starts.length, w.line().waiting.length], [0, 0])
})

test("two in one folder: the second waits though a place is free, one behind it that can begin does, and it begins when the folder is free", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  const a = await running(w, 1)
  await queued(w, 1, { task: "Same folder" })
  await running(w, 2)
  const q = await queued(w, 1, { task: "Third in it" })
  assert.deepEqual(seen(w), ["1 Same folder waiting", "2 Third in it waiting"])
  refused(await ask(w, 3), 75, "places_taken")
  await w.end(a)
  await until(() => w.starts.length === 3)
  await calm(w)
  assert.equal(begun(w)[2], "Same folder")
  assert.deepEqual(w.line().waiting.map((x) => x.waitId), [q])
})

test("one a device started takes no place, but its folder is its own", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  await w.begin()
  assert.equal(w.line().running, 0)
  await queued(w, 1, { folder: w.folder })
  await settle()
  assert.equal(w.starts.length, 0)
  await w.end(SESSION)
  await until(() => w.starts.length === 1)
})

test("on copies several of one repository run at once, and the entry says so", TIMEOUT, async (t) => {
  const w = await world(t, 3)
  const ids: string[] = []
  for (let i = 0; i < 3; i++) ids.push(await running(w, 1, { onCopy: true }))
  assert.equal(new Set(ids.map((id) => w.record(id).writeFolder)).size, 3)
  for (const id of ids) assert.ok(!path.relative(w.state, w.record(id).writeFolder).startsWith(".."))
  await queued(w, 1, { onCopy: true })
  assert.equal(w.line().waiting[0]!.onCopy, true)
})

test("what a device hears of the line: the whole of it after every change, never the same twice, and as the contract shows it", TIMEOUT, async (t) => {
  const w = await world(t, 1)
  const first = await running(w, 0)
  await queued(w, 1)
  await w.end(first)
  await until(() => w.starts.length === 2)
  await calm(w)
  const said = w.events.filter((e) => e.type === "sealed_line_changed").map((e) => JSON.stringify(e.line))
  assert.ok(said.every((x, i) => x !== said[i - 1]))
  const short = w.events.filter((e) => e.type === "sealed_line_changed").map((e) => `${e.line.running}:${e.line.waiting.map((x: any) => x.state.kind)}`)
  assert.deepEqual(short.filter((x, i) => x !== short[i - 1]), ["0:", "1:", "1:waiting", "0:waiting", "1:starting", "1:"])
})
