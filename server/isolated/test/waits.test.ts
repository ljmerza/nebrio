/** What a start in the line may wait for beside a place, the switch for the internet as the line keeps it, and the words of a command about both (PROTOCOL §11.19, §11.20; SAFETY TS-153, TS-154, TS-164). */
import assert from "node:assert/strict"
import { test } from "node:test"
import { AGENT, ask, follow, listOf, pass, presetOf, queued, refused, running, seen } from "./helpers/commands.ts"
import { ASKER, by, COMPUTER, sample, SESSION, SESSION2, until, World } from "./helpers/world.ts"
import { writeCli } from "../../codec/src/index.ts"

const LIMIT = { timeout: 60_000 }
const GB = 1024 ** 3
const DAY = 24 * 60 * 60_000
const inside = (w: World): number => [...w.docker.containers.keys()].filter((n) => /^nebrio-box-[0-9a-f-]{36}$/.test(n)).length
const waitsFor = (w: World): string[] => w.line().waiting.map((x: any) => `${x.place ?? "-"} ${x.name.text} ${x.state.for ?? x.state.kind}`)

test("TS-154: with the switch off a waiting start that needs the internet has no place and holds nobody up; on again it goes, once, before those that came later", LIMIT, async (t) => {
  const w = await World.make(t, { limit: 1 })
  const first = await running(w, 0)
  const needs = await queued(w, 1)
  await queued(w, 2, { noInternet: true })
  const heard = follow(w, needs)
  await w.switches({ internet: false })
  assert.deepEqual(waitsFor(w), ["- Task 1 internet", "1 Task 2 place"])
  assert.equal(heard.at(-1).for, "internet")
  assert.equal(inside(w), 1, "what runs goes on")
  await w.end(first)
  await until(() => w.starts.length === 2)
  assert.match(w.starts.at(-1).first.text, /Task 2$/)
  await pass(w, DAY, 30 * 60_000)
  assert.equal(w.starts.length, 2, "a day long it isn't started, with less neither")
  assert.deepEqual(waitsFor(w), ["- Task 1 internet"])
  // Another server takes up the same line, and the switch is still off.
  await w.restart()
  await pass(w, 10_000)
  assert.deepEqual([w.starts.length, waitsFor(w)], [2, ["- Task 1 internet"]])
  await w.switches({ internet: true })
  await until(() => w.starts.length === 3)
  assert.equal(w.starts.at(-1).facts.network, "internet_only")
  await pass(w, 60_000)
  assert.deepEqual([w.starts.length, w.line().waiting.length], [3, 0])
})

test("TS-153: off, a command without a word about reach gets what there is and hears it; one that names a reach is refused, an agent in the same words however often, and nobody is told or asked", LIMIT, async (t) => {
  const w = await World.make(t, { on: { internet: false } })
  await w.change(listOf("docs", ["docs.example.org"], true))
  await w.change(presetOf("wide", {}, true))
  for (const who of [AGENT, COMPUTER]) {
    const a: any = await ask(w, 0, { startedBy: who })
    assert.deepEqual(a.started.less, { network: "maker_only", clean: "no" })
    writeCli("cli.sealed.started", a.started)
    await w.end(a.started.sessionId)
  }
  const [starts, events, docker] = [w.starts.length, w.events.length, w.docker.calls.length]
  const says = sample("cli.refused~internet-off-here").says
  for (let i = 0; i < 50; i++) for (const x of [{ internet: true }, { reach: ["docs"] }, { sites: ["docs.example.org"] }, { preset: "wide" }] as const) {
    const a = x as Parameters<typeof ask>[2]
    assert.equal(refused(await ask(w, 0, { ...a, yes: true }), 69, "internet_off"), says)
  }
  for (const x of [{ internet: true }, { sites: ["docs.example.org"] }]) refused(await ask(w, 0, { ...x, yes: true, startedBy: COMPUTER }), 69, "internet_off")
  assert.deepEqual([w.starts.length, w.events.length, w.docker.calls.length, w.owner.length], [starts, events, docker, 0])
})

