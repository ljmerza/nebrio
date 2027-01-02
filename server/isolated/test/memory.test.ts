/** Whether there is memory for one more, who gives way when there isn't, and what becomes of one that took all it may (DESIGN §10.34; SAFETY TS-161 to TS-163). */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import type { GroupMemory } from "../../box/src/memory.ts"
import { AGENT, ask, follow, pass, queued, refused, resting, running, seen } from "./helpers/commands.ts"
import { COMPUTER, PHONE, sample, SESSION, SESSION2, settle, until, World, type WorldOptions } from "./helpers/world.ts"

const LIMIT = { timeout: 60_000 }
const GB = 1024 ** 3
const alive = (w: World, id: string): boolean => w.docker.containers.has(`nebrio-box-${id}`)
const inside = (w: World): number => [...w.docker.containers.keys()].filter((n) => /^nebrio-box-[0-9a-f-]{36}$/.test(n)).length
const how = (w: World, id: string): any => w.parts.get(id)?.sealedEnd?.how
const room = (w: World, id = SESSION): any => w.parts.get(id)?.sealedRun?.room

/** A computer of so much memory, so much of it free with none of them there; each that runs holds `each`, or what `holds` says of it. */
async function computer(t: TestContext, total: number, free: number, o: WorldOptions & { each?: number } = {}) {
  const { each = 0.25, ...rest } = o
  const holds = new Map<string, number>()
  const groups = new Map<string, GroupMemory>()
  const names: string[] = []
  const w = await World.make(t, {
    limit: "no_limit", ...rest,
    extra: { groupMemory: (pid) => { const n = names[pid - 1000]!; return groups.get(n) ?? { usedBytes: (holds.get(n) ?? each) * GB, stopped: 0, programs: [] } }, ...rest.extra },
  })
  w.docker.pids.get = (name) => 1000 + (names.includes(name) ? names.indexOf(name) : names.push(name) - 1)
  const less = { gone: 0 }
  Object.defineProperty(w, "memory", { configurable: true, get: () => ({ totalBytes: total * GB, freeBytes: (free - less.gone - [...w.docker.containers.keys()].filter((n) => /^nebrio-box-[0-9a-f-]{36}$/.test(n)).reduce((n, x) => n + (holds.get(x) ?? each), 0)) * GB }) })
  return { w, holds, groups, less }
}
/** Its work is over: its last word is said and nothing is open. */
async function rests(w: World, id: string): Promise<void> {
  w.cards.set(id, resting({ id }))
  await w.hook(id, "Stop", { background_tasks: [] })
}

for (const [total, free, most] of [[8, 5, 2], [16, 11, 7]] as const) {
  test(`TS-161: with ${total} GB of which ${free} are free, twelve asked for in the same moment are ${most} that run; the others wait in their order, and none is lost`, LIMIT, async (t) => {
    const { w } = await computer(t, total, free)
    let atOnce = 0
    w.docker.before = () => void (atOnce = Math.max(atOnce, inside(w)))
    const folders = Array.from({ length: 12 }, (_, i) => w.project(i))
    await w.trust(...folders)
    const all = await Promise.all(folders.map((folder, i) => w.sealed.command.start({ task: `Task ${i}`, startedBy: AGENT, folder })))
    await until(() => w.starts.length >= most && !w.line().waiting.some((x: any) => x.state.kind === "starting"))
    await pass(w, 30_000)
    assert.equal(inside(w), most)
    assert.equal(atOnce, most, "at no moment more")
    const waiting = w.line().waiting as any[]
    assert.equal(waiting.length, 12 - most)
    assert.ok(waiting.every((x) => x.state.kind === "waiting" && x.state.for === "memory"), JSON.stringify(waiting.map((x) => x.state)))
    const q = all.filter((a: any) => a.queued) as any[]
    assert.ok(q.length >= 12 - most && q.some((a) => a.queued.for === "memory"))
    // One is over: the first of those that wait goes, by itself.
    const first = waiting[0].name.text
    await w.end((w.sealed.command.status() as any).sessions.find((s: any) => s.state === "running").sessionId)
    await pass(w, 10_000)
    await until(() => w.starts.at(-1)?.first.text.endsWith(first))
    assert.equal((w.line().waiting as any[]).length, 11 - most)
  })
}

