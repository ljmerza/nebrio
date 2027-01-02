/** The parts of Claude Code's setup page: approvals, MCP servers added, skills, plugins and their options, marketplaces, and what leads to a sign-in. */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { ANSWER_WITHIN_MS, PLUGIN_OPTIONS_MS } from "../../../upkeep/src/numbers.ts"
import { envItems } from "../../../upkeep/src/setup/common.ts"
import { marketplaceSource } from "../../../upkeep/src/setup/marketplaces.ts"
import { change, fakeCtx, read, setupFor, USER_SETTINGS, view, type Home, type Setup } from "./setup-kit.ts"

const LIMIT = { timeout: 60_000 }
const KEY = "ghp_abcdefghijklmnopqrstuvwxyz012345"
const TOKEN = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123"
const LOCAL = `{\n  // kept\n  "theme": "dark",\n  "enabledMcpjsonServers": ["db"]\n}\n`

const skill = (folder: string, name: string, head: string): void => {
  mkdirSync(join(folder, name), { recursive: true })
  writeFileSync(join(folder, name, "SKILL.md"), `---\n${head}\n---\nBody\n`)
}
const toolServer = async (w: Setup, name: string, folder?: string) => (await view(w, "claude_code", folder ?? w.h.folder)).toolServers.find((x) => x.name === name)!
const undo = async (w: Setup, basedOn: string): Promise<any> => w.s.undo({ agent: "claude_code", basedOn, folder: w.h.folder }, fakeCtx(true))
const kept = async (w: Setup): Promise<string> => JSON.stringify((await w.storage.setupHistory("claude_code")).list())

// ---- MCP servers

test("AS-21: a project's MCP server is switched off without a yes and on again only with one; its name stays in one list", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  writeFileSync(w.h.localSettings, LOCAL)
  const to = (on: boolean, yes = false) => change(w, { kind: "tool_server_switch", name: "db", on, scope: "local" }, { level: "local", yes })
  assert.ok((await to(false)).a.ok)
  assert.equal((await toolServer(w, "db")).state, "off")
  assert.equal((await to(true)).a.refused.cause, "needs_confirmation")
  assert.ok((await to(true, true)).a.ok)
  assert.match(read(w.h.localSettings), /\/\/ kept/)
  assert.notEqual((await toolServer(w, "db")).state, "off")
})

test("the person's own MCP server is switched off for one folder and nowhere else", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const other = join(w.h.home, "code", "other")
  mkdirSync(other)
  assert.ok((await change(w, { kind: "tool_server_switch", name: "github", on: false, scope: "local" }, { level: "local" })).a.ok)
  assert.equal((await toolServer(w, "github")).state, "off")
  assert.equal((await toolServer(w, "github", other)).state, "pending")
})

test("AS-21: a folder's approvals are forgotten in its own file, and nothing else of it", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  writeFileSync(w.h.localSettings, LOCAL)
  assert.equal((await toolServer(w, "db")).approval, "approved")
  const r = await change(w, { kind: "approvals_forget" }, { level: "local", yes: true })
  assert.ok(r.a.ok, JSON.stringify(r.a))
  assert.doesNotMatch(read(w.h.localSettings), /enabledMcpjsonServers/)
  assert.match(read(w.h.localSettings), /\/\/ kept\n {2}"theme": "dark"/)
  assert.equal((await toolServer(w, "db")).approval, "waiting")
})

test("NS-24: an MCP server added for the project goes into .mcp.json; the yes shows it with its header covered; an undo takes it out", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const before = read(w.h.mcpJson)
  const add = { kind: "tool_server_add", name: "linear", scope: "project", form: { kind: "address", url: "https://mcp.linear.app/sse", transport: "sse", headers: [{ name: "Authorization", value: "Bearer x-9f8e7d6c5b4a" }] } }
  const first = await change(w, add, { level: "project" })
  assert.equal(first.a.refused.cause, "needs_confirmation")
  assert.match(first.asked[0]!.command!, /mcp\.linear\.app.*Authorization/)
  assert.equal(read(w.h.mcpJson), before)
  const r = await change(w, add, { level: "project", yes: true })
  assert.ok(r.a.ok, JSON.stringify(r.a))
  const now = JSON.parse(read(w.h.mcpJson)).mcpServers
  assert.deepEqual([now.linear.url, now.linear.headers, now.db], ["https://mcp.linear.app/sse", { Authorization: "Bearer x-9f8e7d6c5b4a" }, JSON.parse(before).mcpServers.db])
  assert.doesNotMatch(JSON.stringify([first, r, w.events, await kept(w), await view(w)]), /x-9f8e/)
  assert.ok((await undo(w, r.a.ok.revision)).ok)
  assert.equal(read(w.h.mcpJson), before)
})

