/** What whoever starts a session asks of this part (the start piece's `Accounts`, `Providers` and `Models`; SAFETY AS-25, TS-20, TS-87, TS-94). */
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LIMIT, makeWorld, startProvider, until, type World } from "./kit/world.ts"
import { add, manyWorld, named, signOutThere, use } from "./kit/many.ts"
import { standinCodex } from "./kit/codex.ts"

const KEY = "sk-or-good-key-0001"
const looked = (w: World) => until(() => w.accounts.standing.auth() !== undefined && named(w, "Usual")?.askedAt !== undefined, 30_000, "Claude Code looked at")

test("an account is ready when its agent is signed in there; else the words say to which one; what isn't known is no no", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await looked(w)
    const { accounts } = w.accounts.forStarts
    const usual = accounts.inUseId("claude_code")
    assert.deepEqual(await accounts.ready("claude_code", usual), { ready: true })
    const work = await add(w)
    assert.deepEqual(await accounts.ready("claude_code", work.accountId), { ready: true })
    signOutThere(work.folder)
    await w.accounts.agentAccounts.look("claude_code", true)
    assert.deepEqual(await accounts.ready("claude_code", work.accountId), { ready: false, says: 'Claude Code isn\'t signed in to "Work". Sign in first.' })
    assert.deepEqual(await accounts.ready("claude_code", usual), { ready: true }, "each by its own")
    fs.rmSync(work.folder, { recursive: true })
    await w.accounts.agentAccounts.look("claude_code", true)
    assert.equal(named(w, "Work").state, "not_known")
    assert.deepEqual(await accounts.ready("claude_code", work.accountId), { ready: true }, "the agent says itself what it lacks")
    await w.accounts.standing.heard("claude_code", { kind: "sign_in", why: "ended" }, { at: w.time.now(), from: "sign_out" })
    assert.deepEqual(await accounts.ready("claude_code", usual), { ready: false, says: "Nobody is signed in to Claude Code." })
  } finally {
    await w.close()
  }
})

test("TS-94 / TS-20: whether it stands at a limit is known of the one in use only; a limit changes nothing of which is in use", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await looked(w)
    const { accounts } = w.accounts.forStarts
    const usual = accounts.inUseId("claude_code")
    const work = await add(w)
    const at = (): unknown[] => [accounts.atLimit("claude_code", usual), accounts.atLimit("claude_code", work.accountId)]
    assert.deepEqual(at(), [false, undefined])
    const now = w.time.now()
    for (const [t, limit] of [
      [{ kind: "wait", window: "service", endsAt: now + 60_000 }, false],
      [{ kind: "wait", window: "week", endsAt: now + 3_600_000 }, true],
      [{ kind: "pay", errand: "prepaid" }, true],
      [{ kind: "sign_in", why: "ended" }, false],
    ] as const) {
      await w.accounts.standing.heard("claude_code", t, { at: now })
      assert.deepEqual(at(), [limit, undefined], t.kind)
      assert.equal(accounts.inUseId("claude_code"), usual)
      await w.accounts.standing.ended("claude_code")
    }
  } finally {
    await w.close()
  }
})

test("whether Claude Code would ask to trust a folder is read from its own record beside the usual folder, or in the added one", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await looked(w)
    const { accounts } = w.accounts.forStarts
    const usual = accounts.inUseId("claude_code")
    const record = path.join(path.dirname(w.configDir), ".claude.json")
    assert.equal(await accounts.wouldAskTrust(usual, "/p/a"), true, "no record: it asks everywhere")
    fs.writeFileSync(record, JSON.stringify({ projects: { "/p/a": { hasTrustDialogAccepted: true }, "/p/b": { hasTrustDialogAccepted: false } } }))
    assert.equal(await accounts.wouldAskTrust(usual, "/p/a"), false)
    assert.equal(await accounts.wouldAskTrust(usual, "/p/a/inside"), false, "a yes counts for what lies in it")
    assert.equal(await accounts.wouldAskTrust(usual, "/p/b"), true)
    assert.equal(await accounts.wouldAskTrust(usual, "/p/ab"), true)
    const work = await add(w)
    assert.equal(await accounts.wouldAskTrust(work.accountId, "/p/a"), true, "another folder, another record")
    fs.writeFileSync(path.join(work.folder, ".claude.json"), JSON.stringify({ projects: { "/p/a": { hasTrustDialogAccepted: true } } }))
    assert.equal(await accounts.wouldAskTrust(work.accountId, "/p/a"), false)
    fs.writeFileSync(record, "{")
    assert.equal(await accounts.wouldAskTrust(usual, "/p/a"), undefined, "unread is not known")
    assert.equal(await accounts.wouldAskTrust("ac-nobody", "/p/a"), undefined)
  } finally {
    await w.close()
  }
})

