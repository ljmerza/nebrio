/**
 * Taking out the only one there is: the last MCP server, variable, rule, or key of a table. The rest of the file
 * mustn't change by a byte, and undoing it must give the first file again.
 */
import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { test } from "node:test"
import type { SetupChange } from "../../../codec/src/index.ts"
import { DocEditError, editDoc, parseDoc } from "../../../upkeep/src/setup/doc.ts"
import { change, fakeCtx, read, setupFor } from "./setup-kit.ts"

const LIMIT = { timeout: 60_000 }

/** The file before, the change, and the file the person expects after it. */
// A table that was there only by its last part keeps its bare header, at the end where a new table goes.
const CODEX: { name: string; before: string; change: SetupChange; after: string }[] = [
  {
    name: "the only MCP server, between comments and other tables",
    before: `# Codex as I like it, written by me
model = "gpt-quince"   # for most days

# MCP servers
[mcp_servers.db]
command = "db-mcp"  # mine
args = [
  "--stdio", # talk on standard input
]

# profiles
[profiles.fast]
model = "gpt-quince-mini"
`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `# Codex as I like it, written by me
model = "gpt-quince"   # for most days

# MCP servers
# profiles
[profiles.fast]
model = "gpt-quince-mini"

[mcp_servers]
`,
  },
  {
    name: "the only MCP server, at the end of the file",
    before: `model = "gpt-quince"\n\n[mcp_servers.db]\ncommand = "db-mcp"\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `model = "gpt-quince"\n\n[mcp_servers]\n`,
  },
  {
    name: "the only MCP server, in a file with Windows line ends",
    before: `model = "gpt-quince"\r\n\r\n[mcp_servers.db]\r\ncommand = "db-mcp"\r\n\r\n# profiles\r\n[profiles.fast]\r\nmodel = "gpt-quince-mini"\r\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `model = "gpt-quince"\r\n\r\n# profiles\r\n[profiles.fast]\r\nmodel = "gpt-quince-mini"\r\n\r\n[mcp_servers]\r\n`,
  },
  {
    name: "the only MCP server under the person's own [mcp_servers] header, which stays",
    before: `model = "gpt-quince"\n\n[mcp_servers]\n\n[mcp_servers.db]\ncommand = "db-mcp"\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `model = "gpt-quince"\n\n[mcp_servers]\n`,
  },
  {
    name: "the only MCP server as an inline table",
    before: `[mcp_servers]\ndb = { command = "db-mcp" }  # mine\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `[mcp_servers]\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n`,
  },
  {
    name: "the only MCP server written with dotted keys",
    before: `model = "gpt-quince"\nmcp_servers.db.command = "db-mcp"\nmcp_servers.db.args = ["--stdio"]\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `model = "gpt-quince"\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n\n[mcp_servers]\n`,
  },
  {
    name: "the only MCP server with a table of its own variables",
    before: `model = "gpt-quince"\n\n[mcp_servers.db]\ncommand = "db-mcp"\n\n[mcp_servers.db.env]\nDB_TOKEN = "s3cr3t-abcdefghijklmnop"\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n`,
    change: { kind: "tool_server_remove", name: "db" },
    after: `model = "gpt-quince"\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n\n[mcp_servers]\n`,
  },
  {
    name: "an MCP server's last variable, by putting its definition without them",
    before: `[mcp_servers.db]\ncommand = "db-mcp"\n\n[mcp_servers.db.env]\nDB_FLAG = "1"\n`,
    change: { kind: "tool_server_put", name: "db", definition: { command: "db-mcp" } },
    after: `[mcp_servers.db]\ncommand = "db-mcp"\n`,
  },
  {
    name: "the last variable for commands, inline",
    before: `[shell_environment_policy]\nset = { MY_FLAG = "1" }\n`,
    change: { kind: "remove_setting", key: "shell_environment_policy.set.MY_FLAG" },
    after: `[shell_environment_policy]\nset = {}\n`,
  },
  {
    name: "the last variable for commands, under its own header, which stays",
    before: `# variables\n[shell_environment_policy.set]\nMY_FLAG = "1"\n`,
    change: { kind: "remove_setting", key: "shell_environment_policy.set.MY_FLAG" },
    after: `# variables\n[shell_environment_policy.set]\n`,
  },
  {
    name: "the last variable for commands, written with a dotted key",
    before: `model = "gpt-quince"\nshell_environment_policy.set.MY_FLAG = "1"\n`,
    change: { kind: "remove_setting", key: "shell_environment_policy.set.MY_FLAG" },
    after: `model = "gpt-quince"\n\n[shell_environment_policy.set]\n`,
  },
  {
    name: "the only profile, removed whole",
    before: `model = "gpt-quince"\n\n[profiles.fast]\nmodel = "gpt-quince-mini"\n\n[projects."/home/priya/orchard"]\ntrust_level = "trusted"\n`,
    change: { kind: "remove_setting", key: "profiles.fast" },
    after: `model = "gpt-quince"\n\n[projects."/home/priya/orchard"]\ntrust_level = "trusted"\n\n[profiles]\n`,
  },
  {
    name: "the last key of a profile, whose header stays",
    before: `[profiles.fast]\nmodel = "gpt-quince-mini"\n`,
    change: { kind: "remove_setting", key: "profiles.fast.model" },
    after: `[profiles.fast]\n`,
  },
  {
    name: "a profile set to nothing, written with dotted keys",
    before: `model = "gpt-quince"\nprofiles.fast.model = "gpt-quince-mini"\n`,
    change: { kind: "set_setting", key: "profiles.fast", value: {} },
    after: `model = "gpt-quince"\n\n[profiles.fast]\n`,
  },
  {
    name: "the last setting in the file",
    before: `# only the model\nmodel = "gpt-quince"\n`,
    change: { kind: "set_everyday", key: "default_model", value: null },
    after: `# only the model\n`,
  },
  {
    name: "the very last line of the file",
    before: `model = "gpt-quince"\n`,
    change: { kind: "remove_setting", key: "model" },
    after: ``,
  },
]

