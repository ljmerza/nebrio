/** What an added account has of the person's own setup (DESIGN §10.5; SAFETY TS-15, TS-87, TS-106). */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { HARMLESS_SETTINGS, mayHoldKey, SetupUnread, Shares } from "../src/agent-accounts/shares.ts"
import { EDITORS } from "../../upkeep/src/setup/editors.ts"
import { boxWorld, finish, named, treeOf, use } from "./kit/many.ts"
import { LIMIT, tempDir, until } from "./kit/world.ts"

const MARK = "MARKED-a-key-of-the-persons"
type Agent = "claude_code" | "codex"
interface Folders { home: string; usual: string; folder: string }

function folders(agent: Agent): Folders {
  const home = tempDir("share")
  const usual = path.join(home, agent === "codex" ? ".codex" : ".claude")
  const folder = path.join(home, "added")
  for (const d of [path.join(usual, "skills", "tidy"), folder]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(usual, "skills", "tidy", "SKILL.md"), "tidy up")
  fs.writeFileSync(path.join(usual, agent === "codex" ? "auth.json" : ".credentials.json"), MARK)
  return { home, usual, folder }
}
const put = (agent: Agent, f: Folders, parts: ("instructions" | "settings" | "skills" | "tool_servers")[]) => new Shares({ toml: EDITORS.toml, home: f.home }).putIn({ agent, usual: f.usual, folder: f.folder, parts })
const read = (f: Folders, rel: string): string => fs.readFileSync(path.join(f.folder, rel), "utf8")

test("TS-87: of Claude Code's settings only what is known to be harmless goes along; variables, a key's helper, a hook, a permission and what isn't known are named and left out", LIMIT, async () => {
  const f = folders("claude_code")
  fs.writeFileSync(path.join(f.usual, "settings.json"), JSON.stringify({
    theme: "dark", model: "opus", verbose: true, $schema: "https://quaver.example/s.json",
    env: { ANTHROPIC_API_KEY: MARK }, apiKeyHelper: `echo ${MARK}`, hooks: { Stop: [{ hooks: [{ type: "command", command: MARK }] }] },
    permissions: { defaultMode: "bypassPermissions" }, aKeyNobodyKnows: MARK, editorMode: { odd: true },
  }))
  assert.deepEqual(await put("claude_code", f, ["settings"]), [{ part: "settings", how: "copied_once", leftOut: ["aKeyNobodyKnows", "apiKeyHelper", "editorMode", "env", "hooks", "permissions"] }])
  assert.deepEqual(JSON.parse(read(f, "settings.json")), { model: "opus", theme: "dark", verbose: true })
  assert.equal(fs.statSync(path.join(f.folder, "settings.json")).mode & 0o777, 0o600)
  assert.equal(JSON.stringify(treeOf(f.folder)).includes(MARK), false)
})

test("TS-87: of an MCP server only what starts or reaches it; its variables and headers never, and one whose words may hold a key not at all", LIMIT, async () => {
  const f = folders("claude_code")
  fs.writeFileSync(path.join(f.home, ".claude.json"), JSON.stringify({
    oauthAccount: { emailAddress: "priya@orchard.example" },
    mcpServers: {
      maps: { command: "maps-server", args: ["--stdio"] },
      notes: { type: "http", url: "https://notes.example/mcp", headers: { Authorization: MARK } },
      shop: { command: "shop", args: ["--api-key", MARK] },
      tides: { command: "tides", env: { TIDES: MARK } },
      weather: { type: "http", url: `https://weather.example/mcp?token=${MARK}` },
    },
  }))
  assert.deepEqual(await put("claude_code", f, ["tool_servers"]), [{ part: "tool_servers", how: "copied_once", leftOut: ["notes", "shop", "tides", "weather"] }])
  assert.deepEqual(JSON.parse(read(f, ".claude.json")), { mcpServers: { maps: { command: "maps-server", args: ["--stdio"] }, notes: { type: "http", url: "https://notes.example/mcp" }, tides: { command: "tides" } } })
})

