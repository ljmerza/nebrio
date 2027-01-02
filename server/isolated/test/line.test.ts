/** A start that waits, over hours and over the server's own end: a no that is only for now, Docker gone, whoever asked gone, the server killed between any two steps. */
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import fs from "node:fs"
import path from "node:path"
import { ask, begun, calm, limit, listOf, pass, presetOf, queued, refused, running, seen, taskOf } from "./helpers/commands.ts"
import { ASKER, COMPUTER, PHONE, PHONE2, settle, until, World, type WorldOptions } from "./helpers/world.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { SAYS } from "../../box/src/words.ts"

const TIMEOUT = { timeout: 40_000 }
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const LATER = { cause: "machine_cannot", says: "Not yet.", retry: "later" }
const state = (w: World, name: string): any => w.line().waiting.find((x) => x.name.text === name)?.state
const saysOf = (w: World, id: string): string | undefined => (w.sealed.command.status(id) as any).sessions[0].says
const runs = (w: World): any[] => (w.sealed.command.status() as any).sessions.filter((s: any) => s.state === "running")

/** One runs, others wait; hours after the server's start. The starting piece says no to the tasks in `refuses`; `tries` is every time it was asked. */
async function world(t: TestContext, o: WorldOptions = {}) {
  const w = await World.make(t, { limit: 1, ...o })
  const refuses = new Map<string, typeof LATER>()
  const tries: { task: string; at: number }[] = []
  w.refuse = (s) => {
    tries.push({ task: taskOf(s), at: w.h.now })
    return refuses.get(taskOf(s))
  }
  w.h.move(5 * HOUR)
  const first = await running(w, 0, { minutes: 240 })
  tries.length = 0
  return { w, refuses, tries, first }
}

for (const retry of ["later", "now"]) {
  test(`TS-111: a no with "${retry}": back in its place, and tried again until it goes, nobody before it`, TIMEOUT, async (t) => {
    const { w, refuses, tries, first } = await world(t)
    const ids = [await queued(w, 1), await queued(w, 2)]
    refuses.set("Task 1", { ...LATER, retry })
    await w.end(first)
    await until(() => tries.length === 1 && seen(w)[0] === "1 Task 1 waiting")
    assert.deepEqual(w.line().waiting.map((x) => x.waitId), ids)
    assert.match(saysOf(w, ids[0]!)!, /^Not yet\. .*tried again/)
    await pass(w, MINUTE)
    assert.ok(tries.length >= 10, `${tries.length} in the first minute`)
    refuses.clear()
    await pass(w, 5_000)
    await until(() => runs(w).length === 1)
    assert.ok(tries.every((x) => x.task === "Task 1"))
  })
}

test("TS-111: a no that stays one is tried less and less often; after two minutes those behind it may go, and it keeps its place", TIMEOUT, async (t) => {
  const { w, refuses, tries, first } = await world(t)
  await queued(w, 1)
  await queued(w, 2)
  refuses.set("Task 1", LATER)
  await w.end(first)
  await until(() => tries.length === 1)
  await pass(w, 110_000)
  assert.ok(tries.every((x) => x.task === "Task 1"))
  await pass(w, 4 * MINUTE)
  assert.ok(tries.some((x) => x.task === "Task 2"))
  await until(() => seen(w).join() === "1 Task 1 waiting")
  await queued(w, 3)
  await w.end(runs(w)[0].sessionId)
  await pass(w, 2 * HOUR, 30_000)
  const at = tries.filter((x) => x.task === "Task 1").map((x) => x.at)
  // The last hour of them.
  const gaps = at.slice(1).map((x, i) => x - at[i]!).slice(-10)
  assert.ok(Math.max(...gaps) >= 4 * MINUTE && Math.max(...gaps) <= 6 * MINUTE, JSON.stringify(gaps))
  refuses.clear()
  for (const s of runs(w)) await w.end(s.sessionId)
  await pass(w, 5 * MINUTE + 30_000, 30_000)
  await until(() => w.line().waiting.length === 0)
})

