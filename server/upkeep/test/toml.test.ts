import { test } from "node:test"
import assert from "node:assert/strict"
import { parseToml, tomlSet, tomlRemove, tomlValue, TomlEditError } from "../src/text/toml.ts"

/** A Codex config.toml as the facts show one: settings, a profile, trust per folder, MCP servers, comments. */
export const CODEX_CONFIG = `# Codex as I like it, written by me
model = "gpt-quince"   # for most days
model_reasoning_effort = "high"
approval_policy = "on-request"
sandbox_mode = "read-only"

[shell_environment_policy]
set = { MY_FLAG = "1", OPENAI_API_KEY = "sk-proj-abcdefghijklmnop" }

[profiles.fast]
model = "gpt-quince-mini"
approval_policy = "on-request"

[projects."/home/priya/orchard"]
trust_level = "trusted"

# MCP servers
[mcp_servers.github]
command = "github-mcp"
args = [
  "--stdio", # talk on standard input
  "--read-only",
]
env = { GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz" }

[[profiles.list]]
name = "x"
`

function ok(text: string) {
  const p = parseToml(text)
  assert.ok(p, "parses")
  return p
}

test("TOML: the facts' settings are read with their places", () => {
  const p = ok(CODEX_CONFIG)
  assert.equal((p.value as Record<string, unknown>).model, "gpt-quince")
  assert.deepEqual((p.value as { shell_environment_policy: unknown }).shell_environment_policy, { set: { MY_FLAG: "1", OPENAI_API_KEY: "sk-proj-abcdefghijklmnop" } })
  assert.deepEqual((p.value as { projects: unknown }).projects, { "/home/priya/orchard": { trust_level: "trusted" } })
  assert.deepEqual((p.value as { mcp_servers: { github: { args: string[] } } }).mcp_servers.github.args, ["--stdio", "--read-only"])
  const at = p.sections.find((x) => x.path.join(".") === "profiles.fast")!.lines[0]!.at
  assert.equal(CODEX_CONFIG.slice(at.start, at.end), '"gpt-quince-mini"')
  assert.equal(p.sections.at(-1)!.listed, true)
})

test("TOML: every kind of value", () => {
  const p = ok(`a = 'lit\\no'\nb = """\nmulti\\\n   line"""\nc = '''\nraw\\n'''\nd = 0x1F\ne = 1_000\nf = -3.5e2\ng = inf\nh = 1979-05-27T07:32:00Z\ni = [ [1, 2], ["x"] ]\nj = { x.y = 1 }\nk = "\\u00e9\\t"\n"quoted key" = true\n`)
  assert.deepEqual(p.value, { a: "lit\\no", b: "multiline", c: "raw\\n", d: 31, e: 1000, f: -350, g: Infinity, h: "1979-05-27T07:32:00Z", i: [[1, 2], ["x"]], j: { x: { y: 1 } }, k: "é\t", "quoted key": true })
})

test("TOML: broken files are refused", () => {
  for (const bad of ["[a\nb=1", "[t]\n[t]", "a = ", "a = 'x\ny'", "a = 1 b = 2", "a = 1\na = 2", "a = \"x", "a = {x = 1,}", "a.b = 1\n[a]\nb = 2", "k = tru", "x = [1, 2", "[a]\n[b]\na.c = 1\n[a]", "[a.b]\n[a]\nb.c = 1", 'k = "\\ud800"', "a = 1\rb = 2"]) {
    assert.equal(parseToml(bad), null, bad)
  }
})

test("AS-23: TOML: changing one value changes only that value", () => {
  const out = tomlSet(CODEX_CONFIG, ["model"], "gpt-10")
  assert.equal(out, CODEX_CONFIG.replace('model = "gpt-quince"   # for most days', 'model = "gpt-10"   # for most days'))
  const out2 = tomlSet(CODEX_CONFIG, ["profiles", "fast", "approval_policy"], "untrusted")
  assert.equal(out2, CODEX_CONFIG.replace('approval_policy = "on-request"\n\n[projects', 'approval_policy = "untrusted"\n\n[projects'))
})

