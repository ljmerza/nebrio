/** The one function for paths in agents' folders (DESIGN §10.5; SAFETY TS-15, and the half of TS-86 that is this function's). */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { agentPath, countConversations, NotOurs, readAgentText, realAgentPath } from "../src/agent-accounts/paths.ts"
import { tempDir } from "./kit/world.ts"

const D = "/home/priya/.claude"
const why = (f: () => unknown): string => {
  try {
    f()
  } catch (e) {
    assert.ok(e instanceof NotOurs, String(e))
    assert.ok(!e.message.includes("priya") && !e.message.includes("credentials"), "the path isn't in the words")
    return e.why
  }
  return "given"
}

test("TS-15: a sign-in's file is refused by name before the list is looked at, however it is written and wherever it stands", () => {
  for (const rel of [".CREDENTIALS.json", ".credentials.json", ".credentials.json.lock", ".credentials.json.tmp.12", ".credentials.json/x", "Auth.JSON", "auth.json", "auth.json.bak", "projects/x/auth.json", "skills/../.credentials.json", "skills/.credentials.json", "skills\\auth.json", "．credentials.json"]) {
    for (const agent of ["claude_code", "codex"] as const) assert.equal(why(() => agentPath(agent, D, rel)), "sign_in", `${agent} ${rel}`)
  }
})

test("TS-86 (its name): the isolated sessions' box is refused, as a folder and as a part of a path", () => {
  assert.equal(why(() => agentPath("claude_code", "/home/priya/.local/share/docker/volumes/nebrio-box-signin-claude/_data", "settings.json")), "box")
  assert.equal(why(() => agentPath("codex", "/var/lib/docker/volumes", "nebrio-box-signin-codex/_data/config.toml")), "box")
})

test("TS-15: only what is on the closed list is given out; anything else, and every way out of the folder, is refused", () => {
  assert.equal(agentPath("claude_code", D, "projects/-x/1.jsonl"), `${D}/projects/-x/1.jsonl`)
  assert.equal(agentPath("claude_code", D, "settings.json"), `${D}/settings.json`)
  assert.equal(agentPath("codex", "/home/priya/.codex", "sessions/2026/12/23/a.jsonl"), "/home/priya/.codex/sessions/2026/12/23/a.jsonl")
  for (const rel of ["", ".", "..", "../x", ".claude.json", ".claude.json/x", "/etc/passwd", "__proto__", "constructor", "history.jsonl", "projects/../../x", "projects//x", "projects/a\0b", "settings.json/x", "settings.local.json", "statsig"]) {
    assert.equal(why(() => agentPath("claude_code", D, rel)), "not_listed", JSON.stringify(rel))
  }
  assert.equal(why(() => agentPath("claude_code", "relative", "settings.json")), "not_listed")
  assert.equal(why(() => agentPath("codex", D, "settings.json")), "not_listed")
  // `.claude.json` only for the two things it is opened for, and only Claude Code's.
  assert.equal(agentPath("claude_code", D, ".claude.json", { for: "tool_servers" }), `${D}/.claude.json`)
  assert.equal(why(() => agentPath("codex", D, ".claude.json", { for: "approvals" })), "not_listed")
})