test("TS-3: what no waiting changes stays a no: it couldn't start, and the next one goes", TIMEOUT, async (t) => {
  const { w, refuses, first } = await world(t)
  const nos = [{ cause: "not_shut", retry: "now" }, { cause: "forbidden", retry: "no" }, { cause: "invalid", retry: "now" }, { cause: "needs_confirmation", retry: "now" }, { cause: "machine_cannot", retry: "no" }]
  for (const [i, no] of nos.entries()) {
    refuses.set(`Task ${i + 1}`, { says: "No.", ...no })
    await queued(w, i + 1)
  }
  await w.end(first)
  await until(() => w.line().waiting.every((x: any) => x.state.kind === "could_not_start"))
  assert.deepEqual(seen(w), ["not_shut", "other", "other", "other", "not_ready"].map((why, i) => `- Task ${i + 1} could_not_start ${why}`))
  assert.equal(state(w, "Task 2").says, "No.")
})

test("TS-3: a folder another isolated session has at the last moment is only for now", TIMEOUT, async (t) => {
  const { w, refuses, tries, first } = await world(t)
  await queued(w, 1)
  refuses.set("Task 1", { cause: "forbidden", says: "Taken.", retry: "later" })
  await w.end(first)
  await until(() => tries.length === 1 && seen(w)[0] === "1 Task 1 waiting")
  refuses.clear()
  await pass(w, 5_000)
  await until(() => runs(w).length === 1)
})

test("Docker gone for ten hours: the line waits in its order, asks less and less often, says so, and goes on by itself", TIMEOUT, async (t) => {
  const { w, tries, first } = await world(t)
  const ids = [await queued(w, 1), await queued(w, 2)]
  let looks = 0
  w.docker.failWhen = (a) => a[0] === "info" && (looks++, true)
  await w.end(first)
  await until(() => looks > 0)
  await settle()
  const count = async (ms: number, step?: number): Promise<number> => {
    looks = 0
    await pass(w, ms, step)
    return looks
  }
  const early = await count(MINUTE)
  await pass(w, 20 * MINUTE, 10_000)
  const late = await count(10 * MINUTE, 10_000)
  assert.ok(early >= 10 && late >= 1 && late <= 4, `${early} in the first minute, ${late} in ten minutes later on`)
  await pass(w, 9 * HOUR, 2 * MINUTE)
  assert.deepEqual(seen(w), ["1 Task 1 waiting", "2 Task 2 waiting"])
  assert.equal(tries.length, 0)
  await w.ok("sealed.status", { refresh: true })
  const { container } = w.status()
  assert.equal(container.state, "not_answering")
  assert.ok(container.says.endsWith(` ${SAYS.line.waitsForDocker}`), container.says)
  for (const id of ids) assert.match(saysOf(w, id)!, /tried again/)
  w.docker.failWhen = null
  await pass(w, 5 * MINUTE + 10_000, 10_000)
  await until(() => runs(w).length === 1)
  assert.equal(tries[0]!.task, "Task 1")
  await w.ok("sealed.status", { refresh: true })
  assert.ok(!w.status().container.says.includes(SAYS.line.waitsForDocker))
})

test("whoever looks and finds Docker there again wakes the line at once", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await queued(w, 1)
  w.docker.failWhen = (a) => a[0] === "info"
  await w.end(first)
  await pass(w, HOUR, MINUTE)
  await until(() => w.status().container.says.includes(SAYS.line.waitsForDocker))
  w.docker.failWhen = null
  w.h.move(11_000)
  await w.ok("sealed.status", { refresh: true })
  await until(() => runs(w).length === 1)
  await until(() => w.status().container.state === "ready")
})

test("TS-111: a server that starts long before Docker does: nothing of the line is lost, nothing begins meanwhile", TIMEOUT, async (t) => {
  const { w } = await world(t)
  await queued(w, 1)
  w.docker.failWhen = (a) => a[0] === "info"
  await w.restart({ gone: true })
  await pass(w, HOUR, 30_000)
  assert.deepEqual([w.starts.length, ...seen(w)], [1, "1 Task 1 waiting"])
  w.docker.failWhen = null
  await pass(w, 5 * MINUTE + 30_000, 30_000)
  await until(() => runs(w).length === 1)
})

