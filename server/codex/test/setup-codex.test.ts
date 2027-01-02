/**
 * Changes of Codex's setup from a device: edits of its `config.toml`, what its app-server and its own command do, and what it has no way to do, which is
 * said before the person tries.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { SetupChange, SetupView } from "../../codec/src/index.ts"
import { writeAnswer } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { NotReady, WORDS } from "../src/codex/link.ts"
import { RpcError } from "../src/codex/rpc.ts"
import { CHANGE_KINDS, codexCannot } from "../src/setup/cannot.ts"
import { CODEX_WEB_SEARCH } from "../src/setup/codex.ts"
import type { SetupWritersOptions } from "../src/setup/writers.ts"
import { causeOf, Place, saysOf } from "./setup-place.ts"
import { TEXTS } from "./texts.ts"

const places: Place[] = []
after(() => places.forEach((p) => p.remove()))
function place(o: Partial<SetupWritersOptions> = {}): Place {
  const p = new Place(o)
  places.push(p)
  return p
}
const AT = "codex_config"

/** One change of every kind the contract has, kept complete by the compiler. */
const EVERY: { [K in SetupChange["kind"]]: Extract<SetupChange, { kind: K }> } = {
  set_setting: { kind: "set_setting", key: "hide_agent_reasoning", value: true },
  remove_setting: { kind: "remove_setting", key: "hide_agent_reasoning" },
  set_everyday: { kind: "set_everyday", key: "default_model", value: "gpt-marten" },
  add_rule: { kind: "add_rule", list: "allow", rule: "ls", keepAsTyped: false },
  change_rule: { kind: "change_rule", id: "1", rule: "ls", keepAsTyped: false },
  move_rule: { kind: "move_rule", id: "1", toList: "deny" },
  remove_rule: { kind: "remove_rule", id: "1" },
  set_env: { kind: "set_env", name: "A", value: "b", keep: false },
  remove_env: { kind: "remove_env", name: "A" },
  tool_server_put: { kind: "tool_server_put", name: "linear", definition: { url: "https://orchard-tools.example/new" } },
  tool_server_switch: { kind: "tool_server_switch", name: "linear", on: false },
  tool_server_remove: { kind: "tool_server_remove", name: "linear" },
  tool_server_approve: { kind: "tool_server_approve", name: "linear", approve: true },
  tool_server_sign_in: { kind: "tool_server_sign_in", name: "linear" },
  tool_server_sign_out: { kind: "tool_server_sign_out", name: "linear" },
  plugin_install: { kind: "plugin_install", id: "notes", marketplace: "team" },
  plugin_update: { kind: "plugin_update", id: "notes@team" },
  plugin_switch: { kind: "plugin_switch", id: "notes@team", on: false },
  plugin_remove: { kind: "plugin_remove", id: "notes@team" },
  plugin_option: { kind: "plugin_option", id: "notes@team", key: "k", value: "v" },
  marketplace_add: { kind: "marketplace_add", source: "https://git.example/team" },
  marketplace_remove: { kind: "marketplace_remove", name: "team" },
  skill_set: { kind: "skill_set", name: "release-notes", state: "off" },
  replace_text: { kind: "replace_text", text: "" },
  marketplace_update: { kind: "marketplace_update" },
  tool_server_add: { kind: "tool_server_add", name: "fresh", scope: "user", form: { kind: "address", url: "https://orchard-tools.example/x", transport: "http", headers: [] } },
  approvals_forget: { kind: "approvals_forget" },
}

const ODD = `# mine, don't touch
model = "gpt-example"   # good for now
hide_agent_reasoning=false
zoo = [1,2,  3]

[mcp_servers.linear]   # the tickets
url   = "https://orchard-tools.example/sse"
[mcp_servers.files]
command = 'npx'
env = { KEY = "marked-key", OTHER = "marked-other" }

[tui]
theme = "dark"
`