test("TS-15: a link among the skills that leads to a sign-in isn't followed; one that leads to the usual folder's skill is", async () => {
  const dir = tempDir("paths")
  try {
    const usual = path.join(dir, "usual")
    const added = path.join(dir, "added")
    fs.mkdirSync(path.join(usual, "skills", "tidy"), { recursive: true })
    fs.mkdirSync(path.join(added, "skills"), { recursive: true })
    fs.writeFileSync(path.join(usual, "skills", "tidy", "SKILL.md"), "tidy up")
    fs.writeFileSync(path.join(usual, ".credentials.json"), "MARKED")
    fs.symlinkSync(path.join(usual, "skills", "tidy"), path.join(added, "skills", "tidy"))
    fs.symlinkSync(path.join(usual, ".credentials.json"), path.join(added, "skills", "notes.md"))
    fs.symlinkSync(path.join(usual, ".credentials.json"), path.join(added, "settings.json"))
    assert.equal(await readAgentText("claude_code", added, "skills/tidy/SKILL.md"), "tidy up")
    assert.equal(await readAgentText("claude_code", added, "skills/notes.md"), undefined)
    assert.equal(await readAgentText("claude_code", added, "settings.json"), undefined)
    await assert.rejects(realAgentPath("claude_code", added, "skills/notes.md"), NotOurs)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("conversations are counted by their names only: helpers' own files aren't conversations; none where there are none", async () => {
  const dir = tempDir("paths")
  try {
    assert.equal(await countConversations("claude_code", dir), 0)
    fs.mkdirSync(path.join(dir, "projects", "-a", "id1", "subagents"), { recursive: true })
    for (const f of ["-a/id1.jsonl", "-a/id1/subagents/agent-1.jsonl", "-a/id2.jsonl", "-a/notes.txt"]) fs.writeFileSync(path.join(dir, "projects", f), "")
    assert.equal(await countConversations("claude_code", dir), 2)
    fs.mkdirSync(path.join(dir, "sessions", "2026", "12", "23"), { recursive: true })
    fs.writeFileSync(path.join(dir, "sessions", "2026", "12", "23", "rollout-1.jsonl"), "")
    assert.equal(await countConversations("codex", dir), 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("TS-15: a link is judged at every step, not only at its ends; links that lead round in a ring are no path", async () => {
  const dir = tempDir("paths")
  try {
    const own = path.join(dir, "own")
    const away = path.join(dir, "away")
    fs.mkdirSync(path.join(own, "skills", "tidy"), { recursive: true })
    fs.mkdirSync(path.join(away, "real"), { recursive: true })
    fs.mkdirSync(path.join(away, "nebrio-box-signin-claude"))
    fs.writeFileSync(path.join(own, "skills", "tidy", "SKILL.md"), "tidy up")
    // Both ends are harmless; the step between has a sign-in's name, or the box's.
    fs.writeFileSync(path.join(away, "plain.txt"), "MARKED")
    fs.symlinkSync("plain.txt", path.join(away, ".credentials.json"))
    fs.symlinkSync(path.join(away, ".credentials.json"), path.join(own, "skills", "a.md"))
    fs.symlinkSync("../../away/../away/.credentials.json", path.join(own, "skills", "b.md"))
    fs.writeFileSync(path.join(away, "real", "x.md"), "MARKED")
    fs.symlinkSync(path.join(away, "real"), path.join(away, "nebrio-box-signin-claude", "in"))
    fs.symlinkSync(path.join(away, "nebrio-box-signin-claude", "in"), path.join(own, "skills", "box"))
    const at = (rel: string) => realAgentPath("claude_code", own, rel).then(() => "given", (e) => (e instanceof NotOurs ? e.why : (e as { code?: string }).code))
    assert.deepEqual([await at("skills/a.md"), await at("skills/b.md"), await at("skills/box/x.md")], ["sign_in", "sign_in", "box"])
    fs.symlinkSync("tidy", path.join(own, "skills", "one"))
    fs.symlinkSync("one", path.join(own, "skills", "two"))
    assert.equal(await realAgentPath("claude_code", own, "skills/two/SKILL.md"), fs.realpathSync(path.join(own, "skills", "tidy", "SKILL.md")))
    fs.symlinkSync("ring2", path.join(own, "skills", "ring1"))
    fs.symlinkSync("ring1", path.join(own, "skills", "ring2"))
    assert.deepEqual([await at("skills/ring1"), await at("skills/none")], ["ELOOP", "ENOENT"])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("DESIGN §10.27: the list has the two lists of plugins and the watcher's three, for Claude Code, and nothing beside them", () => {
  for (const rel of ["gh-pr-status-cache.json", "jobs/a/state.json", "plugins/installed_plugins.json", "plugins/known_marketplaces.json", "sessions/4242.json"]) assert.equal(why(() => agentPath("claude_code", D, rel)), "given", rel)
  for (const rel of ["gh-pr-status-cache.json/x", "managed-settings.json", "plugins", "plugins/cache/x", "plugins/config.json", "plugins/installed_plugins.json/x", "policy-limits.json", "remote-settings.json"]) assert.equal(why(() => agentPath("claude_code", D, rel)), "not_listed", rel)
  assert.equal(why(() => agentPath("codex", D, "plugins/installed_plugins.json")), "not_listed")
})

/** Every way this part opens, lists, makes or takes away a file: the file of the code, what it calls, and on what. */
const WAYS: Record<string, string[]> = {
  // The bytes of a conversation, and the folders they are in: paths from `agentPath`.
  "activity.ts": ["eachLine(f.path", "readdir(agentPath(at.agent, at.folder, rel)", "stat(file)"],
  // What an organisation set for this computer, at the documented places the host names.
  "agent-accounts/claude.ts": ['readFile(f, "utf8")'],
  "agent-accounts/paths.ts": [
    'lstat(next)', 'lstat(path.join(d, ".git"))', 'readFile(await realAgentPath(agent, dir, rel), "utf8")', 'readFile(real, "utf8")', "readdir(agentPath(agent, dir, rel)", "readlink(next)",
    "realpath(await eachStep(agentPath(agent, dir, rel, o)))", "realpath(await eachStep(path.resolve(file)))", "stat(real)",
    // Whether two names are one file; it opens neither.
    "stat(a)", "stat(b)",
  ],
  "agent-accounts/shares.ts": [
    "lstat(agentPath(agent, usual, file))", "lstat(dir)", "mkdir(into", 'readFile(real, "utf8")', "readdir(dir)", "readlink(at)", "symlink(agentPath(agent, usual, rel), at)", "unlink(at)", "writeFile(file, text",
  ],
  // The look-ups' own folder and the conversations they left.
  "claude/lookup.ts": ["mkdir(this.o.folder", "readdir(dir)", "realpath(this.o.folder)", "rm(p", "rmdir(dir)"],
  "claude/trust.ts": ["realpath(folder)"],
  // A session's conversation, where the watcher says it is.
  "claude/walls.ts": ['open(file, "r")'],
  "health.ts": ["stat(f.path)"],
  "index.ts": ["mkdir(f"],
  "agent-accounts/key-question.ts": ["readFile(file,", "writeFile(beside,", "rename(beside,", "rm(beside,"],
  "session-provider.ts": ["readFile(`/proc/${pid}/environ`, \"utf8\")"],
}

test("TS-15: every way in the code to open a file is one of these", () => {
  const src = path.resolve(import.meta.dirname, "../src")
  const found: Record<string, string[]> = {}
  for (const f of fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((x) => x.endsWith(".ts")).sort()) {
    const text = fs.readFileSync(path.join(src, f), "utf8")
    for (const m of text.matchAll(/^import .* from "(node:(?:fs|child_process)[^"]*)"/gm)) assert.ok(m[0] === 'import fs from "node:fs/promises"' || (f === "ports.ts" && m[0] === 'import { spawn } from "node:child_process"'), `${f}: ${m[0]}`)
    assert.doesNotMatch(text, /require\(|import\(|process\.binding|createReadStream/, f)
    const ways = [...text.matchAll(/(?:\bfs\.(\w+)|\b(eachLine))\((?=(.{0,80}))/g)].map((m) => `${m[1] ?? m[2]}(${m[3]}`)
    if (ways.length > 0) found[f] = ways
  }
  assert.deepEqual(Object.keys(found).sort(), Object.keys(WAYS).sort())
  for (const [f, ways] of Object.entries(found)) {
    for (const w of ways) assert.ok(WAYS[f]!.some((x) => w.startsWith(x)), `${f}: ${w}`)
    for (const x of WAYS[f]!) assert.ok(ways.some((w) => w.startsWith(x)), `${f} has no ${x} any more`)
  }
})