test("TS-3: whoever asked is gone: it can't start, and says so; right after the server's start that can't be told yet, and it waits", TIMEOUT, async (t) => {
  const { w } = await world(t)
  const id = await queued(w, 1)
  await queued(w, 2)
  const card = w.cards.get(ASKER)!
  w.cards.delete(ASKER)
  await w.restart({ gone: true })
  await pass(w, MINUTE)
  assert.deepEqual([w.starts.length, ...seen(w)], [1, "1 Task 1 waiting", "2 Task 2 waiting"])
  assert.ok(saysOf(w, id)!.startsWith(SAYS.line.askerNotKnown))
  w.cards.set(ASKER, card)
  await pass(w, 5_000)
  await until(() => runs(w).length === 1)
  w.cards.delete(ASKER)
  await pass(w, 2 * MINUTE)
  await w.end(runs(w)[0].sessionId)
  await until(() => seen(w)[0] === "- Task 2 could_not_start asker_gone")
  assert.equal(state(w, "Task 2").says, SAYS.line.askerGone)
  assert.equal(w.starts.length, 2)
})

test("TS-3: an agent no session is known of counts as there while it runs", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await queued(w, 1)
  w.strangers.add(ASKER)
  w.cards.delete(ASKER)
  await w.end(first)
  await until(() => w.starts.length === 2)
})

test("TS-3: whoever asked is looked for once more right before it is started", TIMEOUT, async (t) => {
  const { w, tries, first } = await world(t)
  await queued(w, 1)
  w.docker.before = () => {
    if ((w.line().waiting[0]?.state as any)?.kind === "starting") w.cards.delete(ASKER)
  }
  await settle()
  await w.end(first)
  await until(() => seen(w)[0] === "- Task 1 could_not_start asker_gone")
  assert.deepEqual(tries, [])
})

/** One a device asked for, in the line as it stands on the disk. */
async function fromDevice(w: World, n: number, deviceId = PHONE2): Promise<string> {
  const { waiting, ...kept } = structuredClone(w.storage.sealedLine.list()[0]!)
  const waitId = `w-${n}`
  await w.trust(w.project(n))
  await w.storage.sealedLine.join({ ...kept, task: `Task ${n}`, waiting: { ...waiting, waitId, name: { ...waiting.name, text: `Task ${n}` }, folder: w.project(n), startedBy: { kind: "device", deviceId, deviceName: "Old tablet" } } } as never, 100)
  return waitId
}
const GONE = "The device that asked for it was removed."

test("TS-6 TS-111: with a removed device its waiting starts end, by the contract's sentence; the others keep their order", TIMEOUT, async (t) => {
  const { w } = await world(t)
  await queued(w, 1)
  await fromDevice(w, 2)
  await fromDevice(w, 3, PHONE)
  w.sealed.settingsChanged()
  await until(() => seen(w).length === 3)
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  await until(() => seen(w).length === 3 && seen(w)[2]!.startsWith("-"))
  assert.deepEqual(seen(w), ["1 Task 1 waiting", "2 Task 3 waiting", "- Task 2 could_not_start asker_gone"])
  assert.equal(state(w, "Task 2").says, GONE)
})

test("TS-6: removed while its turn is just being looked at, it doesn't begin, and what is said of it stays; one that is starting goes on", TIMEOUT, async (t) => {
  for (const begun of [false, true]) {
    const { w, first } = await world(t)
    const other = await queued(w, 1)
    await fromDevice(w, 2)
    await w.sealed.command.remove(other, COMPUTER)
    let removed: Promise<unknown> | undefined
    await settle()
    w.docker.before = () => {
      const kept = (w.storage.sealedLine.list()[0]?.waiting.state as any)?.kind
      const now = begun ? kept === "starting" : kept === "waiting" && (w.line().waiting[0]?.state as any)?.kind === "starting"
      // Its start waits for that: which of the two is first isn't left to chance.
      if (now && !removed) return (removed = w.storage.removeDevice(PHONE2).then(() => w.sealed.deviceRemoved())) as Promise<void>
    }
    await w.end(first)
    await until(() => removed && (begun ? runs(w).length === 1 : seen(w)[0]?.startsWith("-")))
    await removed
    await pass(w, 10_000)
    assert.deepEqual(seen(w), begun ? [] : ["- Task 2 could_not_start asker_gone"])
    if (!begun) assert.equal(state(w, "Task 2").says, GONE)
    assert.equal(runs(w).length, begun ? 1 : 0)
  }
})

