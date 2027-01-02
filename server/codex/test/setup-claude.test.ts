/**
 * Changes of Claude Code's setup from a device: every request of the contract's samples (one is Codex's), what it does to the files, and every way it
 * is refused.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { RequestOf, SetupChange, SetupView } from "../../codec/src/index.ts"
import { writeAnswer } from "../../codec/src/index.ts"
import { listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { SETTINGS_MAX } from "../src/numbers.ts"
import { causeOf, Place, saysOf, type LevelName } from "./setup-place.ts"
import type { SetupWritersOptions } from "../src/setup/writers.ts"

const places: Place[] = []
after(() => places.forEach((p) => p.remove()))
function place(o: Partial<SetupWritersOptions> = {}): Place {
  const p = new Place(o)
  places.push(p)
  return p
}
type Request = RequestOf<"setup.change">
const sampleOf = (name: string) => JSON.parse(JSON.stringify(loadSample(name).value)) as { refused: { says: string; cause: string } }
const refusedAs = (name: string) => sampleOf(name).refused

/** A file as people write them: comments, an odd order, their own spacing, no last line end. */
const ODD = `// mine, don't touch
{
  "theme" : "dark",   // easier at night
  "env": { "MY_FLAG": "0", "API_TOKEN": "tok-marked-1" },
    "permissions": {
      "deny": ["Read(./.env)"],
      "allow": [ "Bash(npm test)", "Bash(ls)" ], /* both of them */
      "defaultMode": "default" },
  "model": "opus", "zoo": [1,2,  3]
}`

/** A variable's value isn't kept, so changing one can't be undone. */
const SECRET = (c: SetupChange): boolean => /_env$/.test(c.kind) || (c.kind === "set_setting" && c.key === "env")

/** The pieces in which two texts differ: what was there, and what is. */
function difference(a: string, b: string): [string, string] {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  let j = 0
  while (j < a.length - i && j < b.length - i && a.at(-1 - j) === b.at(-1 - j)) j++
  return [a.slice(i, a.length - j), b.slice(i, b.length - j)]
}

test("AS-23: one value changed in a file with comments, an odd order and spacing of its own: only that value's letters differ", async () => {
  const cases: [SetupChange, string, string][] = [
    [{ kind: "set_setting", key: "theme", value: "light" }, "dark", "light"],
    [{ kind: "set_everyday", key: "default_model", value: "sonnet" }, "opus", "sonnet"],
    [{ kind: "set_env", name: "MY_FLAG", value: "1", keep: false }, "0", "1"],
    [{ kind: "change_rule", id: "rl-1", rule: "Bash(npm run test)", keepAsTyped: false }, "", "run "],
    [{ kind: "add_rule", list: "deny", rule: "Read(./keys)", keepAsTyped: false }, "", ', "Read(./keys)"'],
    [{ kind: "set_everyday", key: "default_caution", value: "plan_first" }, "default", "plan"],
    [{ kind: "remove_env", name: "MY_FLAG" }, '"MY_FLAG": "0", ', ""],
    [{ kind: "set_setting", key: "env", value: { MY_FLAG: "2", API_TOKEN: "⟦hidden:2⟧" } }, "0", "2"],
  ]
  for (const [change, was, is] of cases) {
    const p = place()
    p.write("user", ODD)
    const r = await p.change("user", change)
    assert.deepEqual(r, { outcome: "done", revision: p.revision("user"), counts: "new_sessions", undoPossible: !SECRET(change) }, JSON.stringify(change))
    const [a, b] = difference(ODD, p.text("user"))
    assert.deepEqual([a.length, b.length], [was.length, is.length], `${JSON.stringify(change)}: ${a} -> ${b}`)
    assert.equal(p.text("user").length, ODD.length - was.length + is.length)
    assert.ok(p.text("user").startsWith("// mine, don't touch\n{\n") && p.text("user").endsWith("[1,2,  3]\n}"))
  }
})