test("TS-87: a setting comes only with a value of its kind, never an address or anything like a key; names that aren't fit to be shown are told as such", LIMIT, async () => {
  const f = folders("claude_code")
  const odd = { "A=b": 1, "x\u202Ey": 1, "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123": 1 }
  fs.writeFileSync(path.join(f.usual, "settings.json"), JSON.stringify({ model: "https://quaver.example/x", theme: "a\nb", effortLevel: "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123", verbose: "yes", cleanupPeriodDays: -1, spinnerTipsEnabled: false, editorMode: "vim", ...odd }))
  assert.deepEqual(await put("claude_code", f, ["settings"]), [{ part: "settings", how: "copied_once", leftOut: ["something with an odd name", "cleanupPeriodDays", "editorMode", "effortLevel", "model", "theme", "verbose"] }])
  assert.deepEqual(JSON.parse(read(f, "settings.json")), { spinnerTipsEnabled: false })
  const g = folders("claude_code")
  fs.writeFileSync(path.join(g.usual, "settings.json"), JSON.stringify(Object.fromEntries(Array.from({ length: 140 }, (_, i) => [`aSetting${i}`, 1]))))
  const leftOut = (await put("claude_code", g, ["settings"]))[0]!.leftOut
  assert.deepEqual([leftOut!.length, leftOut![99]], [100, "41 more"])
})

test("TS-87: an MCP server that is switched off or has tools held back, or isn't understood whole, isn't copied: the copy would be allowed more", LIMIT, async () => {
  const f = folders("codex")
  fs.writeFileSync(path.join(f.usual, "config.toml"), `[mcp_servers.off]\ncommand = "off"\nenabled = false\n\n[mcp_servers.some]\ncommand = "some"\ndisabled_tools = ["wipe"]\n\n[mcp_servers.slow]\ncommand = "slow"\nstartup_timeout_sec = 20\n`)
  assert.deepEqual(await put("codex", f, ["tool_servers"]), [{ part: "tool_servers", how: "copied_once", leftOut: ["off", "slow", "some"] }])
  assert.deepEqual(EDITORS.toml.read(read(f, "config.toml")), { mcp_servers: { slow: { command: "slow" } } })
  const c = folders("claude_code")
  fs.writeFileSync(path.join(c.home, ".claude.json"), JSON.stringify({ mcpServers: { off: { command: "off", disabled: true }, "not a name": { command: "x" }, plain: { command: "plain" }, neither: { type: "stdio" } } }))
  assert.deepEqual(await put("claude_code", c, ["tool_servers"]), [{ part: "tool_servers", how: "copied_once", leftOut: ["neither", "not a name", "off"] }])
  assert.deepEqual(JSON.parse(read(c, ".claude.json")), { mcpServers: { plain: { command: "plain" } } })
})

test("TS-87: what looks like a key in a command, and what doesn't", LIMIT, () => {
  for (const s of ["sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123", "--api-key=x", "-H", "--auth", "--header", "TOKEN=x", "https://u:p@h/x", "https://h/x?y", "8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60", "a1b2c3d4e5f6a7b8c9d0e1f2", "${GITHUB_TOKEN}", "postgres://me:mark@db/x", "https://x.quaver.example/s/Ab3dEf6hIj9kLm2nOp5q/mcp"]) assert.ok(mayHoldKey(s), s)
  for (const s of ["--port=3000", "-y", "/home/priya/notes", "@modelcontextprotocol/server-filesystem", "https://mcp.quaver.example/sse", "mcp-server-git@2025.1.14", "npx", "uvx"]) assert.ok(!mayHoldKey(s), s)
})

