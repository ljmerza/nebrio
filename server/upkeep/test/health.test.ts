/** The health report: what is said of Claude Code without starting a session or an MCP server, and nothing said that isn't known. */
import assert from "node:assert/strict"
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { HEALTH_BY_HAND_MS, HEALTH_FRESH_MS } from "../src/numbers.ts"
import { Health } from "../src/health.ts"
import { install, type Fake } from "./agent-kit.ts"
import { FakeApp, FakeTime, holding, sample, until } from "./kit.ts"
import { wholeFor } from "./whole-kit.ts"

const LIMIT = { timeout: 60_000 }
const AUTH = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "max", email: "priya.zanzibar@quaver.example", orgName: "Zanzibar Ltd" }

async function healthy(t: { after(fn: () => unknown): void }, auth: unknown = AUTH) {
  let fake!: Fake
  const w = await wholeFor(t, { before: ({ root }) => void (fake = install(root, "claude_code", { version: "2.1.340", auth: typeof auth === "string" ? auth : JSON.stringify(auth) })) })
  await w.upkeep.updates.begun()
  const says = (v: unknown): void => writeFileSync(join(fake.dir, "auth"), typeof v === "string" ? v : JSON.stringify(v))
  // A connection of its own each time: one is closed after a minute of silence, and the tests move the clock by more.
  const read = (refresh = true) => new FakeApp(w.core).ask("health.read", { agent: "claude_code", refresh })
  const asked = (): number => fake.ran().filter((r) => r.startsWith("auth")).length
  return { w, fake, says, read, asked }
}

test("AS-20, AS-26, NS-23: version, sign-in, model, settings and MCP servers are read, and no session or MCP server is started for it", LIMIT, async (t) => {
  const { w, fake, read } = await healthy(t)
  writeFileSync(w.h.userSettings, JSON.stringify({ model: "opus" }))
  const { ok } = await read()
  const want = sample("health.read.answer").ok
  assert.deepEqual([ok.version, ok.signIn, ok.model, ok.readAt], [want.version, want.signIn, want.model, w.time.now()])
  assert.deepEqual(ok.settingsInForce, [{ level: "user", path: w.h.userSettings }])
  assert.ok(ok.toolServers.length > 0)
  assert.ok(ok.toolServers.every((s: any) => s.state === "pending" || s.state === "off"), "what no session has told isn't said to be connected")
  assert.deepEqual([...new Set(fake.ran())], ["--version", "auth status --json"])
  assert.deepEqual([w.hidden.opened.length, existsSync(w.h.marker)], [0, false])
})

test("no problems are never claimed: this server can't read Claude Code's list of them, and says that", LIMIT, async (t) => {
  const { w, read } = await healthy(t)
  w.core.picture.setAgent(sample("agent_changed~update-waiting").agent)
  const { ok } = await read()
  assert.deepEqual([ok.canReport, ok.problems, ok.moreProblems], [false, [], 0])
  const told = new FakeApp(w.core).events("snapshot")[0].agents.find((a: any) => a.agent === "claude_code")
  assert.deepEqual(told.health, { readAt: ok.readAt, canReport: false, problems: 0 })
})

test("AS-7: the address and the organisation in Claude Code's answer are in no answer, no event, no log and no file", LIMIT, async (t) => {
  const { w, says, read } = await healthy(t)
  const words = ["zanzibar", "Zanzibar", "priya.z"]
  await read()
  for (const v of [{ ...AUTH, authMethod: "priya.zanzibar@quaver.example" }, { ...AUTH, subscriptionType: "Zanzibar Ltd (priya.zanzibar@quaver.example)" }]) {
    says(v)
    await w.time.advance(HEALTH_FRESH_MS)
    assert.ok((await read()).ok.signIn)
  }
  await w.upkeep.logs.flushed()
  await w.storage.idle()
  for (const x of words) assert.equal(JSON.stringify([w.app.frames, w.logged, w.notices]).includes(x), false, x)
  assert.deepEqual(holding(join(w.root, "state"), words), [])
})

test("how it is signed in, in plain words", LIMIT, async (t) => {
  const { w, says, read } = await healthy(t)
  for (const [auth, words] of [
    [{ loggedIn: false }, "Not signed in"],
    [{ loggedIn: true, authMethod: "claude.ai", subscriptionType: null }, "Claude account"],
    [{ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }, "Claude Pro account"],
    [{ loggedIn: true, authMethod: "api_key" }, "Signed in by api_key"],
    [{ loggedIn: true }, "Signed in"],
  ] as const) {
    says(auth)
    await w.time.advance(HEALTH_FRESH_MS)
    assert.equal((await read()).ok.signIn, words)
  }
})