test("TS-87: the \"never\" rules of the usual folder and of the one in use, nothing that allows; unread is told apart from none", LIMIT, async () => {
  const w = await manyWorld()
  try {
    await looked(w)
    const { accounts } = w.accounts.forStarts
    const settings = (dir: string, v: unknown): void => fs.writeFileSync(path.join(dir, "settings.json"), typeof v === "string" ? v : JSON.stringify(v))
    assert.deepEqual(await accounts.neverRules(), [])
    settings(w.configDir, { permissions: { deny: ["Read(./secrets/**)", "Bash(rm:*)"], allow: ["Bash(ls:*)"] } })
    const work = await add(w)
    settings(work.folder, { permissions: { deny: ["Bash(rm:*)", "WebFetch"], defaultMode: "bypassPermissions" } })
    assert.deepEqual(await accounts.neverRules(), ["Read(./secrets/**)", "Bash(rm:*)"])
    await use(w, "Work")
    assert.deepEqual(await accounts.neverRules(), ["Read(./secrets/**)", "Bash(rm:*)", "WebFetch"])
    for (const bad of ["{", { permissions: { deny: "Bash" } }, { permissions: { deny: [7] } }]) {
      settings(w.configDir, bad)
      assert.equal(await accounts.neverRules(), null, JSON.stringify(bad))
    }
  } finally {
    await w.close()
  }
})

test("AS-25: a provider is given as it is set up, with what the session gets and whether it charges; a removed one, or one that was never there, isn't replaced by anything", LIMIT, async () => {
  const p = await startProvider()
  const w = await makeWorld()
  try {
    const { providers } = w.accounts.forStarts
    const save = async (name: string, key: object) => (await w.app.ask("provider.save", { kind: "anthropic_compatible", name, address: p.url, key, models: { main: "medlar-large" } })).ok.provider.id as string
    const id = await save("Medlarhub", { kind: "set", key: KEY })
    const got = providers.get(id)!
    assert.deepEqual([got.id, got.name, got.charges], [id, "Medlarhub", true])
    assert.deepEqual(w.accounts.forStarts.accounts.inside(id), { ANTHROPIC_BASE_URL: p.url, ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_API_KEY: "", ANTHROPIC_MODEL: "medlar-large" })
    assert.equal(got.isFree(undefined), false)
    assert.equal(got.isFree("maker/model:free"), true)
    assert.equal(got.price("nobody-knows-it"), null)
    await providers.uses("s-1", id)
    assert.equal(w.accounts.providers.paidThrough("s-1"), id)
    await providers.uses("s-1", null)
    assert.equal(w.accounts.providers.paidThrough("s-1"), "subscription")
    await w.app.askConfirmed("provider.remove", { providerId: id })
    assert.equal(providers.get(id), null)
    assert.deepEqual(w.accounts.forStarts.accounts.inside(id), null)
    assert.equal(providers.get("pv-nobody"), null)
    assert.deepEqual([id, "subscription", "pv-nobody"].map((x) => providers.nameOf(x)), ["Medlarhub", "Claude subscription", undefined], "a removed one is still called what it was")
  } finally {
    await w.close()
    await p.close()
  }
})

test("the models an agent can begin with, its standard one, and the choice to go to the newest", LIMIT, async () => {
  const w = await makeWorld({ codex: standinCodex(), settings: { withCodex: true, newestModel: true } })
  try {
    await until(() => w.accounts.standing.auth() !== undefined, 30_000, "looked at")
    const { models } = w.accounts.forStarts
    assert.equal(models.newestOn(), true)
    assert.ok(models.list("claude_code").length > 0, "there are some before the agent was asked")
    const standard = await models.standard("claude_code")
    const ids = models.list("claude_code").map((m) => m.id)
    assert.ok(standard && ids.includes(standard.id), JSON.stringify([standard, ids]))
    fs.writeFileSync(path.join(w.configDir, "settings.json"), JSON.stringify({ model: ids.at(-1) }))
    assert.equal((await models.standard("claude_code"))?.id, ids.at(-1), "the one its settings name")
    assert.equal((await models.standard("codex"))?.id, "gpt-quince-codex")
    assert.deepEqual(models.list("codex").map((m) => m.id), ["gpt-quince-codex"])
  } finally {
    await w.close()
  }
})