/** For each request of the contract's samples: what is there before, and what has to be so after. */
const USER = { theme: "dark", env: { MY_FLAG: "0" }, permissions: { allow: ["Bash(ls *)", "Bash(cat *)"], ask: [] } }
const GITHUB = { command: "github-mcp", args: ["--old"], env: { GITHUB_TOKEN: "ghp-marked" } }
const LINEAR = '[mcp_servers.linear]\nurl = "https://l.example"\n'
const EXPECTED: Record<string, (p: Place) => unknown> = {
  "": (p) => assert.equal(p.read("user").theme, "light"),
  "add-rule": (p) => assert.deepEqual(p.read("user").permissions, { allow: ["Bash(ls *)", "Bash(cat *)", "Bash(npm test *)"], ask: [] }),
  "change-rule": (p) => assert.deepEqual(p.read("user").permissions, { allow: ["Bash(npm run test *)", "Bash(cat *)"], ask: [] }),
  "move-rule": (p) => assert.deepEqual(p.read("user").permissions, { allow: ["Bash(cat *)"], ask: ["Bash(ls *)"] }),
  "remove-rule": (p) => assert.deepEqual(p.read("user").permissions, { allow: ["Bash(ls *)"], ask: [] }),
  "set-env": (p) => assert.deepEqual(p.read("user").env, { MY_FLAG: "1" }),
  "remove-env": (p) => assert.deepEqual(p.read("user").env, {}),
  "remove-setting": (p) => assert.ok(!("theme" in p.read("user"))),
  "set-everyday": (p) => assert.equal(p.read("user").model, "sonnet"),
  "skill-set": (p) => assert.deepEqual(p.read("user")["skills-of-the-test"], { pdf: "name-only" }),
  "plugin-option": (p) => assert.deepEqual(p.read("user")["options-of-the-test"], { "lint-helper": { level: "strict" } }),
  "replace-text": (p) => assert.equal(p.text("user"), '{\n  "model": "sonnet",\n  "env": { "ANTHROPIC_AUTH_TOKEN": "sk-marked" }\n}\n'),
  "approvals-forget": (p) => assert.deepEqual([p.read("local"), p.read("state").projects], [{ theme: "dark" }, { [p.folder]: { hasTrustDialogAccepted: false } }]),
  "tool-server-approve": (p) => assert.deepEqual([p.read("local"), p.read("state").projects], [{ theme: "dark", disabledMcpjsonServers: ["db"] }, { [p.folder]: { hasTrustDialogAccepted: false } }]),
  "tool-server-switch": (p) => assert.equal(p.text("codex"), `${LINEAR}enabled = false\n`),
  "tool-server-switch-local": (p) => assert.deepEqual(p.read("local").disabledMcpServers, ["linear"]),
  "tool-server-add-address": (p) => assert.deepEqual(p.read("brought"), { mcpServers: { db: { command: "db" }, linear: { type: "sse", url: "https://mcp.linear.app/sse", headers: { "X-Team": "CHO" } } } }),
  "tool-server-add-command": (p) => ran(p, ["mcp", "add-json", "--scope", "user", "files", '{"command":"npx","args":["-y","@example/files-server","/home/priya/docs"],"env":{"FILES_TOKEN":"tok-redacted-in-real-life"}}']),
  "tool-server-put": (p) => ran(p, ["mcp", "remove", "--scope", "user", "github"], ["mcp", "add-json", "--scope", "user", "github", '{"command":"github-mcp","env":{"GITHUB_TOKEN":"ghp-marked"}}']),
  "tool-server-remove": (p) => ran(p, ["mcp", "remove", "--scope", "user", "github"]),
  "tool-server-sign-out": (p) => ran(p, ["mcp", "logout", "db"]),
  "marketplace-add": (p) => ran(p, ["plugin", "marketplace", "add", "github.com/priya/plugins"]),
  "marketplace-remove": (p) => ran(p, ["plugin", "marketplace", "remove", "community"]),
  "marketplace-update": (p) => ran(p, ["plugin", "marketplace", "update"]),
  "marketplace-update-one": (p) => ran(p, ["plugin", "marketplace", "update", "anthropic-tools"]),
  "plugin-install": (p) => ran(p, ["plugin", "install", "--scope", "user", "lint-helper@community"]),
  "plugin-install-project": (p) => ran(p, ["plugin", "install", "--scope", "project", "lint-helper@anthropic-tools"]),
  "plugin-remove": (p) => ran(p, ["plugin", "uninstall", "--scope", "user", "lint-helper"]),
  "plugin-switch": (p) => ran(p, ["plugin", "disable", "--scope", "user", "lint-helper"]),
  "plugin-update": (p) => ran(p, ["plugin", "update", "--scope", "user", "lint-helper"]),
  "tool-server-sign-in": () => undefined,
}
function ran(p: Place, ...words: string[][]): void {
  assert.deepEqual(p.claude.runs.map((r) => r.words), words)
}

test("setup.change.request*: every request of the contract's samples does what it says, and nothing else", async () => {
  const names = listSamples().map((s) => (typeof s === "string" ? s : s.name)).filter((n) => /^setup\.change\.request/.test(n)).map((n) => n.split("~")[1] ?? "")
  assert.deepEqual([...names].sort(), Object.keys(EXPECTED).sort())
  for (const name of names) {
    const began: unknown[] = []
    const p = place({ signIn: async (r, by) => (began.push([r, by.deviceId]), { ok: {} }) })
    const s = loadSample(`setup.change.request${name && `~${name}`}`).value as Request
    p.write("user", name === "replace-text" ? { env: { ANTHROPIC_AUTH_TOKEN: "sk-marked" } } : USER)
    p.write("local", { theme: "dark", ...(name === "approvals-forget" ? { enabledMcpjsonServers: ["db"], disabledMcpjsonServers: ["x"] } : {}) })
    p.write("brought", { mcpServers: { db: { command: "db" } } })
    p.write("codex", LINEAR)
    p.write("state", {
      numStartups: 3, mcpServers: { github: GITHUB, linear: { type: "http", url: "https://l.example" } },
      projects: { [p.folder]: { hasTrustDialogAccepted: false, ...(name === "approvals-forget" ? { enabledMcpjsonServers: ["db"], enableAllProjectMcpServers: true } : {}) } },
    })
    const before = p.all()
    const r = await p.change(s.level as LevelName, s.change as SetupChange, { ...(s.folder ? { folder: p.folder } : {}) })
    assert.equal(s.agent, s.level === "codex_config" ? "codex" : "claude_code", name)
    assert.equal(r.outcome, "done", `${name}: ${JSON.stringify(r)}`)
    EXPECTED[name]!(p)
    // One file and no more; where the agent does it itself, none.
    const after = p.all()
    const touched = Object.keys(after).filter((f) => after[f] !== before[f])
    assert.equal(touched.length, p.claude.runs.length || name === "tool-server-sign-in" ? 0 : name === "approvals-forget" ? 2 : 1, `${name}: ${touched}`)
    assert.deepEqual(began, name === "tool-server-sign-in" ? [[{ agent: "claude_code", name: "db" }, "dv-pear"]] : [], name)
    assert.equal(p.judge.asked.length, name === "tool-server-sign-in" ? 0 : touched.length || 1, `${name}: judged`)
  }
})

test("setup.change.answer~stale: changed meanwhile, before the change or at its last moment, nothing is written and the contract's sentence is said", async () => {
  const p = place()
  p.write("user", ODD)
  const old = p.revision("user")
  p.write("user", `${ODD}\n`)
  const r = await p.change("user", { kind: "set_setting", key: "theme", value: "light" }, { basedOn: old })
  assert.deepEqual(r.outcome === "refused" && r.refusal, refusedAs("setup.change.answer~stale"))
  assert.equal(p.text("user"), `${ODD}\n`)
  // While it is judged somebody else writes the file.
  const q = place({ judge: () => (q.write("user", '{"theme":"blue"}'), { kind: "fine" }) })
  q.write("user", ODD)
  const late = await q.change("user", { kind: "set_setting", key: "theme", value: "light" })
  assert.deepEqual(late.outcome === "refused" && late.refusal, refusedAs("setup.change.answer~stale"))
  assert.equal(q.text("user"), '{"theme":"blue"}')
  assert.deepEqual(fs.readdirSync(path.dirname(q.files.user)), ["settings.json"], "no half file is left beside it")
  // The same for a file that wasn't there.
  const n = place({ judge: () => (n.write("user", "{}"), { kind: "fine" }) })
  assert.equal(causeOf(await n.change("user", { kind: "set_setting", key: "theme", value: "light" })), "stale")
  assert.equal(n.text("user"), "{}")
})

