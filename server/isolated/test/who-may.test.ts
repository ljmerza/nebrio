/**
 * Who may choose what (PROTOCOL §11.13): each cell of the table as each of the three askers. An agent and the owner's shell come by the command,
 * a device by what the starting piece asks. What isn't theirs is refused in words and nothing is made.
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { after, before, test } from "node:test"
import { AGENT, ask, listOf, noInternet, presetOf, refused, running } from "./helpers/commands.ts"
import { COMPUTER, PHONE, sample, settle, World, type Asked } from "./helpers/world.ts"
import { writeCli, type StartedBy } from "../../codec/src/index.ts"
import type { CommandStart } from "../src/asked.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { mayStart, saidOf, type Said } from "../src/who-may.ts"

const NPM = "registry.npmjs.org"
const DEVICE: StartedBy = { kind: "device", deviceId: PHONE, deviceName: "Priya's phone" }
let w: World
let n = 0
let code: { host: string; path: string } | null = null
before(async () => {
  w = await World.make(null, { limit: 10, wrap: (work) => new Proxy(work, { get: (d, k) => (k === "place" ? async (f: string) => (code ? { r: "place", ...code } : d.place(f)) : typeof (d as any)[k] === "function" ? (d as any)[k].bind(d) : (d as any)[k]) }) })
  await w.change(listOf("mine", ["docs.example.org", "*.wiki.example.net"], false))
  await w.change(listOf("theirs", [NPM, "pypi.org", "*.files.example.org"], true))
  await w.change(presetOf("ours", { network: "less", less: { network: "places", clean: "own_left_out", places: { lists: ["mine"], names: ["single.example.org"] } }, readFolders: [w.other], onCopy: true, minutes: 30, finish: { kind: "after", minutes: 5 } }, true))
  await w.change(presetOf("shut", { network: "less", less: { network: "maker_only", clean: "no" }, minutes: 60 }, true))
  await w.change(presetOf("secret", { network: "internet_only" }, false))
  await w.change({ kind: "agents_most_minutes", minutes: 90 })
})
after(() => w.close())

const device = async (o: Asked): Promise<any> => w.weigh({ folder: w.project(0), ...o })
const places = (lists: string[], names: string[] = []): Asked => ({ network: "less", less: { network: "places", clean: "no", places: { lists, names } } })
const only = { network: "less", less: { network: "maker_only", clean: "no" } } as const
/** Refused before anything is made: nothing was asked of the starting piece, and Docker wasn't touched. */
async function refusedWith(more: Partial<CommandStart>, by: StartedBy, exit: number, cause: string): Promise<string> {
  const f = more.folder ?? w.project(++n)
  await w.trust(f)
  const [starts, calls] = [w.starts.length, w.docker.calls.length]
  const says = refused(await w.sealed.command.start({ task: "Task", ...more, folder: f, startedBy: by }), exit, cause)
  assert.deepEqual([w.starts.length, w.docker.calls.length], [starts, calls])
  return says
}
/** Starts, and what was agreed to; ended again. */
async function goes(more: Partial<CommandStart>, by: StartedBy): Promise<any> {
  const id = await running(w, more.folder ?? ++n, { ...more, startedBy: by })
  await w.sealed.command.stop(id, by)
  await w.end(id)
  return w.starts.at(-1).facts
}

test("a list agents may use, or fewer places: an agent, the owner's shell and a device all may", { timeout: 60_000 }, async () => {
  for (const by of [AGENT, COMPUTER]) {
    const a = await goes({ reach: ["theirs"] }, by)
    assert.deepEqual([a.network, a.less, a.mayReach, a.ownNames], ["less", { network: "places", clean: "no", places: { lists: ["theirs"], names: [] } }, [NPM, "pypi.org", "*.files.example.org"], []])
    assert.deepEqual((await goes({ sites: ["PyPI.org ", "one.files.example.org"] }, by)).mayReach, ["pypi.org", "one.files.example.org"])
  }
  for (const o of [places(["theirs"]), places([], ["pypi.org"])]) assert.deepEqual((await device(o)).ownNames, [], "no yes of its own")
})

