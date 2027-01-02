/** What a session can begin with: Claude Code's own picker, Codex's own list, a provider's catalogue (T-4.2, SAFETY AS-20 and AS-26). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { LIMIT, makeWorld, sample, sleep, startProvider, tempDir, until, type Frame, type World } from "./kit/world.ts"
import { standinCodex } from "./kit/codex.ts"
import { FileAgent } from "./kit/many.ts"
import { LOOKUP_MARK } from "../src/claude/lookup.ts"
import { MODELS_AS_SHIPPED, Models, refOf } from "../src/models.ts"
import { MODELS_GAP } from "../src/says.ts"
import { catalogue } from "../src/providers/check.ts"

const KEY = "sk-or-good-key-0001"
const looks = (w: World): Frame[] => w.calls().filter((c) => c.args?.includes("--strict-mcp-config"))
const pickers = (w: World): number => w.calls().filter((c) => c.command === "/model").length
const ids = (a: Frame): string[] => a.ok.models.map((m: Frame) => m.model.id)

test("AS-20 / AS-26: Claude Code's own picker is read in a hidden look-up that starts nothing unapproved and spends nothing, once in ten minutes", LIMIT, async () => {
  const w = await makeWorld({ waits: { lookUpRead: 1_500 } })
  try {
    const a = await w.app.ask("models.list", { agent: "claude_code" })
    assert.equal(a.ok?.gap, undefined, JSON.stringify(a))
    assert.equal(looks(w).length, 1)
    const { args } = looks(w)[0]!
    assert.match(args[args.indexOf("--settings") + 1], /disableAllHooks/)
    const others = w.calls().filter((c) => Array.isArray(c.args) && !c.args.includes("--strict-mcp-config") && c.args[0] !== "--version" && c.args[0] !== "auth")
    assert.deepEqual(others, [], "nothing else was started")
    assert.equal(w.calls().some((c) => c.prompt !== undefined), false, "nothing was said to a model")
    await until(() => !w.terminals.list().some((h) => h.startedFor === LOOKUP_MARK && !h.ended), 30_000, "the look-up ended")
    const b = await w.app.ask("models.list", { agent: "claude_code", query: "son" })
    assert.ok(b.ok.models.length > 0)
    assert.ok(b.ok.models.every((m: Frame) => /son/i.test(m.model.label)))
    assert.equal(pickers(w), 1, "read once")
    await w.time.advance(10 * 60_000)
    await w.app.ask("models.list", { agent: "claude_code" })
    assert.equal(pickers(w), 2, "and anew after ten minutes")
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("a model newer than this server is listed with what its family is known for and without a price, as the sample has it", LIMIT, async () => {
  const { models } = sample("models.list.answer~newest").ok
  const w = await makeWorld({
    standin: {
      auth: { loggedIn: true, subscriptionType: "max" },
      picker: [
        "❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.6) · $4/$20 per Mtok",
        "  2. Opus                     Opus 5.6 · Best for everyday, complex tasks · $4/$20 per Mtok",
        "  3. Haiku                    Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok",
        "  4. Opus next                Opus 6.0 · Early",
      ],
    },
  })
  try {
    const a = await w.app.ask("models.list", { agent: "claude_code" })
    for (const m of models) {
      const { purpose: _said, ...got } = a.ok.models.find((x: Frame) => x.model.id === m.model.id) ?? {}
      assert.deepEqual(got, m, m.model.label)
    }
    assert.deepEqual(a.ok.efforts, sample("models.list.answer~newest").ok.efforts)
  } finally {
    await w.close()
  }
})

test("T-4.2: what a session begins with is named, model and effort: the person's own settings as they are now, else Claude Code's own", LIMIT, async () => {
  const wanted = sample("models.list.answer~newest").ok
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, firstRun: true }, waits: { lookUpStart: 1_000 } })
  try {
    const a = await w.app.ask("models.list", { agent: "claude_code" })
    assert.deepEqual([a.ok.usual, a.ok.usualEffort], [wanted.usual, wanted.usualEffort])
  } finally {
    await w.close()
  }
  const own = await makeWorld({ claudeSettings: { model: "sonnet", effortLevel: "high" } })
  try {
    const a = await own.app.ask("models.list", { agent: "claude_code" })
    assert.match(a.ok.usual.label, /^Sonnet/)
    assert.equal(a.ok.usualEffort, "high")
    assert.deepEqual(await own.accounts.forStarts.models.standard("claude_code"), a.ok.usual, "the start of a session names the same one")
  } finally {
    await own.close()
  }
})

test("when the picker can't be read, the models this server knows are given, and it is said so", LIMIT, async () => {
  const w = await makeWorld({ standin: { auth: { loggedIn: true, subscriptionType: "max" }, firstRun: true }, waits: { lookUpStart: 1_000 } })
  try {
    const a = await w.app.ask("models.list", { agent: "claude_code" })
    assert.equal(a.ok.gap, MODELS_GAP.known)
    assert.ok(a.ok.models.every((m: Frame) => m.purpose), "each says what it is good for")
    assert.deepEqual(ids(a), MODELS_AS_SHIPPED.map((k) => k.id))
    assert.ok(w.problems.some((p) => (p as Frame).kind === "lookup_failed" && (p as Frame).what === "models"))
  } finally {
    await w.close()
  }
})

test("a week of the plan is laid beside the model of the same label, whatever its id says", LIMIT, async () => {
  const weeks = [{ model: { id: "claude-sonnet-5-6", label: "Opus" }, usedPercent: 40, atLimit: false }]
  const models = new Models({
    clock: { now: () => 0 }, report: () => {}, lookups: { look: async () => ({ kind: "not_read", why: "failed" }) }, claudeFolder: () => tempDir("model"), codexServesInUse: () => true,
    standing: { installed: () => true, allowance: () => ({ state: "read", perModel: { models: weeks } }) as never }, providers: {} as never,
  })
  const a = (await models.list("claude_code", undefined, undefined)) as Frame
  assert.deepEqual(a.models.filter((m: Frame) => m.week).map((m: Frame) => m.model.label), ["Opus 5.6"])
})

test("the picker read before stands in for one that can't be read now, and is said to; the usual model is first, those with a newer version last", LIMIT, async () => {
  let now = 0
  const rows = [{ name: "Default (recommended)", label: "Sonnet 5.6" }, { name: "Opus", label: "Opus 5.6" }, { name: "Sonnet", label: "Sonnet 5.6" }]
  let reads = true
  const folder = tempDir("models-before")
  const models = new Models({
    clock: { now: () => now }, report: () => {}, claudeFolder: () => folder, codexServesInUse: () => true, providers: {} as never,
    lookups: { look: (async () => (reads ? { kind: "read", value: rows } : { kind: "not_read", why: "failed" })) as never },
    standing: { installed: () => true, allowance: () => ({ state: "not_read" }) as never },
  })
  const labels = async (): Promise<[string | undefined, string[]]> => {
    const a = (await models.list("claude_code", undefined, undefined)) as Frame
    return [a.gap, a.models.map((m: Frame) => m.model.label)]
  }
  const wanted = ["Sonnet 5.6", "Opus 5.6", "Opus 5.5", "Sonnet 5.5"]
  assert.deepEqual(await labels(), [undefined, wanted])
  reads = false
  now = 60 * 60_000
  assert.deepEqual(await labels(), [MODELS_GAP.before, wanted])
})

test("a family's word alone means its newest; an id, a label and a longer window mean one model", LIMIT, () => {
  for (const [word, id] of [["opus", "claude-opus-5-6"], ["opus[1m]", "claude-opus-5-6"], ["Sonnet 5.5", "claude-sonnet-5-5"], ["claude-haiku-5-5-20261001", "claude-haiku-5-5"], ["Opus 7", "claude-opus-7"]] as const) {
    assert.equal(refOf(word).id, id, word)
  }
  assert.equal(refOf("something else").label, "something else")
})

test("Codex: its own server's list, without what it hides; not there while Codex isn't in use or isn't installed", LIMIT, async () => {
  const codex = standinCodex()
  const w = await makeWorld({ codex })
  try {
    const a = await w.app.ask("models.list", { agent: "codex" })
    assert.deepEqual(ids(a), ["gpt-quince-codex"])
    assert.equal(a.ok.usual.id, "gpt-quince-codex")
    assert.ok(codex.state.requests.includes("model/list"))
    codex.link.request = () => Promise.reject(new Error("gone"))
    await w.time.advance(10 * 60_000)
    const none = await w.app.ask("models.list", { agent: "codex" })
    assert.deepEqual([ids(none), none.ok.gap], [[], MODELS_GAP.codex], "a list that couldn't be read is said to be missing")
  } finally {
    await w.close()
  }
  const off = await makeWorld({ codex: standinCodex(), settings: { withCodex: false } })
  try {
    assert.equal((await off.app.ask("models.list", { agent: "codex" })).refused.cause, "feature_off")
  } finally {
    await off.close()
  }
})

test("a provider's models: its catalogue with prices, the free ones marked; gone once it is removed", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const saved = await w.app.ask("provider.save", { kind: "openrouter", name: "Quincegate", address: `${p.url}/api`, key: { kind: "set", key: KEY }, models: { main: "quince/large" } })
    const { id } = saved.ok.provider
    const a = await w.app.ask("models.list", { agent: "claude_code", providerId: id })
    assert.equal(a.ok.usual.id, "quince/large")
    assert.equal(a.ok.models.find((m: Frame) => m.model.id === "quince/small:free").free, true)
    const large = a.ok.models.find((m: Frame) => m.model.id === "quince/large")
    assert.equal(large.free, false)
    assert.ok(large.price)
    await w.app.askConfirmed("provider.remove", { providerId: id })
    assert.equal((await w.app.ask("models.list", { agent: "claude_code", providerId: id })).refused.cause, "gone")
    w.app.assertValid()
  } finally {
    await w.close()
    await p.close()
  }
})

const model = (id: string, more: Record<string, unknown> = {}) => ({ id, model: id, displayName: id.toUpperCase(), hidden: false, ...more })
const NOT_NAMED = { id: "default", label: "Codex's default" }

test("T-4.2: Codex's standard model is the one it names, also where its list hides it or a search doesn't hold it; never the first one for want of another", LIMIT, async () => {
  const codex = standinCodex({ models: { data: [model("gpt-a"), model("gpt-b", { isDefault: true })] } })
  const w = await makeWorld({ codex })
  const ask = async (query?: string) => (await w.app.ask("models.list", { agent: "codex", ...(query ? { query } : {}) })).ok
  const standard = () => w.accounts.forStarts.models.standard("codex")
  try {
    assert.deepEqual([(await ask()).usual.id, (await ask("gpt-a")).usual.id, (await ask("gpt-a")).models.length], ["gpt-b", "gpt-b", 1])
    assert.deepEqual(await standard(), { id: "gpt-b", label: "GPT-B" })
    assert.equal(codex.state.requests.filter((r) => r === "model/list").length, 1)
    codex.state.models = { data: [model("gpt-a"), model("gpt-c", { hidden: true, isDefault: true })] }
    await w.time.advance(10 * 60_000)
    const hidden = await ask()
    assert.deepEqual([hidden.usual.id, hidden.models.map((m: Frame) => m.model.id)], ["gpt-c", ["gpt-a"]])
    codex.state.models = { data: [model("gpt-a"), model("gpt-b")] }
    await w.time.advance(10 * 60_000)
    assert.deepEqual([(await ask()).usual, await standard()], [NOT_NAMED, null])
    w.app.assertValid()
  } finally {
    await w.close()
  }
})

test("another account's standard model is never given for this one's, also when a read begun before the change ends after it", LIMIT, async () => {
  const usual = tempDir("codex")
  let serves = usual
  const codex = standinCodex({ models: { data: [model("gpt-a", { isDefault: true })] } })
  codex.servesFolder = () => serves
  const w = await makeWorld({ codex, joined: { codexAccounts: new FileAgent("codex", usual) } })
  const standard = () => w.accounts.forStarts.models.standard("codex")
  const list = async () => (await w.app.ask("models.list", { agent: "codex" })).ok
  try {
    assert.equal((await standard())?.id, "gpt-a")
    await w.time.advance(10 * 60_000)
    serves = "/elsewhere"
    assert.equal(await standard(), null, "its server runs with another account")
    const { request } = codex.link
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    codex.link.request = (async (m: string) => {
      const r = await request(m)
      if (m === "model/list") await held
      return r
    }) as typeof request
    const early = list()
    await sleep(50)
    serves = usual
    codex.link.request = request
    codex.state.models = { data: [model("gpt-z", { isDefault: true })] }
    release()
    assert.deepEqual((await early).usual, NOT_NAMED)
    assert.equal((await standard())?.id, "gpt-z")
  } finally {
    await w.close()
  }
})

test("a model is listed by its whole name or not at all: one cut short would be another one's", LIMIT, async () => {
  const [longest, over] = [`quince/${"x".repeat(193)}`, `quince/${"y".repeat(194)}`]
  const http = { get: async () => ({ kind: "answer", status: 200, body: JSON.stringify({ data: [{ id: longest }, { id: over }] }) }) }
  const list = await catalogue(http as never, "anthropic_compatible", "https://quincegate.example", undefined)
  assert.deepEqual(list?.map((m) => m.model.id), [longest])
})