test("AS-22: a linked .mcp.json isn't written by adding an MCP server", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const real = join(w.h.home, "elsewhere.json")
  writeFileSync(real, read(w.h.mcpJson))
  rmSync(w.h.mcpJson)
  symlinkSync(real, w.h.mcpJson)
  const r = await change(w, { kind: "tool_server_add", name: "linear", scope: "project", form: { kind: "address", url: "https://a.example", transport: "http", headers: [] } }, { level: "project", yes: true })
  assert.equal(r.a.refused.cause, "file_refused")
  assert.doesNotMatch(read(real), /linear/)
})

// ---- skills

test("a skill goes through its four states, with what each costs; letting the agent have more of it asks", LIMIT, async (t) => {
  const w = await setupFor(t)
  skill(join(w.h.places.claudeConfigDir, "skills"), "pdf", "name: pdf\ndescription: Fills in and reads PDF forms for you")
  writeFileSync(w.h.localSettings, `{\n  // kept\n  "theme": "dark"\n}\n`)
  const item = async () => (await view(w)).skills.find((x) => x.name === "pdf")!
  const set = (state: string, yes = false) => change(w, { kind: "skill_set", name: "pdf", state }, { level: "local", yes })
  const whole = (await item()).contextTokens!
  assert.ok(whole > 5 && whole < 40, String(whole))
  for (const [state, written] of [["name_only", "name-only"], ["user_only", "user-invocable-only"], ["off", "off"]] as const) {
    assert.ok((await set(state)).a.ok, state)
    assert.match(read(w.h.localSettings), new RegExp(`"pdf": "${written}"`))
    const now = await item()
    assert.equal(now.state, state)
    assert.ok(state === "name_only" ? now.contextTokens! > 0 && now.contextTokens! < whole : now.contextTokens === 0, `${state} ${now.contextTokens}`)
  }
  assert.match(read(w.h.localSettings), /\/\/ kept/)
  assert.equal((await set("on")).a.refused.cause, "needs_confirmation")
  assert.ok((await set("on", true)).a.ok)
  assert.equal((await item()).state, "on")
})

test("a skill the organisation or a plugin decides on says so and isn't changed", LIMIT, async (t) => {
  const w = await setupFor(t)
  skill(join(w.h.folder, ".claude", "skills"), "audit", "name: audit\ndescription: Looks")
  mkdirSync(join(w.h.root, "etc"))
  writeFileSync(w.h.places.claudeManaged[0]!, `{"skillOverrides": {"audit": "off"}}\n`)
  plugin(w.h)
  assert.deepEqual((await view(w)).skills.map((x) => [x.name, x.state, x.fixedBy]), [["audit", "off", "organisation"], ["lint-helper:lint", "off", "plugin"]])
  for (const [name, says] of [["audit", "Your organisation decides on this skill."], ["lint-helper:lint", "This skill comes with a plugin: switch the plugin on or off."]] as const) {
    const r = await change(w, { kind: "skill_set", name, state: "on" }, { level: "local", yes: true })
    assert.deepEqual([r.a.refused.cause, r.a.refused.says], ["forbidden", says])
  }
  assert.equal(existsSync(w.h.localSettings), false)
})

// ---- plugins