test("AS-22 setup.change.answer~is-link: a settings file that is a link, one under a folder that is a link, or one with a second name is never written through", async () => {
  const change: SetupChange = { kind: "set_setting", key: "theme", value: "light" }
  const ways: ((p: Place) => LevelName)[] = [
    (p) => (fs.renameSync(p.files.user, path.join(p.dir, "real.json")), fs.symlinkSync(path.join(p.dir, "real.json"), p.files.user), "user"),
    (p) => (fs.renameSync(path.join(p.home, ".claude"), path.join(p.dir, "elsewhere")), fs.symlinkSync(path.join(p.dir, "elsewhere"), path.join(p.home, ".claude")), "user"),
    (p) => (fs.linkSync(p.files.user, path.join(p.dir, "second.json")), "user"),
    (p) => (fs.renameSync(path.join(p.folder, ".claude"), path.join(p.dir, "theirs")), fs.symlinkSync(path.join(p.dir, "theirs"), path.join(p.folder, ".claude")), "project"),
    (p) => (fs.symlinkSync("/nowhere/at/all", p.files.local), "local"),
  ]
  for (const [i, way] of ways.entries()) {
    const p = place()
    p.write("user", ODD)
    p.write("project", ODD)
    const level = way(p)
    const before = p.all()
    const r = await p.change(level, change)
    assert.deepEqual(r.outcome === "refused" && r.refusal, refusedAs("setup.change.answer~is-link"), String(i))
    assert.deepEqual(p.all(), before)
  }
})

test("AS-22: no folder that is missing is made; that is said, and how to come to one", async () => {
  const p = place()
  fs.rmSync(path.join(p.folder, ".claude"), { recursive: true })
  for (const level of ["project", "local"] as const) {
    const r = await p.change(level, { kind: "set_setting", key: "theme", value: "light" })
    assert.deepEqual(r.outcome === "refused" && [r.refusal.cause, (r.refusal as { file?: unknown }).file], ["file_refused", { why: "in_words" }])
    assert.equal(fs.existsSync(path.join(p.folder, ".claude")), false)
  }
  // The folder there and only the file missing: it is made, for the owner alone.
  const q = place()
  assert.equal((await q.change("user", { kind: "set_setting", key: "theme", value: "light" })).outcome, "done")
  assert.deepEqual([q.read("user"), fs.statSync(q.files.user).mode & 0o777], [{ theme: "light" }, 0o600])
})

test("setup.change.answer~broken-file, ~read-only: said in the contract's words; so are a file that is too large and an organisation's own", async () => {
  const change: SetupChange = { kind: "set_setting", key: "theme", value: "light" }
  const p = place()
  p.write("user", '{ "theme": ')
  const broken = await p.change("user", change)
  assert.deepEqual(broken.outcome === "refused" && broken.refusal, refusedAs("setup.change.answer~broken-file"))
  p.write("user", ODD)
  fs.chmodSync(p.files.user, 0o400)
  const only = await p.change("user", change)
  assert.deepEqual(only.outcome === "refused" && only.refusal, refusedAs("setup.change.answer~read-only"))
  assert.equal(p.judge.asked.length, 0, "nobody is asked for a yes to what can't be done")
  fs.chmodSync(p.files.user, 0o600)
  p.write("user", `{"a":"${"x".repeat(SETTINGS_MAX)}"}`)
  const big = await p.change("user", change)
  assert.deepEqual(big.outcome === "refused" && (big.refusal as { file?: unknown }).file, { why: "in_words" })
  const managed = await p.writers.change({ agent: "claude_code", level: "managed", basedOn: "x", change }, { deviceId: "d", yes: true })
  assert.deepEqual(managed.outcome === "refused" && managed.refusal, refusedAs("setup.change.answer~read-only"))
})

test("setup.change.answer~forbidden, ~needs-confirmation: the judge's words are passed on as they are; nothing is written before a yes", async () => {
  const p = place()
  p.write("user", ODD)
  const f = refusedAs("setup.change.answer~forbidden") as { says: string; field?: string }
  p.judge.answer = { kind: "forbidden", says: f.says, field: f.field! }
  const no = await p.change("user", { kind: "set_everyday", key: "default_caution", value: "skip_asking" })
  assert.deepEqual(no.outcome === "refused" && no.refusal, f)
  const asked = p.judge.asked[0]!
  assert.equal((asked.file!.after.permissions as { defaultMode: string }).defaultMode, "bypassPermissions", "judged on what would stand there")
  assert.equal((asked.file!.before.permissions as { defaultMode: string }).defaultMode, "default")
  const n = refusedAs("setup.change.answer~needs-confirmation") as unknown as { says: string; confirmation: { says: string; command: string } }
  p.judge.answer = { kind: "ask", says: n.says, confirmation: { says: n.confirmation.says, command: n.confirmation.command } }
  const hook: SetupChange = { kind: "set_setting", key: "hooks", value: { UserPromptSubmit: [{ command: "~/bin/log-prompt.sh" }] } }
  assert.deepEqual(await p.change("user", hook, { yes: false }), { outcome: "needs_yes", says: n.says, confirmation: { says: n.confirmation.says, command: n.confirmation.command } })
  assert.equal(p.text("user"), ODD)
  assert.equal((await p.change("user", hook, { yes: true })).outcome, "done")
  // What the agent does itself is judged as well.
  p.judge.answer = { kind: "ask", says: "a", confirmation: { says: "b" } }
  assert.equal((await p.change("user", { kind: "plugin_install", id: "x", marketplace: "y" }, { yes: false })).outcome, "needs_yes")
  assert.equal(p.claude.runs.length, 0)
})