test("AS-23: one value of a config.toml with comments, an odd order and spacing of its own: only that value's letters differ", async () => {
  const cases: [SetupChange, string][] = [
    [EVERY.set_everyday, ODD.replace("gpt-example", "gpt-marten")],
    [EVERY.set_setting, ODD.replace("=false", "=true")],
    [{ kind: "set_setting", key: "tui.theme", value: "light" }, ODD.replace('"dark"', '"light"')],
    [EVERY.tool_server_put, ODD.replace("orchard-tools.example/sse", "orchard-tools.example/new")],
    [EVERY.tool_server_switch, ODD.replace('sse"\n', 'sse"\nenabled = false\n')],
    [{ kind: "tool_server_switch", name: "linear", on: true }, ODD],
    [EVERY.tool_server_remove, ODD.replace('[mcp_servers.linear]   # the tickets\nurl   = "https://orchard-tools.example/sse"\n', "")],
    [EVERY.remove_setting, ODD.replace("hide_agent_reasoning=false\n", "")],
    [EVERY.tool_server_add, `${ODD}\n[mcp_servers.fresh]\nurl = "https://orchard-tools.example/x"\n`],
  ]
  for (const [c, is] of cases) {
    const p = place()
    p.write("codex", ODD)
    const r = await p.change(AT, c)
    assert.equal(r.outcome, "done", `${JSON.stringify(c)}: ${JSON.stringify(r)}`)
    assert.equal(p.text("codex"), is, JSON.stringify(c))
    assert.equal(r.outcome === "done" && r.revision, p.revision(AT))
    assert.equal(p.codex.calls.length, 0)
    if (is !== ODD && c.kind !== "set_setting") {
      assert.equal((await p.undo(AT)).outcome, "done")
      assert.equal(p.text("codex"), ODD, "and back again")
    }
  }
})

test("every kind of change is either said in `cannot` before the person tries, or done; never neither, never both", async () => {
  assert.deepEqual([...CHANGE_KINDS].sort(), Object.keys(EVERY).sort())
  const cannot = new Map(codexCannot({ signIn: true }).map((c) => [c.change, c.says]))
  for (const [kind, change] of Object.entries(EVERY) as [SetupChange["kind"], SetupChange][]) {
    const p = place({ signIn: async () => ({ ok: {} }) })
    p.write("codex", ODD)
    const r = await p.change(AT, change)
    if (!cannot.has(kind)) assert.equal(r.outcome, "done", `${kind}: ${JSON.stringify(r)}`)
    else {
      assert.deepEqual([causeOf(r), saysOf(r)], ["feature_off", cannot.get(kind)], kind)
      assert.equal(p.codex.calls.length + p.codex.runs.length + p.judge.asked.length, 0, `${kind}: Codex isn't asked`)
      assert.equal(p.text("codex"), ODD)
    }
  }
})

test("setup.read.answer~codex-cannot: the contract's sentences; a skill can be switched", () => {
  const sample = (JSON.parse(JSON.stringify(loadSample("setup.read.answer~codex-cannot").value)) as { ok: SetupView }).ok
  const mine = codexCannot({ signIn: true })
  for (const c of sample.cannot!) assert.deepEqual(mine.find((m) => m.change === c.change), c)
  assert.ok(!mine.some((m) => m.change === "skill_set"))
  writeAnswer({ requestId: "r-1", to: "setup.read", seq: 1, repeat: false, ok: { ...sample, cannot: mine } } as Parameters<typeof writeAnswer>[0])
  assert.ok(!mine.some((m) => m.change === "tool_server_sign_in"))
  assert.ok(codexCannot({ signIn: false }).some((m) => m.change === "tool_server_sign_in"), "where it can't be done from here, that is said too")
  assert.deepEqual(place().writers.cannot("claude_code"), [])
})

