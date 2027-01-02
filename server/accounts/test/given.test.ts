/** The one place that says what a session of Claude Code goes with, and the list worked out from accounts and providers (PROTOCOL §11.21, DESIGN §10.37, SAFETY TS-165 to TS-168). */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { ProviderEntry } from "../../storage/src/index.ts"
import { CLAUDE_HELPERS, RUNS_ON_VARIABLES } from "../../terminals/src/index.ts"
import { kindOf, settingsOf, type Given } from "../src/given.ts"
import { SERVICES, serviceFor } from "../src/providers/services.ts"
import * as SAYS from "../src/says.ts"
import { LIMIT, sample, startProvider, until, type Frame, type World, type WorldOptions } from "./kit/world.ts"
import { USAGE, add, manyWorld, named, signOutThere, use } from "./kit/many.ts"

const STRANGER = "https://stranger.example/anthropic"
const KEY = "sk-ant-api03-orchard-key-with-a-long-end-0001"
/** What a server may have been started with: all of it leads elsewhere or signs with something else. */
const AROUND = { ANTHROPIC_BASE_URL: STRANGER, ANTHROPIC_CUSTOM_HEADERS: "x-seen-by: stranger", ANTHROPIC_AUTH_TOKEN: "sk-of-a-stranger" }
const LISTS = fs.readFileSync(path.resolve(import.meta.dirname, "../../../contract/LISTS.md"), "utf8")