test("AS-10: a cover that comes back means leave it, in its own place only; moved, made up or in a name it is invalid, and it is never written", async () => {
  const text = '{\n  "env": { "A": "sec-marked-a", "B": "sec-marked-b" },\n  "args": ["--token=sec-marked-c"]\n}\n'
  const good: [SetupChange, string][] = [
    [{ kind: "set_setting", key: "env", value: { A: "⟦hidden:1⟧", B: "new" } }, text.replace("sec-marked-b", "new")],
    [{ kind: "replace_text", text: '{ "env": { "B": "⟦hidden:2⟧" }, "args": ["--token=⟦hidden:3⟧", "x"] }' }, '{ "env": { "B": "sec-marked-b" }, "args": ["--token=sec-marked-c", "x"] }'],
  ]
  for (const [c, is] of good) {
    const p = place()
    p.write("user", text)
    assert.equal((await p.change("user", c)).outcome, "done")
    assert.equal(p.text("user"), is)
  }
  const bad: SetupChange[] = [
    { kind: "set_setting", key: "env", value: { A: "⟦hidden:2⟧", B: "⟦hidden:1⟧" } },
    { kind: "set_setting", key: "theme", value: "⟦hidden:1⟧" },
    { kind: "set_setting", key: "env", value: { A: "⟦hidden:9⟧" } },
    { kind: "set_setting", key: "env", value: { "⟦hidden:1⟧": "x" } },
    { kind: "set_setting", key: "env", value: { A: "⟦hidden:1⟧⟦hidden:1⟧" } },
    { kind: "set_env", name: "A", value: "⟦hidden:2⟧", keep: false },
    { kind: "set_env", name: "C", value: "⟦hidden⟧", keep: false },
    { kind: "add_rule", list: "allow", rule: "Bash(⟦hidden:1⟧)", keepAsTyped: false },
    { kind: "replace_text", text: '{ "env": { "A": "x" } } // ⟦hidden:1⟧' },
    { kind: "replace_text", text: '{ "theme": "⟦hidden:1⟧" }' },
    { kind: "tool_server_add", name: "n", scope: "user", form: { kind: "address", url: "https://x.example", transport: "http", headers: [{ name: "A", value: "⟦hidden⟧" }] } },
  ]
  for (const c of bad) {
    const p = place()
    p.write("user", text)
    const r = await p.change("user", c)
    assert.equal(causeOf(r), "invalid", JSON.stringify(c))
    assert.ok(!JSON.stringify(r).includes("sec-marked"))
    assert.equal(p.text("user"), text)
    assert.equal(p.claude.runs.length, 0)
  }
})

test("AS-8 AS-9 NS-24: values set from a phone, and secrets that stood there, are in no answer, no refusal, no history and no output of the server's", async () => {
  const said: unknown[] = []
  const out = ["log", "info", "warn", "error", "debug"] as const
  const was = out.map((k) => console[k])
  out.forEach((k) => (console[k] = (...a: unknown[]) => void said.push(a)))
  try {
    const p = place()
    p.write("user", { env: { OLD: "marked-old" }, args: ["--token=marked-arg"], theme: "x" })
    p.write("state", { mcpServers: { linear: { url: "https://x.example", headers: { Authorization: "marked-state" } } } })
    p.write("brought", { mcpServers: {} })
    p.write("project", { theme: "x" })
    const form = (headers: { name: string; value: string }[]) => ({ kind: "address", url: "https://x.example", transport: "http", headers }) as const
    const changes: [LevelName, SetupChange][] = [
      ["user", { kind: "set_env", name: "NEW", value: "marked-new", keep: false }], ["user", { kind: "set_setting", key: "theme", value: "y" }], ["user", { kind: "remove_env", name: "OLD" }],
      ["user", { kind: "tool_server_add", name: "a", scope: "user", form: form([{ name: "Authorization", value: "Bearer marked-header" }]) }],
      ["project", { kind: "tool_server_add", name: "b", scope: "project", form: form([{ name: "Authorization", value: "Bearer marked-header" }]) }],
      ["user", { kind: "tool_server_put", name: "linear", definition: { url: "https://y.example", headers: { Authorization: "⟦hidden:1⟧", X: "marked-second" } } }],
      ["user", { kind: "tool_server_put", name: "nobody", definition: { command: "marked-refused" } }], ["user", { kind: "set_env", name: "1-marked-name", value: "marked-refused", keep: false }],
      ["user", { kind: "replace_text", text: '{ "env": { "Z": "marked-text" ' }], ["user", { kind: "tool_server_sign_out", name: "linear" }],
    ]
    for (const [level, c] of changes) {
      said.push(await p.change(level, c))
      said.push(structuredClone(p.history.all), await p.writers.undoable("claude_code"))
    }
    p.claude.does = () => 1
    said.push(await p.change("user", changes[3]![1]))
    said.push(await p.undo("project"))
    assert.ok(p.history.all.claude_code !== undefined)
    assert.ok(!JSON.stringify(said).includes("marked"), JSON.stringify(said).match(/.{60}marked.{30}/)?.[0] ?? "")
    assert.ok(p.text("brought").includes("Bearer marked-header"), "the agent has it")
  } finally {
    out.forEach((k, i) => (console[k] = was[i]!))
  }
})

test("AS-21: approving a project's MCP server, or taking that back, changes the lists of approvals and nothing else: never whether the folder is trusted", async () => {
  const p = place()
  const state = { projects: { [p.folder]: { hasTrustDialogAccepted: false, disabledMcpjsonServers: ["db", "other"], allowedTools: [] } }, oauthAccount: { a: 1 } }
  p.write("brought", { mcpServers: { db: { command: "db" }, files: { command: "f" } } })
  p.write("state", state)
  assert.equal((await p.change("local", { kind: "tool_server_approve", name: "db", approve: true })).outcome, "done")
  assert.deepEqual(p.read("local"), { enabledMcpjsonServers: ["db"] })
  assert.deepEqual(p.read("state"), { ...state, projects: { [p.folder]: { hasTrustDialogAccepted: false, disabledMcpjsonServers: ["other"], allowedTools: [] } } })
  assert.deepEqual(p.servers.approved(p.folder), ["db"])
  assert.equal((await p.change("local", { kind: "tool_server_approve", name: "db", approve: false })).outcome, "done")
  assert.deepEqual(p.read("local"), { enabledMcpjsonServers: [], disabledMcpjsonServers: ["db"] })
  assert.deepEqual(p.servers.approved(p.folder), [])
  assert.equal(p.servers.standing(p.folder, "db"), "refused")
  // In a project without the agent's folder they go to its state file; no folder is made.
  const q = place()
  fs.rmSync(path.join(q.folder, ".claude"), { recursive: true })
  q.write("brought", { mcpServers: { db: { command: "db" } } })
  q.write("state", { projects: { [q.folder]: { hasTrustDialogAccepted: false } } })
  assert.equal((await q.change("local", { kind: "tool_server_approve", name: "db", approve: true })).outcome, "done")
  assert.deepEqual(q.read("state"), { projects: { [q.folder]: { hasTrustDialogAccepted: false, enabledMcpjsonServers: ["db"] } } })
  assert.equal(fs.existsSync(path.join(q.folder, ".claude")), false)
  assert.equal(causeOf(await q.change("local", { kind: "tool_server_approve", name: "nobody", approve: true })), "stale")
})