test("TS-3: while one waits for now it can be taken out, and the switch turned off holds for it as for any", TIMEOUT, async (t) => {
  const { w, refuses, tries, first } = await world(t)
  const id = await queued(w, 1)
  await queued(w, 2)
  refuses.set("Task 1", LATER).set("Task 2", LATER)
  await w.end(first)
  await until(() => tries.length >= 1 && seen(w)[0] === "1 Task 1 waiting")
  assert.ok((await w.sealed.command.remove(id, COMPUTER)).ok)
  await until(() => tries.some((x) => x.task === "Task 2") && seen(w)[0] === "1 Task 2 waiting")
  // The switch goes off in the very moment another no for now is on its way.
  let off: Promise<void> | null = null
  w.refuse = async () => {
    await (off ??= w.switches({ sealedCommand: false }))
    return LATER
  }
  w.h.move(5_000)
  await until(() => off !== null && seen(w)[0] === "- Task 2 could_not_start turned_off")
  const n = w.starts.length
  await pass(w, 10 * MINUTE, 30_000)
  assert.equal(w.starts.length, n)
})

const project = (w: World, i: number): string => path.join(w.projects, `p${i}`)
const swaps: [string, string, (w: World) => string, (w: World) => void][] = [
  ["is gone", "folder_gone", (w) => SAYS.line.folderGone(project(w, 1)), () => {}],
  ["became a link to the home", "other", (w) => SAYS.line.folderOther(project(w, 1)), (w) => fs.symlinkSync(w.home, project(w, 1))],
  ["became a link to another project", "other", (w) => SAYS.line.folderOther(project(w, 1)), (w) => fs.symlinkSync(w.project(7), project(w, 1))],
  ["became a file", "other", (w) => SAYS.folderRefused(project(w, 1), "not_folder"), (w) => fs.writeFileSync(project(w, 1), "x")],
]
test("TS-3: what became of a folder while it waited is seen at its turn: it can't start, says why, and the next one goes", TIMEOUT, async (t) => {
  for (const [name, why, says, swap] of swaps) {
    const { w, first } = await world(t)
    await queued(w, 1)
    await queued(w, 2)
    fs.rmSync(project(w, 1), { recursive: true })
    swap(w)
    await w.end(first)
    await until(() => w.starts.length === 2)
    await calm(w)
    assert.deepEqual([begun(w)[1], ...seen(w)], ["Task 2", `- Task 1 could_not_start ${why}`], name)
    assert.equal(state(w, "Task 1").says, says(w), name)
  }
})

test("TS-3: a folder it only reads, swapped for one outside the projects while it waited: it can't start", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await queued(w, 1, { readFolders: [w.project(5)] })
  fs.rmSync(project(w, 5), { recursive: true })
  fs.symlinkSync(path.join(w.home, ".ssh"), project(w, 5))
  await w.end(first)
  await until(() => seen(w)[0] === "- Task 1 could_not_start other")
  assert.equal(w.starts.length, 1)
})

test("TS-65: a name put on a list while a start waits isn't in its reach, and one taken off is gone from it", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await w.change(listOf("mine", ["a.example.org", "b.example.org"], true))
  await queued(w, 1, { reach: ["mine"] })
  await queued(w, 2, { sites: ["b.example.org"] })
  await queued(w, 3, { sites: ["a.example.org", "b.example.org"] })
  await w.change(listOf("mine", ["a.example.org", "magpie.example.com"], true))
  await w.end(first)
  await until(() => w.starts.length === 2)
  await limit(w, 10)
  await until(() => state(w, "Task 2")?.why === "choice_gone" && state(w, "Task 3")?.why === "choice_gone")
  assert.deepEqual(w.starts.slice(1).map((s) => s.facts.mayReach), [["a.example.org"]])
  for (const name of ["Task 2", "Task 3"]) assert.equal(state(w, name).says, CHOICE_SAYS.gone.place("b.example.org"))
})