test("without memory: `--no-wait` starts nothing and says so; without it one waits though `--wait` wasn't said, and a follower hears for what", LIMIT, async (t) => {
  const { w } = await computer(t, 8, 1.5)
  const says = refused(await ask(w, 0, { noWait: true }), 75, "no_memory")
  assert.equal(says, sample("cli.refused~no-memory").says)
  const a: any = await ask(w, 1)
  assert.deepEqual([a.queued.for, a.queued.place], ["memory", 1])
  const heard = follow(w, a.queued.waitId)
  assert.deepEqual([heard[0].kind, heard[0].for], ["waiting", "memory"])
  // Whoever comes later comes after it.
  refused(await ask(w, 2, { noWait: true }), 75, "no_memory")
  assert.equal(inside(w), 0)
})

test("memory that can't be read lets one start and no second; it isn't taken for plenty", LIMIT, async (t) => {
  const { w } = await computer(t, 16, 12)
  Object.defineProperty(w, "memory", { value: null, writable: true, configurable: true })
  await running(w, 0)
  assert.equal(((await ask(w, 1)) as any).queued.for, "memory")
})

test("a device's start waits in the same line, over a restart of the server too, and begins as it was agreed", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  less.gone = 9
  await w.trust(w.folder)
  const join = { type: "session.start", sessionId: SESSION, deviceId: PHONE, by: { kind: "device", deviceId: PHONE, deviceName: "Priya's phone" }, name: "Write the tenor part", yes: [], fields: { folder: w.folder, onCopy: true } }
  const facts: any = await w.weigh({ onCopy: true })
  const q: any = await w.sealed.runner.waitForMemory({ ...join, facts } as never)
  assert.ok(q.waitId, JSON.stringify(q))
  assert.deepEqual(await w.sealed.runner.waitForMemory({ ...join, facts } as never), q, "pressed twice, it is the same one")
  assert.deepEqual([w.line().waiting.length, (w.line().waiting[0] as any).state], [1, { kind: "waiting", for: "memory" }])
  assert.equal((w.line().waiting[0] as any).name.text, "Write the tenor part")
  await w.restart()
  await pass(w, 10_000)
  assert.deepEqual([w.waited.length, inside(w)], [0, 0])
  less.gone = 0
  await pass(w, 10_000)
  await until(() => alive(w, SESSION))
  assert.deepEqual([w.waited.length, w.waited[0].sessionId, w.line().waiting.length], [1, SESSION, 0])
})

/** One finished on a copy, with files, half a commit and a conversation; its folder. What was said lies where the agent reads it only while it runs: elsewhere until then. */
async function finished(w: World, id = SESSION) {
  const { folder } = await w.begin({ onCopy: true, sessionId: id, finish: { kind: "never" } })
  const talk = path.join(w.docker.source(`nebrio-box-${id}`, "/home/sealed/.claude/projects"), folder.replace(/[^A-Za-z0-9]/g, "-"), `${id}.jsonl`)
  fs.mkdirSync(path.dirname(talk), { recursive: true })
  const files: Record<string, string> = { [talk]: `${JSON.stringify({ type: "user", message: { content: "Write the tenor part" } })}\n`, [path.join(folder, "main.ts")]: "console.log(2)\n", [path.join(folder, ".git", "index.lock")]: "half", [path.join(folder, "deep", "new.txt")]: "new\n" }
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, text)
  }
  fs.symlinkSync("main.ts", path.join(folder, "link"))
  return { folder, has: () => Object.entries(files).every(([f, text]) => (f === talk && !alive(w, id)) || (fs.existsSync(f) && fs.readFileSync(f, "utf8") === text)) && fs.readlinkSync(path.join(folder, "link")) === "main.ts" }
}

