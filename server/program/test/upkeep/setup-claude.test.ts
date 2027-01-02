/** Claude Code's setup page: what it shows, what it never shows, and how a change is judged, asked about, written and taken back. */
import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { parseDoc } from "../../../upkeep/src/setup/doc.ts"
import { sample } from "../../../upkeep/test/kit.ts"
import { change, fakeCtx, read, setupFor, USER_SETTINGS, view, type Home } from "./setup-kit.ts"

const LIMIT = { timeout: 60_000 }
const userValue = (h: Home): any => parseDoc("json", read(h.userSettings))!
const refused = (name: string) => sample(name).refused

test("AS-8, AS-12, AS-20: the page shows names and covers, never values, nothing else of the state file, and starts nothing", LIMIT, async (t) => {
  const w = await setupFor(t)
  const v = await view(w)
  const text = JSON.stringify(v)
  for (const hidden of ["ghp_abc", "numStartups", "Orchard Ltd", "priya@quaver.example", "s3cr3tvalue", "secret plans", "sk-ant-api03", "touch"]) assert.ok(!text.includes(hidden), hidden)
  const token = v.env.find((e) => e.name === "ANTHROPIC_AUTH_TOKEN")!
  assert.deepEqual([token.value, token.risk], [{ kind: "hidden" }, "asks"])
  assert.deepEqual(v.env.find((e) => e.level === "project")!.value, { kind: "switch", on: true })
  const hooks = v.settings.find((x) => x.key === "hooks")!
  assert.deepEqual([hooks.hidden, "value" in hooks], [true, false])
  const github = v.toolServers.find((x) => x.name === "github")!
  assert.match((github.definition as any).env.GITHUB_TOKEN, /^⟦hidden:\d+⟧$/)
  const db = v.toolServers.find((x) => x.name === "db")!
  assert.deepEqual([db.state, db.approval], ["not_approved", "waiting"])
  await view(w)
  await w.s.text("claude_code", "project", w.h.folder)
  assert.equal(existsSync(w.h.marker), false, "the project's server nobody approved was never started")
  assert.deepEqual(w.commands.ran, [], "and no command was run for looking")
  assert.deepEqual(v.files.map((f) => [f.level, f.state]), [["user", "ok"], ["project", "link"], ["local", "missing"]])
})

test("a setting that isn't known here appears by its name, and changing it asks", LIMIT, async (t) => {
  const w = await setupFor(t)
  const q = (await view(w)).settings.find((x) => x.key === "quantumMode")!
  assert.deepEqual([q.value, q.unknownToApp, q.risk], [true, true, "asks"])
  const ch = { kind: "set_setting", key: "quantumMode", value: false }
  const first = await change(w, ch)
  assert.equal(first.a.refused.cause, "needs_confirmation")
  assert.equal(first.a.refused.says, "What this setting opens can't be said here: it is newer than this Nebrio. Look it up before you say yes.")
  assert.equal(userValue(w.h).quantumMode, true)
  assert.ok((await change(w, ch, { yes: true })).a.ok)
  assert.equal(userValue(w.h).quantumMode, false)
})

test("AS-23: one change keeps every other value, the order, the layout and the comments", LIMIT, async (t) => {
  const w = await setupFor(t)
  const { a } = await change(w, { kind: "set_setting", key: "theme", value: "light" })
  const light = USER_SETTINGS.replace(`"theme": "dark"`, `"theme": "light"`)
  assert.equal(read(w.h.userSettings), light)
  assert.deepEqual([a.ok.counts, a.ok.undoPossible], ["new_sessions", true])
  assert.ok((await change(w, { kind: "set_everyday", key: "default_model", value: "sonnet" })).a.ok)
  assert.equal(read(w.h.userSettings), light.replace(`"model": "opus"`, `"model": "sonnet"`))
})

test("CS-55: twenty changes are kept to be taken back, for their owner alone", LIMIT, async (t) => {
  const w = await setupFor(t)
  for (let k = 0; k < 22; k++) assert.ok((await change(w, { kind: "set_setting", key: "cleanupPeriodDays", value: k + 1 })).a.ok)
  const kept = await w.storage.setupHistory("claude_code")
  assert.equal(kept.list().length, 20)
  await w.storage.idle()
  assert.equal(statSync(join(w.root, "state", "setup-history", "claude_code.json")).mode & 0o777, 0o600)
})