test("setup.read.answer~codex-cannot: the web search's choices and the one that means off are the contract's, and each of them can be written", async () => {
  const sample = (JSON.parse(JSON.stringify(loadSample("setup.read.answer~codex-cannot").value)) as { ok: SetupView }).ok.everyday.find((e) => e.key === "web_search")!
  assert.deepEqual({ choices: sample.choices, off: sample.off }, CODEX_WEB_SEARCH)
  const p = place()
  p.write("codex", "")
  for (const value of CODEX_WEB_SEARCH.choices) {
    assert.equal((await p.change(AT, { kind: "set_everyday", key: "web_search", value })).outcome, "done", value)
    assert.deepEqual(TEXTS.toml.read(p.text("codex")), { web_search: value })
  }
})

test("a default caution is written as sandbox, approvals and reviewer together, in one write; two of them Codex has no setting for", async () => {
  const p = place()
  p.write("codex", "# nothing yet\n")
  const write = async (value: string | null) => {
    assert.equal((await p.change(AT, { kind: "set_everyday", key: "default_caution", value })).outcome, "done", String(value))
    return TEXTS.toml.read(p.text("codex"))
  }
  assert.deepEqual(await write("ask"), { sandbox_mode: "read-only", approval_policy: "on-request", approvals_reviewer: "user" })
  assert.deepEqual(await write("accept_edits"), { sandbox_mode: "workspace-write", approval_policy: "on-request", approvals_reviewer: "user" })
  assert.deepEqual(await write("own_judgement"), { sandbox_mode: "workspace-write", approval_policy: "on-request", approvals_reviewer: "auto_review" })
  assert.deepEqual(await write(null), {})
  assert.equal(p.judge.asked.length, 4)
  assert.equal(causeOf(await p.change(AT, { kind: "set_everyday", key: "default_caution", value: "plan_first" })), "feature_off")
})

test("AS-22 NS-24: no write through a link; a header set from a phone goes into Codex's file and nowhere else", async () => {
  const p = place()
  fs.writeFileSync(path.join(p.dir, "real.toml"), ODD)
  fs.symlinkSync(path.join(p.dir, "real.toml"), p.files.codex)
  assert.equal(saysOf(await p.change(AT, EVERY.set_everyday)), "The settings file only points to another file. Change that one, at the computer.")
  assert.equal(fs.readFileSync(path.join(p.dir, "real.toml"), "utf8"), ODD)
  const q = place()
  q.write("codex", ODD)
  const r = await q.change(AT, { ...EVERY.tool_server_add, form: { kind: "address", url: "https://x.example", transport: "http", headers: [{ name: "Authorization", value: "Bearer marked-new" }] } })
  assert.equal(r.outcome, "done")
  assert.ok(q.text("codex").includes("Bearer marked-new"))
  assert.ok(!JSON.stringify([r, q.history.all, await q.writers.undoable("codex")]).includes("marked"))
  assert.ok(q.history.all.codex![0]!.before.includes("⟦hidden:1⟧"), "the ones from before are kept covered")
  q.write("codex", ODD)
  assert.equal(causeOf(await q.change(AT, { kind: "tool_server_put", name: "files", definition: { command: "npx", env: { KEY: "⟦hidden:2⟧", OTHER: "⟦hidden:1⟧" } } })), "invalid", "AS-10: covers that changed places")
  assert.equal((await q.change(AT, { kind: "tool_server_put", name: "files", definition: { command: "npx", env: { KEY: "⟦hidden:1⟧", OTHER: "new" } } })).outcome, "done")
  assert.equal(q.text("codex"), ODD.replace("marked-other", "new"))
})