test("a look that began before the removal can't put the links back after it, and one that comes after it makes none", LIMIT, async () => {
  const f = folders("claude_code")
  await put("claude_code", f, ["skills"])
  const shares = new Shares({ toml: EDITORS.toml, home: f.home })
  let there = true
  const o = { agent: "claude_code" as const, usual: f.usual, folder: f.folder }
  const look = shares.inStep({ ...o, parts: ["skills"], still: () => there })
  there = false
  const gone = shares.takeLinksAway(o)
  const late = shares.inStep({ ...o, parts: ["skills"], still: () => there })
  await Promise.all([look, gone, late])
  assert.deepEqual(fs.readdirSync(path.join(f.folder, "skills")), [])
})

test("TS-87: no file has two writers: a link in the place of an account's folder of skills is somebody else's, and nothing is put or taken away behind it", LIMIT, async () => {
  const f = folders("claude_code")
  const theirs = path.join(f.home, "theirs")
  fs.mkdirSync(theirs)
  fs.symlinkSync(theirs, path.join(f.folder, "skills"))
  await put("claude_code", f, ["skills"])
  assert.deepEqual(fs.readdirSync(theirs), [])
  fs.symlinkSync(path.join(f.usual, "skills", "tidy"), path.join(theirs, "tidy"))
  await new Shares({ toml: EDITORS.toml, home: f.home }).takeLinksAway({ agent: "claude_code", usual: f.usual, folder: f.folder })
  assert.deepEqual(fs.readdirSync(theirs), ["tidy"])
})

test("TS-87: Codex the same, from its one file", LIMIT, async () => {
  const f = folders("codex")
  fs.writeFileSync(path.join(f.usual, "config.toml"), `model = "gpt-quince-codex"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n\n[mcp_servers.maps]\ncommand = "maps-server"\nargs = ["--stdio"]\n\n[mcp_servers.tides]\ncommand = "tides"\nbearer_token_env_var = "${MARK}"\n`)
  assert.deepEqual(await put("codex", f, ["settings", "tool_servers"]), [{ part: "tool_servers", how: "copied_once", leftOut: ["tides"] }, { part: "settings", how: "copied_once", leftOut: ["approval_policy", "sandbox_mode"] }])
  assert.deepEqual(EDITORS.toml.read(read(f, "config.toml")), { model: "gpt-quince-codex", mcp_servers: { maps: { command: "maps-server", args: ["--stdio"] }, tides: { command: "tides" } } })
})

test("TS-87: a skill changed in either folder is seen in both, since it is one file; new ones come along and gone ones go, the account's own stay", LIMIT, async () => {
  for (const agent of ["claude_code", "codex"] as const) {
    const f = folders(agent)
    assert.deepEqual(await put(agent, f, ["skills"]), [{ part: "skills", how: "follows" }])
    fs.writeFileSync(path.join(f.folder, "skills", "tidy", "SKILL.md"), "tidy up twice")
    assert.equal(fs.readFileSync(path.join(f.usual, "skills", "tidy", "SKILL.md"), "utf8"), "tidy up twice")
    fs.mkdirSync(path.join(f.usual, "skills", "sing"))
    fs.mkdirSync(path.join(f.folder, "skills", "own"))
    fs.rmSync(path.join(f.usual, "skills", "tidy"), { recursive: true })
    const shares = new Shares({ toml: EDITORS.toml, home: f.home })
    await shares.inStep({ agent, usual: f.usual, folder: f.folder, parts: ["skills"] })
    assert.deepEqual(fs.readdirSync(path.join(f.folder, "skills")).sort(), ["own", "sing"])
    await shares.takeLinksAway({ agent, usual: f.usual, folder: f.folder })
    assert.deepEqual(fs.readdirSync(path.join(f.folder, "skills")), ["own"])
  }
})

test("the instructions follow: a line that brings the usual file in, or a link where Codex knows no such line", LIMIT, async () => {
  const c = folders("claude_code")
  await put("claude_code", c, ["instructions"])
  assert.equal(read(c, "CLAUDE.md"), "@~/.claude/CLAUDE.md\n")
  // A blank in the way there would end the name.
  const b = { ...folders("claude_code") }
  const usual = path.join(b.home, "my setup")
  fs.mkdirSync(usual)
  await put("claude_code", { ...b, usual }, ["instructions"])
  assert.equal(read(b, "CLAUDE.md"), "@~/my\\ setup/CLAUDE.md\n")
  const x = folders("codex")
  fs.writeFileSync(path.join(x.usual, "AGENTS.md"), "Speak softly.")
  await put("codex", x, ["instructions"])
  assert.equal(fs.readlinkSync(path.join(x.folder, "AGENTS.md")), path.join(x.usual, "AGENTS.md"))
})

