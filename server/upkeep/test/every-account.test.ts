/** What holds with every account of an agent: the "never" rules at each start, and this server's hooks once the person said yes to them. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { EveryAccount, wholeRule } from "../src/setup/every-account.ts"
import { FAKE_PATHS, FakeAccounts } from "./accounts-kit.ts"
import { tempDir } from "./kit.ts"

type Json = Record<string, any>
const KEY = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123"

function kit(t: { after(fn: () => void): void }) {
  const root = tempDir(t, "every")
  const home = join(root, "home")
  const usual = join(home, ".claude")
  mkdirSync(usual, { recursive: true })
  const places = { claudeConfigDir: usual, claudeJson: join(home, ".claude.json"), claudeManaged: [], codexHome: join(home, ".codex") }
  const accounts = new FakeAccounts(root, places)
  const log: string[] = []
  const every = new EveryAccount({ paths: FAKE_PATHS, places, accounts: () => accounts, log: (e) => log.push(e) })
  const settings = (v: unknown) => writeFileSync(join(usual, "settings.json"), typeof v === "string" ? v : JSON.stringify(v))
  return { usual, places, accounts, every, settings, log }
}
const json = (p: string): Json => JSON.parse(readFileSync(p, "utf8"))

test("a rule about a path beside the settings file keeps meaning the same file", () => {
  assert.equal(wholeRule("Read(/private/**)", "/h/.claude"), "Read(//h/.claude/private/**)")
  for (const r of ["Bash(/bin/x)", "mcp__x", "Read", "Read(./x)", "Read(//etc/x)", "Read(~/x)"]) assert.equal(wholeRule(r, "/h/.claude"), r)
})

test("TS-87: a \"never\" rule added afterwards holds in both, whichever folder it was added to; nothing that allows is given", async (t) => {
  const k = kit(t)
  k.settings({ permissions: { deny: ["Bash(rm *)"], allow: ["Bash(mark)"], defaultMode: "auto" }, env: { A: "mark" } })
  const { folder } = k.accounts.add("claude_code", "ac-1", "Work", [])
  assert.deepEqual(k.every.startSettings(null), { permissions: { deny: ["Bash(rm *)"] } })
  k.settings({ permissions: { deny: ["Bash(rm *)", "Read(/private/**)", 7, `Bash(curl ${KEY})`], allow: ["Bash(mark)"] } })
  writeFileSync(join(folder, "settings.json"), JSON.stringify({ permissions: { deny: ["WebFetch", "Bash(rm *)"], allow: ["mark"] } }))
  k.accounts.use("claude_code", "ac-1")
  const now = k.every.startSettings(null) as any
  assert.deepEqual(now, { permissions: { deny: ["Bash(rm *)", `Read(/${k.usual}/private/**)`, `Bash(curl ${KEY})`, "WebFetch"] } })
  k.accounts.remove("claude_code", "ac-1")
  assert.ok(!now.permissions.deny.includes("mark") && !(k.every.startSettings(null) as any).permissions.deny.includes("WebFetch"), "a removed account's rules go with it")
})

test("\"never\" rules: a file that is broken for a moment doesn't lift the rules it held; one that is gone does", async (t) => {
  const k = kit(t)
  k.settings({ permissions: { deny: ["Bash(rm *)"] } })
  assert.deepEqual((k.every.startSettings(null) as any).permissions.deny, ["Bash(rm *)"])
  k.settings("{ half")
  assert.deepEqual((k.every.startSettings(null) as any).permissions.deny, ["Bash(rm *)"])
  assert.ok(k.log.includes("never_rules_unread"))
  unlinkSync(join(k.usual, "settings.json"))
  assert.equal(k.every.startSettings(null), null)
})

test("the settings of a start: this server's hooks with the never rules beside them; the rules alone where the hooks are off", (t) => {
  const k = kit(t)
  k.settings({ permissions: { deny: ["Bash(rm *)"] } })
  const given = { hooks: { Stop: [] }, permissions: { deny: ["Task"] } }
  assert.deepEqual(k.every.startSettings(given), { hooks: { Stop: [] }, permissions: { deny: ["Task", "Bash(rm *)"] } })
  assert.deepEqual(given.permissions.deny, ["Task"], "the ones given aren't changed")
  assert.deepEqual(k.every.startSettings(null), { permissions: { deny: ["Bash(rm *)"] } })
  k.settings({})
  assert.equal(k.every.startSettings(null), null)
  assert.deepEqual(k.every.startSettings(given), given)
})

const HOOKS = { hooks: { Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:7171/hook" }] }], PreToolUse: [{ matcher: "*", hooks: [{ type: "http", url: "http://127.0.0.1:7171/hook" }] }] } }

test("this server's hooks, once in the usual folder, are in every account's, beside its own; gone there, they go everywhere; others are never touched", async (t) => {
  const k = kit(t)
  const s = new EveryAccount({ paths: FAKE_PATHS, places: k.places, accounts: () => k.accounts, hooks: () => HOOKS })
  const a = k.accounts.add("claude_code", "ac-1", "One", [])
  const b = k.accounts.add("claude_code", "ac-2", "Two", [])
  const file = join(a.folder, "settings.json")
  const own = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "own" }] }] } }
  writeFileSync(file, JSON.stringify(own))
  k.settings({ hooks: { Stop: [{ hooks: [{ type: "command", command: "mark" }] }] } })
  await s.sync()
  assert.deepEqual(json(file), own, "no yes was given")
  assert.ok(!existsSync(join(b.folder, "settings.json")))
  k.settings({ hooks: { ...HOOKS.hooks, Stop: [...HOOKS.hooks.Stop, { hooks: [{ type: "command", command: "mark" }] }] } })
  await s.sync()
  assert.deepEqual(json(file), { model: "opus", hooks: { Stop: [...own.hooks.Stop, ...HOOKS.hooks.Stop], PreToolUse: HOOKS.hooks.PreToolUse } })
  assert.deepEqual(json(join(b.folder, "settings.json")), HOOKS, "the person's own hook never comes along")
  const at = statSync(file).ino
  await s.sync()
  assert.equal(statSync(file).ino, at, "not written again")
  k.settings("{ half")
  await s.sync()
  assert.ok(readFileSync(file, "utf8").includes("7171"), "nothing can be said of a file that can't be read")
  k.settings({ model: "opus" })
  await s.sync()
  assert.deepEqual(json(file), own)
  assert.deepEqual(json(join(b.folder, "settings.json")), {})
})

test("TS-15: a settings file that leads to a sign-in isn't opened for its rules", (t) => {
  const k = kit(t)
  writeFileSync(join(k.usual, ".credentials.json"), JSON.stringify({ permissions: { deny: ["mark"] } }))
  symlinkSync(join(k.usual, ".credentials.json"), join(k.usual, "settings.json"))
  assert.equal(k.every.startSettings(null), null)
  assert.deepEqual(k.log, ["never_rules_unread"])
})