test("AS-23: TOML: a new key joins its table; a new table goes at the end; inline tables are written again", () => {
  const out = tomlSet(CODEX_CONFIG, ["web_search"], "cached")
  assert.ok(out.includes('sandbox_mode = "read-only"\nweb_search = "cached"\n\n[shell_environment_policy]'), out)
  const out2 = tomlSet(CODEX_CONFIG, ["mcp_servers", "github", "enabled"], false)
  assert.ok(out2.includes('env = { GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz" }\nenabled = false\n\n[[profiles.list]]'), out2)
  const out3 = tomlSet(CODEX_CONFIG, ["shell_environment_policy", "set", "MY_FLAG"], "0")
  assert.ok(out3.includes('set = { MY_FLAG = "0", OPENAI_API_KEY = "sk-proj-abcdefghijklmnop" }'), out3)
  const out4 = tomlSet("model = \"x\"\n", ["mcp_servers", "db", "command"], "db-mcp")
  assert.equal(out4, 'model = "x"\n\n[mcp_servers.db]\ncommand = "db-mcp"\n')
  assert.deepEqual(ok(tomlSet("", ["model"], "m")).value, { model: "m" })
  assert.deepEqual(ok(tomlSet("[a]\nx = 1\n", ["top"], 2)).value, { top: 2, a: { x: 1 } })
  assert.throws(() => tomlSet(CODEX_CONFIG, ["profiles", "list", "name"], "y"), TomlEditError)
  for (const t of [out, out2, out3, out4]) ok(t)
})

test("AS-23: TOML: removing a key or a table removes only its lines", () => {
  const out = tomlRemove(CODEX_CONFIG, ["model_reasoning_effort"])
  assert.equal(out, CODEX_CONFIG.replace('model_reasoning_effort = "high"\n', ""))
  const out2 = tomlRemove(CODEX_CONFIG, ["mcp_servers", "github"])
  assert.ok(!out2.includes("github"))
  assert.ok(out2.includes("# MCP servers\n[[profiles.list]]"), out2)
  const out3 = tomlRemove(CODEX_CONFIG, ["shell_environment_policy", "set", "OPENAI_API_KEY"])
  assert.ok(out3.includes('set = { MY_FLAG = "1" }'))
  assert.equal(tomlRemove(CODEX_CONFIG, ["nothing"]), CODEX_CONFIG)
  for (const t of [out, out2, out3]) ok(t)
})

test("TOML: values are written as TOML", () => {
  assert.equal(tomlValue({ a: [1, "x"], "b c": true, d: 1.5 }), '{ a = [1, "x"], "b c" = true, d = 1.5 }')
  assert.equal(tomlValue("q\"\u007f"), '"q\\"\\u007F"')
  assert.throws(() => tomlValue(null), TomlEditError)
})

test("AS-23: TOML: inside a list and an inline table only what is named changes", () => {
  const text = 'rows = [\n  1.0, # the old trees\n  2026-03-21,\n]\ntree = { sort = "quince", planted = 1998-11-02, height = 4.0, at.row = 1, at.place = 2 }\n'
  assert.equal(tomlSet(text, ["rows", 2], 3), text.replace("2026-03-21,", "2026-03-21,\n  3"))
  assert.equal(tomlSet(text, ["tree", "sort"], "medlar"), text.replace("quince", "medlar"))
  assert.equal(tomlSet(text, ["tree", "old"], true), text.replace("at.place = 2", "at.place = 2, old = true"))
  assert.equal(tomlRemove(text, ["rows", 0]), text.replace("  1.0, #", "  #"))
  assert.equal(tomlRemove(text, ["tree", "at"]), text.replace(", at.row = 1, at.place = 2", ""))
  assert.equal(tomlSet("a = []\nb = {}\n", ["a", 0], 1), "a = [1]\nb = {}\n")
  assert.equal(tomlSet("a = []\nb = {}\n", ["b", "c"], 1), "a = []\nb = { c = 1 }\n")
})

test("AS-23: TOML: a new line of the top goes before the first header and the comment that is the header's", () => {
  assert.equal(tomlSet("# mine\n\n# trees\n[tree]\nx = 1\n", ["model"], "m"), '# mine\n\nmodel = "m"\n\n# trees\n[tree]\nx = 1\n')
  assert.equal(tomlSet("# mine\n", ["model"], "m"), '# mine\nmodel = "m"\n')
  assert.equal(tomlSet("tree.sort = 1\n[song]\n", ["tree", "row"], 2), "tree.sort = 1\ntree.row = 2\n[song]\n")
  assert.equal(tomlRemove("[tree]\n  sort = 1\n  row = 2\n", ["tree", "sort"]), "[tree]\n  row = 2\n")
})