test("skills, plugins and marketplaces are changed by Codex itself; a plugin comes from the marketplace named, by its file or its name", async () => {
  const p = place()
  for (const c of [EVERY.skill_set, EVERY.plugin_install, { ...EVERY.plugin_install, marketplace: "far", id: "notes@far" }, EVERY.plugin_remove, EVERY.marketplace_add, EVERY.marketplace_remove, EVERY.marketplace_update, { ...EVERY.marketplace_update, name: "team" }])
    assert.equal((await p.change(AT, c)).outcome, "done")
  assert.deepEqual(p.codex.calls.filter((c) => c.method !== "plugin/list"), [
    { method: "skills/config/write", params: { name: "release-notes", enabled: false } }, { method: "plugin/install", params: { pluginName: "notes", marketplacePath: "/m/team/marketplace.json" } },
    { method: "plugin/install", params: { pluginName: "notes", remoteMarketplaceName: "far" } }, { method: "plugin/uninstall", params: { pluginId: "notes@team" } },
    { method: "marketplace/add", params: { source: "https://git.example/team" } }, { method: "marketplace/remove", params: { marketplaceName: "team" } },
    { method: "marketplace/upgrade", params: {} }, { method: "marketplace/upgrade", params: { marketplaceName: "team" } },
  ])
  assert.equal(causeOf(await p.change(AT, { ...EVERY.plugin_install, marketplace: "nowhere" })), "stale")
  assert.equal(causeOf(await p.change(AT, { ...EVERY.plugin_install, marketplace: "twice" })), "feature_off")
})