function plugin(h: Home, id = "lint-helper@community"): void {
  const root = join(h.places.claudeConfigDir, "plugins", "cache", "lint")
  skill(join(root, "skills"), "lint", "name: lint\ndescription: Lints")
  writeFileSync(join(h.places.claudeConfigDir, "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { [id]: [{ version: "1.2.0", installPath: root }] } }))
}
const OPTIONS = JSON.stringify({ options: [{ key: "level", value: "strict", sensitive: false }, { key: "token", value: "opt-secret-1234", sensitive: true }] })

test("NS-24: a plugin's options are read once for each state of the files, a secret one never shown; one is set by standard input", LIMIT, async (t) => {
  const w = await setupFor(t)
  plugin(w.h)
  w.commands.answer = (args) => ({ code: 0, output: args.includes("--json") ? OPTIONS : "" })
  const [p] = (await view(w)).plugins
  assert.deepEqual(p!.options, [{ key: "level", value: "strict", sensitive: false }, { key: "token", value: "⟦hidden⟧", sensitive: true }])
  const n = w.commands.ran.length
  await view(w)
  assert.equal(w.commands.ran.length, n, "looked at again only when something changed")
  const set = (key: string, value: unknown, yes = false, id = p!.id) => change(w, { kind: "plugin_option", id, key, value }, { yes })
  const first = await set("token", "new-secret-77")
  assert.equal(first.a.refused.cause, "needs_confirmation")
  assert.ok((await set("token", "new-secret-77", true)).a.ok)
  const run = w.commands.ran.find((x) => x.args.includes("--values-stdin"))!
  assert.deepEqual([run.args, JSON.parse(run.input!)], [["plugin", "configure", p!.id, "--values-stdin"], { token: "new-secret-77" }])
  assert.doesNotMatch(JSON.stringify([first, w.commands.words(), w.events, await kept(w), await view(w)]), /secret-/)
  assert.match((await set("level", "loose")).asked[0]!.command!, /loose/)
  for (const [key, value, field] of [["nosuch", 1, "key"], ["level", "⟦hidden:1⟧", "value"]] as const) assert.equal((await set(key, value, true)).a.refused.field, field)
  assert.equal((await set("level", 1, true, "x@builtin")).a.refused.cause, "forbidden")
  w.commands.answer = (args) => (args.includes("--json") ? { code: 0, output: OPTIONS } : { code: 1, output: "new-secret-88" })
  const failed = await set("token", "new-secret-88", true)
  assert.deepEqual([failed.a.refused.cause, JSON.stringify([failed.a, w.events]).includes("secret-88")], ["server_broke", false])
})

test("a plugin whose options can't be read says so when one is set; a slow program doesn't hold the page up", LIMIT, async (t) => {
  const w = await setupFor(t)
  plugin(w.h)
  w.commands.answer = () => ({ code: 1, output: "?" })
  const no = await change(w, { kind: "plugin_option", id: "lint-helper@community", key: "level", value: 1 }, { yes: true })
  assert.deepEqual([no.a.refused.cause, no.a.refused.says], ["feature_off", "This plugin's options couldn't be read here, so none was set. Set them at the computer, with /plugin."])
  const asked = new Promise<void>((is) => (w.commands.answer = () => (is(), new Promise(() => {}))))
  writeFileSync(w.h.userSettings, USER_SETTINGS.replace("dark", "light"))
  const page = view(w)
  await asked
  await w.time.advance(PLUGIN_OPTIONS_MS)
  assert.deepEqual((await page).plugins.map((p) => p.name), ["lint-helper"])
})

test("a command of Claude Code's that lasts longer than the request is said to be still at it", LIMIT, async (t) => {
  const w = await setupFor(t)
  const running = new Promise<void>((is) => (w.commands.answer = () => (is(), new Promise(() => {}))))
  const r = change(w, { kind: "plugin_install", id: "lint-helper", marketplace: "community" }, { yes: true })
  await running
  await w.time.advance(ANSWER_WITHIN_MS)
  assert.deepEqual((await r).a.refused, { cause: "server_broke", says: "Claude Code is still at it. The page shows it once it is done.", retry: "later" })
})

test("plugins: installing for a project happens in that project, refreshing works for one marketplace and for all, and what looks like an option isn't taken for a name", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const install = { kind: "plugin_install", id: "lint-helper", marketplace: "community", scope: "project" }
  const first = await change(w, install, { level: "project" })
  assert.ok(first.asked[0]!.says.includes(w.h.folder), first.asked[0]!.says)
  assert.ok((await change(w, install, { level: "project", yes: true })).a.ok)
  assert.equal(w.commands.ran[0]!.cwd, w.h.folder)
  assert.ok((await change(w, { kind: "marketplace_update" })).a.ok, "it only fetches what is on offer")
  assert.ok((await change(w, { kind: "marketplace_update", name: "community" })).a.ok)
  assert.deepEqual(w.commands.words().slice(1), ["plugin marketplace update", "plugin marketplace update community"])
  assert.equal((await change(w, { kind: "marketplace_update", name: "--all" }, { yes: true })).a.refused.cause, "invalid")
})

test("without Claude Code's command the page says beforehand what can't be done", LIMIT, async (t) => {
  const w = await setupFor(t)
  w.commands.has = () => false
  const kinds = async (folder?: string) => (await view(w, "claude_code", folder)).cannot!.map((c) => c.change as string)
  const here = await kinds(w.h.folder)
  for (const k of ["marketplace_update", "plugin_install", "plugin_option", "tool_server_sign_in", "tool_server_sign_out"]) assert.ok(here.includes(k), k)
  assert.ok(!here.includes("approvals_forget"))
  const r = (await w.s.read("claude_code")) as any
  assert.ok(r.ok.cannot.some((c: any) => c.change === "approvals_forget"), "approvals are kept for a folder")
})

// ---- marketplaces

const marketsAt = (w: Setup): string => join(w.h.places.claudeConfigDir, "plugins", "known_marketplaces.json")
function markets(w: Setup, v: unknown): void {
  mkdirSync(join(w.h.places.claudeConfigDir, "plugins"), { recursive: true })
  writeFileSync(marketsAt(w), typeof v === "string" ? v : JSON.stringify(v))
}

test("the marketplaces: those without a plugin too, where each comes from and when it was brought up to date", LIMIT, async (t) => {
  const w = await setupFor(t)
  assert.deepEqual([(await view(w)).marketplaces, (await view(w)).leftOut], [undefined, 0], "there is no list")
  markets(w, {})
  assert.deepEqual((await view(w)).marketplaces, [], "the list says none")
  markets(w, {
    "orchard-tools": { source: { source: "github", repo: "orchard/plugins" }, installLocation: "/m/orchard", lastUpdated: "2026-12-13T08:00:00.000Z" },
    here: { source: { source: "directory", path: "/srv/plugins" }, lastUpdated: 1797152400000 },
    odd: { source: { source: "elsewhere", secretly: KEY }, lastUpdated: "yesterday" },
  })
  const v = await view(w)
  const text = (s: string) => ({ text: s, cut: false, covered: false, cleaned: false })
  assert.deepEqual(v.marketplaces, [
    { name: "orchard-tools", source: text("github.com/orchard/plugins"), updatedAt: Date.UTC(2026, 11, 13, 8) },
    { name: "here", source: text("/srv/plugins"), updatedAt: 1797152400000 },
    { name: "odd" },
  ])
})

test("AS-8: a marketplace's address shows no password, key, header or hidden character", LIMIT, async (t) => {
  const w = await setupFor(t)
  markets(w, {
    a: { source: { source: "git", url: `https://priya:${KEY}@git.quaver.example/p.git` } },
    b: { source: { source: "url", url: `https://quaver.example/m.json?token=${KEY}`, headers: { Authorization: `Bearer ${KEY}` } } },
    "c\u202Ed": { source: { source: "git", url: "https://quaver.example/\u202Egnp.git" } },
  })
  const all = (await view(w)).marketplaces!
  assert.doesNotMatch(JSON.stringify(all), /ghp_/)
  assert.deepEqual(all.map((m) => m.source!.covered), [true, true, false])
  assert.match(all[0]!.source!.text, /@git\.quaver\.example\/p\.git$/)
  assert.doesNotMatch(JSON.stringify(all[2]), /\u202E/)
  assert.ok(all[2]!.source!.cleaned)
})

test("marketplaces that can't be read are never an empty list: left out and counted", LIMIT, async (t) => {
  const w = await setupFor(t)
  for (const broken of ["7", "[]", "{ half"]) {
    markets(w, broken)
    const v = await view(w)
    assert.deepEqual([v.marketplaces, v.leftOut], [undefined, 1], broken)
  }
  markets(w, { good: {}, bad: 5, "": {} })
  let v = await view(w)
  assert.deepEqual([v.marketplaces, v.leftOut], [[{ name: "good" }], 2])
  markets(w, Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`m${i}`, {}])))
  v = await view(w)
  assert.deepEqual([v.marketplaces!.length, v.leftOut], [100, 30])
})