test("VS-11: a start with nobody there is given only the project's MCP servers a person approved: not all that ever come, nor what the project says of itself", () => {
  const p = place()
  p.write("brought", { mcpServers: { db: { command: "db" }, files: { command: "f" }, web: { url: "https://w.example" } } })
  assert.deepEqual(p.servers.approved(p.folder), [])
  p.write("project", { enabledMcpjsonServers: ["files"], enableAllProjectMcpServers: true })
  assert.deepEqual(p.servers.approved(p.folder), [], "the project approves nothing of its own")
  p.write("local", { enableAllProjectMcpServers: true, enabledMcpjsonServers: ["db", "web", "not-there"] })
  assert.deepEqual(p.servers.approved(p.folder), ["db", "web"])
  p.write("project", { disabledMcpjsonServers: ["web"] })
  assert.deepEqual(p.servers.approved(p.folder), ["db"], "but it may say no")
  p.write("user", { enabledMcpjsonServers: ["files"] })
  assert.deepEqual(p.servers.approved(p.folder), ["db", "files"])
  p.write("local", "{ broken")
  assert.deepEqual(p.servers.approved(p.folder), [], "what can't be read approves nothing")
  assert.deepEqual(p.servers.approved("/no/such/folder"), [])
})

test("NS-23 session.tool_server.switch~keep: looking at a project's MCP server starts nothing; turning on one that isn't approved needs a yes, in the contract's words", async () => {
  const s = refusedAs("session.tool_server.switch.answer~needs-confirmation") as unknown as { says: string; confirmation: { says: string; command: string } }
  const p = place()
  const mark = path.join(p.dir, "started")
  p.write("brought", { mcpServers: { "project-db": { command: "/bin/sh", args: ["-c", `touch ${mark}`] } } })
  p.write("state", { mcpServers: { mine: { url: "https://m.example" } } })
  const q = { agent: "claude_code", folder: p.folder, name: "project-db", on: true, keepForNewSessions: true } as const
  assert.equal(p.servers.standing(p.folder, "project-db"), "not_approved")
  assert.deepEqual(p.servers.find("project-db", p.folder), { found: "not_approved" })
  assert.deepEqual(p.servers.switchNeeds(q), { says: s.says, confirmation: { says: s.confirmation.says.replace("/home/priya/code/choirbook", p.folder), command: s.confirmation.command } })
  assert.ok(p.servers.switchNeeds({ ...q, keepForNewSessions: false }))
  assert.ok(p.servers.switchNeeds({ ...q, name: "nobody" }), "what isn't known isn't taken as approved")
  for (const o of [{ ...q, on: false }, { ...q, name: "mine" }, { ...q, agent: "codex" as const }]) assert.equal(p.servers.switchNeeds(o), null)
  assert.equal((await p.servers.keep(q, { deviceId: "d", yes: true })).outcome, "done")
  assert.deepEqual(p.read("local"), { enabledMcpjsonServers: ["project-db"] })
  assert.equal(p.servers.switchNeeds(q), null)
  assert.equal((await p.servers.keep({ ...q, name: "mine", on: false }, { deviceId: "d", yes: true })).outcome, "done")
  assert.deepEqual([p.read("local").disabledMcpServers, p.servers.standing(p.folder, "mine")], [["mine"], "off"])
  assert.equal(causeOf(await p.servers.keep({ ...q, agent: "codex" }, { deviceId: "d", yes: true })), "invalid")
  assert.equal(causeOf(await p.servers.keep({ ...q, folder: "/no/such" }, { deviceId: "d", yes: true })), "folder_gone")
  assert.equal(fs.existsSync(mark), false)
  assert.equal(p.claude.runs.length, 0)
  p.write("brought", "{ broken")
  assert.equal(p.servers.standing(p.folder, "project-db"), "not_known")
  assert.deepEqual(p.servers.find("project-db", p.folder), { found: "not_known" })
})

test("setup.undo: the last change is taken back, letter for letter, its secrets still in it; one after the other", async () => {
  const p = place()
  p.write("user", ODD)
  await p.change("user", { kind: "set_setting", key: "theme", value: "light" })
  const between = p.text("user")
  await p.change("user", { kind: "remove_setting", key: "zoo" })
  assert.equal(p.history.all.claude_code!.length, 2)
  assert.deepEqual(await p.writers.undoable("claude_code"), { possible: true, says: "Undo: a setting" })
  const first = await p.undo("user")
  assert.deepEqual(first, { outcome: "done", revision: p.revision("user"), counts: "new_sessions", undoPossible: true })
  assert.equal(p.text("user"), between)
  const second = await p.undo("user")
  assert.equal(p.text("user"), ODD)
  assert.equal(second.outcome === "done" && second.undoPossible, false)
  const none = await p.undo("user")
  assert.equal(causeOf(none), "gone")
  if (second.outcome === "done") writeAnswer({ requestId: "r", to: "setup.undo", seq: 1, repeat: false, ok: { revision: second.revision, counts: second.counts, undoPossible: false } })
  if (none.outcome === "refused") writeAnswer({ requestId: "r", to: "setup.undo", seq: 1, repeat: false, refused: none.refusal as never })
})