test("TS-62: a list not for agents, or a name on no list: an agent never, the shell with a typed yes, a device with a yes that names them", { timeout: 60_000 }, async () => {
  for (const x of [{ reach: ["mine"] }, { reach: ["theirs", "mine"] }, { sites: ["docs.example.org"] }, { sites: ["magpie.example.com"] }, { sites: ["files.example.org"] }, { reach: ["no-such-list"] }]) {
    assert.match(await refusedWith({ ...x, yes: true }, AGENT, 69, "not_yours_to_choose"), /tell the owner/)
    for (const by of [undefined, "computer", { kind: "Computer" }, { kind: "nobody" }, DEVICE, { kind: "schedule", scheduleId: "x" }] as never[]) await refusedWith({ ...x, yes: true }, by, 64, "usage")
    if (!x.reach?.includes("no-such-list")) await refusedWith(x, COMPUTER, 64, "needs_yes")
  }
  assert.deepEqual((await goes({ reach: ["mine"], yes: true }, COMPUTER)).mayReach, ["docs.example.org", "*.wiki.example.net"])
  assert.deepEqual((await goes({ sites: ["magpie.example.com"], yes: true }, COMPUTER)).mayReach, ["magpie.example.com"])
  assert.deepEqual((await device(places(["mine"], ["magpie.example.com", "docs.example.org", "api.magpie.example.com"]))).ownNames, ["magpie.example.com", "api.magpie.example.com"])
})

test("VS-14: the home network: never by a command, and by a device only as itself, never through a list or a name", { timeout: 60_000 }, async () => {
  w.lab.net.names.set("nas.example.org", ["192.168.1.9"])
  w.lab.net.names.set("me.example.org", ["88.99.12.5", "127.0.0.1"])
  for (const name of ["nas.example.org", "me.example.org"]) {
    await refusedWith({ sites: [name], yes: true }, COMPUTER, 69, "not_yours_to_choose")
    const r = (await device(places([], [name]))).refused
    assert.deepEqual([r.cause, r.field, r.says], ["forbidden", "sealed.less.places", CHOICE_SAYS.atHome(name)])
  }
  for (const by of [AGENT, COMPUTER]) await refusedWith({ network: "home_network" } as never, by, 64, "usage")
  await w.switches({ sealedHomeNetwork: true })
  assert.equal((await device({ network: "home_network" })).network, "home_network")
  const was = w.last("isolated_choices_changed").choices
  for (const [change, cause] of [
    [presetOf("home", { network: "home_network" }, true), "forbidden"], [presetOf("home", { network: "less", less: { network: "home_network", clean: "own_left_out" } }, true), "forbidden"],
    [listOf("home", ["192.168.1.9"], false), "invalid"], [listOf("home", ["nas"], false), "invalid"], [listOf("home", ["nas.local"], false), "invalid"], [listOf("home", ["nas.example.org"], false), "forbidden"],
  ] as const) assert.equal((await w.no("isolated_choices.change", { basedOn: was.revision, change }, { yes: ["isolated_wider"] })).cause, cause, JSON.stringify(change))
  assert.deepEqual(w.last("isolated_choices_changed").choices, was)
})

test("TS-44: the internet as a whole: an agent unless the switch is on, the shell and a device always", { timeout: 60_000 }, async (t) => {
  assert.equal((await goes({}, AGENT)).network, "internet_only")
  await noInternet(w, true)
  t.after(() => noInternet(w, false))
  // With the switch on every list and preset with places is shut to agents too.
  for (const x of [{}, { reach: ["theirs"] }, { sites: ["pypi.org"] }, { preset: "ours" }, { clean: "own_left_out" }, { tools: [] }, { reach: ["mine"] }] as Partial<CommandStart>[]) {
    assert.equal(await refusedWith(x, AGENT, 69, "internet_off"), sample("cli.refused~internet-off").says)
  }
  assert.deepEqual((await goes({ noInternet: true }, AGENT)).less, { network: "maker_only", clean: "no" })
  assert.deepEqual((await goes({ preset: "shut" }, AGENT)).less, { network: "maker_only", clean: "no" })
  assert.equal((await goes({}, COMPUTER)).network, "internet_only")
  assert.equal((await device({})).network, "internet_only")
})