test("TS-162: one that gave way ended well, stays among those at rest, and goes on in the same conversation with everything it had", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  const { folder, has } = await finished(w)
  await rests(w, SESSION)
  less.gone = 7.9
  const waits: any = await ask(w, 1)
  assert.equal(waits.queued.for, "memory")
  await pass(w, 100_000)
  assert.ok(alive(w, SESSION), "for two minutes after its last word nobody is shut out while they read")
  await pass(w, 30_000)
  await until(() => how(w, SESSION) !== undefined && w.record().look !== undefined)
  assert.deepEqual([how(w, SESSION), w.record().overBecause], ["gave_way", "gave_way"])
  await pass(w, 10_000)
  await until(() => w.starts.length === 1)
  const other = (w.sealed.command.status() as any).sessions.find((s: any) => s.state !== "ended").sessionId
  assert.ok(has() && w.docker.volumes.has(`nebrio-box-home-${SESSION}`))
  assert.equal(w.record().written === undefined || w.record().written.bytes > 0, true)
  // Its own way back is the same line: no memory yet, and then it goes on.
  less.gone = 11
  assert.equal(((await w.back()) as any).refused.cause, "no_memory")
  less.gone = 0
  const back = await w.back()
  assert.ok(back.ok, JSON.stringify(back))
  assert.deepEqual([back.folder, back.terminal.args.includes("--resume")], [folder, true])
  assert.ok(has(), "nothing is missing and nothing is other than it was")
  assert.ok(w.box().run.some((a) => a.includes(`src=nebrio-box-home-${SESSION}`)))
  assert.equal(w.record().overBecause, undefined, "it hasn't ended any more")
  assert.ok(alive(w, other))
})

test("TS-162: only as many give way as one needs, the one that finished first before the others; none where all of them wouldn't be enough", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  const ids = [await running(w, "a", { finish: "never", startedBy: COMPUTER }), await running(w, "b", { finish: "never", startedBy: COMPUTER }), await running(w, "c", { finish: "never", startedBy: COMPUTER })]
  for (const i of [1, 0, 2]) {
    await rests(w, ids[i]!)
    await pass(w, 5_000)
  }
  less.gone = 6
  await pass(w, 150_000)
  assert.equal(inside(w), 3, "nobody waits, so nobody has to go")
  less.gone = 8.75
  await ask(w, "d", { startedBy: COMPUTER })
  await pass(w, 20_000)
  assert.equal(inside(w), 3, "it would be for nothing")
  less.gone = 3.75
  await pass(w, 20_000)
  await until(() => w.starts.length === 4)
  assert.deepEqual(ids.map((id) => how(w, id)), [undefined, "gave_way", undefined])
  assert.equal((w.sealed.command.status(ids[1]!) as any).sessions[0].exitCode, 0)
})

test("TS-162: one at work, one that asks, one that awaits something and one with a message on its way never give way, however long another waits", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  const [works, asks, awaits, told, quiet] = await Promise.all(["a", "b", "c", "d", "e"].map((x) => running(w, x, { finish: "never", startedBy: COMPUTER }))) as [string, string, string, string, string]
  for (const id of [asks, awaits, told, quiet]) await rests(w, id)
  w.cards.set(asks, resting({ id: asks, state: { kind: "asks_you", by: "ask" } as never }))
  w.cards.set(awaits, resting({ id: awaits, backgroundCommands: { running: 1, cantTell: 0 } }))
  await w.hook(works, "PreToolUse", { tool_name: "Bash" })
  await pass(w, 119_000, 7_000)
  less.gone = 1.75
  await ask(w, "f", { startedBy: COMPUTER })
  // The person writes to one in the very moment it could go.
  await w.sealed.command.tell(told, "And the altos", COMPUTER)
  await pass(w, 40_000)
  assert.deepEqual([works, asks, awaits, told].map((id) => how(w, id)), [undefined, undefined, undefined, undefined])
  assert.equal(how(w, quiet), "gave_way")
})

test("TS-161: under half of what the computer keeps, one that is done gives way at once though nobody waits, and nothing starts", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  await w.begin({ finish: { kind: "never" } })
  await rests(w, SESSION)
  await pass(w, 130_000)
  assert.ok(alive(w, SESSION))
  less.gone = 9.9
  await pass(w, 10_000)
  await until(() => how(w, SESSION) === "gave_way")
  assert.equal(((await ask(w, 1)) as any).queued.for, "memory")
})