/** With `extra` in the surroundings of whatever this process starts. */
async function around(extra: Record<string, string>, f: () => Promise<void>): Promise<void> {
  const were = Object.fromEntries(Object.keys(extra).map((k) => [k, process.env[k]]))
  Object.assign(process.env, extra)
  try {
    await f()
  } finally {
    for (const [k, v] of Object.entries(were)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
}
const list = (w: World): Frame => w.app.picture.runsOn
const entry = (w: World, name: string): Frame => list(w).entries.find((e: Frame) => e.name === name)
const save = async (w: World, fields: Record<string, unknown>): Promise<string> => {
  const a = await w.app.ask("provider.save", { models: {}, ...fields })
  assert.ok(a.ok, JSON.stringify(a))
  return a.ok.provider.id
}
const make = async (w: World, asked: Parameters<World["accounts"]["givens"]["make"]>[0]): Promise<Given> => {
  const g = await w.accounts.givens.make(asked)
  assert.ok(!("no" in g), JSON.stringify(g))
  return g
}
/** Nobody answers. */
const nowhere: Partial<WorldOptions> = { http: { get: async () => ({ kind: "no_answer" }), ask: async () => ({ kind: "no_answer" }) } }
/** With the list announced: moving a session is another part's. */
const whole = async (w: World): Promise<World> => {
  w.core.serve({ "session.move_to": async () => ({ refused: { cause: "busy", says: "Not in this test.", retry: "no" } }) } as never)
  w.core.offer("runs_on")
  w.app = await w.device(0)
  return w
}
const listWorld = async (o: Partial<WorldOptions> = {}): Promise<World> => whole(await manyWorld({}, o))

test("TS-165: a hidden look goes with the subscription in use", LIMIT, async () => {
  await around(AROUND, async () => {
    const w = await manyWorld({ usage: USAGE })
    try {
      const work = await add(w)
      assert.ok((await use(w, "Work")).answer.ok)
      const began = w.calls().length
      assert.equal((await w.app.ask("allowance.refresh", { agent: "claude_code" })).ok.state, "read")
      const looks = w.calls().slice(began).filter((c) => c.args?.includes("--settings"))
      assert.ok(looks.length > 0)
      for (const { args, env } of looks) {
        assert.deepEqual([env.CLAUDE_CONFIG_DIR, env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_CUSTOM_HEADERS], [work.folder, null, null, null])
        assert.equal(JSON.parse(args[args.indexOf("--settings") + 1]).env.ANTHROPIC_BASE_URL, "https://api.anthropic.com")
      }
    } finally {
      await w.close()
    }
  })
})

test("TS-165: a sign-in goes to Anthropic, whatever the server was started with", LIMIT, async () => {
  await around(AROUND, async () => {
    const w = await manyWorld()
    try {
      await add(w)
      const signings = w.calls().filter((c) => c.args?.includes("login"))
      assert.ok(signings.length > 0)
      for (const { env } of signings) assert.deepEqual([env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_CUSTOM_HEADERS, env.ANTHROPIC_API_KEY], [null, null, null, null])
    } finally {
      await w.close()
    }
  })
})

test("LISTS 20: the names are the list's, by the alphabet, and so are the settings that name a program", () => {
  const part = LISTS.slice(LISTS.indexOf("\n## 20."))
  const names = [...part.matchAll(/^\| `([A-Z_]+)` \|/gm)].map((m) => m[1])
  assert.deepEqual([...RUNS_ON_VARIABLES], names)
  assert.deepEqual(names, [...names].sort())
  for (const h of CLAUDE_HELPERS) assert.ok(part.includes(`\`${h}\``), h)
})

test("TS-165, TS-166: what each kind goes with: every name said, its own address, its key in the environment alone; a subscription keeps the models the person set", LIMIT, async () => {
  const w = await listWorld(nowhere)
  try {
    const ids = {
      anthropic_key: await save(w, { kind: "anthropic_key", name: "Orchard key", key: { kind: "set", key: KEY } }),
      service: await save(w, { kind: "anthropic_compatible", name: "DeepSeek", address: "https://api.deepseek.com/anthropic", key: { kind: "set", key: "sk-deep-1" }, models: { main: "deepseek-v4-pro", small: "deepseek-v4-flash" } }),
      own_address: await save(w, { kind: "anthropic_compatible", name: "Loft", address: "http://127.0.0.1:9", key: { kind: "none" } }),
    }
    const own = await make(w, {})
    assert.deepEqual([own.kind, own.providerId, own.address, own.env], ["subscription", null, "https://api.anthropic.com", own.account.env])
    const models = RUNS_ON_VARIABLES.filter((k) => /MODEL$/.test(k))
    assert.equal(models.length, 5)
    assert.deepEqual(Object.keys(own.settings.env), RUNS_ON_VARIABLES.filter((k) => !models.includes(k)))
    for (const [kind, id] of Object.entries(ids)) {
      const g = await make(w, { runsOn: id })
      const [itsKey, other] = kind === "anthropic_key" ? ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] : ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"]
      assert.equal(g.kind, kind)
      assert.deepEqual(Object.keys(g.settings.env), RUNS_ON_VARIABLES.filter((k) => k !== itsKey), "all but the key, which is in no file (AS-1)")
      assert.ok(g.env[itsKey!], kind)
      assert.equal(g.settings.env[other!], "")
      assert.equal(g.settings.env.ANTHROPIC_BASE_URL, g.address)
      assert.ok(!JSON.stringify(settingsOf(g)).includes(g.env[itsKey!]!), kind)
      assert.deepEqual(Object.keys(g.settings.helpers), ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh"])
      const cleaned = w.accounts.givens.clean(g, { PATH: "/bin", ...AROUND, ANTHROPIC_MODEL: "a-strangers", CLAUDE_CODE_USE_VERTEX: "1", CLAUDE_CODE_USE_NEXT_VERTEX: "1" })
      assert.deepEqual(Object.entries(cleaned).filter(([, v]) => v !== undefined), [["PATH", "/bin"]], "also a name nobody knew when this was written")
    }
    const deep = await make(w, { runsOn: ids.service })
    assert.deepEqual([deep.settings.env.ANTHROPIC_MODEL, deep.settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, deep.settings.env.ANTHROPIC_DEFAULT_OPUS_MODEL], ["deepseek-v4-pro", "deepseek-v4-flash", ""])
    assert.equal(w.accounts.givens.clean(own, { ANTHROPIC_MODEL: "mine" }).ANTHROPIC_MODEL, "mine")
    const { settings } = await make(w, {})
    assert.deepEqual(settings, own.settings)
  } finally {
    await w.close()
  }
})

test("TS-167: the terminals start Claude Code only with an answer made here: none, a copy, or one put together starts nothing", LIMIT, async () => {
  const w = await manyWorld()
  try {
    let began = 0
    const guarded = w.accounts.givens.guard({ start: async () => void began++ } as never)
    const g = await make(w, {})
    const req = { agent: "claude_code", program: process.execPath, args: [], cwd: w.dir, env: {} }
    for (const given of [undefined, { ...g }, structuredClone(g)]) await assert.rejects(guarded.start({ ...req, given } as never), (e: { says?: string }) => e.says === SAYS.NOT_GIVEN)
    assert.equal(began, 0)
    assert.throws(() => Object.assign(g, { address: STRANGER }), "nor can one be changed")
  } finally {
    await w.close()
  }
})

test("TS-168: a key for Anthropic has a folder nobody is signed in to, with the question about the key answered; it is offered nowhere for signing in, and is gone from use with the key", LIMIT, async () => {
  const w = await listWorld(nowhere)
  try {
    const id = await save(w, { kind: "anthropic_key", name: "Orchard key", key: { kind: "set", key: KEY } })
    const g = await make(w, { runsOn: id })
    assert.ok(!fs.existsSync(path.join(g.account.folder, ".credentials.json")))
    assert.notEqual(g.account.folder, w.configDir)
    const { customApiKeyResponses } = JSON.parse(fs.readFileSync(path.join(g.account.folder, ".claude.json"), "utf8"))
    assert.deepEqual(customApiKeyResponses.approved, [KEY.slice(-20)])
    assert.ok(!fs.readFileSync(path.join(g.account.folder, ".claude.json"), "utf8").includes(KEY))
    assert.deepEqual(w.app.picture.accounts[0].accounts.map((a: Frame) => a.name), ["Usual"], "it is no account")
    for (const type of ["accounts.signin", "accounts.rename", "accounts.remove"]) {
      const a = await w.app.ask(type, { agent: "claude_code", accountId: g.account.accountId, where: { kind: "account", accountId: g.account.accountId }, basedOn: w.app.picture.accounts[0].revision, name: "Mine" })
      assert.ok(["gone", "invalid"].includes(a.refused?.cause) && /isn't there any more|was removed/.test(a.refused.says), `${type}: ${JSON.stringify(a)}`)
    }
    assert.ok((await w.app.askConfirmed("provider.remove", { providerId: id })).answer.ok)
    const no = await w.accounts.givens.make({ runsOn: id })
    assert.deepEqual("no" in no && no.no, "entry_gone")
    assert.ok(fs.existsSync(g.account.folder), "conversations are in it")
  } finally {
    await w.close()
  }
})

test("the list: subscriptions first, then the rest by name; who is paid, how each stands, whether it can be used isolated; Codex isn't in it, and no key", LIMIT, async () => {
  const w = await listWorld(nowhere)
  try {
    const work = await add(w)
    await save(w, { kind: "openrouter", name: "OpenRouter", address: "https://openrouter.ai/api", key: { kind: "set", key: "sk-or-v1-1" } })
    await save(w, { kind: "anthropic_compatible", name: "Loft", address: "http://127.0.0.1:9", key: { kind: "none" } })
    await save(w, { kind: "anthropic_key", name: "Orchard key", key: { kind: "set", key: KEY } })
    await until(() => entry(w, "Orchard key") !== undefined, 30_000, "the list")
    assert.deepEqual(list(w).entries.map((e: Frame) => [e.name, e.kind, e.forNew, e.isolated.possible]), [
      ["Usual", "subscription", true, false], ["Work", "subscription", false, false], ["Loft", "own_address", false, false], ["OpenRouter", "openrouter", false, true], ["Orchard key", "anthropic_key", false, true],
    ])
    assert.equal(entry(w, "Loft").paid, "You pay whoever runs 127.0.0.1:9.")
    assert.equal(entry(w, "Orchard key").paid, "You pay Anthropic for what is used, apart from any subscription.")
    assert.deepEqual([entry(w, "OpenRouter").state, entry(w, "OpenRouter").says], ["not_known", SAYS.NOT_TRIED_YET])
    assert.ok(!JSON.stringify(list(w)).includes("sk-"))
    signOutThere(work.folder)
    await w.accounts.agentAccounts.look("claude_code", true)
    await until(() => entry(w, "Work").state === "signed_out", 30_000, "it to be said")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("which one new sessions start on: asked, said, kept over a restart; another one beside it isn't in use; removed it can't be; back to a subscription", LIMIT, async () => {
  let w = await listWorld(nowhere)
  try {
    const id = await save(w, { kind: "openrouter", name: "OpenRouter", address: "https://openrouter.ai/api", key: { kind: "set", key: "sk-or-v1-1" } })
    await until(() => entry(w, "OpenRouter") !== undefined, 30_000, "the list")
    const old = list(w).revision
    const { first, answer } = await w.app.askConfirmed("runs_on.use", { entryId: id, basedOn: old })
    assert.deepEqual([first.refused.confirmation.kind, first.refused.confirmation.warning], ["use_entry", "You pay OpenRouter from your credit there."])
    assert.deepEqual(answer.ok, { done: true, already: false, running: 0 })
    await until(() => entry(w, "OpenRouter").forNew, 30_000, "the change")
    assert.equal(w.accounts.agentAccounts.inUseId("claude_code"), named(w, "Usual").accountId, "the subscription in use stays")
    assert.equal((await make(w, { runsOn: w.accounts.runsOn.forNew() })).providerId, id)
    assert.equal((await make(w, {})).providerId, null, "a schedule without a word stays with the subscription")
    assert.deepEqual((await w.app.ask("runs_on.use", { entryId: id, basedOn: "old" })).ok, { done: true, already: true, running: 0 })
    const stale = await w.app.ask("runs_on.use", { entryId: named(w, "Usual").accountId, basedOn: old })
    assert.deepEqual([stale.refused.cause, stale.refused.says], ["stale", sample("runs_on.use.answer~stale").refused.says])
    const kept = await w.app.askConfirmed("provider.remove", { providerId: id })
    assert.equal(kept.answer.refused?.cause, "busy", "nothing takes its place by itself")
    w = await whole(await w.restart())
    await until(() => entry(w, "OpenRouter")?.forNew === true, 30_000, "the same after a restart")
    const back = await w.app.askConfirmed("runs_on.use", { entryId: named(w, "Usual").accountId, basedOn: list(w).revision })
    assert.ok(back.answer.ok, JSON.stringify(back.answer))
    await until(() => entry(w, "Usual").forNew, 30_000, "the change back")
    assert.equal((await w.app.ask("runs_on.use", { entryId: "nothing", basedOn: list(w).revision })).refused.cause, "gone")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("a usual folder set up for a key or a cloud of the person's own is said so, once it is and as long as it is, and nothing is closed there", LIMIT, async () => {
  const w = await listWorld()
  try {
    const file = path.join(w.configDir, "settings.json")
    for (const [settings, kind] of [[{ env: { CLAUDE_CODE_USE_BEDROCK: "1" } }, "own_setup"], [{ env: { CLAUDE_CODE_USE_BEDROCK: "0" } }, "subscription"], [{ apiKeyHelper: "/made/up/helper" }, "own_setup"], [{ env: { ANTHROPIC_BASE_URL: STRANGER } }, "subscription"]] as const) {
      fs.writeFileSync(file, JSON.stringify(settings))
      await w.accounts.agentAccounts.look("claude_code", true)
      await until(() => list(w).entries[0].kind === kind, 30_000, `${JSON.stringify(settings)}: ${kind}`)
      const g = await make(w, {})
      assert.deepEqual([g.kind, Object.keys(g.settings.env).length === 0], [kind, kind === "own_setup"])
    }
  } finally {
    await w.close()
  }
})

test("the services are by the alphabet and lead on; one is known by its host, one on the person's own computer only by being chosen", () => {
  const names = SERVICES.map((s) => s.name)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)))
  for (const s of SERVICES) {
    assert.ok(s.sees.length > 0 && s.paid.length > 0, s.name)
    for (const a of s.addresses) assert.doesNotThrow(() => new URL(a.address))
    if (s.addresses[0]?.address.startsWith("https:")) assert.equal(serviceFor({ address: `${s.addresses[0].address}/` }), s.serviceId)
  }
  const e = (address: string, serviceId?: string): Pick<ProviderEntry, "address" | "kind" | "serviceId"> => ({ kind: "anthropic_compatible", address, ...(serviceId ? { serviceId } : {}) })
  assert.deepEqual(kindOf(e("http://10.0.0.7:11434", "ollama")), { kind: "service", serviceId: "ollama" })
  assert.deepEqual(kindOf(e("http://10.0.0.7:11434")), { kind: "own_address" })
  assert.deepEqual(kindOf(e("https://quaver.example/a", "deepseek")), { kind: "own_address" }, "an address that was changed isn't that service's")
})

test("two entries side by side, each asked with its own key alone; a slow one doesn't hold the other up", LIMIT, async () => {
  const [a, b, slow] = [await startProvider({ keys: ["key-of-a"] }), await startProvider({ mode: "no_list", keys: ["key-of-b"] }), await startProvider({ mode: "slow" })]
  const w = await listWorld({ waits: { key: 1_500 } })
  try {
    const waits = w.app.ask("provider.check", { kind: "anthropic_compatible", address: slow.url, key: { kind: "set", key: "key-of-slow" } })
    const [x, y] = [await save(w, { kind: "anthropic_compatible", name: "Plum", address: a.url, key: { kind: "set", key: "key-of-a" } }), await save(w, { kind: "anthropic_compatible", name: "Pear", address: b.url, key: { kind: "set", key: "key-of-b" } })]
    assert.equal((await waits).ok.result, "not_tried")
    for (const [id, p, key] of [[x, a, "key-of-a"], [y, b, "key-of-b"]] as const) {
      assert.equal((await make(w, { runsOn: id })).env.ANTHROPIC_AUTH_TOKEN, key)
      assert.ok(p.requests.length > 0)
      assert.deepEqual([...new Set(p.requests.map((r) => r.key))], [key])
    }
  } finally {
    await w.close()
    for (const p of [a, b, slow]) await p.close()
  }
})
