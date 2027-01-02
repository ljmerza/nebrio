/** The person's presets, lists and limits for isolated sessions (`isolated_choices.change`): what gives agents more needs a yes to exactly what was shown, and ends with the device that gave it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { PHONE, PHONE2, sample, until, World } from "./helpers/world.ts"
import { AGENT, ask, listOf, noInternet, presetOf, queued, refused, running } from "./helpers/commands.ts"

const now = (w: World): any => w.last("isolated_choices_changed").choices
const change = (w: World, c: unknown, yes: string[] = [], basedOn = now(w).revision, device = PHONE): Promise<any> => w.ask("isolated_choices.change", { basedOn, change: c }, { yes, device })
const WIDER = ["isolated_wider"]

test("as it begins: two lists, nothing for agents, and copies are never thrown away by themselves", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { revision: _a, ...c } = now(w)
  const { revision: _b, ...s } = sample("isolated_choices_changed~as-it-begins").choices
  assert.deepEqual({ ...c, lists: c.lists.map((l: any) => [l.listId, l.agentsMay]) }, { ...s, lists: s.lists.map((l: any) => [l.listId, l.agentsMay]) })
  assert.ok(c.lists.every((l: any) => !l.agentsMay))
})

test("each sample of a change is taken as it stands, and its answer is the contract's", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const [own, fonts] = [w.project(1), w.project(2)]
  const put = (name: string): any => JSON.parse(JSON.stringify(sample(`isolated_choices.change.${name}`).change).replaceAll("/home/priya/code/choirbook", own).replaceAll("/home/priya/code/shared-fonts", fonts))
  const no = (name: string): any => sample(`isolated_choices.change.answer~${name}`).refused
  const [preset, list] = [put("request"), put("request~list")]
  const p0 = await change(w, preset, WIDER)
  assert.deepEqual(p0.ok, sample("isolated_choices.change.answer").ok, JSON.stringify(p0))
  assert.deepEqual((await change(w, preset, WIDER)).ok, { done: true, already: true })
  const p = now(w).presets[0]
  assert.deepEqual([p.what, p.setBy, p.forFolder, p.agentsMay], [preset.what, { kind: "device", deviceId: PHONE, deviceName: "Priya's phone" }, own, true])

  // The preset uses the list: the question names every place and the preset.
  await w.change({ ...list, places: ["docs.python.org"], agentsMay: false })
  await w.change({ ...preset, what: { ...preset.what, less: { ...preset.what.less, places: { lists: ["ls-docs"], names: [] } } } })
  const wide = (await change(w, list)).refused
  const s = no("wider-for-agents")
  assert.deepEqual([wide.cause, wide.says, wide.confirmation.kind, wide.confirmation.says, wide.confirmation.warning], [s.cause, s.says, s.confirmation.kind, s.confirmation.says, s.confirmation.warning])

  await w.change(put("request~old-copies"))
  assert.equal(now(w).oldCopiesAfterDays, 14)
  assert.ok((await change(w, put("request~old-copies-never"))).ok)
  assert.equal(now(w).oldCopiesAfterDays, undefined)

  await w.change(listOf("packages", ["magpie.example.com"], true))
  assert.ok((await change(w, put("request~list-as-it-came"))).ok)
  const packages = now(w).lists.find((l: any) => l.listId === "packages")
  assert.deepEqual([packages.places.some((x: any) => x.name === "registry.npmjs.org"), packages.places.some((x: any) => x.name === "magpie.example.com"), packages.agentsMay], [true, false, false])
  assert.equal((await change(w, put("request~agents-minutes"), WIDER)).ok?.done, true)

  for (const [name, c, basedOn] of [
    ["changed-meanwhile", { kind: "agents_most_minutes", minutes: 61 }, "ch-old"], ["home-network-for-agents", { ...preset, what: { network: "home_network", readFolders: [] } }, undefined], ["sites-of-anybody", { ...list, places: ["*.github.io"] }, undefined],
  ] as const) assert.deepEqual((await change(w, c, WIDER, basedOn)).refused, no(name))
  for (let i = now(w).presets.length; i < 50; i++) await w.change(presetOf(`p-${i}`, {}, false))
  assert.deepEqual((await change(w, presetOf("one-more", {}, false))).refused, no("too-many"))
})

test("TS-65: a yes is good for the one change that was shown, on the one device, and not once anything else changed", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const wide = listOf("x", ["docs.example.org"], true)
  const at = now(w).revision
  const q = (await change(w, wide)).refused.confirmation
  assert.equal(q.kind, "isolated_wider")
  assert.match(q.says, /docs\.example\.org/)
  const send = (c: unknown, device: string): Promise<any> => w.ask("isolated_choices.change", { basedOn: at, change: c, confirmed: [q.id] }, { device })
  assert.equal((await send(listOf("x", ["docs.example.org", "magpie.example.com"], true), PHONE)).refused.cause, "needs_confirmation")
  assert.equal((await send(wide, PHONE2)).refused.cause, "needs_confirmation")
  assert.equal(now(w).lists.length, 2)

  await w.change(listOf("x", ["magpie.example.com"], true), { device: PHONE2 })
  assert.equal((await change(w, wide, WIDER, at)).refused.cause, "stale")
  assert.deepEqual(now(w).lists.at(-1).places.map((p: any) => p.name), ["magpie.example.com"])
  // Two in the same moment: only one of them.
  const rev = now(w).revision
  const two = await Promise.all(["one", "two"].map((n) => change(w, listOf("x", [`${n}.example.org`], true), WIDER, rev)))
  assert.deepEqual(two.map((r) => r.refused?.cause ?? "ok").sort(), ["ok", "stale"])
})

test("TS-65: a yes is asked for whatever gives agents more, and for nothing else", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const [x, y] = [w.project(1), w.project(2)]
  const less = (names: string[], more: object = {}, inLess: object = {}): any => JSON.parse(JSON.stringify({
    network: "less", less: { network: "places", clean: "own_left_out", tools: ["search"], places: { lists: [], names }, ...inLess }, readFolders: [x], onCopy: true, minutes: 30, finish: { kind: "after", minutes: 10 }, ...more,
  }))
  const a = ["a.example.org"]
  const base = presetOf("p", less(a), true, { forFolder: x })
  const asks = async (c: unknown): Promise<boolean> => {
    const r = await change(w, c)
    assert.ok(r.ok || r.refused.cause === "needs_confirmation", JSON.stringify(r))
    return !r.ok
  }
  const again = async (): Promise<void> => {
    if (now(w).presets.some((p: any) => p.presetId === "p")) await w.change({ kind: "remove_preset", presetId: "p" })
    await w.change(base)
  }
  await w.change(listOf("open", ["o.example.org"], true))
  for (const [what, v, wider] of [
    ["a place", less(["a.example.org", "b.example.org"]), true], ["a list", less([], {}, { places: { lists: ["open"], names: a } }), true], ["the internet", less([], { network: "internet_only", less: undefined }), true],
    ["a folder", less(a, { readFolders: [x, y] }), true], ["the folder itself", less(a, { onCopy: undefined }), true], ["minutes", less(a, { minutes: 31 }), true], ["no end of its own", less(a, { minutes: undefined }), true],
    ["later", less(a, { finish: { kind: "after", minutes: 11 } }), true], ["never", less(a, { finish: { kind: "never" } }), true], ["a browser", less(a, { browser: true }), true],
    ["not clean", less(a, {}, { clean: "no" }), true], ["a tool", less(a, {}, { tools: ["search", "mail"] }), true], ["every tool", less(a, {}, { tools: undefined }), true],
    ["no internet", less([], {}, { network: "maker_only", places: undefined }), false], ["no folder", less(a, { readFolders: [] }), false], ["fewer minutes", less(a, { minutes: 10 }), false],
    ["sooner", less(a, { finish: { kind: "after", minutes: 1 } }), false], ["no tools", less(a, {}, { tools: [] }), false], ["cleaner", less(a, {}, { clean: "project_left_out_too" }), false],
  ] as const) {
    await again()
    assert.equal(await asks({ ...base, what: v }), wider, what)
  }
  await again()
  const { forFolder: _f, ...everywhere } = base as any
  assert.equal(await asks(everywhere), true, "for every project")
  assert.equal(await asks({ ...base, forFolder: y }), true, "for another project")
  assert.equal(await asks({ ...base, agentsMay: false }), false)
  assert.equal(await asks(base), true, "given again")
  // A list agents may not name, used by a preset they may.
  await w.change(listOf("quiet", ["q.example.org"], false))
  assert.equal(await asks(listOf("quiet", ["q.example.org", "r.example.org"], false)), false)
  await w.change(presetOf("uses", less([], {}, { clean: "no", places: { lists: ["quiet"], names: [] } }), true))
  assert.equal(await asks(listOf("quiet", ["q.example.org", "r.example.org", "s.example.org"], false)), true)
  assert.equal(await asks(listOf("open", ["o.example.org"], true, { forFolder: x })), false)
  assert.equal(await asks(listOf("open", ["o.example.org"], true)), true)
  await w.change({ kind: "agents_most_minutes", minutes: 60 })
  assert.equal(await asks({ kind: "agents_most_minutes", minutes: 59 }), false)
  assert.equal(await asks({ kind: "agents_most_minutes", minutes: 61 }), true)
})

test("what is no place, no name, or never to be read is refused, each saying which", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const wrong = async (c: unknown, cause: string, field: string): Promise<void> => {
    const r = await change(w, c, WIDER)
    assert.deepEqual([r.refused?.cause, r.refused?.field], [cause, field], JSON.stringify([c, r]))
  }
  for (const p of ["localhost", "10.61.0.1", "[::1]", "2130706433", "example", "EXAMPLE.org/x", "nas.local", "*.com", "*.co.uk", "a..b.org"]) await wrong(listOf("l", [p], false), "invalid", "change.places")
  await wrong(listOf("l", [], false), "invalid", "change.places")
  await wrong({ ...listOf("l", ["a.example.org"], false), name: "Packages" }, "invalid", "change.name")
  await wrong({ ...listOf("l", ["a.example.org"], false), name: "two\nlines" }, "invalid", "change.name")
  await wrong(listOf("l", ["a.example.org"], false, { forFolder: "/not/there" }), "invalid", "change.forFolder")
  await wrong(presetOf("p", { readFolders: ["/not/there"] }, false), "invalid", "change.what.readFolders")
  const places = (v: object): Record<string, unknown> => ({ network: "less", less: { network: "places", clean: "no", places: { lists: [], names: [], ...v } } })
  await wrong(presetOf("p", places({ lists: ["none"] }), false), "invalid", "change.what.less.places.lists")
  await wrong(presetOf("p", places({ names: ["*.example.org"] }), false), "invalid", "change.what.less.places.names")
  // The person's own preset may name the agent's folder and this server's, an agent's never.
  for (const f of [path.join(w.home, ".claude"), w.state]) await wrong(presetOf("p", { readFolders: [f] }, true), "forbidden", "change.agentsMay")
})

test("a preset whose list or folder is gone says so and starts nothing", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.change(listOf("Docs", ["a.example.org"], true))
  await w.change(presetOf("p", { network: "less", less: { network: "places", clean: "no", places: { lists: ["Docs"], names: [] } } }, true))
  await w.change({ kind: "remove_list", listId: "Docs" })
  assert.equal(now(w).presets[0].broken, 'The list "Docs" it names is gone.')
  refused(await ask(w, 1, { preset: "p" }), 64, "usage")
  const f = w.project("quince-shed")
  await w.change(presetOf("q", { readFolders: [f] }, true))
  fs.renameSync(f, `${f}-gone`)
  refused(await ask(w, 1, { preset: "q" }), 64, "usage")
  assert.equal(w.starts.length, 0)
})

test("TS-66: what a removed device gave agents ends with it, also for what waits, and only that", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const two = { device: PHONE2 }
  assert.equal(now(w).agentsMostMinutes, 240, "at first, and the most there is")
  await w.change(listOf("theirs", ["a.example.org"], true), two)
  await w.change(listOf("other", ["b.example.org"], true))
  await w.change(presetOf("p", {}, true), two)
  await w.change({ kind: "agents_most_minutes", minutes: 60 })
  await w.change({ kind: "agents_most_minutes", minutes: 120 }, two)
  await w.change({ kind: "old_copies", days: 14 }, two)
  const first = await running(w, 0)
  await queued(w, 1, { reach: ["theirs"], minutes: 30 })
  await queued(w, 2, { reach: ["other"], minutes: 30 })
  await queued(w, 3, { preset: "p", minutes: 30 })
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  const c = now(w)
  assert.deepEqual([c.lists.filter((l: any) => l.agentsMay).map((l: any) => l.listId), c.presets[0].agentsMay, c.oldCopiesAfterDays], [["other"], false, undefined])
  assert.equal(c.agentsMostMinutes, 30)
  assert.equal(c.lists.find((l: any) => l.listId === "theirs").places[0].name, "a.example.org", "it stays the person's")
  await w.end(first)
  await until(() => w.starts.length === 2)
  await w.ok("sealed.limit.set", { limit: { kind: "up_to", count: 3 } })
  await w.sealed.command.stop(w.told.at(-1)!.sessionId, AGENT)
  const says = (): any[] => w.line()!.waiting.map((x: any) => [x.name.text, x.state.kind, x.state.why])
  await until(() => says().every((x) => x[1] === "could_not_start"))
  assert.deepEqual(says(), [["Task 1", "could_not_start", "choice_gone"], ["Task 3", "could_not_start", "choice_gone"]])
  assert.equal((w.line()!.waiting[0]!.state as any).says, sample("sealed_line_changed~choice-gone").line.waiting[1].state.says.replace("Packages", "theirs"))
  await w.restart()
  assert.deepEqual(now(w).lists.filter((l: any) => l.agentsMay).map((l: any) => l.listId), ["other"])
})

test("a list lowered at the computer stays the device's that gave it, and goes with it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.change(listOf("theirs", ["a.example.org", "b.example.org"], true), { device: PHONE2 })
  assert.ok((await w.sealed.command.change({ kind: "put_list", name: "theirs", places: ["a.example.org"] }, { kind: "computer" }, true)).ok)
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  assert.equal(now(w).lists.find((l: any) => l.listId === "theirs").agentsMay, false)
})

test("TS-52: a removed device that shut the internet to agents leaves it shut", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.storage.settings.setAgentsNoInternet(true, { deviceId: PHONE2 })
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  refused(await ask(w, 1), 69, "internet_off")
  await w.restart()
  refused(await ask(w, 1), 69, "internet_off")
  await noInternet(w, false)
  await running(w, 1)
})

test("a change the disk refuses is said, and nothing of it holds", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.change(listOf("mine", ["docs.example.org"], true))
  const was = now(w)
  w.step = (what) => {
    if (what.includes("isolated-choices")) throw Object.assign(new Error("no room"), { code: "ENOSPC" })
  }
  const r = await change(w, listOf("mine", ["docs.example.org", "c.example.org"], true), WIDER)
  w.step = null
  assert.equal(r.refused.cause, "server_broke")
  assert.deepEqual(now(w), was)
})

test("a word nobody knows in a preset is refused, each saying which: no device could be told of it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const { revision } = w.last("isolated_choices_changed").choices
  for (const [field, what] of [
    ["network", { network: "everything" }], ["less.network", { network: "less", less: { network: "neighbours", clean: "own_left_out" } }], ["less.clean", { network: "less", less: { network: "maker_only", clean: "spotless" } }],
    ["image", { image: "mine" }],
  ] as const) {
    const r = await w.no("isolated_choices.change", { basedOn: revision, change: { kind: "put_preset", presetId: "p", name: "p", what: { network: "internet_only", readFolders: [], ...what }, agentsMay: false } })
    assert.deepEqual([r.cause, r.field], ["invalid", `change.what.${field}`])
  }
  assert.equal(w.last("isolated_choices_changed").choices.revision, revision)
})