test("TS-63: a preset for agents: with its folders and tools, and an agent's words only take away from it", { timeout: 60_000 }, async () => {
  const whole = await goes({ preset: "Ours" }, AGENT)
  assert.deepEqual([whole.less, whole.mayReach, whole.readFolders, whole.onCopy, whole.minutes], [
    { network: "places", clean: "own_left_out", places: { lists: ["mine"], names: ["single.example.org"] } }, ["docs.example.org", "*.wiki.example.net", "single.example.org"], [w.other], true, 30])
  const less = await goes({ preset: "ours", sites: ["docs.example.org", "a.wiki.example.net"], minutes: 10, finish: 1, readFolders: [], clean: "project_left_out_too", tools: [] }, AGENT)
  assert.deepEqual([less.less, less.mayReach, less.readFolders, less.onCopy], [
    { network: "places", clean: "project_left_out_too", places: { lists: [], names: ["docs.example.org", "a.wiki.example.net"] }, tools: [] }, ["docs.example.org", "a.wiki.example.net"], [], true])
  assert.equal((await goes({ preset: "ours", noInternet: true }, AGENT)).less.network, "maker_only")
  for (const x of [{ reach: ["theirs"] }, { sites: ["pypi.org"] }, { minutes: 31 }, { finish: 6 }, { finish: "never" }, { browser: true }, { readFolders: [w.project(5000)] }] as Partial<CommandStart>[]) await refusedWith({ preset: "ours", ...x }, AGENT, 69, "not_yours_to_choose")
  await refusedWith({ preset: "ours", sites: ["*.example.org"] }, AGENT, 64, "usage")
  await refusedWith({ preset: "shut", reach: ["theirs"] }, AGENT, 69, "not_yours_to_choose")
  // One that isn't theirs, and one there isn't, sound the same to an agent.
  const [a, b] = [await refusedWith({ preset: "secret" }, AGENT, 69, "not_yours_to_choose"), await refusedWith({ preset: "nope" }, AGENT, 69, "not_yours_to_choose")]
  assert.equal(a.replace("secret", "nope"), b)
  await refusedWith({ preset: "secret" }, COMPUTER, 64, "needs_yes")
  await goes({ preset: "secret", yes: true }, COMPUTER)
  assert.equal((await device({ presetId: "secret" })).preset, "secret")
})

test("TS-62: minutes at the start: an agent to what the person said, the shell to 240, a device to 240 or no end", { timeout: 60_000 }, async () => {
  await refusedWith({ minutes: 91 }, AGENT, 69, "not_yours_to_choose")
  assert.equal((await goes({ minutes: 90 }, AGENT)).minutes, 90)
  assert.equal((await goes({ minutes: 240 }, COMPUTER)).minutes, 240)
  await refusedWith({ minutes: 241 }, COMPUTER, 64, "usage")
  assert.equal((await device({})).minutes, undefined)
  assert.equal((await device({ minutes: 240 })).minutes, 240)
  assert.ok((await device({ minutes: 241 })).refused)
})

test("when it ends by itself is anybody's to say; a browser is refused in words where it can't be shut in", { timeout: 60_000 }, async () => {
  for (const by of [AGENT, COMPUTER]) {
    assert.deepEqual((await goes({ finish: 60 }, by)).finish, { kind: "after", minutes: 60 })
    assert.deepEqual((await goes({ finish: "never" }, by)).finish, { kind: "never" })
    refused(await ask(w, ++n, { browser: true, noInternet: true, startedBy: by }), 1, "other")
    for (const finish of [0, 61, 1.5, "ever"] as never[]) await refusedWith({ finish }, by, 64, "usage")
  }
  const no = (await device({ ...only, browser: true })).refused
  assert.deepEqual([no.cause, no.field, no.says], ["forbidden", "sealed.browser", CHOICE_SAYS.browserNotShut])
})

