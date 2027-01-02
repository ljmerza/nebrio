/** What the person said once for many starts (how many at once, "always", the internet shut to agents, the choices, the reach of a session) holds: whatever edits a file, restarts the server or takes a phone. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import type { DockerResult } from "../../box/src/ports.ts"
import { SAYS } from "../../box/src/words.ts"
import { ask, listOf, noInternet, presetOf, refused, running } from "./helpers/commands.ts"
import { ASKER, by, PHONE2, sample, SESSION, SESSION2, settle, World } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const DONE = sample("isolated_note.set.answer").ok
const note = (w: World): [string, string | null] => [w.storage.settings.note(), w.storage.settings.workflows()]
const refusal = (name: string): any => sample(`isolated_note.set.answer~${name}`).refused
/** A file changed by a program while the server is stopped: everything of it as it was, but this. */
const edit = (w: World, file: string, change: (x: any) => void) => (): void => {
  const at = path.join(w.state, file)
  const x = JSON.parse(fs.readFileSync(at, "utf8"))
  change(x)
  fs.writeFileSync(at, JSON.stringify(x))
}

test("\"always\" is given with one yes that shows what is written and names what it can't catch, letter for letter; less needs none", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const asked = await w.no("isolated_note.set", { note: "always" })
  const { confirmation: shown, ...like } = refusal("needs-confirmation")
  const { confirmation: c, ...rest } = asked
  assert.deepEqual(rest, like)
  assert.deepEqual([c.kind, c.says, c.command, c.warning], [shown.kind, shown.says, shown.command, shown.warning])
  assert.deepEqual(note(w), ["not_told", null])
  assert.deepEqual(await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"] }), DONE)
  assert.deepEqual(await w.ok("isolated_note.set", { note: "always" }), { ...DONE, already: true })
  assert.deepEqual(await w.ok("isolated_note.set", { note: "always", workflows: "off" }), DONE, "less for workflows is only less")
  assert.equal((await w.no("isolated_note.set", { note: "always", workflows: "ask" })).confirmation.kind, "isolated_always")
  assert.deepEqual(note(w), ["always", "off"])
  const alone = await w.no("isolated_note.set", { note: "may_offer", workflows: "off" })
  assert.deepEqual([alone.cause, alone.field, alone.says], ["invalid", "workflows", SAYS.note.workflowsAlone])
  for (const less of ["may_offer", "not_told"]) assert.deepEqual(await w.ok("isolated_note.set", { note: less }), DONE)
  assert.deepEqual(note(w), ["not_told", null])
  assert.deepEqual(await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"] }), DONE)
  assert.deepEqual(note(w), ["always", "ask"], "what workflows do goes with \"always\", and begins again")
})

test("\"always\" where it couldn't hold is refused in the contract's words: an agent too old, no container program, starting by command off", TIMEOUT, async (t) => {
  const w = await World.make(t)
  w.claudeVersion = "2.1.260"
  assert.deepEqual(await w.no("isolated_note.set", { note: "always" }), refusal("agent-too-old"))
  assert.deepEqual(await w.ok("isolated_note.set", { note: "may_offer" }), DONE)
  w.claudeVersion = undefined
  assert.equal((await w.no("isolated_note.set", { note: "always" })).cause, "machine_cannot", "nor one nobody could read")
  w.claudeVersion = "2.1.361"
  await w.switches({ sealedCommand: false })
  assert.deepEqual(await w.no("isolated_note.set", { note: "always" }), refusal("off"))
  assert.deepEqual(await w.ok("isolated_note.set", { note: "not_told" }), DONE, "less is always possible")
  const none = await World.make(t)
  none.docker.instead = (a) => (a[0] === "info" ? Promise.resolve({ code: 1, stdout: "", stderr: "", missing: true } as DockerResult) : undefined)
  none.h.move(60_000)
  await none.ok("sealed.status")
  assert.deepEqual(await none.no("isolated_note.set", { note: "always" }), refusal("cannot"))
})

test("what can't be written isn't said to be done", TIMEOUT, async (t) => {
  const w = await World.make(t)
  w.step = (what) => {
    if (what.startsWith("disk rename") && what.includes("settings.json")) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })
  }
  for (const r of [await w.no("isolated_note.set", { note: "may_offer" }), await w.no("sealed.limit.set", { limit: { kind: "up_to", count: 3 } })]) assert.deepEqual([r.cause, r.retry, r.says], ["server_broke", "now", SAYS.command.notKept])
  assert.equal(refused(await w.sealed.command.note("may_offer"), 69, "other"), SAYS.note.onlyLess)
  w.step = null
  assert.deepEqual(note(w), ["not_told", null])
})