test("setup.read.answer, its `undo`: what is offered to be undone names the change in the contract's words, never the value", async () => {
  const sample = (loadSample("setup.read.answer").value as { ok: SetupView }).ok.undo
  const p = place()
  p.write("user", ODD)
  await p.change("user", { kind: "set_everyday", key: "default_model", value: "sonnet" })
  assert.deepEqual(await p.writers.undoable("claude_code"), sample)
  const others: [SetupChange, string][] = [
    [{ kind: "set_everyday", key: "effort", value: "marked" }, "Undo: the default effort"], [{ kind: "add_rule", list: "deny", rule: "Read(marked)", keepAsTyped: false }, "Undo: a rule"],
    [{ kind: "remove_setting", key: "zoo" }, "Undo: a setting"], [{ kind: "skill_set", name: "marked", state: "off" }, "Undo: a skill"], [{ kind: "replace_text", text: '{"a":"marked"}' }, "Undo: the whole file"],
  ]
  for (const [c, says] of others) {
    const q = place()
    q.write("user", { theme: "x", zoo: 1 })
    await q.change("user", c)
    assert.deepEqual(await q.writers.undoable("claude_code"), { possible: true, says }, c.kind)
  }
})

test("setup.undo.answer~forbidden: an undo is judged like a change, and needs a yes where one would", async () => {
  const p = place()
  p.write("user", { permissions: { defaultMode: "bypassPermissions" } })
  await p.change("user", { kind: "set_everyday", key: "default_caution", value: "ask" })
  const no = refusedAs("setup.undo.answer~forbidden")
  p.judge.answer = { kind: "forbidden", says: no.says }
  const r = await p.undo("user")
  assert.deepEqual(r.outcome === "refused" && r.refusal, no)
  const j = p.judge.asked.at(-1)!
  assert.equal(j.change, undefined)
  assert.deepEqual(j.file!.after, { permissions: { defaultMode: "bypassPermissions" } })
  p.judge.answer = { kind: "ask", says: "a", confirmation: { says: "b" } }
  assert.equal((await p.undo("user", { yes: false })).outcome, "needs_yes")
  assert.deepEqual(p.read("user"), { permissions: { defaultMode: "default" } })
})

test("setup.undo: not where the file changed since, where a secret would have had to be kept, or after something the agent did itself", async () => {
  const p = place()
  p.write("user", ODD)
  await p.change("user", { kind: "set_setting", key: "theme", value: "light" })
  const basedOn = p.revision("user")
  p.write("user", p.text("user").replace("light", "blue"))
  assert.deepEqual(await p.writers.undoable("claude_code"), { possible: false })
  assert.equal(causeOf(await p.undo("user", { basedOn })), "stale")
  assert.equal(causeOf(await p.undo("user")), "stale")
  const secret = await p.change("user", { kind: "set_env", name: "API_TOKEN", value: "marked-other", keep: false })
  assert.equal(secret.outcome === "done" && secret.undoPossible, false)
  assert.deepEqual(p.history.all.claude_code, [], "an older one isn't offered in its place")
  await p.change("user", { kind: "set_setting", key: "theme", value: "red" })
  assert.equal(p.history.all.claude_code!.length, 1)
  await p.change("user", { kind: "marketplace_update" })
  assert.equal(causeOf(await p.undo("user")), "gone")
  // A file that came with the change is empty again after the undo.
  const q = place()
  await q.change("user", { kind: "set_setting", key: "theme", value: "red" })
  assert.equal((await q.undo("user")).outcome, "done")
  assert.deepEqual(q.read("user"), {})
})

test("Claude Code's state file, written anew by the agent all the time: a change waits for a quiet moment, and what the agent wrote stays", async () => {
  let writes = 3
  const p = place({ judge: () => (writes-- > 0 && p.write("state", { ...p.read("state"), numStartups: writes }), { kind: "fine" }) })
  fs.rmSync(path.join(p.folder, ".claude"), { recursive: true })
  p.write("brought", { mcpServers: { db: { command: "db" } } })
  p.write("state", { numStartups: 9, projects: { [p.folder]: {} } })
  assert.equal((await p.change("local", { kind: "tool_server_approve", name: "db", approve: true })).outcome, "done")
  assert.deepEqual(p.read("state"), { numStartups: 0, projects: { [p.folder]: { enabledMcpjsonServers: ["db"] } } })
  // Never quiet: given up, and said.
  writes = 1_000
  assert.equal(causeOf(await p.change("local", { kind: "tool_server_approve", name: "db", approve: false })), "stale")
  assert.ok(writes > 980)
  // What changed is the approvals themselves: not tried again over it.
  const q = place({ judge: () => (q.write("state", { projects: { [q.folder]: { disabledMcpjsonServers: ["db"] } } }), { kind: "fine" }) })
  fs.rmSync(path.join(q.folder, ".claude"), { recursive: true })
  q.write("brought", { mcpServers: { db: { command: "db" } } })
  q.write("state", { projects: { [q.folder]: {} } })
  assert.equal(causeOf(await q.change("local", { kind: "tool_server_approve", name: "db", approve: true })), "stale")
  assert.deepEqual(q.read("state"), { projects: { [q.folder]: { disabledMcpjsonServers: ["db"] } } })
})