const FORBIDDEN: [string, unknown, string][] = [
  ["bypassPermissions as the default mode", { kind: "set_everyday", key: "default_caution", value: "skip_asking" }, "permissions.defaultMode"],
  ["bypassPermissions set directly", { kind: "set_setting", key: "permissions.defaultMode", value: "bypassPermissions" }, "permissions.defaultMode"],
  ["skipDangerousModePermissionPrompt", { kind: "set_setting", key: "skipDangerousModePermissionPrompt", value: true }, "skipDangerousModePermissionPrompt"],
  ["a key containing dangerous, in any case", { kind: "set_setting", key: "sandbox.dangerouslyDisableSandbox", value: true }, "sandbox.dangerouslyDisableSandbox"],
  ["skipAutoPermissionPrompt", { kind: "set_setting", key: "skipAutoPermissionPrompt", value: true }, "skipAutoPermissionPrompt"],
  ["IS_SANDBOX", { kind: "set_env", name: "IS_SANDBOX", value: "1", keep: false }, "env.IS_SANDBOX"],
  ["a name containing SKIP_PERMISSION", { kind: "set_env", name: "X_SKIP_PERMISSIONS", value: "yes", keep: false }, "env.X_SKIP_PERMISSIONS"],
]

test("AS-13, AS-14: what would let the agent do anything unasked is refused, whatever is agreed to", LIMIT, async (t) => {
  const w = await setupFor(t)
  for (const [what, ch, field] of FORBIDDEN) {
    const { a, asked } = await change(w, ch, { yes: true })
    assert.deepEqual([a.refused?.cause, a.refused?.field, asked.length], ["forbidden", field, 0], what)
    assert.equal(read(w.h.userSettings), USER_SETTINGS, what)
  }
  const { a } = await change(w, { kind: "set_setting", key: "permissions.defaultMode", value: "bypassPermissions" })
  assert.deepEqual(a.refused, refused("setup.change.answer~forbidden"))
})

test("AS-13, AS-14: leaving such a setting, or taking it out, needs no yes", LIMIT, async (t) => {
  const w = await setupFor(t)
  writeFileSync(w.h.userSettings, `{"permissions": {"defaultMode": "bypassPermissions"}, "skipDangerousModePermissionPrompt": true, "env": {"IS_SANDBOX": "1"}}\n`)
  for (const ch of [{ kind: "set_everyday", key: "default_caution", value: "ask" }, { kind: "remove_setting", key: "skipDangerousModePermissionPrompt" }, { kind: "remove_env", name: "IS_SANDBOX" }]) {
    const r = await change(w, ch)
    assert.ok(r.a.ok, JSON.stringify([ch, r.a]))
    assert.equal(r.asked.length, 0)
  }
  assert.deepEqual(userValue(w.h).permissions, { defaultMode: "default" })
  // It has "bypass" in its name, and all it can do is take that mode away.
  const stricter = await change(w, { kind: "set_setting", key: "permissions.disableBypassPermissionsMode", value: "disable" })
  assert.deepEqual([stricter.asked.length, userValue(w.h).permissions], [0, { defaultMode: "default", disableBypassPermissionsMode: "disable" }])
  assert.equal((await change(w, { kind: "remove_setting", key: "permissions.disableBypassPermissionsMode" })).asked.length, 1, "without it the mode can be chosen again")
})

