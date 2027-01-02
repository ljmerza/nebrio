/** The server killed between any two of its steps, a file written or a call of Docker: what a start had taken is one session, or still to begin, and never two or none. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { ask, limit, listOf, pass, queued, running, seen, taskOf } from "./helpers/commands.ts"
import { settle, until, World } from "./helpers/world.ts"

const SITES = ["a.example.org", "b.example.org"]
const all = (w: World): any[] => (w.sealed.command.status() as any).sessions
const boxes = (w: World): string[] => w.docker.names().filter((n) => /^nebrio-box-[0-9a-f-]{36}$/.test(n))

/** Everything as it is before each step of what `f` does. */
async function cuts(w: World, f: () => Promise<unknown>): Promise<{ what: string; restore: () => Promise<void> }[]> {
  const got: { what: string; restore: () => Promise<void> }[] = []
  w.step = (what) => void got.push({ what, restore: w.moment() })
  await f()
  w.step = null
  return got
}

test("TS-111 TS-47: killed anywhere while one of the line begins: one session with exactly its reach, or it begins once more", { timeout: 240_000 }, async (t) => {
  const w = await World.make(t, { limit: 1 })
  await w.change(listOf("mine", SITES, true))
  const first = await running(w, 0)
  const waitId = await queued(w, 1, { reach: ["mine"], finish: 3, minutes: 40 })
  const steps = await cuts(w, async () => {
    await w.end(first)
    await until(() => w.starts.length === 2 && w.line().waiting.length === 0 && all(w)[0].state === "running")
    await w.storage.idle()
  })
  assert.ok(steps.length > 20, steps.map((s) => s.what).join("\n"))
  const left = steps.findLastIndex((s) => s.what.includes("sealed-line.json"))
  let [again, tookBack] = [0, 0]
  for (const [i, s] of steps.entries()) {
    const at = `${i}, before ${s.what}`
    await s.restore()
    w.starts.length = 0
    await w.serve()
    await pass(w, 15_000)
    const mine = (): any[] => all(w).filter((x) => x.folder === w.project(1))
    await until(() => mine().some((x) => x.state !== "starting") && w.line().waiting.length === 0).catch(() => assert.fail(`${at}: ${JSON.stringify([mine(), w.line(), w.problems])}`))
    assert.equal(mine().length, 1, at)
    const [it] = mine()
    assert.ok(w.starts.length <= 1, at)
    if (w.starts.length === 1) again++
    else tookBack++
    // How much its disk holds may be written after its entry has left the line; what it was called there is known no longer than that entry.
    assert.deepEqual([it.startedBy.kind, it.waitId], ["session", i > left ? undefined : waitId], at)
    const rec = w.record(it.sessionId)
    assert.deepEqual([rec.network, rec.mayReach, rec.finish, rec.less.network], ["less", SITES, { kind: "after", minutes: 3 }, "places"], at)
    assert.deepEqual(boxes(w).filter((n) => n !== `nebrio-box-${first}`), it.state === "running" ? [`nebrio-box-${it.sessionId}`] : [], at)
  }
  assert.ok(again > 3 && tookBack > 1, `${again} begun again, ${tookBack} taken back`)
})

test("TS-2: killed anywhere while one is started at once: nothing of it is left, or it is one session with its place", { timeout: 240_000 }, async (t) => {
  const w = await World.make(t, { limit: 3 })
  await w.trust(w.project(1))
  const steps = await cuts(w, () => ask(w, 1, { minutes: 20 }))
  assert.ok(steps.length > 10)
  for (const [i, s] of steps.entries()) {
    const at = `${i}, before ${s.what}`
    await s.restore()
    await w.serve()
    await settle()
    assert.ok(all(w).length <= 1, at)
    const running = all(w).filter((x) => x.state === "running")
    assert.deepEqual([boxes(w).length, w.line().running], [running.length, running.length], at)
    // The folder is free where nothing of it runs.
    if (running.length === 0) assert.ok(!("refused" in (await w.weigh({ folder: w.project(1) }))), at)
  }
})

test("killed anywhere while a session ends: its end is finished afterwards, its look told, and its folder free", { timeout: 240_000 }, async (t) => {
  const w = await World.make(t, { limit: 1 })
  await w.begin({ onCopy: false })
  const steps = await cuts(w, () => w.end())
  assert.ok(steps.length > 5)
  for (const [i, s] of steps.entries()) {
    const at = `${i}, before ${s.what}`
    await s.restore()
    await w.serve()
    await until(() => w.record()?.look && w.record().look.kind !== "looking").catch(() => assert.fail(`${at}: ${JSON.stringify(w.record())}`))
    assert.equal(w.record().look.kind, "nothing_found", at)
    assert.deepEqual(boxes(w), [], at)
    assert.ok(!("refused" in (await w.weigh())), at)
  }
})

test("TS-2: killed while one of the line begins and another's end was written meanwhile: neither is lost, neither runs twice", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { limit: 3 })
  const [a, b] = [await running(w, 1), await running(w, 2)]
  await running(w, 5)
  const id = await queued(w, 3)
  let go!: () => void
  w.held = new Promise((r) => (go = r))
  await w.end(a)
  await until(() => w.starts.length === 4)
  await w.end(b)
  const restore = w.moment()
  go()
  await until(() => w.line().waiting.length === 0)
  await restore()
  await w.serve()
  await until(() => w.starts.length === 5 && w.line().waiting.length === 0)
  assert.equal(taskOf(w.starts[4]), "Task 3")
  assert.equal((w.sealed.command.status(id) as any).sessions[0].state, "running")
  assert.equal((w.sealed.command.status(b) as any).sessions[0].state, "ended")
  await limit(w, 1)
  assert.deepEqual(seen(w), [])
})