test("an MCP server put anew by Claude Code's two commands: when the second fails the old one is put back, and that it wasn't done is said", async () => {
  const p = place()
  p.write("state", { mcpServers: { github: GITHUB } })
  let n = 0
  p.claude.does = () => (++n === 2 ? 1 : 0)
  const r = await p.change("user", { kind: "tool_server_put", name: "github", definition: { command: "new" } })
  assert.equal(causeOf(r), "server_broke")
  assert.deepEqual(p.claude.runs.at(-1)!.words, ["mcp", "add-json", "--scope", "user", "github", JSON.stringify(GITHUB)])
  assert.equal(p.claude.runs.length, 3)
  p.claude.does = () => null
  assert.match(saysOf(await p.change("user", { kind: "tool_server_remove", name: "github" })), /isn't known whether/)
  p.claude.installed = false
  assert.equal(causeOf(await p.change("user", { kind: "tool_server_remove", name: "github" })), "feature_off")
  const without = place({ claude: undefined as never })
  assert.equal(causeOf(await without.change("user", { kind: "marketplace_update" })), "feature_off")
})

test("what can't be done is refused with its reason, the field named, and nothing is written or started", async () => {
  const add = (o: Partial<Extract<SetupChange, { kind: "tool_server_add" }>>): SetupChange => ({ kind: "tool_server_add", name: "n", scope: "user", form: { kind: "command", command: "x", args: [], env: [] }, ...o })
  const command = (command: string, args: string[] = [], env: { name: string; value: string }[] = []) => add({ form: { kind: "command", command, args, env } })
  const address = (url: string, headers: { name: string; value: string }[] = []) => add({ form: { kind: "address", url, transport: "http", headers } })
  const bad: [LevelName, SetupChange, string, string?][] = [
    ["user", { kind: "set_setting", key: "a..b", value: 1 }, "invalid", "key"], ["user", { kind: "set_setting", key: "__proto__.x", value: 1 }, "invalid", "key"],
    ["user", { kind: "set_setting", key: "x".repeat(400), value: 1 }, "invalid", "key"], ["user", { kind: "set_setting", key: "x", value: { __proto__x: 1, y: nest(60) } }, "invalid", "value"],
    ["user", { kind: "remove_setting", key: "nothing" }, "stale"], ["user", { kind: "add_rule", list: "allow", rule: "a\u202eb", keepAsTyped: false }, "invalid", "rule"],
    ["user", { kind: "add_rule", list: "maybe" as "allow", rule: "a", keepAsTyped: false }, "invalid", "list"], ["user", { kind: "add_rule", list: "allow", rule: " ", keepAsTyped: false }, "invalid", "rule"],
    ["user", { kind: "change_rule", id: "rl-9", rule: "a", keepAsTyped: false }, "stale"], ["user", { kind: "move_rule", id: "rl-9", toList: "ask" }, "stale"], ["user", { kind: "remove_rule", id: "rl-9" }, "stale"],
    ["user", { kind: "set_env", name: "a b", value: "1", keep: false }, "invalid", "name"], ["user", { kind: "set_env", name: "A", keep: false }, "invalid", "value"],
    ["user", { kind: "set_env", name: "GONE", keep: true }, "stale"], ["user", { kind: "remove_env", name: "GONE" }, "stale"], ["user", { kind: "set_env", name: "A", value: "a\0b", keep: false }, "invalid", "value"],
    ["user", { kind: "set_everyday", key: "default_model", value: "a\nb" }, "invalid", "value"], ["user", { kind: "set_everyday", key: "default_caution", value: "never" }, "invalid", "value"],
    ["user", { kind: "set_everyday", key: "default_caution", value: "read_only" }, "feature_off"], ["user", { kind: "set_everyday", key: "effort_for_model", value: "high" }, "invalid", "model"],
    ["user", { kind: "set_everyday", key: "folder_freedom", value: "x" }, "feature_off", "key"],
    ["user", add({ name: "-x" }), "invalid", "name"], ["user", add({ name: "a.b" }), "invalid", "name"], ["user", add({ name: "github" }), "invalid", "name"], ["user", add({ name: "__proto__" }), "invalid", "name"],
    ["user", add({ scope: "local" }), "invalid", "scope"], ["user", command(" "), "invalid", "form.command"], ["user", command("--x"), "invalid", "form.command"], ["user", command("x", ["\0"]), "invalid", "form.command"],
    ["user", command("x", [], [{ name: "A", value: "1" }, { name: "A", value: "2" }]), "invalid", "form"], ["user", command("x", [], [{ name: "a-b", value: "1" }]), "invalid", "form"],
    ["user", address("file:///etc/passwd"), "invalid", "form.url"], ["user", address("https://x.example/a b"), "invalid", "form.url"],
    ["user", address("https://x.example", [{ name: "X", value: "a\r\nY: b" }]), "invalid", "form"], ["user", address("https://x.example", [{ name: "X", value: "1" }, { name: "x", value: "2" }]), "invalid", "form"],
    ["user", { kind: "tool_server_put", name: "github", definition: "x" }, "invalid", "definition"], ["user", { kind: "tool_server_put", name: "github", definition: { url: "https://x.example", command: "y" } }, "invalid", "definition"],
    ["user", { kind: "tool_server_put", name: "nobody", definition: { command: "y" } }, "stale"], ["user", { kind: "tool_server_remove", name: "nobody" }, "stale"],
    ["user", { kind: "tool_server_sign_out", name: "--help" }, "invalid", "name"], ["user", { kind: "tool_server_switch", name: "github", on: true, scope: "local" }, "invalid", "scope"],
    ["local", { kind: "tool_server_switch", name: "nobody", on: false }, "stale"], ["project", { kind: "tool_server_switch", name: "github", on: false }, "stale"],
    ["project", { kind: "tool_server_approve", name: "db", approve: true }, "invalid", "folder"], ["user", { kind: "approvals_forget" }, "invalid", "folder"],
    ["user", { kind: "tool_server_switch", name: "github", on: false }, "feature_off"],
    ["user", { kind: "plugin_install", id: "x", marketplace: "y", scope: "project" }, "invalid", "level"], ["user", { kind: "plugin_install", id: "-x", marketplace: "y" }, "invalid", "id"],
    ["user", { kind: "plugin_remove", id: "a b" }, "invalid", "id"], ["user", { kind: "marketplace_add", source: "--force" }, "invalid", "source"], ["user", { kind: "marketplace_remove", name: "" }, "invalid", "name"],
    ["user", { kind: "skill_set", name: "pdf", state: "maybe" as "on" }, "invalid", "state"], ["user", { kind: "replace_text", text: "{ broken" }, "invalid", "text"],
    ["user", { kind: "unheard_of" } as unknown as SetupChange, "invalid"], ["codex_config", { kind: "replace_text", text: "" }, "feature_off"],
  ]
  const p = place()
  p.write("user", USER)
  p.write("state", { mcpServers: { github: GITHUB } })
  p.write("brought", { mcpServers: { db: { command: "db" } } })
  const before = p.all()
  for (const [level, c, cause, field] of bad) {
    const r = await p.change(level, c)
    assert.equal(causeOf(r), cause, `${JSON.stringify(c)}: ${JSON.stringify(r)}`)
    if (field) assert.equal(r.outcome === "refused" && (r.refusal as { field?: string }).field, field, JSON.stringify(c))
    assert.ok(saysOf(r).endsWith("."), saysOf(r))
  }
  const none = { agent: "claude_code", basedOn: "x", change: { kind: "approvals_forget" } } as const
  const by = { deviceId: "d", yes: true }
  assert.equal(causeOf(await p.writers.change({ ...none, level: "local" }, by)), "invalid")
  assert.equal(causeOf(await p.writers.change({ ...none, level: "local", folder: "/no/such" }, by)), "folder_gone")
  // Kept for one folder: without it, it is the folder that is missing, whichever level was named.
  for (const [level, change] of [["local", { kind: "tool_server_approve", name: "db", approve: true }], ["user", { kind: "tool_server_approve", name: "db", approve: true }], ["local", { kind: "tool_server_switch", name: "db", on: true }]] as [LevelName, SetupChange][]) {
    const r = await p.writers.change({ agent: "claude_code", level, basedOn: p.revision(level), change }, by)
    assert.deepEqual(r.outcome === "refused" && [r.refusal.cause, (r.refusal as { field?: string }).field], ["invalid", "folder"], `${level}: ${change.kind}`)
  }
  assert.equal(causeOf(await p.writers.change({ ...none, level: "codex_config" }, by)), "invalid")
  assert.equal(causeOf(await p.writers.change({ ...none, agent: "copilot" as "codex", level: "user" }, by)), "feature_off")
  assert.equal(causeOf(await p.writers.undo({ agent: "copilot" as "codex", basedOn: "x" }, by)), "feature_off")
  assert.equal(p.writers.revision("claude_code", "local", "/no/such"), undefined)
  assert.deepEqual(p.all(), before)
  assert.equal(p.claude.runs.length + p.judge.asked.length, 0)
})
function nest(n: number): unknown {
  return n === 0 ? 1 : { a: nest(n - 1) }
}

test("a sign-in asked for as a change begins the attempt, on the page as it is; its refusals come in causes a change has", async () => {
  for (const [cause, as] of [["gone", "stale"], ["machine_cannot", "feature_off"], ["server_broke", "server_broke"], ["file_refused", "feature_off"]] as const) {
    const p = place({ signIn: async () => ({ refused: { cause, says: "Plain words." } }) })
    const r = await p.change("user", { kind: "tool_server_sign_in", name: "db" })
    assert.deepEqual([causeOf(r), saysOf(r)], [as, "Plain words."])
  }
  const p = place()
  assert.equal(causeOf(await p.change("user", { kind: "tool_server_sign_in", name: "db" })), "feature_off")
  assert.equal(causeOf(await p.change("user", { kind: "tool_server_sign_in", name: "db" }, { basedOn: "old" })), "stale")
})

test("what is so already is done without a word written; changes at the same time go one after the other, each on the page it was read from", async () => {
  const p = place()
  p.write("user", ODD)
  const same: SetupChange[] = [
    { kind: "set_setting", key: "theme", value: "dark" }, { kind: "add_rule", list: "allow", rule: "Bash(ls)", keepAsTyped: false }, { kind: "move_rule", id: "rl-1", toList: "allow" },
    { kind: "set_env", name: "MY_FLAG", keep: true }, { kind: "set_everyday", key: "effort", value: null }, { kind: "set_everyday", key: "default_model", value: "opus" },
  ]
  for (const c of same) assert.equal((await p.change("user", c)).outcome, "done", JSON.stringify(c))
  assert.equal(p.text("user"), ODD)
  assert.equal(p.judge.asked.length, 0)
  const basedOn = p.revision("user")
  const both = await Promise.all(["a", "b"].map((value) => p.change("user", { kind: "set_setting", key: "theme", value }, { basedOn })))
  assert.deepEqual(both.map(causeOf), ["done", "stale"])
  assert.equal(p.read("user").theme, "a")
  assert.deepEqual(await p.change("user", { kind: "set_everyday", key: "update_channel", value: "stable" }).then((r) => r.outcome === "done" && r.counts), "next_update")
})

test("a level's revision changes with each of its files, and with nothing else the agent keeps in its state file", () => {
  const p = place()
  p.write("state", { numStartups: 1, mcpServers: {}, projects: { [p.folder]: {} } })
  const all = () => (["user", "project", "local", "codex_config"] as const).map((l) => p.revision(l))
  const moved = (f: () => void) => {
    const was = all()
    f()
    return all().map((r, i) => r !== was[i])
  }
  assert.deepEqual(moved(() => p.write("state", { ...p.read("state"), numStartups: 2 })), [false, false, false, false])
  assert.deepEqual(moved(() => p.write("state", { ...p.read("state"), mcpServers: { a: {} } })), [true, false, false, false])
  assert.deepEqual(moved(() => p.write("state", { projects: { [p.folder]: { enabledMcpjsonServers: ["x"] } }, mcpServers: { a: {} } })), [false, false, true, false])
  assert.deepEqual(moved(() => p.write("brought", {})), [false, true, false, false])
  assert.deepEqual(moved(() => p.write("local", {})), [false, false, true, false])
  assert.deepEqual(moved(() => p.write("codex", "a = 1\n")), [false, false, false, true])
})

test("a mark at the start of the file, its mode and its line ends stay as they are", async () => {
  const p = place()
  const text = '\uFEFF{\r\n  "theme": "dark"\r\n}\r\n'
  p.write("user", text)
  fs.chmodSync(p.files.user, 0o640)
  assert.equal((await p.change("user", { kind: "set_setting", key: "theme", value: "light" })).outcome, "done")
  assert.equal(p.text("user"), text.replace("dark", "light"))
  assert.equal(fs.statSync(p.files.user).mode & 0o777, 0o640)
})

test("an editor that would touch more than was asked for: nothing is written", async () => {
  const p = place({ texts: { json: { read: (t) => JSON.parse(t || "{}"), spans: (t) => [{ from: 0, to: t.length, put: '{"theme":"light"}' }] }, toml: { read: () => ({}), spans: () => [] } } })
  p.write("user", '{"theme":"dark","model":"opus"}')
  assert.equal(causeOf(await p.change("user", { kind: "set_setting", key: "theme", value: "light" })), "server_broke")
  assert.equal(p.text("user"), '{"theme":"dark","model":"opus"}')
})