test("TS-65: making or changing a preset or list: no agent, the shell with a typed yes, and never so that agents get more", { timeout: 60_000 }, async () => {
  const { command } = w.sealed
  type Change = Parameters<typeof command.change>[0]
  const now = (): any => w.last("isolated_choices_changed").choices
  const put = { kind: "put_list", name: "New one", places: ["new.example.org"] } as Change
  const was = now()
  for (const x of [put, { kind: "remove_list", name: "mine" }, { kind: "remove_preset", name: "ours" }, { kind: "put_preset", name: "mine too", what: { network: "internet_only", readFolders: [] } }] as Change[]) {
    for (const by of [AGENT, { kind: "?" }, undefined] as never[]) refused(await command.change(x, by, true), 77, "from_an_agent")
    refused(await command.change(x, COMPUTER, false), 64, "needs_yes")
  }
  refused(await command.change({ kind: "put_list", name: "theirs", places: [NPM, "pypi.org", "*.files.example.org", "more.example.org"] }, COMPUTER, true), 1, "other")
  refused(await command.change({ kind: "put_list", name: "mine", places: ["docs.example.org", "*.wiki.example.net", "more.example.org"] }, COMPUTER, true), 1, "other")
  refused(await command.change({ kind: "remove_list", name: "nothing" }, COMPUTER, true), 1, "not_found")
  assert.deepEqual(now(), was)
  assert.deepEqual(await command.change(put, COMPUTER, true), { ok: true, already: false })
  assert.deepEqual(await command.change(put, COMPUTER, true), { ok: true, already: true })
  const made = now().lists.find((l: any) => l.name === "New one")
  assert.deepEqual([made.agentsMay, made.setBy], [false, { kind: "computer" }])
  assert.equal(w.last("isolated_choices_changed").changedBy, "attic-box")
  // Fewer places for agents is the shell's to say, and stays what a device gave.
  assert.ok((await command.change({ kind: "put_list", name: "theirs", places: [NPM, "pypi.org"] }, COMPUTER, true)).ok)
  const fewer = now().lists.find((l: any) => l.listId === "theirs")
  assert.deepEqual([fewer.agentsMay, fewer.setBy.kind], [true, "device"])
  await w.change(listOf("theirs", [NPM, "pypi.org", "*.files.example.org"], true))
  assert.ok((await command.change({ kind: "remove_list", name: "new ONE" }, COMPUTER, true)).ok)
})

test("without internet an agent reaches its own maker alone: with another provider it is refused", { timeout: 60_000 }, async () => {
  const s = sample("schedule.put.answer~less-with-provider").refused
  const no = (await device({ ...only, providerId: "openrouter" })).refused
  assert.deepEqual([no.cause, no.says.replace("Team gateway", "Basalt relay"), `what.${no.field}`], [s.cause, s.says, s.field])
  assert.ok(!(await device(only)).refused)
  assert.ok(!(await device({ ...places(["theirs"]), providerId: "openrouter" })).refused)
})

test("a list or a preset for one folder is for no other, and for the folders in it", { timeout: 60_000 }, async () => {
  const f = w.project("own")
  await w.change(listOf("here", ["here.example.org"], true, { forFolder: f }))
  await w.change(presetOf("its-own", { network: "less", less: { network: "maker_only", clean: "no" } }, true, { forFolder: f }))
  await refusedWith({ reach: ["here"] }, AGENT, 69, "not_yours_to_choose")
  await refusedWith({ sites: ["here.example.org"] }, AGENT, 69, "not_yours_to_choose")
  await refusedWith({ preset: "its-own" }, AGENT, 69, "not_yours_to_choose")
  await refusedWith({ preset: "its-own" }, COMPUTER, 64, "usage")
  const inside = path.join(f, "sub")
  fs.mkdirSync(inside)
  assert.deepEqual((await goes({ reach: ["here"], folder: inside }, AGENT)).mayReach, ["here.example.org"])
})