test("TS-3 TS-62: what was chosen is gone at its turn: it says which; the owner's own start isn't held to what agents may", TIMEOUT, async (t) => {
  const { w } = await world(t)
  for (const l of ["gone", "taken", "scoped", "emptied", "under"]) await w.change(listOf(l, [`${l}.example.org`], true))
  for (const p of ["wide", "less"]) await w.change(presetOf(p, { minutes: 30 }, true))
  await w.change(presetOf("away", {}, true))
  await w.change(presetOf("broken", { network: "less", less: { network: "places", clean: "no", places: { lists: ["under"], names: [] } }, minutes: 30 }, true))
  const g = CHOICE_SAYS.gone
  const say: [object, string | null][] = [
    [{ reach: ["gone"] }, g.list("gone")], [{ reach: ["taken"] }, g.listTaken("taken")], [{ reach: ["scoped"] }, g.scope("scoped")], [{ reach: ["emptied"] }, g.empty],
    [{ preset: "wide" }, g.presetTaken("wide")], [{ preset: "less" }, g.presetLess("less")], [{ preset: "away" }, g.preset("away")], [{ minutes: 200 }, g.minutes(100)],
    [{ preset: "broken" }, g.presetBroken("broken", CHOICE_SAYS.brokenList("under"))], [{ reach: ["taken"], startedBy: COMPUTER }, null], [{ preset: "wide", startedBy: COMPUTER }, null],
  ]
  for (const [i, [x]] of say.entries()) await queued(w, i + 1, x)
  await w.change({ kind: "remove_list", listId: "gone" })
  await w.change({ kind: "remove_list", listId: "under" })
  await w.change(listOf("taken", ["taken.example.org"], false))
  await w.change(listOf("scoped", ["scoped.example.org"], true, { forFolder: w.project(99) }))
  await w.change(listOf("emptied", ["other.example.org"], true))
  await w.change(presetOf("wide", { minutes: 30 }, false))
  await w.change(presetOf("less", { minutes: 10 }, true))
  await w.change({ kind: "remove_preset", presetId: "away" })
  await w.change({ kind: "agents_most_minutes", minutes: 100 })
  await limit(w, 10)
  await until(() => w.starts.length === 3 && w.line().waiting.length === 9)
  await calm(w)
  for (const [i, [x, says]] of say.entries()) assert.deepEqual([state(w, `Task ${i + 1}`)?.why, state(w, `Task ${i + 1}`)?.says], says === null ? [undefined, undefined] : ["choice_gone", says], JSON.stringify(x))
  assert.deepEqual(begun(w).slice(1), ["Task 10", "Task 11"])
})

test("TS-2: one held up while its folder is looked at doesn't let those behind it go first", TIMEOUT, async (t) => {
  let hold: Promise<void> | null = null
  let slow = 0
  const { w } = await world(t, { make: (w) => {
    const own = w.judge
    w.judge = new Proxy(own, { get: (o, k) => k !== "verdict" ? Reflect.get(o, k).bind?.(o) ?? Reflect.get(o, k) : async (f: string, use: never) => {
      if (hold && f === project(w, 1)) {
        slow++
        await hold
      }
      return o.verdict(f, use)
    } })
  } })
  await queued(w, 1)
  await queued(w, 2, { minutes: 200 })
  await queued(w, 3)
  await w.change({ kind: "agents_most_minutes", minutes: 100 })
  let go!: () => void
  hold = new Promise((r) => (go = r))
  await limit(w, 10)
  await until(() => state(w, "Task 2")?.kind === "could_not_start" && slow > 0)
  await settle()
  assert.equal(w.starts.length, 1)
  go()
  await until(() => w.starts.length === 3)
  assert.deepEqual(begun(w).slice(1), ["Task 1", "Task 3"])
})