test("TS-153, TS-163: one that had it and gave way isn't brought back with it while it is off, and not with less either until a person says so", LIMIT, async (t) => {
  const w = await World.make(t, {})
  await w.begin({ onCopy: true })
  await w.end()
  await w.switches({ internet: false })
  const no = ((await w.back()) as any).refused
  assert.deepEqual([no.cause, no.field], ["internet_off", "noInternet"])
  assert.equal(inside(w), 0)
  assert.equal(w.record().network, "internet_only")
  const back = await w.back(SESSION, { noInternet: true })
  assert.ok(back.ok, JSON.stringify(back))
  assert.deepEqual([w.record().network, w.record().less], ["less", { network: "maker_only", clean: "no" }])
  await w.end()
  await w.switches({ internet: true })
  assert.ok((await w.back()).ok)
  assert.equal(w.record().network, "less", "for good")
})

test("TS-158: with less free than the computer keeps nothing of the line goes; it waits for room, by name, and goes when there is some", LIMIT, async (t) => {
  const w = await World.make(t, { limit: 1 })
  const first = await running(w, 0)
  await queued(w, 1)
  w.free = 8.4 * GB
  await w.end(first)
  await pass(w, 20_000)
  assert.deepEqual([waitsFor(w), w.starts.length], [["1 Task 1 room"], 1])
  const says = refused(await ask(w, 2), 75, "no_room")
  assert.equal(((await ask(w, 3, { wait: true })) as any).queued.for, "room")
  assert.match(says, /^The disk has 8\.4 GB free, and 10 GB are kept free for the computer\. Nothing was started\./)
  w.free = 100 * GB
  await pass(w, 10_000)
  await until(() => w.starts.length === 2)
  assert.deepEqual(waitsFor(w), ["1 Task 3 place"])
})

test("a place and memory and the internet are said each as what it is, and each is told when it changes", LIMIT, async (t) => {
  const w = await World.make(t, { limit: 1 })
  const first = await running(w, 0)
  const id = await queued(w, 1)
  const heard = follow(w, id)
  w.memory = { totalBytes: 16 * GB, freeBytes: 2 * GB }
  await w.end(first)
  await pass(w, 10_000)
  await w.switches({ internet: false })
  await w.switches({ internet: true })
  await pass(w, 10_000)
  w.memory = { totalBytes: 16 * GB, freeBytes: 12 * GB }
  await pass(w, 10_000)
  await until(() => w.starts.length === 2)
  assert.deepEqual(heard.filter((l) => l.kind === "waiting").map((l) => l.for), ["place", "memory", "internet", "memory"])
  assert.deepEqual(seen(w), [])
})

test("TS-164: an agent may take less of the disk and never more; the owner's own shell may say any size; the rest is the owner's alone", LIMIT, async (t) => {
  const w = await World.make(t, { limit: "no_limit" })
  for (const disk of [11, 50, 1000, "none"] as const) assert.equal(refused(await ask(w, 0, { disk }), 69, "not_yours_to_choose"), sample("cli.refused~more-disk-from-an-agent").says)
  for (const disk of [0, -1, 1.5, 1001, "all"] as never[]) refused(await ask(w, 0, { disk }), 64, "usage")
  const less = await running(w, 0, { disk: 5 })
  assert.deepEqual([w.record(less).disk, w.parts.get(less)!.sealedRun.room.disk], [{ kind: "up_to", gb: 5 }, { kind: "up_to", gb: 5 }])
  const more = await running(w, 1, { disk: "none", startedBy: COMPUTER })
  assert.deepEqual(w.record(more).disk, { kind: "no_limit" })

  const c = w.sealed.command
  const was = w.storage.settings.isolatedRoom(0)
  for (const who of [AGENT, { kind: "nobody" } as never, undefined as never]) {
    refused(await c.room(who, { kind: "disk", size: { kind: "no_limit" } }), 77, "from_an_agent")
    refused(await c.room(who, { kind: "memory", size: { kind: "up_to", gb: 16 } }), 77, "from_an_agent")
    refused(await c.moreRoom(less, { kind: "up_to", gb: 50 }, who), 77, "from_an_agent")
    refused(c.left(who), 77, "from_an_agent")
  }
  assert.deepEqual([w.storage.settings.isolatedRoom(0), w.record(less).disk], [was, { kind: "up_to", gb: 5 }])
  assert.ok((await c.room(AGENT)).ok, "how it stands may be read")

  const set: any = await c.room(COMPUTER, { kind: "disk", size: { kind: "up_to", gb: 20 } })
  assert.deepEqual([set.already, set.room.disk, set.room.internet], [false, { kind: "up_to", gb: 20 }, true])
  writeCli("cli.sealed.room", set.room)
  assert.equal(((await c.room(COMPUTER, { kind: "disk", size: { kind: "up_to", gb: 20 } })) as any).already, true)
  refused(await c.room(COMPUTER, { kind: "disk", size: { kind: "up_to", gb: 0 } }), 64, "usage")
  assert.deepEqual(await c.moreRoom(less, { kind: "up_to", gb: 50 }, COMPUTER), { ok: true, already: false })
  assert.deepEqual(w.record(less).disk, { kind: "up_to", gb: 50 })
  refused(await c.moreRoom("no-such", { kind: "up_to", gb: 50 }, COMPUTER), 1, "not_found")
  const left: any = c.left(COMPUTER)
  writeCli("cli.sealed.left", left.report)
  // A size for all is told to every device, as the whole of the settings is.
  assert.ok(w.settingsTold.length > 0)
})