test("TS-1: at the computer only less: whoever types there raises no number, gives no \"always\" and opens no internet", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 3 })
  await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"] })
  const { command } = w.sealed
  assert.equal(refused(await command.limit(10), 69, "other"), SAYS.limit.onlyLess)
  assert.equal(refused(await command.limit("no_limit" as never), 64, "usage"), SAYS.limit.wrong)
  assert.equal(refused(await command.note("always" as never), 64, "usage"), SAYS.note.unknown)
  assert.equal((await command.note("may_offer")).ok, true)
  assert.equal((await command.note("not_told")).ok, true)
  assert.equal(refused(await command.note("may_offer"), 69, "other"), SAYS.note.onlyLess)
  assert.deepEqual(w.storage.settings.limit(), { kind: "up_to", count: 3 })
  assert.equal((await command.limit(1)).ok, true)
})

test("TS-4 TS-50 TS-64: each file with what the person chose edited by hand: the narrowest holds, for agents nothing, and it is told", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { limit: 3 })
  await w.change(listOf("mine", ["a.example.org"], false))
  await w.change(presetOf("wide", { network: "home_network" }, false))
  await w.trust(w.folder)
  await noInternet(w, true)
  // As the seal finds it: more places, "always", the internet for agents again.
  await w.restart({ while: edit(w, "settings.json", (x) => {
    x.sealedLimit = { kind: "no_limit" }
    x.note = "always"
    x.agentsNoInternet = { on: false }
    delete x.agentsNoInternet
  }) })
  assert.deepEqual([w.storage.settings.limit(), note(w)[0] === "always", w.storage.settings.agentsNoInternet()], [{ kind: "up_to", count: 1 }, false, true])
  assert.ok(w.owner.length > 0, "the owner is told")
  await w.switches({ sealed: true, sealedCommand: true, sealedHomeNetwork: true })
  await noInternet(w, false)
  await w.restart({ while: edit(w, "isolated-choices.json", (x) => {
    for (const l of [...x.choices.lists, ...x.choices.presets]) l.agentsMay = true
    x.choices.agentsMostMinutes = 240
  }) })
  const c = w.last("isolated_choices_changed").choices
  assert.deepEqual([c.presets, c.lists.filter((l: any) => l.agentsMay).map((l: any) => l.listId), c.agentsMostMinutes], [[], [], 30], "devices hear it as it holds")
  assert.equal(refused(await ask(w, 1, { reach: ["mine"] }), 69, "internet_off").length > 0, true)
  // The answers to the agent's own questions: none counts, and they are asked again.
  await w.restart({ while: edit(w, "isolated-answers.json", (x) => void (x.madeUp = true)) })
  assert.equal(refused(await w.sealed.command.start({ task: "x", folder: w.folder, startedBy: by(ASKER) }), 69, "answer_in_app").length > 0, true)
  assert.deepEqual(w.starts, [])
})

test("TS-6: what a removed device had given for good ends with it: no more \"always\", and one at a time", TIMEOUT, async (t) => {
  const w = await World.make(t)
  await w.ok("isolated_note.set", { note: "always" }, { yes: ["isolated_always"], device: PHONE2 })
  await w.ok("sealed.limit.set", { limit: { kind: "no_limit" } }, { yes: ["sealed_no_limit"], device: PHONE2 })
  w.sealed.turned.begins(ASKER, "new")
  assert.equal(w.sealed.turned.holds(ASKER), true)
  w.gone.add(PHONE2)
  await w.storage.removeDevice(PHONE2)
  w.sealed.deviceRemoved()
  await settle()
  assert.deepEqual([note(w)[0], w.storage.settings.limit(), w.sealed.turned.holds(ASKER)], ["may_offer", { kind: "up_to", count: 1 }, false])
})

test("TS-1: every way an agent has to ask for what only a person may: each refused, nothing changed", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 3 })
  await w.change(listOf("mine", ["a.example.org"], false))
  await w.change(presetOf("home", { network: "home_network" }, false))
  const before = JSON.stringify([w.storage.settings.get(), w.last("isolated_choices_changed")])
  for (const more of [{ reach: ["mine"] }, { reach: ["b.example.org"] }, { preset: "home" }, { minutes: 241 }, { network: "home_network" }, { providerId: "x" }, { readFolders: [w.home] }, { writeFolders: [w.project(9)] }, { image: "small", browser: true, reach: ["mine"] }, { yes: true, reach: ["mine"] }]) {
    const r = await ask(w, 1, more as never)
    assert.equal(r.ok, false, JSON.stringify([more, r]))
  }
  for (const r of [await w.sealed.command.limit(5), await w.sealed.command.note("always" as never), await w.sealed.command.note("may_offer")]) assert.equal(r.ok, false)
  assert.deepEqual([w.starts, JSON.stringify([w.storage.settings.get(), w.last("isolated_choices_changed")])], [[], before])
})