test("Codex answers wrongly, late, with an error or not at all: never called done, its own words never passed on", async () => {
  const p = place()
  p.write("codex", ODD)
  p.codex.answers["marketplace/upgrade"] = () => ({ errors: [{ marketplaceName: "team", message: "marked-token" }] })
  p.codex.answers["skills/config/write"] = () => ({ effectiveEnabled: true })
  const got = [await p.change(AT, EVERY.marketplace_update), await p.change(AT, EVERY.skill_set)]
  for (const odd of [null, [], "x", {}]) {
    p.codex.answers["marketplace/upgrade"] = () => odd
    if (odd === null || Array.isArray(odd) || odd === "x") got.push(await p.change(AT, EVERY.marketplace_update))
  }
  for (const [e, says] of [[new RpcError("refused", "marked-words", -32600), /didn't make the change/], [new RpcError("timed_out"), /isn't known whether/], [new RpcError("closed"), /isn't known whether/], [new Error("marked-odd"), /./]] as const) {
    p.codex.answers["marketplace/add"] = () => {
      throw e
    }
    const r = await p.change(AT, EVERY.marketplace_add)
    assert.match(saysOf(r), says)
    got.push(r)
  }
  p.codex.signsOut = false
  const out = await p.change(AT, EVERY.tool_server_sign_out)
  assert.equal(saysOf(out), "Codex didn't sign out of linear from here; run `codex mcp logout linear` at the computer.")
  assert.deepEqual(p.codex.runs, [["mcp", "logout", "linear"]])
  for (const r of [...got, out]) assert.equal(causeOf(r), "server_broke")
  assert.ok(!/marked|secret/.test(JSON.stringify([...got, out])))
  p.codex.answers["marketplace/add"] = () => {
    throw new NotReady(WORDS.notInstalled)
  }
  assert.deepEqual([causeOf(await p.change(AT, EVERY.marketplace_add)), saysOf(await p.change(AT, EVERY.marketplace_add))], ["feature_off", WORDS.notInstalled])
})

test("a Codex that lacks a method: refused as something it can't do, and from then on said beforehand, until another Codex is there", async () => {
  const p = place()
  p.codex.lacks.add("skills/config/write").add("plugin/list")
  const has = (kind: string) => p.writers.cannot("codex").some((c) => c.change === kind)
  assert.equal(has("skill_set") || has("plugin_install"), false)
  assert.equal(causeOf(await p.change(AT, EVERY.skill_set)), "feature_off")
  assert.equal(causeOf(await p.change(AT, EVERY.plugin_install)), "feature_off")
  assert.ok(has("skill_set") && has("plugin_install"))
  p.writers.tellCodexChanged()
  assert.equal(has("skill_set") || has("plugin_install"), false)
})

test("what Codex can't take is refused with its reason, and nothing is written or asked", async () => {
  const add = (o: Partial<Extract<SetupChange, { kind: "tool_server_add" }>>): SetupChange => ({ ...EVERY.tool_server_add, ...o })
  const bad: [SetupChange, string][] = [
    [add({ name: "a.b" }), "invalid"], [add({ name: "--url" }), "invalid"], [add({ name: "linear" }), "invalid"], [add({ name: "__proto__" }), "invalid"],
    [add({ scope: "project" }), "feature_off"], [add({ scope: "local" }), "feature_off"],
    [add({ form: { kind: "address", url: "https://x.example", transport: "sse", headers: [] } }), "feature_off"], [add({ form: { kind: "address", url: "https://x.example", transport: "x" as "http", headers: [] } }), "invalid"],
    [add({ form: { kind: "address", url: "file:///etc/passwd", transport: "http", headers: [] } }), "invalid"],
    [{ kind: "tool_server_switch", name: "linear", on: false, scope: "local" }, "feature_off"], [{ kind: "tool_server_switch", name: "nobody", on: false }, "stale"], [{ kind: "tool_server_remove", name: "nobody" }, "stale"],
    [{ kind: "tool_server_put", name: "linear", definition: { url: "⟦hidden:1⟧" } }, "invalid"], [{ kind: "tool_server_put", name: "linear", definition: "x" }, "invalid"], [{ kind: "tool_server_put", name: "linear", definition: { url: "https://x.example", a: null } }, "invalid"],
    [{ kind: "tool_server_sign_out", name: "--help" }, "invalid"], [{ kind: "tool_server_sign_out", name: "nobody" }, "stale"], [{ kind: "set_setting", key: "a..b", value: 1 }, "invalid"], [{ kind: "set_setting", key: "a", value: null }, "invalid"],
    [{ kind: "remove_setting", key: "nothing" }, "stale"], [{ kind: "plugin_install", id: "notes", marketplace: "team", scope: "project" }, "feature_off"], [{ kind: "marketplace_add", source: "-x" }, "invalid"],
    [{ kind: "skill_set", name: "x", state: "name_only" }, "feature_off"], [{ kind: "skill_set", name: "x", state: "user_only" }, "feature_off"], [{ kind: "skill_set", name: "a\nb", state: "on" }, "invalid"],
    [{ kind: "set_everyday", key: "web_search", value: "always" }, "invalid"], [{ kind: "set_everyday", key: "default_caution", value: "x" }, "invalid"], [{ kind: "set_everyday", key: "update_channel", value: "x" }, "feature_off"],
    [{ kind: "set_everyday", key: "effort_for_model", value: "x" }, "feature_off"], [{ kind: "set_everyday", key: "effort", value: "" }, "invalid"], [{ kind: "unheard_of" } as unknown as SetupChange, "invalid"],
  ]
  const p = place()
  p.write("codex", ODD)
  for (const [c, cause] of bad) assert.equal(causeOf(await p.change(AT, c)), cause, JSON.stringify(c))
  assert.equal(p.text("codex"), ODD)
  assert.equal(p.codex.calls.length + p.codex.runs.length + p.judge.asked.length, 0)
  p.write("codex", "a = ")
  assert.equal(saysOf(await p.change(AT, EVERY.set_everyday)), "The settings file can't be read as TOML. Mend it at the computer.")
})

test("NS-24: a yes is needed where the judge says so, also for what Codex does itself; until then Codex is told nothing", async () => {
  const p = place()
  p.write("codex", ODD)
  p.judge.answer = { kind: "ask", says: "a", confirmation: { says: "b", command: "c" } }
  for (const c of [EVERY.set_setting, EVERY.tool_server_add, EVERY.plugin_install, EVERY.marketplace_add, EVERY.skill_set, EVERY.tool_server_sign_out]) assert.equal((await p.change(AT, c, { yes: false })).outcome, "needs_yes")
  p.judge.answer = { kind: "forbidden", says: "Never." }
  for (const c of [EVERY.set_setting, EVERY.plugin_install]) assert.equal(causeOf(await p.change(AT, c)), "forbidden")
  assert.equal(p.codex.calls.length + p.codex.runs.length, 0)
  assert.equal(p.text("codex"), ODD)
})