test("one whose work is over also gives way to one that waits for a place", LIMIT, async (t) => {
  const { w } = await computer(t, 64, 60, { limit: 1 })
  const id = await running(w, 0, { finish: "never", startedBy: COMPUTER })
  await queued(w, 1)
  await rests(w, id)
  await pass(w, 130_000)
  await until(() => how(w, id) === "gave_way" && w.starts.length === 2 && seen(w).length === 0)
})

test("TS-163: a program ended for want of memory is told to the session and stands on its card; the session goes on, and so do the others", LIMIT, async (t) => {
  const { w, groups } = await computer(t, 64, 60)
  await w.begin()
  await w.begin({ sessionId: SESSION2, folder: w.project(1) })
  const name = `nebrio-box-${SESSION}`
  const agent = { pid: 1, name: "claude", bytes: 0.3 * GB }
  groups.set(name, { usedBytes: 3.9 * GB, stopped: 0, programs: [agent, { pid: 2, name: "ffmpeg", bytes: 3 * GB }] })
  await pass(w, 10_000)
  groups.set(name, { usedBytes: 0.4 * GB, stopped: 1, programs: [agent] })
  await pass(w, 10_000)
  await until(() => room(w)?.memoryStops !== undefined)
  assert.deepEqual([room(w).memoryStops.times, room(w).memoryStops.program.text], [1, "ffmpeg"])
  assert.match(JSON.stringify((await w.hook(SESSION, "PostToolUse", { tool_name: "Bash" })).body), /ffmpeg/)
  assert.ok(alive(w, SESSION) && alive(w, SESSION2))
  assert.equal(room(w, SESSION2).memoryStops, undefined)
})

test("TS-163: when it was the agent itself, that is said as the reason, and with everything it had it can go on", LIMIT, async (t) => {
  const { w, groups } = await computer(t, 64, 60)
  const { has } = await finished(w)
  const name = `nebrio-box-${SESSION}`
  groups.set(name, { usedBytes: 3.9 * GB, stopped: 0, programs: [{ pid: 1, name: "claude", bytes: 3.8 * GB }] })
  await pass(w, 10_000)
  groups.set(name, { usedBytes: 0, stopped: 1, programs: [] })
  w.docker.outOfMemory(name)
  w.docker.containers.delete(name)
  await w.end()
  await until(() => how(w, SESSION) !== undefined && w.record().look !== undefined)
  assert.deepEqual([how(w, SESSION), w.record().overBecause], ["memory_used_up", "memory_used_up"])
  assert.ok(has())
  const back = await w.back()
  assert.ok(back.ok, JSON.stringify(back))
  assert.ok(has())
  await settle()
})

test("TS-153: `nebrio sealed tell` to one that gave way while the internet is off: refused in its words, and it stays as it is; on again it goes on", LIMIT, async (t) => {
  const { w, less } = await computer(t, 16, 11)
  const id = await running(w, 0)
  w.typing = async () => {
    const b: any = await w.back(id)
    return b.ok ? { ok: true } : { ok: false, says: b.refused.says }
  }
  await rests(w, id)
  less.gone = 7.9
  const waits: any = await ask(w, 1)
  assert.equal(waits.queued.for, "memory")
  await pass(w, 130_000)
  await until(() => !alive(w, id) && w.record(id).look !== undefined && how(w, id) === "gave_way")
  await w.sealed.command.remove(waits.queued.waitId, AGENT)
  less.gone = 0
  await w.switches({ internet: false })
  assert.match(refused(await w.sealed.command.tell(id, "Now the plums too", AGENT), 1, "other"), /^It had the internet, and isolated sessions have none/)
  assert.equal(alive(w, id), false)
  await w.switches({ internet: true })
  assert.deepEqual(await w.sealed.command.tell(id, "Now the plums too", AGENT), { ok: true })
  assert.equal(alive(w, id), true)
})