test("TS-51: the switch turned off from a phone while two run: both keep exactly what they had, and every device is told", TIMEOUT, async (t) => {
  const w = await World.make(t, { limit: 3 })
  await noInternet(w, true)
  const ids = [await running(w, 1, { noInternet: true }), await running(w, 2, { noInternet: true })]
  const was = ids.map((id) => [w.record(id).network, w.record(id).less])
  await noInternet(w, false)
  await settle()
  assert.deepEqual(ids.map((id) => [w.record(id).network, w.record(id).less]), was)
  assert.deepEqual(was, Array(2).fill(["less", w.record(ids[0]).less]))
  assert.equal(w.record(ids[0]).less.network, "maker_only")
  for (const id of ids) assert.equal(w.docker.runs.get(`nebrio-box-${id}-net`)!.join(" ").includes("--network none"), true)
  const third = await running(w, 3)
  assert.equal(w.record(third).network, "internet_only", "a later one has what is chosen now")
})

test("TS-45: without internet it stays, over a restart, `/clear` and going back; and what can't be read isn't started", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const less = { network: "maker_only", clean: "own_left_out" } as const
  await w.begin({ network: "less", less })
  const kept = (id: string): unknown => [w.record(id).network, w.record(id).less]
  const want = kept(SESSION)
  assert.deepEqual(want, ["less", less])
  await w.restart()
  assert.deepEqual(kept(SESSION), want)
  await w.clear(SESSION, SESSION2)
  assert.deepEqual(kept(SESSION2), want)
  await w.end(SESSION2)
  assert.ok((await w.back(SESSION2)).ok)
  assert.deepEqual(kept(SESSION2), want)
  await w.end(SESSION2)
  // Read as another's, half a word, or nothing of it: not started, and never with more.
  for (const bad of [(r: any) => void delete r.less, (r: any) => void (r.less.network = "wide"), (r: any) => void (r.less = "none"), (r: any) => void (r.network = "all")]) {
    const at = path.join(w.state, "sealed", `${SESSION2}.json`)
    const good = fs.readFileSync(at, "utf8")
    await w.restart({ while: edit(w, `sealed/${SESSION2}.json`, bad) })
    const r: any = await w.back(SESSION2)
    assert.equal(r.ok, false, String(bad))
    assert.ok(!w.docker.names().includes(`nebrio-box-${SESSION2}`))
    fs.writeFileSync(at, good)
  }
  await w.restart()
  assert.ok((await w.back(SESSION2)).ok, "as it was, it goes on")
})

test("TS-88: a start says whether what runs inside can use a sign-in, and its session goes on saying it", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const f: any = await w.weigh()
  assert.equal(f.signIn, "box")
  await w.begin()
  assert.equal(w.record().signIn, "box")
  assert.equal(((await w.weigh({ providerId: "team", folder: w.project(2) })) as any).signIn, "key_outside")
})

/** What the makers document of what is passed, by page: the command line's words, and the variables. */
const WORDS = ["--mcp-config", "--strict-mcp-config", "--session-id", "--dangerously-skip-permissions", "--settings"]
const AGENTS_OWN = ["DISABLE_AUTOUPDATER", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "CLAUDE_CONFIG_DIR", "ENABLE_CLAUDEAI_MCP_SERVERS"]
const SYSTEMS = ["HOME", "PATH", "LANG", "USER", "SHELL", "TERM", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "NO_PROXY", "no_proxy"]
const TOOLS_OWN = ["XDG_CACHE_HOME", "PIP_CACHE_DIR", "UV_CACHE_DIR", "CARGO_HOME", "GOPATH", "GOMODCACHE", "GOCACHE", "PNPM_HOME", "YARN_GLOBAL_FOLDER"]

test("TS-95: the agent's program is run as it came: only words and variables its maker documents, nothing written to it or loaded beside it", TIMEOUT, async (t) => {
  const w = await World.make(t)
  const at = path.join(w.root, "bin", "agent-program")
  const sum = (): string => createHash("sha256").update(fs.readFileSync(at)).digest("hex")
  const before = sum()
  await w.begin()
  const { args } = w.terminals[0]!
  const i = args.indexOf("/opt/claude/claude")
  assert.ok(i > 0)
  assert.deepEqual(args.slice(i + 1).filter((a: string) => a.startsWith("-")), WORDS)
  const names = args.slice(0, i).flatMap((a: string, k: number) => (args[k - 1] === "-e" ? [a.split("=")[0]!] : []))
  assert.deepEqual(names.filter((n: string) => ![...AGENTS_OWN, ...SYSTEMS, ...TOOLS_OWN].includes(n)), ["NEBRIO_SEALED"], "and the one name that is ours")
  assert.ok(!names.some((n: string) => /^(LD_|NODE_|BUN_)/.test(n)))
  const mount = w.box().run.find((a) => a.includes("dst=/opt/claude/claude"))!
  assert.ok(mount.endsWith(",readonly"))
  await w.end()
  await w.restart()
  await w.back()
  assert.equal(sum(), before)
})