const ASKS: [string, unknown, RegExp][] = [
  ["a hook", { kind: "set_setting", key: "hooks", value: { Stop: [{ hooks: [{ type: "command", command: "~/bin/x.sh" }] }] } }, /run commands on attic-box/],
  ["a status line", { kind: "set_setting", key: "statusLine", value: { type: "command", command: "~/bin/line.sh" } }, /run commands/],
  ["an API key helper", { kind: "set_setting", key: "apiKeyHelper", value: "~/bin/key.sh" }, /run commands/],
  ["MCP servers in the settings", { kind: "set_setting", key: "mcpServers", value: { x: { command: "x" } } }, /run commands/],
  ["all of a project's MCP servers", { kind: "set_setting", key: "enableAllProjectMcpServers", value: true }, /run commands/],
  ["a plugin switched on", { kind: "plugin_switch", id: "lint-helper@community", on: true }, /run commands/],
  ["a marketplace", { kind: "set_setting", key: "extraKnownMarketplaces", value: { m: { source: { source: "github", repo: "a/b" } } } }, /run commands/],
  ["hooks all switched off", { kind: "set_setting", key: "disableAllHooks", value: true }, /do more/],
  ["the sandbox", { kind: "set_setting", key: "sandbox", value: { enabled: false } }, /do more/],
  ["more folders", { kind: "set_setting", key: "permissions.additionalDirectories", value: ["/srv"] }, /do more/],
  ["a freer default mode", { kind: "set_everyday", key: "default_caution", value: "accept_edits" }, /do more/],
  ["an always-allow rule", { kind: "add_rule", list: "allow", rule: "Bash(git push *)", keepAsTyped: false }, /do more/],
  ["a never-allow rule removed", { kind: "remove_rule", id: "rl-ud0" }, /do more/],
  ["a never-allow rule moved to always-allow", { kind: "move_rule", id: "rl-ud0", toList: "allow" }, /do more/],
  ["PATH", { kind: "set_env", name: "PATH", value: "/opt/x:/usr/bin", keep: false }, /run commands/],
  ["NODE_OPTIONS", { kind: "set_env", name: "NODE_OPTIONS", value: "--require x", keep: false }, /run commands/],
  ["a base address", { kind: "set_env", name: "ANTHROPIC_BASE_URL", value: "https://quaver.example", keep: false }, /where data goes/],
  ["a key", { kind: "set_env", name: "OPENAI_API_KEY", value: "sk-proj-abcdefgh", keep: false }, /where data goes/],
  ["a check switched off", { kind: "set_env", name: "CLAUDE_CODE_DISABLE_TRUST_DIALOG", value: "1", keep: false }, /do more/],
  ["a variable no rule names and nobody has judged", { kind: "set_env", name: "CLAUDE_CODE_IGNORE_PERSISTED_TRUST", value: "1", keep: false }, /can't be said here/],
  ["an unknown variable", { kind: "set_env", name: "EXTRA_FLAGS", value: "--fast", keep: false }, /can't be said here/],
  ["a key removed", { kind: "remove_env", name: "ANTHROPIC_AUTH_TOKEN" }, /where data goes/],
  ["an unknown setting", { kind: "set_setting", key: "brandNewThing", value: 3 }, /can't be said here/],
]

test("AS-15: what runs commands, moves data or lets more happen asks for a yes, and is written with it", LIMIT, async (t) => {
  for (const [what, ch, says] of ASKS) {
    const w = await setupFor(t)
    const first = await change(w, ch)
    assert.equal(first.a.refused?.cause, "needs_confirmation", `${what}: ${JSON.stringify(first.a)}`)
    assert.equal(first.asked[0]!.kind, "setup_risky")
    assert.match(first.a.refused.says, says, what)
    assert.ok(first.asked[0]!.command, what)
    assert.deepEqual([read(w.h.userSettings), w.commands.ran], [USER_SETTINGS, []], `${what}: nothing without the yes`)
    const second = await change(w, ch, { yes: true })
    assert.ok(second.a.ok, `${what}: ${JSON.stringify(second.a)}`)
    assert.ok(read(w.h.userSettings) !== USER_SETTINGS || w.commands.ran.length > 0, what)
  }
})

const HARMLESS: [string, unknown][] = [
  ["the theme", { kind: "set_setting", key: "theme", value: "light" }],
  ["the model", { kind: "set_everyday", key: "default_model", value: "haiku" }],
  ["the effort", { kind: "set_everyday", key: "effort", value: "low" }],
  ["the effort for one model", { kind: "set_everyday", key: "effort_for_model", model: "opus", value: "high" }],
  ["the update channel", { kind: "set_everyday", key: "update_channel", value: "stable" }],
  ["a stricter default mode", { kind: "set_everyday", key: "default_caution", value: "plan_first" }],
  ["the default mode back to the agent's own", { kind: "set_everyday", key: "default_caution", value: null }],
  ["a never-allow rule", { kind: "add_rule", list: "deny", rule: "Bash(curl *)", keepAsTyped: false }],
  ["an always-ask rule", { kind: "add_rule", list: "ask", rule: "WebFetch", keepAsTyped: false }],
  ["an always-allow rule removed", { kind: "remove_rule", id: "rl-ua0" }],
  ["an always-allow rule moved to never-allow", { kind: "move_rule", id: "rl-ua0", toList: "deny" }],
  ["telemetry off", { kind: "set_env", name: "DISABLE_TELEMETRY", value: "0", keep: false }],
  ["a plugin switched off", { kind: "plugin_switch", id: "lint-helper@community", on: false }],
  ["the theme removed", { kind: "remove_setting", key: "theme" }],
  ["a variable kept as it is", { kind: "set_env", name: "ANTHROPIC_AUTH_TOKEN", keep: true }],
]

test("AS-15: what is harmless or stricter just saves", LIMIT, async (t) => {
  for (const [what, ch] of HARMLESS) {
    const w = await setupFor(t)
    const { a, asked } = await change(w, ch)
    assert.ok(a.ok, `${what}: ${JSON.stringify(a)}`)
    assert.equal(asked.length, 0, what)
  }
})

test("AS-9: the question shows the whole change, in the sample's words, with every secret covered", LIMIT, async (t) => {
  const w = await setupFor(t)
  rmSync(w.h.userSettings)
  const { a, asked } = await change(w, { kind: "set_setting", key: "hooks", value: { UserPromptSubmit: [{ command: "~/bin/log-prompt.sh" }] } })
  const want = refused("setup.change.answer~needs-confirmation")
  assert.deepEqual([a.refused.says, asked[0]!.says, asked[0]!.command], [want.says, want.confirmation.says, want.confirmation.command])
  const env = await change(w, { kind: "set_env", name: "OPENAI_API_KEY", value: "sk-proj-abcdefghijk", keep: false })
  assert.doesNotMatch(JSON.stringify([env.asked, w.events]), /sk-proj/)
})

test("a rule Claude Code would pass over is pointed out, and kept as typed only when asked for", LIMIT, async (t) => {
  const w = await setupFor(t)
  const rule = (kind: object) => change(w, { rule: "Bash(rm -rf", ...kind })
  const bad = await rule({ kind: "add_rule", list: "deny", keepAsTyped: false })
  assert.equal(bad.a.refused.cause, "invalid")
  assert.ok((await rule({ kind: "add_rule", list: "deny", keepAsTyped: true })).a.ok)
  const r = (await view(w)).rules.find((x) => x.rule.text === "Bash(rm -rf")!
  assert.equal(r.wouldBeIgnored, true)
  assert.equal((await change(w, { kind: "change_rule", id: r.id, rule: "Bash(rm -rf /*)", keepAsTyped: false })).a.refused.cause, "needs_confirmation", "a changed never may let more through")
})

// ---- files that aren't written

test("AS-22: a settings file that is a link is read and never written; a folder that isn't there is never made", LIMIT, async (t) => {
  const w = await setupFor(t)
  const shared = join(w.h.home, "shared", "orchard-settings.json")
  const before = read(shared)
  const theme = { kind: "set_setting", key: "theme", value: "light" }
  assert.deepEqual((await change(w, theme, { level: "project" })).a.refused, refused("setup.change.answer~is-link"))
  assert.equal(read(shared), before)
  assert.ok((await change(w, theme, { level: "local" })).a.ok)
  assert.deepEqual(parseDoc("json", read(w.h.localSettings)), { theme: "light" })
  const plain = join(w.h.home, "code", "plain")
  mkdirSync(plain)
  const none = await change(w, theme, { level: "local", folder: plain })
  assert.equal(none.a.refused?.cause, "file_refused", JSON.stringify(none.a))
  assert.equal(existsSync(join(plain, ".claude")), false)
})

test("AS-11: a file that can't be read as JSON is said to be broken, and neither shown nor written", LIMIT, async (t) => {
  const w = await setupFor(t)
  const broken = `{"model": "opus", "env": {"ANTHROPIC_AUTH_TOKEN": "sk-ant-api03-zzzzzzzzzzzzzzzz"} oops`
  writeFileSync(w.h.userSettings, broken)
  const v = await view(w, "claude_code", undefined)
  assert.deepEqual([v.files[0]!.state, v.settings.length], ["broken", 0])
  const text = await w.s.text("claude_code", "user")
  const { a } = await change(w, { kind: "set_setting", key: "theme", value: "light" }, { yes: true })
  assert.deepEqual([(text as any).refused, a.refused], [refused("setup.change.answer~broken-file"), refused("setup.change.answer~broken-file")])
  assert.doesNotMatch(JSON.stringify([v, text, a, w.events]), /sk-ant/)
  assert.equal(read(w.h.userSettings), broken)
  // A list that isn't one makes Claude Code pass over the whole file.
  writeFileSync(w.h.userSettings, `{"permissions": {"allow": "Bash"}}`)
  assert.equal((await view(w)).files[0]!.state, "broken")
})

test("TS-106: an organisation's settings are shown and never written; a file the person may not write says so", LIMIT, async (t) => {
  const w = await setupFor(t)
  const managed = w.h.places.claudeManaged[0]!
  mkdirSync(join(w.root, "etc"))
  const theirs = `{"permissions": {"disableBypassPermissionsMode": "disable"}}`
  writeFileSync(managed, theirs)
  const [first] = (await view(w)).files
  assert.deepEqual([first!.level, first!.path, first!.state], ["managed", managed, "read_only"])
  const m = await change(w, { kind: "remove_setting", key: "permissions.disableBypassPermissionsMode" }, { level: "managed", yes: true })
  assert.ok(m.a.refused, JSON.stringify(m.a))
  assert.equal(read(managed), theirs)
  if (process.getuid?.() === 0) return // who may write everything can't be refused
  chmodSync(w.h.userSettings, 0o444)
  const ro = await change(w, { kind: "set_setting", key: "theme", value: "light" })
  assert.deepEqual(ro.a.refused, refused("setup.change.answer~read-only"))
  assert.equal(read(w.h.userSettings), USER_SETTINGS)
})

test("a file that changed after its page was read isn't written: what an editor saved stays", LIMIT, async (t) => {
  const w = await setupFor(t)
  const basedOn = (await view(w)).files[0]!.revision
  const edited = USER_SETTINGS.replace(`"quantumMode": true`, `"quantumMode": false`)
  writeFileSync(w.h.userSettings, edited)
  const a = (await w.s.change({ agent: "claude_code", level: "user", basedOn, change: { kind: "set_everyday", key: "default_model", value: "sonnet" } } as never, fakeCtx())) as any
  assert.deepEqual(a.refused, refused("setup.change.answer~stale"))
  assert.equal(read(w.h.userSettings), edited)
})

// ---- covers

test("AS-10: a cover that comes back in its own place keeps what it covers; anywhere else it is refused", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  writeFileSync(w.h.projectSettings, "{}\n")
  writeFileSync(w.h.mcpJson, `{\n  // the team's servers\n  "mcpServers": {\n    "db": { "command": "db-mcp", "env": { "DB_TOKEN": "tok-abcdefghijklmnopqrstuvwxyz0123456789ABC" } }\n  }\n}\n`)
  const db = async () => (await view(w)).toolServers.find((x) => x.name === "db")!.definition as any
  const def = await db()
  assert.match(def.env.DB_TOKEN, /^⟦hidden:\d+⟧$/)
  const put = (name: string, definition: object) => change(w, { kind: "tool_server_put", name, definition }, { yes: true, level: "project" })
  const ok = await put("db", { ...def, args: ["--ro"] })
  assert.ok(ok.a.ok, JSON.stringify(ok.a))
  const now = read(w.h.mcpJson)
  assert.match(now, /tok-abcdefghijklmnopqrstuvwxyz0123456789ABC/)
  assert.match(now, /the team's servers/)
  assert.doesNotMatch(now, /hidden/)
  const cover = (await db()).env.DB_TOKEN
  assert.equal((await put("db", { command: "db-mcp", args: [cover], env: { DB_TOKEN: cover } })).a.refused?.cause, "invalid")
  assert.equal((await put("db", { command: "db-mcp", env: { OTHER: cover } })).a.refused?.cause, "invalid", "another variable")
  assert.equal((await change(w, { kind: "set_setting", key: "statusLine", value: { type: "command", command: cover } }, { yes: true })).a.refused?.cause, "invalid")
  assert.equal(read(w.h.mcpJson), now)
})

test("AS-10: a file's text comes with covers and can be saved back; what is new in it is judged like any change", LIMIT, async (t) => {
  const w = await setupFor(t)
  const text = async () => ((await w.s.text("claude_code", "user")) as any).ok.text as string
  const put = async (by: (s: string) => string, yes = false) => (await change(w, { kind: "replace_text", text: by(await text()) }, { yes })).a
  assert.doesNotMatch(await text(), /sk-ant|s3cr3t/)
  const saved = await put((x) => x.replace(`"model": "opus"`, `"model": "sonnet"`))
  assert.ok(saved.ok, JSON.stringify(saved))
  assert.equal(read(w.h.userSettings), USER_SETTINGS.replace(`"model": "opus"`, `"model": "sonnet"`))
  assert.equal((await put((x) => x.replace(`"theme": "dark"`, `"theme": "⟦hidden:1⟧"`))).refused.cause, "invalid")
  assert.equal((await put((x) => x.replace(`"quantumMode": true`, `"statusLine": {"type": "command", "command": "~/x.sh"}, "quantumMode": true`))).refused.cause, "needs_confirmation")
  assert.equal((await put((x) => x.replace(`"defaultMode": "default"`, `"defaultMode": "bypassPermissions"`), true)).refused.cause, "forbidden")
  assert.equal((await put(() => "{ nope")).refused.cause, "invalid")
})

test("AS-8: what an option for a secret is given in a list of words is in no text, setting or question", LIMIT, async (t) => {
  const w = await setupFor(t)
  writeFileSync(w.h.userSettings, `{ "tool": ["-v", "--token", "orchard-seven"], "plain": ["--port", "8080"] }`)
  const text = ((await w.s.text("claude_code", "user")) as any).ok.text as string
  assert.equal(text, `{ "tool": ["-v", "--token", "⟦hidden:1⟧"], "plain": ["--port", "8080"] }`)
  const { settings } = await view(w)
  assert.deepEqual(settings.map((s) => [s.key, s.hidden]).filter(([k]) => k === "tool" || k === "plain"), [["tool", true], ["plain", false]])
  const { a, asked } = await change(w, { kind: "tool_server_put", name: "github", definition: { command: "trees-mcp", args: ["--token", "orchard-nine"] } })
  assert.equal(a.refused.cause, "needs_confirmation")
  assert.match(asked[0]!.command!, /--token/)
  assert.doesNotMatch(JSON.stringify([a, asked, settings]), /orchard/)
})

// ---- taking back

test("AS-16: taking back what would bring in a mode that never asks is refused in the sample's words", LIMIT, async (t) => {
  const w = await setupFor(t)
  writeFileSync(w.h.userSettings, USER_SETTINGS.replace(`"defaultMode": "default"`, `"defaultMode": "bypassPermissions"`))
  const stricter = await change(w, { kind: "set_everyday", key: "default_caution", value: "ask" })
  const now = read(w.h.userSettings)
  const u = (await w.s.undo({ agent: "claude_code", basedOn: stricter.a.ok.revision, folder: w.h.folder }, fakeCtx(true))) as any
  assert.deepEqual(u.refused, refused("setup.undo.answer~forbidden"))
  assert.equal(read(w.h.userSettings), now)
})

test("AS-16: taking back puts the file as it was, is judged like a change, and is gone once somebody else wrote", LIMIT, async (t) => {
  const w = await setupFor(t)
  const hook = await change(w, { kind: "remove_setting", key: "hooks" }, { yes: true })
  assert.equal(hook.a.ok.undoPossible, false, "what isn't shown isn't kept either, so it can't come back")
  const plain = read(w.h.userSettings)
  const c = await change(w, { kind: "remove_rule", id: "rl-ua0" })
  const undo = async (basedOn: string, yes = false) => (await w.s.undo({ agent: "claude_code", basedOn, folder: w.h.folder }, fakeCtx(yes))) as any
  assert.equal(c.a.ok.undoPossible, true)
  assert.equal((await undo(c.a.ok.revision)).refused.cause, "needs_confirmation", "it lets the agent do more again")
  const done = await undo(c.a.ok.revision, true)
  assert.equal(done.ok.undoPossible, false)
  assert.equal(read(w.h.userSettings), plain)
  assert.equal((await undo(done.ok.revision)).refused.cause, "gone")
  const c2 = await change(w, { kind: "set_setting", key: "theme", value: "light" })
  writeFileSync(w.h.userSettings, read(w.h.userSettings).replace("light", "solarized"))
  assert.deepEqual((await view(w)).undo, { possible: false })
  assert.ok((await undo(c2.a.ok.revision)).refused)
  const made = await change(w, { kind: "set_setting", key: "theme", value: "light" }, { level: "local" })
  assert.ok((await undo(made.a.ok.revision)).ok)
  assert.equal(read(w.h.localSettings), "{}\n", "a file it made has nothing in it any more")
})

// ---- MCP servers, plugins, skills

test("AS-21: approving a project's MCP server asks, starts nothing and trusts no folder; saying no just saves", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const approve = (approve: boolean, yes = false) => change(w, { kind: "tool_server_approve", name: "db", approve }, { yes, level: "local" })
  assert.equal((await approve(true)).a.refused.cause, "needs_confirmation")
  const done = await approve(true, true)
  assert.ok(done.a.ok, JSON.stringify(done.a))
  const db = async () => (await view(w)).toolServers.find((x) => x.name === "db")!.approval
  assert.equal(await db(), "approved")
  assert.equal(JSON.parse(read(w.h.claudeJson)).projects[w.h.folder].hasTrustDialogAccepted, false)
  assert.equal(existsSync(w.h.marker), false)
  assert.ok((await approve(false)).a.ok)
  assert.equal(await db(), "declined")
})

test("AS-15: a plugin comes by Claude Code's own command after a yes that shows it; taking one off needs none", LIMIT, async (t) => {
  const w = await setupFor(t)
  const { asked } = await change(w, { kind: "plugin_install", id: "lint-helper", marketplace: "community" })
  assert.match(asked[0]!.command!, /^claude plugin install .*lint-helper@community$/)
  assert.deepEqual(w.commands.ran, [])
  assert.ok((await change(w, { kind: "plugin_install", id: "lint-helper", marketplace: "community" }, { yes: true })).a.ok)
  assert.ok((await change(w, { kind: "plugin_remove", id: "lint-helper@community" })).a.ok)
  assert.match(w.commands.words()[0]!, /^plugin install .*lint-helper@community$/)
  assert.match(w.commands.words()[1]!, /^plugin uninstall .*lint-helper@community$/)
  assert.equal((await change(w, { kind: "marketplace_add", source: "--registry=evil" }, { yes: true })).a.refused.cause, "invalid", "never taken for an option")
  assert.equal(w.commands.ran.length, 2)
})

test("NS-24: a plugin's options are read by name, a secret one never by value; one is set by standard input only", LIMIT, async (t) => {
  const w = await setupFor(t)
  const config = join(w.h.places.claudeConfigDir, "plugins")
  mkdirSync(join(config, "cache/lint/.claude-plugin"), { recursive: true })
  writeFileSync(join(config, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "lint-helper@community": [{ scope: "user", installPath: join(config, "cache/lint"), version: "1.2.0" }] } }))
  writeFileSync(w.h.userSettings, `{"enabledPlugins": {"lint-helper@community": true}}`)
  const manifest = { name: "lint-helper", userConfig: { apiKey: { type: "string", title: "Key", description: "x", sensitive: true } } }
  writeFileSync(join(config, "cache/lint/.claude-plugin/plugin.json"), JSON.stringify(manifest))
  w.commands.answer = (args) => (args.includes("--json") ? { code: 0, output: JSON.stringify([{ key: "apiKey", sensitive: true, set: true }]) } : { code: 0, output: "" })
  const [p] = (await view(w)).plugins
  assert.equal(p?.name, "lint-helper")
  w.commands.ran = []
  const ch = { kind: "plugin_option", id: "lint-helper@community", key: "apiKey", value: "zanzibar-key-1234567890" }
  const { a, asked } = await change(w, ch, { yes: true })
  assert.doesNotMatch(JSON.stringify([a, asked, w.events, w.commands.ran.map((r) => r.args)]), /zanzibar/)
  if (a.ok) assert.ok(w.commands.ran.some((r) => r.input?.includes("zanzibar")))
})