test("where a marketplace comes from, in every way it can be written", () => {
  for (const [source, says] of [
    [{ source: "github", repo: "x/y" }, "github.com/x/y"], [{ source: "git", url: "https://git.quaver.example/p.git" }, "https://git.quaver.example/p.git"],
    [{ source: "npm", package: "@x/y" }, "@x/y"], [{ source: "file", path: "/a/marketplace.json" }, "/a/marketplace.json"], ["x/y", "x/y"],
    [{ source: "github", repo: 5 }, undefined], [{ source: "github" }, undefined], [{}, undefined], [null, undefined], [7, undefined], ["", undefined],
  ] as const) assert.equal(marketplaceSource(source)?.text, says, JSON.stringify(source))
})

// ---- variables

test("a switch says what stands in the file for on and for off, so that a change writes what the agent reads", () => {
  const of = (name: string, v: unknown) => envItems([{ level: "user", env: { [name]: v } }], ["user"])[0]!.value
  for (const [is, value] of [
    ["1", { kind: "switch", on: true }],
    ["0", { kind: "switch", on: false }],
    ["true", { kind: "switch", on: true, written: { on: "true", off: "false" } }],
    ["No", { kind: "switch", on: false, written: { on: "Yes", off: "No" } }],
    ["ON", { kind: "switch", on: true, written: { on: "ON", off: "OFF" } }],
    ["", { kind: "empty" }],
    [KEY, { kind: "hidden" }],
    ["truest", { kind: "hidden" }],
  ] as const) assert.deepEqual(of("DISABLE_TELEMETRY", is), value, is)
  // One that is on by being there at all: "0" is on, and nothing is off.
  for (const [is, on] of [["1", true], ["0", true], ["", false]] as const) assert.deepEqual(of("CLAUDE_CODE_DISABLE_TERMINAL_TITLE", is), { kind: "switch", on, written: { on: "1", off: "" } }, is)
})