const SETTINGS = `{
\t// Priya's settings, kept by hand
\t"env": { "MY_FLAG": "1" },
\t"permissions": {
\t\t"allow": ["Bash(npm test *)"],
\t\t"defaultMode": "default"
\t},
\t"modelSettings": { "opus": { "effortLevel": "high" } },
}
`

const CLAUDE: { name: string; before: string; change: SetupChange; after: string }[] = [
  {
    name: "the last variable",
    before: SETTINGS,
    change: { kind: "remove_env", name: "MY_FLAG" },
    after: SETTINGS.replace(`{ "MY_FLAG": "1" }`, `{  }`),
  },
  {
    name: "the last always-allow rule",
    before: SETTINGS,
    change: { kind: "remove_rule", id: "rl-ua0" },
    after: SETTINGS.replace(`["Bash(npm test *)"]`, `[]`),
  },
  {
    name: "the last always-allow rule, moved to never-allow",
    before: SETTINGS,
    change: { kind: "move_rule", id: "rl-ua0", toList: "deny" },
    after: SETTINGS.replace(`["Bash(npm test *)"],`, `[],`).replace(`"defaultMode": "default"`, `"defaultMode": "default",\n\t\t"deny": [\n\t\t\t"Bash(npm test *)"\n\t\t]`),
  },
  {
    name: "the last key of the permissions",
    before: `{\n\t"permissions": {\n\t\t"defaultMode": "default" // mine\n\t},\n\t"theme": "dark"\n}\n`,
    change: { kind: "set_everyday", key: "default_caution", value: null },
    after: `{\n\t"permissions": {\n\t\t // mine\n\t},\n\t"theme": "dark"\n}\n`,
  },
  {
    name: "the last effort for a model",
    before: SETTINGS,
    change: { kind: "set_everyday", key: "effort_for_model", model: "opus", value: null },
    after: SETTINGS.replace(`{ "opus": { "effortLevel": "high" } }`, `{ "opus": {  } }`),
  },
  {
    name: "the last setting in the file",
    before: `{\n\t// mine\n\t"theme": "dark",\n}\n`,
    change: { kind: "remove_setting", key: "theme" },
    after: `{\n\t// mine\n}\n`,
  },
]

for (const [agent, cases] of [["codex", CODEX], ["claude_code", CLAUDE]] as const) {
  test(`AS-23, AS-16: ${agent}: what takes away the last of something changes nothing else, and is taken back whole`, LIMIT, async (t) => {
    for (const c of cases) {
      await t.test(c.name, async (t) => {
        const w = await setupFor(t, { link: false, ...(agent === "codex" ? { codex: c.before } : {}) })
        const file = agent === "codex" ? w.h.codexConfig : w.h.userSettings
        writeFileSync(file, c.before)
        const { a } = await change(w, c.change, { agent, yes: true })
        assert.ok(a.ok, JSON.stringify(a))
        assert.equal(read(file), c.after)
        assert.ok(parseDoc(agent === "codex" ? "toml" : "json", c.after), "still a file the agent reads")
        const kept = (await w.storage.setupHistory(agent)).list().length
        if (!a.ok.undoPossible) return assert.equal(kept, 0, "a secret went with it, so nothing of the file is kept")
        assert.equal(kept, 1)
        const u = (await w.s.undo({ agent, basedOn: a.ok.revision }, fakeCtx(true))) as any
        assert.ok(u.ok, JSON.stringify(u))
        assert.equal(read(file), c.before)
      })
    }
  })
}

test("AS-23: a TOML edit that would touch anything else is refused", () => {
  const text = `model = "gpt-quince"\n\n[mcp_servers.db]\ncommand = "db-mcp"\n`
  assert.equal(editDoc("toml", text, ["mcp_servers", "db"], undefined), `model = "gpt-quince"\n`)
  assert.equal(editDoc("toml", `[mcp_servers]\n[mcp_servers.db]\ncommand = "x"\n`, ["mcp_servers", "db"], undefined), `[mcp_servers]\n`)
  assert.equal(editDoc("toml", text, ["mcp_servers", "web"], undefined), text, "what isn't there")
  assert.throws(() => editDoc("toml", `[mcp_servers.db\n`, ["mcp_servers", "db"], undefined), DocEditError)
})

test("AS-23: the project's only MCP server comes out of .mcp.json", LIMIT, async (t) => {
  const w = await setupFor(t, { link: false })
  const { a } = await change(w, { kind: "tool_server_remove", name: "db" }, { level: "project", yes: true })
  assert.ok(a.ok, JSON.stringify(a))
  assert.equal(read(w.h.mcpJson), `{\n  "mcpServers": {\n  }\n}\n`)
})