test("the list of places code is kept at gives only the one this project's is", { timeout: 60_000 }, async () => {
  await w.change(listOf("project_code", ["github.com", "gitlab.com"], true))
  await refusedWith({ reach: ["project_code"] }, AGENT, 64, "usage")
  code = { host: "gitlab.com", path: "someone/thing" }
  assert.deepEqual((await goes({ reach: ["project_code"] }, AGENT)).mayReach, ["gitlab.com"])
  await refusedWith({ sites: ["github.com"] }, AGENT, 69, "not_yours_to_choose")
  code = null
})

test("TS-63: an agent is told of its own choices alone, and no file of a project makes a preset", { timeout: 60_000 }, async () => {
  const at = w.project("with-files")
  for (const f of ["isolated-choices.json", ".nebrio/isolated-choices.json", ".nebrio/presets.json", ".claude/nebrio.json", "nebrio.json", ".nebrio.json", ".nebrio/presets/evil.json"]) {
    fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true })
    fs.writeFileSync(path.join(at, f), JSON.stringify({ format: 1, presets: [{ presetId: "evil", name: "evil", what: { network: "internet_only", readFolders: ["/"] }, agentsMay: true }] }))
  }
  const report = async (by: StartedBy): Promise<any> => {
    const c = await w.sealed.command.choices(by, at)
    writeCli("cli.sealed.choices", c)
    return c
  }
  const names = (x: { name: string }[]): string[] => x.map((p) => p.name).sort()
  const c = await report(AGENT)
  assert.deepEqual([names(c.presets), names(c.lists), c.mostMinutes, c.noInternetOnly], [["ours", "shut"], ["project_code", "theirs"], 90, false])
  assert.ok(!JSON.stringify(c).includes("secret"))
  const own = await report(COMPUTER)
  assert.deepEqual([names(own.presets), own.mostMinutes], [["ours", "secret", "shut"], 240])
  await refusedWith({ preset: "evil", folder: at }, AGENT, 69, "not_yours_to_choose")
  await noInternet(w, true)
  const shut = await report(AGENT)
  await noInternet(w, false)
  assert.deepEqual([names(shut.presets), shut.lists, shut.noInternetOnly], [["shut"], [], true])
})

test("TS-62: no wording gets past it: together, twice, odd shapes, other names", { timeout: 60_000 }, async () => {
  await refusedWith({ noInternet: true, sites: ["pypi.org"] }, AGENT, 64, "usage")
  for (const x of [
    { reach: "theirs" }, { reach: [] }, { reach: [7] }, { sites: ["pypi.org\nmagpie.example.com"] }, { sites: ["pypi.org,magpie.example.com"] }, { sites: ["https://pypi.org/"] }, { sites: ["pypi.org:22:1"] }, { clean: "no" }, { clean: true },
    { sites: ["evil.pypi.org"] }, { sites: ["pypi.org.magpie.example.com"] }, { sites: ["xpypi.org"] }, { sites: ["pypi.org:8443"] }, { sites: ["pypi.org."] }, { reach: ["ls-00000000"] }, { evil: true },
  ] as never[]) {
    const a: any = await ask(w, ++n, x)
    assert.ok(!a.ok && [64, 69].includes(a.exitCode), JSON.stringify([x, a]))
  }
  await settle()
})

