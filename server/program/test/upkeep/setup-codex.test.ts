/** Codex's setup page: its settings file read and changed, its own server asked for skills, plugins and marketplaces, and what it can't do said first. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { CODEX_LIST_MS } from "../../../upkeep/src/numbers.ts"
import { parseDoc } from "../../../upkeep/src/setup/doc.ts"
import { sample } from "../../../upkeep/test/kit.ts"
import { change as changeOf, fakeCtx, read, setupFor, view, type Setup } from "./setup-kit.ts"

const LIMIT = { timeout: 60_000 }
const CONFIG = `# Codex as I like it, written by me
model = "gpt-quince"   # for most days
model_reasoning_effort = "high"
approval_policy = "on-request"
sandbox_mode = "read-only"
web_search = "cached"

[shell_environment_policy]
set = { MY_FLAG = "1", OPENAI_API_KEY = "sk-proj-abcdefghijklmnop" }

[profiles.fast]
model = "gpt-quince-mini"

[projects."/home/priya/orchard"]
trust_level = "trusted"

# MCP servers
[mcp_servers.github]
command = "github-mcp"
args = [
  "--stdio", # talk on standard input
]
env = { GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123" }
`

interface Codex extends Setup {
  change(ch: unknown, yes?: boolean): ReturnType<typeof changeOf>
}
async function codex(t: Parameters<typeof setupFor>[0], text = CONFIG, extra: object = {}): Promise<Codex> {
  const w = await setupFor(t, { codex: text, extra })
  const skills = [{ name: "pdf", description: "Reads PDF forms", enabled: true, pluginId: null }, { name: "tidy:lint", description: "x", enabled: true, pluginId: "tidy" }]
  w.codex.answers = {
    "skills/list": () => ({ data: [{ cwd: w.h.folder, skills, errors: [] }] }),
    "skills/config/write": (p) => ((skills.find((s) => s.name === p.name)!.enabled = p.enabled), { effectiveEnabled: p.enabled }),
    "plugin/list": () => ({
      marketplaces: [{ name: "community", path: "/m/community/marketplace.json", plugins: [{ id: "tidy", name: "tidy", installed: true, enabled: true, version: "2.0.0", localVersion: "1.0.0" }, { id: "other", name: "other", installed: false }] }, { name: "empty", path: null, plugins: [] }],
      marketplaceLoadErrors: [{ marketplacePath: "/m/x", message: "?" }],
    }),
    "plugin/install": () => ({}), "plugin/uninstall": () => ({}), "marketplace/add": () => ({}), "marketplace/remove": () => ({}),
    "marketplace/upgrade": () => ({ errors: [] }),
  }
  return { ...w, change: (ch, yes = false) => changeOf(w, ch, { agent: "codex", yes }) }
}

test("AS-8: Codex's page shows its settings in the contract's words, with variables and tokens covered", LIMIT, async (t) => {
  const w = await codex(t)
  const v = await view(w, "codex")
  assert.doesNotMatch(JSON.stringify(v), /sk-proj|ghp_/)
  assert.deepEqual(v.files.map((f) => [f.level, f.state]), [["codex_config", "ok"]])
  assert.deepEqual(v.everyday.map((e) => [e.key, e.value]), [["default_model", "gpt-quince"], ["effort", "high"], ["default_caution", "ask"], ["web_search", "cached"]])
  assert.deepEqual(v.everyday.at(-1), sample("setup.read.answer~codex-cannot").ok.everyday[0], "which of its searches means off is said, never guessed")
  assert.deepEqual(v.everyday.filter((e) => e.off !== undefined).map((e) => e.key), ["web_search"])
  assert.deepEqual(v.env.map((e) => [e.name, e.value.kind]), [["MY_FLAG", "switch"], ["OPENAI_API_KEY", "hidden"]])
  assert.deepEqual(v.toolServers[0]!.definition, { command: "github-mcp", args: ["--stdio"], env: { GITHUB_TOKEN: "⟦hidden:2⟧" } })
  assert.deepEqual(v.skills.map((s) => [s.name, s.state, s.fixedBy]), [["pdf", "on", undefined], ["tidy:lint", "on", "plugin"]])
  assert.deepEqual(v.plugins.map((p) => [p.id, p.marketplace, p.version, p.updateAvailable, p.brings.skills]), [["tidy", "community", "1.0.0", true, 1]])
  assert.deepEqual([v.marketplaces, v.leftOut, v.rules], [[{ name: "community" }, { name: "empty" }], 1, []])
})

test("what Codex has no way to do is on its page before anybody tries, in the sample's words", LIMIT, async (t) => {
  const w = await codex(t)
  const says = new Map((await view(w, "codex")).cannot!.map((c) => [c.change as string, c.says]))
  for (const c of sample("setup.read.answer~codex-cannot").ok.cannot) assert.equal(says.get(c.change), c.says)
  assert.equal(says.has("skill_set"), false, "Codex does switch a skill, for every folder at once")
  const no = await w.change({ kind: "approvals_forget" }, true)
  assert.deepEqual([no.a.refused.cause, no.a.refused.says], ["feature_off", says.get("approvals_forget")])
})

test("AS-13, AS-14: Codex's never asking and full access are refused whatever is agreed to, anywhere in its file", LIMIT, async (t) => {
  const w = await codex(t, CONFIG + `\n[profiles.yolo]\napproval_policy = "never"\n`)
  const before = read(w.h.codexConfig)
  for (const ch of [
    { kind: "set_everyday", key: "default_caution", value: "skip_asking" },
    { kind: "set_setting", key: "approval_policy", value: "never" },
    { kind: "set_setting", key: "sandbox_mode", value: "danger-full-access" },
    { kind: "set_setting", key: "profiles.fast.sandbox_mode", value: "danger-full-access" },
    { kind: "set_setting", key: "profiles.other", value: { approval_policy: "never" } },
    { kind: "set_setting", key: "notice.hide_full_access_warning", value: true },
    // Chosen, a profile somebody made at the keyboard would do the same.
    { kind: "set_setting", key: "profile", value: "yolo" },
  ]) {
    const { a, asked } = await w.change(ch, true)
    assert.deepEqual([a.refused?.cause, asked.length], ["forbidden", 0], JSON.stringify([ch, a]))
  }
  assert.equal(read(w.h.codexConfig), before)
})

test("AS-15, AS-23: Codex's freer settings ask, stricter ones just save, and only that value changes", LIMIT, async (t) => {
  const w = await codex(t)
  for (const ch of [
    { kind: "set_everyday", key: "default_caution", value: "accept_edits" },
    { kind: "set_everyday", key: "default_caution", value: "own_judgement" },
    { kind: "set_everyday", key: "web_search", value: "live" },
    { kind: "set_setting", key: "projects./srv/x.trust_level", value: "trusted" },
    { kind: "set_setting", key: "notify", value: ["/bin/echo"] },
    { kind: "tool_server_add", name: "db", scope: "user", form: { kind: "command", command: "db-mcp", args: [], env: [] } },
  ]) {
    const { a } = await w.change(ch)
    assert.equal(a.refused?.cause, "needs_confirmation", JSON.stringify([ch, a]))
  }
  assert.equal(read(w.h.codexConfig), CONFIG)
  assert.ok((await w.change({ kind: "set_everyday", key: "web_search", value: "disabled" })).a.ok)
  assert.equal(read(w.h.codexConfig), CONFIG.replace(`web_search = "cached"`, `web_search = "disabled"`))
  assert.ok((await w.change({ kind: "set_everyday", key: "default_model", value: "gpt-10" })).a.ok)
  assert.ok((await w.change({ kind: "tool_server_switch", name: "github", on: false })).a.ok)
  assert.equal((parseDoc("toml", read(w.h.codexConfig)) as any).mcp_servers.github.enabled, false)
  assert.match(read(w.h.codexConfig), /"--stdio", # talk on standard input/)
})

test("AS-10: an MCP server saved with its cover untouched keeps its token; the cover anywhere else is refused", LIMIT, async (t) => {
  const w = await codex(t)
  const def = (await view(w, "codex")).toolServers[0]!.definition as any
  const { a } = await w.change({ kind: "tool_server_put", name: "github", definition: { ...def, args: ["--stdio", "--ro"] } }, true)
  assert.ok(a.ok, JSON.stringify(a))
  const { github } = (parseDoc("toml", read(w.h.codexConfig)) as any).mcp_servers
  assert.deepEqual([github.env.GITHUB_TOKEN, github.args], ["ghp_abcdefghijklmnopqrstuvwxyz0123", ["--stdio", "--ro"]])
  assert.equal((await w.change({ kind: "set_setting", key: "model", value: def.env.GITHUB_TOKEN }, true)).a.refused.cause, "invalid")
})

test("NS-24: a header typed on a device is in no question, page or history, and an undo still puts the file back", LIMIT, async (t) => {
  const w = await codex(t)
  const add = { kind: "tool_server_add", name: "linear", scope: "user", form: { kind: "address", url: "https://mcp.linear.app/mcp", transport: "http", headers: [{ name: "X-Key", value: "hdr-9f8e7d6c" }] } }
  const first = await w.change(add)
  assert.equal(first.a.refused.cause, "needs_confirmation")
  assert.ok((await w.change(add, true)).a.ok)
  const withIt = read(w.h.codexConfig)
  assert.match(withIt, /hdr-9f8e7d6c/)
  const next = await w.change({ kind: "set_setting", key: "hide_agent_reasoning", value: true })
  assert.ok(next.a.ok)
  const kept = JSON.stringify((await w.storage.setupHistory("codex")).list())
  assert.doesNotMatch(JSON.stringify([first, next, await view(w, "codex"), w.events, kept]), /hdr-9f/)
  const u = (await w.s.undo({ agent: "codex", basedOn: next.a.ok.revision }, fakeCtx(true))) as any
  assert.ok(u.ok, JSON.stringify(u))
  assert.equal(read(w.h.codexConfig), withIt)
})

test("AS-8, NS-24: what an option for a secret is given in a list of words is covered like any secret, and a change beside it can still be undone", LIMIT, async (t) => {
  // The same secret as a variable, and a header whose name the masker knows: neither may cost the undo.
  const text = `model = "gpt-quince"

[mcp_servers.trees]
command = "trees-mcp"
env = { PART = "orchard", TREES = "orchard-seven" }
args = ["--token", "orchard-seven", "--port", "8080", "--password=pear-nine", "plum"]

[mcp_servers.far]
url = "https://far.example/mcp"
http_headers = { Authorization = "Basic apple-six" }
`
  const w = await codex(t, text)
  const def = async () => (await view(w, "codex")).toolServers.find((s) => s.name === "trees")!.definition as any
  const { args } = await def()
  assert.deepEqual([args[0], args[2], args[3], args[5]], ["--token", "--port", "8080", "plum"])
  for (const i of [1, 4]) assert.match(args[i], /^⟦hidden:\d+⟧$/)
  const { a } = await w.change({ kind: "tool_server_put", name: "trees", definition: { ...(await def()), command: "trees" } }, true)
  assert.deepEqual([a.ok?.undoPossible, read(w.h.codexConfig)], [true, text.replace("trees-mcp", "trees")], "the cover brought it back")
  assert.doesNotMatch(JSON.stringify([await view(w, "codex"), w.events, (await w.storage.setupHistory("codex")).list()]), /orchard|pear-nine|apple-six/)
  const u = (await w.s.undo({ agent: "codex", basedOn: a.ok.revision }, fakeCtx(true))) as any
  assert.ok(u.ok, JSON.stringify(u))
  assert.equal(read(w.h.codexConfig), text)
})

test("NS-24: a secret in a comment is kept in no history, so there is no undo beside it", LIMIT, async (t) => {
  const w = await codex(t, `# once: x --token orchard-seven\nmodel = "gpt-quince"\n`)
  const { a } = await w.change({ kind: "set_everyday", key: "default_model", value: "gpt-10" })
  assert.equal(a.ok.undoPossible, false)
  assert.doesNotMatch(JSON.stringify((await w.storage.setupHistory("codex")).list()), /orchard/)
})

test("AS-11: a config.toml that can't be read is never shown or written", LIMIT, async (t) => {
  const broken = `model = "x"\nOPENAI_API_KEY = "sk-proj-zzzzzzzzzzzzzzzz"\n[[[ nope`
  const w = await codex(t, broken)
  const v = await view(w, "codex")
  assert.equal(v.files[0]!.state, sample("setup.read.answer~codex-broken").ok.files[0].state)
  assert.deepEqual([v.settings, v.env, v.everyday], [[], [], []])
  const { a } = await w.change({ kind: "set_setting", key: "model", value: "y" }, true)
  assert.deepEqual([a.refused.cause, a.refused.file], ["file_refused", { why: "in_words" }])
  assert.doesNotMatch(JSON.stringify([v, a]), /sk-proj/)
  assert.equal(read(w.h.codexConfig), broken)
})

test("a skill is switched for every folder at once, which is said before the yes", LIMIT, async (t) => {
  const w = await codex(t)
  const off = { kind: "skill_set", name: "pdf", state: "off" }
  const first = await w.change(off)
  assert.equal(first.a.refused.cause, "needs_confirmation")
  assert.match(first.asked[0]!.says, /in every folder, not only here/)
  assert.ok(!w.codex.asked.some((a) => a.method === "skills/config/write"))
  assert.ok((await w.change(off, true)).a.ok)
  assert.equal((await view(w, "codex")).skills[0]!.state, "off")
  assert.equal((await w.change({ ...off, state: "name_only" }, true)).a.refused.cause, "feature_off")
})

test("plugins and marketplaces go through Codex's own server, after a yes where something new could run", LIMIT, async (t) => {
  const w = await codex(t)
  for (const [ch, method, params, asks] of [
    [{ kind: "marketplace_update", name: "community" }, "marketplace/upgrade", { marketplaceName: "community" }, true],
    [{ kind: "marketplace_update" }, "marketplace/upgrade", {}, true],
    [{ kind: "marketplace_add", source: "orchard/plugins" }, "marketplace/add", { source: "orchard/plugins" }, true],
    [{ kind: "marketplace_remove", name: "community" }, "marketplace/remove", { marketplaceName: "community" }, false],
    [{ kind: "plugin_install", id: "other", marketplace: "community" }, "plugin/install", { marketplacePath: "/m/community/marketplace.json", pluginName: "other" }, true],
    [{ kind: "plugin_remove", id: "tidy" }, "plugin/uninstall", { pluginId: "tidy" }, false],
  ] as const) {
    w.codex.asked = []
    const first = await w.change(ch)
    if (asks) {
      assert.equal(first.a.refused?.cause, "needs_confirmation", ch.kind)
      assert.ok(!w.codex.asked.some((a) => a.method === method), `${ch.kind} before the yes`)
      assert.ok((await w.change(ch, true)).a.ok, ch.kind)
    } else assert.ok(first.a.ok, JSON.stringify(first.a))
    assert.deepEqual(w.codex.asked.find((a) => a.method === method)?.params, params, ch.kind)
  }
})

test("a Codex that can't be asked leaves its lists out, never empty ones, and doesn't hold the page up", LIMIT, async (t) => {
  const w = await codex(t)
  w.codex.answers = {}
  const alone = await view(w, "codex")
  assert.deepEqual([alone.marketplaces, alone.plugins, alone.everyday.length], [undefined, [], 4])
  // One that never answers: the page comes without its lists once their time is over.
  const reached = ["skills/list", "plugin/list"].map((method) => new Promise<void>((asked) => (w.codex.answers[method] = () => (asked(), new Promise(() => {})))))
  const page = view(w, "codex")
  for (const asked of reached) {
    await asked
    await w.time.advance(CODEX_LIST_MS)
  }
  assert.equal((await page).marketplaces, undefined)
})

test("while Codex isn't in use its setup is off, and Claude Code's isn't", LIMIT, async (t) => {
  const w = await codex(t, CONFIG, { withCodex: () => false })
  const off = (await w.s.read("codex")) as any
  assert.deepEqual(off.refused, { cause: "feature_off", says: "Codex isn't in use on this server.", retry: "no" })
  await view(w)
  // A made-up text in the place of the agent's name is no agent.
  assert.equal(((await w.s.read("copilot")) as any).refused.cause, "invalid")
})