test("DESIGN §10.31: whose each entry of the line is is told for what a session waits for; one that begins names its session, so that the two aren't counted twice", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await queued(w, 1)
  await queued(w, 2, { startedBy: COMPUTER })
  const told = () => w.sealed.waiting().map((x: any) => [x.startedBy.kind === "session" ? x.startedBy.sessionId : x.startedBy.kind, x.state.kind, x.place !== undefined, x.state.sessionId])
  assert.deepEqual(told(), [[ASKER, "waiting", true, undefined], ["computer", "waiting", true, undefined]])
  let begins: unknown
  w.docker.before = (a) => {
    if (a[0] === "run" && a.includes("-d")) begins ??= [told()[0], a.some((x) => x.includes(told()[0]![3] as string))]
  }
  await w.end(first)
  await until(() => w.sealed.waiting().length === 1)
  const [now, isIts] = begins as [unknown[], boolean]
  assert.deepEqual([now.slice(0, 3), isIts], [[ASKER, "starting", true], true])
})

test("a folder that doesn't answer keeps those behind it only for a moment", TIMEOUT, async (t) => {
  let hangs = false
  const { w } = await world(t, { make: (w) => {
    const own = w.judge
    w.judge = new Proxy(own, { get: (o, k) => k !== "verdict" ? Reflect.get(o, k).bind?.(o) ?? Reflect.get(o, k) : (f: string, use: never) => (hangs && f === project(w, 1) ? new Promise(() => {}) : o.verdict(f, use)) })
  } })
  await queued(w, 1)
  await queued(w, 2)
  hangs = true
  await limit(w, 10)
  await settle()
  assert.equal(w.starts.length, 1)
  await until(() => {
    w.h.move(1_000)
    return w.starts.length === 2
  })
  assert.equal(begun(w)[1], "Task 2")
})

test("one that couldn't start is listed for a day, also over a restart, and then gone", TIMEOUT, async (t) => {
  const { w } = await world(t)
  await queued(w, 1)
  await w.switches({ sealedCommand: false })
  await until(() => state(w, "Task 1").kind === "could_not_start")
  w.h.move(23 * HOUR)
  await w.restart({ gone: true })
  assert.equal(w.line().waiting.length, 1)
  w.h.move(HOUR + MINUTE)
  await until(() => w.line().waiting.length === 0)
})

test("a line that can't be written: nobody joins it, and nothing of it is started until it can", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  await queued(w, 1)
  await w.trust(w.project(2))
  w.step = (what) => {
    if (what === "disk rename sealed-line.json") throw Object.assign(new Error("no space"), { code: "ENOSPC" })
  }
  assert.equal(refused(await ask(w, 2, { wait: true }), 1, "other"), SAYS.startFailed)
  assert.equal(w.line().waiting.length, 1)
  await w.end(first)
  await settle(60)
  assert.equal(runs(w).length, 0)
  w.step = null
  await pass(w, 10_000)
  await until(() => runs(w).length === 1 && w.line().waiting.length === 0)
})

test("TS-111: over a restart the line stands in its order in a file only the owner reads, and begins only once what still runs is known", TIMEOUT, async (t) => {
  const { w, first } = await world(t)
  const a = await queued(w, 1)
  await queued(w, 2)
  await w.storage.idle()
  assert.equal(fs.statSync(path.join(w.state, "sealed-line.json")).mode & 0o777, 0o600)
  await w.restart()
  await pass(w, 10_000)
  assert.deepEqual([w.starts.length, w.line().running, ...seen(w)], [1, 1, "1 Task 1 waiting", "2 Task 2 waiting"])
  assert.equal(w.line().waiting[0]!.waitId, a)
  await w.restart({ gone: true })
  await until(() => runs(w).length === 1)
  await calm(w)
  assert.deepEqual([begun(w)[1], ...seen(w)], ["Task 1", "1 Task 2 waiting"])
  assert.equal((w.sealed.command.status(first) as any).sessions[0].how, "server_lost")
})