// ---- sign-ins

test("AS-24, DESIGN §10.5: a subscription's sign-in is never set from a device, by whatever kind of change, with a yes or without", LIMIT, async (t) => {
  const w = await setupFor(t, { codex: `model = "gpt-quince"\n` })
  for (const c of [
    { kind: "set_env", name: "CLAUDE_CODE_OAUTH_TOKEN", value: "anything", keep: false },
    { kind: "set_env", name: "OTHER", value: TOKEN, keep: false },
    { kind: "set_setting", key: "env.CLAUDE_CODE_OAUTH_TOKEN", value: "x" },
    { kind: "set_setting", key: "env", value: { CLAUDE_CODE_OAUTH_TOKEN: "x" } },
    { kind: "set_setting", key: "apiKeyHelper", value: `echo ${TOKEN}` },
    { kind: "set_setting", key: "apiKeyHelper", value: "CLAUDE_CODE_OAUTH_TOKEN=x run" },
    { kind: "replace_text", text: `{"env": {"CLAUDE_CODE_OAUTH_TOKEN": "x"}}` },
    { kind: "replace_text", text: `{"env": {"A": "${TOKEN}"}}` },
    { kind: "tool_server_put", name: "github", definition: { command: "a", env: { CLAUDE_CODE_OAUTH_TOKEN: "x" } } },
    { kind: "tool_server_add", name: "a", scope: "user", form: { kind: "command", command: "a", args: [], env: [{ name: "CLAUDE_CODE_OAUTH_TOKEN", value: "x" }] } },
    { kind: "tool_server_add", name: "a", scope: "user", form: { kind: "address", url: "https://a.quaver.example", transport: "http", headers: [{ name: "Authorization", value: `Bearer ${TOKEN}` }] } },
    { kind: "plugin_option", id: "p@m", key: "token", value: TOKEN },
  ]) {
    const { a } = await change(w, c, { yes: true })
    assert.deepEqual([a.refused?.cause, a.refused?.says], ["forbidden", "Nebrio doesn't pass a subscription's sign-in on. Sign in with the agent's own sign-in instead."], JSON.stringify([c, a]))
  }
  assert.deepEqual([read(w.h.userSettings), w.commands.ran, await kept(w)], [USER_SETTINGS, [], "[]"])
  assert.equal((await change(w, { kind: "set_setting", key: "notes", value: TOKEN }, { agent: "codex", yes: true })).a.refused.cause, "forbidden")
  // A key bought for the API is no sign-in.
  assert.ok((await change(w, { kind: "set_env", name: "ANTHROPIC_API_KEY", value: "sk-ant-api03-abc", keep: false }, { yes: true })).a.ok)
})