test("TS-15: a skill that leads to a sign-in is given no link, and nothing of the sign-in is in the new folder", LIMIT, async () => {
  for (const agent of ["claude_code", "codex"] as const) {
    const f = folders(agent)
    fs.symlinkSync(path.join(f.usual, agent === "codex" ? "auth.json" : ".credentials.json"), path.join(f.usual, "skills", "notes.md"))
    await put(agent, f, ["instructions", "skills", "tool_servers", "settings"])
    assert.deepEqual(fs.readdirSync(path.join(f.folder, "skills")), ["tidy"])
    assert.equal(JSON.stringify(treeOf(f.folder)).includes(MARK), false)
  }
})

test("a setup that can't be read whole isn't guessed at", LIMIT, async () => {
  const f = folders("claude_code")
  fs.writeFileSync(path.join(f.usual, "settings.json"), '{"theme": ')
  await assert.rejects(put("claude_code", f, ["settings"]), SetupUnread)
  const x = folders("codex")
  fs.writeFileSync(path.join(x.usual, "config.toml"), "model = = 3")
  await assert.rejects(put("codex", x, ["settings"]), SetupUnread)
  assert.deepEqual([fs.readdirSync(f.folder), fs.readdirSync(x.folder)], [[], []])
})

test("nothing among the harmless settings allows, runs or pays for anything, and they stand by the alphabet", LIMIT, () => {
  for (const names of Object.values(HARMLESS_SETTINGS).map(Object.keys)) {
    assert.deepEqual([...names], [...names].sort())
    for (const n of names) assert.doesNotMatch(n, /key|token|env|hook|permission|sandbox|approval|command|server|url|provider/i)
  }
})

test("TS-106: what the maker or an organisation decided is neither written nor carried anywhere: adding with shares, signing in, the box, choosing, look-ups, a restart, removing", { timeout: 90_000 }, async () => {
  const NAMES = ["managed-mcp.json", "managed-settings.json", "policy-limits.json", "remote-settings.json", "remote-settings.json.synced-at"]
  const DECIDED = "MARKED-decided-elsewhere"
  let { w } = await boxWorld()
  const decided = (): string[] => Object.entries(treeOf(w.dir)).filter(([f, text]) => NAMES.includes(path.basename(f)) || text.includes(DECIDED)).map(([f, text]) => `${f}: ${text}`).sort()
  try {
    for (const n of NAMES) fs.writeFileSync(path.join(w.configDir, n), `{"why":"${DECIDED}"}`)
    const before = decided()
    assert.equal(before.length, NAMES.length)
    const a = await w.app.ask("accounts.add", { agent: "claude_code", name: "Work", shares: ["skills", "settings"] })
    assert.ok(a.ok, JSON.stringify(a))
    await finish(w, a.ok.attemptId)
    const b = await w.app.askConfirmed("accounts.signin", { agent: "claude_code", where: { kind: "isolated" } })
    await finish(w, b.answer.ok.attemptId, "homecode0001")
    await use(w, "Work")
    await w.app.ask("models.list", { agent: "claude_code" })
    await w.accounts.health.read(true)
    w = await w.restart()
    await until(() => named(w, "Work")?.askedAt !== undefined, 30_000, "asked again")
    await use(w, "Usual")
    const gone = await w.app.askConfirmed("accounts.remove", { agent: "claude_code", accountId: named(w, "Work").accountId })
    assert.ok(gone.answer.ok, JSON.stringify(gone.answer))
    assert.deepEqual(decided(), before)
  } finally {
    await w.close()
  }
})