test("opening the page reads anew once the last is ten minutes old, a tap once it is a minute old; a reading that fails leaves the one before, with its age", LIMIT, async (t) => {
  const { w, says, read, asked } = await healthy(t)
  const [first] = await Promise.all([read(), read(), read(false)])
  assert.equal(asked(), 1, "one reading for whoever asks meanwhile")
  says({ ...AUTH, subscriptionType: "pro" })
  await w.time.advance(HEALTH_BY_HAND_MS - 1)
  assert.deepEqual((await read()).ok, first.ok, "not twice within a minute, however often it is tapped")
  await w.time.advance(1)
  assert.deepEqual((await read(false)).ok, first.ok, "opening the page is no tap")
  assert.equal(asked(), 1)
  const second = (await read()).ok
  assert.deepEqual([second.signIn, second.readAt], ["Claude Pro account", w.time.now()])
  says(AUTH)
  await w.time.advance(HEALTH_FRESH_MS - 1)
  assert.deepEqual((await read(false)).ok, second)
  await w.time.advance(1)
  const third = (await read(false)).ok
  assert.deepEqual([third.signIn, third.readAt, asked()], ["Claude Max account", w.time.now(), 3])
  says("it broke")
  await w.time.advance(HEALTH_FRESH_MS)
  assert.deepEqual([(await read()).ok, (await read(false)).ok], [third, third])
  assert.equal(asked(), 5)
})

test("after a sign-in it is read anew by itself, whatever the last one's age, and nobody is given a reading that began before", LIMIT, async (t) => {
  const { w, says, read, asked } = await healthy(t, { loggedIn: false })
  w.core.picture.setAgent(sample("agent_changed~update-waiting").agent)
  assert.equal((await read()).ok.signIn, "Not signed in")
  says(AUTH)
  await w.time.advance(1)
  await w.upkeep.health.signedIn("claude_code")
  assert.equal(asked(), 2)
  assert.equal(w.core.picture.view().agents.find((a) => a.agent === "claude_code")!.health!.readAt, w.time.now(), "every device is told")
  assert.deepEqual([(await read(false)).ok.signIn, asked()], ["Claude Max account", 2])
  await w.upkeep.health.signedIn("codex")
  assert.equal(asked(), 2, "Codex has no such report")
})

test("signed in while a reading is under way: whoever asked before is given that one, whoever asks after waits for the next", LIMIT, async () => {
  const waiting: ((auth: object) => void)[] = []
  const health = new Health({
    clock: new FakeTime(), version: () => "2.1.340", account: () => undefined, changed: () => {}, inForce: async () => ({ files: [], toolServers: [] }),
    run: () => new Promise((resolve) => waiting.push((auth) => resolve({ code: 0, output: JSON.stringify(auth) }))),
  })
  const read = async (refresh: boolean) => ((await health.handlers["health.read"]!({ agent: "claude_code", refresh } as never, {} as never)) as any).ok.signIn
  const before = read(true)
  const signedIn = health.signedIn("claude_code")
  const after = [read(true), read(false)]
  assert.equal(waiting.length, 1)
  waiting[0]!({ loggedIn: false })
  assert.equal(await before, "Not signed in")
  await until(() => waiting.length === 2, 30_000, "the next reading")
  waiting[1]!(AUTH)
  assert.deepEqual(await Promise.all(after), ["Claude Max account", "Claude Max account"])
  await signedIn
  assert.equal(waiting.length, 2, "one for all of them")
})

test("a sign-in to an account that isn't in use is read once it is, and one whose reading failed is tried again when looked at", LIMIT, async (t) => {
  const { w, says, read, asked } = await healthy(t, { loggedIn: false })
  w.accounts.add("claude_code", "ac-1", "Work", [])
  w.accounts.use("claude_code", "ac-1")
  await read()
  w.accounts.use("claude_code", "ac-usual")
  await w.upkeep.health.signedIn("claude_code", "ac-1")
  assert.equal(asked(), 1)
  w.accounts.use("claude_code", "ac-1")
  says("it broke")
  assert.equal((await read(false)).ok.signIn, "Not signed in", "the one before, with its age")
  says(AUTH)
  assert.equal((await read(false)).ok.signIn, "Claude Max account")
  assert.equal(asked(), 3)
})

test("one account's report is never shown for another", LIMIT, async (t) => {
  const { w, says, read } = await healthy(t)
  assert.equal((await read()).ok.signIn, "Claude Max account")
  w.accounts.add("claude_code", "ac-1", "Work", [])
  w.accounts.use("claude_code", "ac-1")
  says("it broke")
  assert.equal((await read(false)).refused.cause, "machine_cannot")
})

test("what can't be read is said: no Claude Code, one that doesn't answer, and Codex, which has no such report", LIMIT, async (t) => {
  const none = await wholeFor(t)
  const of = (agent: string) => none.app.ask("health.read", { agent, refresh: true })
  assert.deepEqual([(await of("claude_code")).refused.cause, (await of("codex")).refused.cause], ["machine_cannot", "machine_cannot"])
  const { read } = await healthy(t, "it broke")
  assert.deepEqual((({ cause, retry }) => [cause, retry])((await read()).refused), ["machine_cannot", "later"])
})