test("TS-15: one put into the file by hand stays where it is, can be taken out, and is never kept a second time", LIMIT, async (t) => {
  const w = await setupFor(t)
  const file = `{\n  "theme": "dark",\n  "env": { "CLAUDE_CODE_OAUTH_TOKEN": "${TOKEN}", "B": "1" }\n}\n`
  writeFileSync(w.h.userSettings, file)
  const r = await change(w, { kind: "set_setting", key: "theme", value: "light" })
  assert.ok(read(w.h.userSettings).includes(TOKEN))
  assert.doesNotMatch(await kept(w), /abcdefghij/)
  assert.ok((await undo(w, r.a.ok.revision)).ok)
  assert.equal(read(w.h.userSettings), file, "the undo takes it from the file it is still in")
  const text = ((await w.s.text("claude_code", "user")) as any).ok.text as string
  assert.ok(!text.includes(TOKEN))
  assert.ok((await change(w, { kind: "replace_text", text: text.replace("dark", "blue") })).a.ok)
  assert.ok((await change(w, { kind: "remove_env", name: "CLAUDE_CODE_OAUTH_TOKEN" }, { yes: true })).a.ok)
  assert.ok(!read(w.h.userSettings).includes(TOKEN))
  assert.doesNotMatch(await kept(w), /abcdefghij/)
  // In a comment there is no place to take it from: nothing is kept.
  writeFileSync(w.h.userSettings, `{\n  // ${TOKEN}\n  "theme": "dark"\n}\n`)
  assert.equal((await change(w, { kind: "set_setting", key: "theme", value: "light" })).a.ok.undoPossible, false)
  assert.doesNotMatch(await kept(w), /abcdefghij/)
})

test("TS-15: a settings file, a skill, a list of plugins or of marketplaces that leads to a sign-in's file isn't opened", LIMIT, async (t) => {
  const w = await setupFor(t, { codex: `model = "x"\n` })
  const { claudeConfigDir, codexHome } = w.h.places
  const secret = join(claudeConfigDir, ".credentials.json")
  writeFileSync(secret, `{"theme": "zanzibar", "plugins": {"zanzibar@m": {}}, "zanzibar": {"source": "zanzibar"}}`)
  mkdirSync(join(claudeConfigDir, "skills", "sly"), { recursive: true })
  mkdirSync(join(claudeConfigDir, "plugins"))
  unlinkSync(w.h.userSettings)
  unlinkSync(w.h.codexConfig)
  for (const at of [w.h.userSettings, join(claudeConfigDir, "skills", "sly", "SKILL.md"), join(claudeConfigDir, "plugins", "installed_plugins.json"), marketsAt(w)]) symlinkSync(secret, at)
  writeFileSync(join(codexHome, "auth.json"), `model = "zanzibar"`)
  symlinkSync(join(codexHome, "auth.json"), w.h.codexConfig)
  for (const agent of ["claude_code", "codex"] as const) {
    const v = await view(w, agent)
    assert.doesNotMatch(JSON.stringify(v), /zanzibar/, agent)
    assert.equal(v.files.find((f) => f.level === "user" || f.level === "codex_config")!.state, "link")
  }
  assert.equal(((await w.s.text("claude_code", "user")) as any).refused.cause, "file_refused")
})
