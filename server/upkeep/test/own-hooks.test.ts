/** This server's own hooks in the person's settings: known by their address or their command, put in with a yes, and taken out again without a trace. */
import assert from "node:assert/strict"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { EveryAccount } from "../src/setup/every-account.ts"
import { FAKE_PATHS, FakeAccounts } from "./accounts-kit.ts"
import { tempDir } from "./kit.ts"
import { makeHome, read, USER_SETTINGS } from "./setup-kit.ts"

type Json = Record<string, any>
const START = "'/opt/nebrio/current/nebrio' hook session-start"
const ADDRESS = "http://127.0.0.1:63270/v1/agent-event/Stop"
const own = (command: string, more: object = {}) => ({ hooks: [{ type: "command", command, ...more }] })
/** As the piece of the asks gives them: an address for most events, a command where Claude Code calls no address. */
const HOOKS: Json = { SessionStart: [own(START, { timeout: 1 })], Stop: [{ hooks: [{ type: "http", url: ADDRESS }] }], PreToolUse: [{ matcher: "*", hooks: [{ type: "http", url: ADDRESS }] }] }
const COUNT = Object.keys(HOOKS).length
const json = (p: string): Json => JSON.parse(readFileSync(p, "utf8"))

function kit(t: { after(fn: () => void): void }, settings: string = `{"model":"opus"}`) {
  const root = tempDir(t, "hooks")
  const h = makeHome(root, { link: false })
  writeFileSync(h.userSettings, settings)
  const accounts = new FakeAccounts(root, h.places)
  const given: { hooks: Json | null } = { hooks: HOOKS }
  const every = new EveryAccount({ paths: FAKE_PATHS, places: h.places, accounts: () => accounts, hooks: () => given.hooks && { hooks: given.hooks } })
  return { h, accounts, every, given }
}

test("put in twice they stand there once; taken out, the file is as before", async (t) => {
  const k = kit(t)
  assert.equal(await k.every.putHooks(), true)
  assert.equal(await k.every.putHooks(), true)
  assert.deepEqual(json(k.h.userSettings), { model: "opus", hooks: HOOKS })
  assert.equal(await k.every.removeHooks(), COUNT)
  assert.deepEqual(json(k.h.userSettings), { model: "opus" })
})

test("AS-23: the person's own hooks stay as they are: another command, more behind it, other arguments, a group of both", async (t) => {
  const mine = [own("~/bin/greet"), own(`${START} --verbose`), own(START, { args: ["x"] }), { hooks: [{ type: "command", command: START }, { type: "command", command: "~/bin/both" }] }, { hooks: [{ type: "http", url: START }] }, { hooks: [] }]
  const text = USER_SETTINGS.replace(`"hooks": {`, `"hooks": {"SessionStart": ${JSON.stringify(mine)}, `)
  const k = kit(t, text)
  assert.equal(await k.every.removeHooks(), 0)
  assert.equal(read(k.h.userSettings), text)
  await k.every.putHooks()
  await k.every.removeHooks()
  const after = read(k.h.userSettings)
  assert.ok(after.includes("// Priya's settings, kept by hand") && after.includes("~/bin/log-prompt.sh --key=s3cr3tvalue"))
  for (const m of mine) assert.ok(after.replace(/\s/g, "").includes(JSON.stringify(m).replace(/\s/g, "")), JSON.stringify(m))
})

test("AS-11: a settings file that can't be read is said to, and stays as it is; with the hooks switched off none are put in", async (t) => {
  const broken = kit(t, "{ half")
  assert.equal(await broken.every.putHooks(), false)
  assert.equal(read(broken.h.userSettings), "{ half")
  const off = kit(t)
  off.given.hooks = null
  assert.equal(await off.every.putHooks(), false)
  assert.deepEqual(json(off.h.userSettings), { model: "opus" })
})

test("every look at the accounts' folders leaves them there once, and doesn't write again", async (t) => {
  const k = kit(t)
  const file = join(k.accounts.add("claude_code", "ac-1", "Work", []).folder, "settings.json")
  await k.every.putHooks()
  assert.deepEqual(json(file), { hooks: HOOKS })
  const { ino } = statSync(file)
  for (let i = 0; i < 3; i++) await k.every.sync()
  assert.deepEqual(json(file), { hooks: HOOKS })
  assert.equal(statSync(file).ino, ino)
})

test("taken out, they go from every account's folder too, a removed one's as well", async (t) => {
  const k = kit(t)
  const folders = [k.accounts.add("claude_code", "ac-1", "Work", []), k.accounts.add("claude_code", "ac-2", "Home", [])].map((a) => a.folder)
  await k.every.putHooks()
  k.accounts.remove("claude_code", "ac-2")
  assert.equal(await k.every.removeHooks(), 3 * COUNT)
  for (const f of folders) assert.deepEqual(json(join(f, "settings.json")), {})
})

test("a command alone in the settings is no yes to the others: nothing is put anywhere, and it can be taken out", async (t) => {
  const k = kit(t, JSON.stringify({ hooks: { SessionStart: HOOKS.SessionStart } }))
  const file = join(k.accounts.add("claude_code", "ac-1", "Work", []).folder, "settings.json")
  writeFileSync(file, JSON.stringify({ hooks: HOOKS }))
  await k.every.sync()
  assert.deepEqual(json(file), {}, "the person took them out: they go here too")
  assert.equal(await k.every.removeHooks(), 1)
  assert.deepEqual(json(k.h.userSettings), {})
})