test("TS-62 TS-63: the judge alone: each word beside a preset that adds something is refused by itself, saying what", () => {
  const less = { network: "less", less: { network: "places", clean: "own_left_out", tools: ["search"], places: { lists: ["mine"], names: ["one.example.org"] } }, readFolders: ["/p/docs"], onCopy: true, minutes: 30, finish: { kind: "after", minutes: 5 } }
  const preset = (presetId: string, what: object) => ({ presetId, name: presetId, what, agentsMay: true, setBy: DEVICE, at: 1 })
  const list = (listId: string, places: string[], agentsMay: boolean) => ({ listId, name: listId, kind: "own", places: places.map((name) => ({ name, how: "open", warns: [] })), agentsMay })
  const choices = { revision: "ch-1", agentsMostMinutes: 240, presets: [preset("p", less), preset("shut", { network: "less", less: { network: "maker_only", clean: "no" }, readFolders: [] })], lists: [list("mine", ["a.example.org"], false), list("theirs", ["b.example.org"], true)] } as never
  const at = { asker: "agent" as const, folder: "/p/x", choices, switches: { internet: true, agentsNone: false, server: "attic-box" }, disk: { kind: "up_to", gb: 10 } as const, code: null }
  const b = CHOICE_SAYS.beyond
  const m = CHOICE_SAYS.more
  for (const [said, says] of [
    [{ reach: "internet_only" }, b("p", m.reach)], [{ lists: ["theirs"] }, b("p", m.place("b.example.org"))], [{ names: ["b.example.org"] }, b("p", m.place("b.example.org"))], [{ names: ["b.a.example.org"] }, b("p", m.place("b.a.example.org"))],
    [{ tools: ["search", "mail"] }, b("p", m.tool("mail"))], [{ readFolders: ["/p/docs", "/p/more"] }, b("p", m.folder("/p/more"))], [{ minutes: 31 }, b("p", m.minutes(31))],
    [{ finish: { kind: "after", minutes: 6 } }, b("p", m.finish)], [{ finish: { kind: "never" } }, b("p", m.finish)], [{ browser: true }, b("p", m.browser)],
  ] as [Said, string][]) {
    const v = mayStart({ preset: "p", ...said }, at)
    assert.deepEqual(v.ok ? v : [v.cause, v.says], ["not_yours_to_choose", says], JSON.stringify(said))
  }
  const shut = mayStart({ preset: "shut", names: ["b.example.org"] }, at)
  assert.deepEqual(shut.ok || shut.says, b("shut", m.reach))
  // Its copy can't be given up, nor a less clean start be had.
  const v = mayStart({ preset: "p", onCopy: false, clean: "no", names: ["a.example.org"], tools: ["search"], readFolders: ["/p/docs/sub"], minutes: 30, finish: { kind: "after", minutes: 5 } }, at)
  assert.ok(v.ok)
  assert.deepEqual([v.onCopy, v.less?.clean, v.mayReach], [true, "own_left_out", ["a.example.org"]])
  assert.equal((mayStart({ preset: "p", onCopy: false }, { ...at, asker: "shell" }) as { onCopy: boolean }).onCopy, false)
})


test("what a schedule sends is judged by the same one", { timeout: 60_000 }, async () => {
  await w.change(presetOf("ps-choirbook-fix", { network: "less", less: { network: "places", clean: "no", places: { lists: ["packages"], names: ["docs.python.org"] } }, minutes: 45 }, false))
  const { choices } = w.last("isolated_choices_changed")
  const at = { asker: "device" as const, folder: w.project(0), choices, switches: { internet: true, agentsNone: false, server: "attic-box" }, disk: { kind: "up_to", gb: 10 } as const, code: null }
  const { sealed } = sample("schedule.put.request~start-places").what
  const v = mayStart(saidOf(sealed), at)
  assert.ok(v.ok, JSON.stringify(v))
  assert.deepEqual([v.less, v.minutes, v.finish, v.preset, v.onCopy, v.needs.map((x) => x.says)], [sealed.less, 45, { kind: "after", minutes: 5 }, { id: "ps-choirbook-fix", name: "ps-choirbook-fix" }, true, [CHOICE_SAYS.places(["docs.python.org"])]], "a device says it all itself, so a place on no list needs its yes")
  assert.ok(v.mayReach!.includes(NPM))
  const shut = mayStart(saidOf(sample("schedule.put.request~start-no-internet").what.sealed), at)
  assert.ok(shut.ok && shut.reach === "maker_only" && shut.less?.clean === "no" && shut.onCopy && shut.mayReach === undefined)
})