test("what an agent is told it may choose says how much of the disk; with no limit for all it says none", LIMIT, async (t) => {
  const w = await World.make(t, {})
  const r: any = await w.sealed.command.choices(AGENT, w.folder)
  assert.deepEqual(r.mostDisk, { kind: "up_to", gb: 10 })
  writeCli("cli.sealed.choices", r)
  assert.equal(((await w.sealed.command.choices(COMPUTER, w.folder)) as any).mostDisk, undefined)
  await w.sealed.command.room(COMPUTER, { kind: "disk", size: { kind: "no_limit" } })
  assert.equal(((await w.sealed.command.choices(AGENT, w.folder)) as any).mostDisk, undefined)
  await running(w, 0, { disk: 50 })
})

test("whoever asked for one that waits takes only their own out, whatever it waits for", LIMIT, async (t) => {
  const w = await World.make(t, { limit: 1 })
  await running(w, 0)
  const id = await queued(w, 1)
  await w.switches({ internet: false })
  assert.equal(((await w.sealed.command.remove(id, by("another"))) as any).exitCode, 77)
  assert.deepEqual(await w.sealed.command.remove(id, by(ASKER)), { ok: true, already: false })
  assert.equal(w.line().waiting.length, 0)
})

test("TS-153: after /clear: the conversation has another id, and it isn't brought back with the internet by that one either while it is off", LIMIT, async (t) => {
  const w = await World.make(t, {})
  await w.begin({ onCopy: true })
  await w.clear(SESSION, SESSION2)
  assert.equal(inside(w), 1, "what runs goes on")
  await w.end(SESSION2)
  await w.switches({ internet: false })
  for (const id of [SESSION2]) assert.equal(((await w.back(id)) as any).refused?.cause, "internet_off", id)
  assert.equal(inside(w), 0)
  assert.ok((await w.back(SESSION2, { noInternet: true })).ok)
  await w.clear(SESSION2, "7d1c0f1e-2222-4333-8444-555566667777")
  assert.deepEqual([w.record("7d1c0f1e-2222-4333-8444-555566667777").less.network, w.record(SESSION2).less.network], ["maker_only", "maker_only"])
})

test("TS-153: Codex: started without a word of the internet it is held to its maker's names, one that asks for more is refused, and one that had it isn't brought back with it", LIMIT, async (t) => {
  const w = await World.make(t, { codex: true, on: { homeNetwork: true } })
  await w.begin({ agent: "codex" })
  await w.end()
  await w.switches({ internet: false })
  for (const o of [{}, { network: "home_network" as const }]) assert.equal(((await w.start({ agent: "codex", sessionId: SESSION2, ...o })) as any).refused?.cause, "internet_off")
  assert.equal(((await w.back()) as any).refused?.cause, "internet_off")
  assert.equal(inside(w), 0)
  const r = await w.begin({ agent: "codex", sessionId: SESSION2, network: "less", less: { network: "maker_only", clean: "no" } })
  assert.equal(w.record(r.sessionId).less.network, "maker_only")
})