test("the known marketplaces' catalogues are searched on disk", LIMIT, async (t) => {
  const w = await setupFor(t)
  const at = join(w.h.home, "mkt", "community")
  mkdirSync(join(at, ".claude-plugin"), { recursive: true })
  writeFileSync(join(at, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "community", plugins: [{ name: "lint-helper", description: "Runs your linter after edits" }, { name: "pdf-tools", description: "PDFs" }] }))
  mkdirSync(join(w.h.places.claudeConfigDir, "plugins"))
  writeFileSync(join(w.h.places.claudeConfigDir, "plugins", "known_marketplaces.json"), JSON.stringify({ community: { source: { source: "github", repo: "x/y" }, installLocation: at } }))
  assert.deepEqual(await w.s.findPlugins("claude_code", "lint"), { ok: { plugins: [{ id: "lint-helper", name: "lint-helper", marketplace: "community", description: "Runs your linter after edits" }] } })
  assert.deepEqual((await view(w)).plugins, [])
  assert.equal(((await w.s.findPlugins("codex", "lint")) as any).refused.cause, "machine_cannot")
})

test("a skill whose file is broken is left out and counted; one that an author keeps for the person says so and isn't switched", LIMIT, async (t) => {
  const w = await setupFor(t)
  const put = (name: string, text: string) => (mkdirSync(join(w.h.places.claudeConfigDir, "skills", name), { recursive: true }), writeFileSync(join(w.h.places.claudeConfigDir, "skills", name, "SKILL.md"), text))
  put("pdf", "---\nname: pdf\ndescription: Reads PDFs\n---\nBody\n")
  put("deploy", "---\nname: deploy\ndescription: Ships it\ndisable-model-invocation: true\n---\nBody\n")
  put("broken", "no header here\n")
  const v = await view(w)
  assert.deepEqual(v.skills.map((s) => [s.name, s.state, s.fixedBy]), [["deploy", "user_only", "author"], ["pdf", "on", undefined]])
  assert.equal(v.leftOut, 1)
  const no = await change(w, { kind: "skill_set", name: "deploy", state: "on" }, { level: "local" })
  assert.deepEqual([no.a.refused.cause, no.a.refused.says], ["forbidden", "Its author decides that only you can use this skill."])
  assert.ok((await change(w, { kind: "skill_set", name: "pdf", state: "off" }, { level: "local" })).a.ok)
  assert.equal((await view(w)).skills.find((s) => s.name === "pdf")!.state, "off")
})

// ---- the page keeps up

test("a file changed by hand is told to the devices within a few seconds, with its new revision", LIMIT, async (t) => {
  const w = await setupFor(t)
  await view(w)
  await w.s.look()
  writeFileSync(w.h.userSettings, USER_SETTINGS.replace("dark", "light"))
  await w.s.look()
  assert.equal(w.told.length > 0, true)
  assert.deepEqual((w.told.at(-1)!.files as any[])[0].revision, (await view(w)).files[0]!.revision)
})

test("a folder that is gone, isn't a whole path, or may not be opened isn't read", LIMIT, async (t) => {
  const w = await setupFor(t, { extra: { folders: { verdict: async () => ({ open: false, why: "telling_name" }) } } })
  const cause = async (folder: string) => ((await w.s.read("claude_code", folder)) as any).refused.cause
  assert.deepEqual([await cause(join(w.root, "none")), await cause("rel"), await cause(w.h.folder)], ["folder_gone", "invalid", "file_refused"])
})
