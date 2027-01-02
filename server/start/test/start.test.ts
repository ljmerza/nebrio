import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { refused, sample } from "./kit/samples.ts"
import { after, begin, card, givenTo, refusal, terminalOf, there, world, type Bench } from "./kit/world.ts"
import { until } from "./kit/helpers.ts"

const LIMIT = { timeout: 60_000 }
const ask = (w: Bench, fields: object = {}) => w.app.ask("session.start", { folder: w.folder, agent: "claude_code", caution: "ask", ...fields })
const kept = (w: Bench, id: string) => w.storage.kept.list(id)

test("session.start: as the sample asks, a held terminal with what was chosen, the first words kept until the agent has them, and who started it (VS-26)", LIMIT, async (t) => {
  const w = await world(t)
  const { type: _t, requestId, folder: _f, ...rest } = sample("session.start.request")
  const a = await w.app.ask("session.start", { ...rest, folder: w.folder }, { requestId })
  assert.deepEqual(Object.keys(a.ok), Object.keys(sample("session.start.answer").ok))
  const s = await there(w, a.ok.sessionId)
  const hello = await w.control.waitFor("hello", (e) => e.pid === s.pid)
  assert.equal(after(hello.argv, "--permission-mode"), "default")
  assert.equal(after(hello.argv, "--model"), "opus")
  assert.equal(after(hello.argv, "--effort"), "high")
  assert.equal(hello.given, null, "the usual folder is meant by not setting its variable")
  const file = after(hello.argv, "--settings")!
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { ...w.desk.settings, permissions: { deny: w.accounts.never } })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const [m] = kept(w, s.id)
  assert.equal(m!.queued.messageId, "msg-100")
  assert.equal(m!.queued.text, "Fix the page breaks")
  assert.equal(m!.deviceId, "d-phone")
  assert.deepEqual(w.desk.flushed, [s.id])
  const card = await w.app.card(s.id, (x) => x.startedBy)
  assert.deepEqual(card.startedBy, { kind: "device", deviceId: "d-phone", deviceName: "Priya's phone" })
  assert.equal(card.caution, "ask")
  assert.equal(card.modelFrom, "by_hand")
  assert.deepEqual(w.piece.addedFolders(s.id), [])
  assert.equal(w.piece.nobodyThere({ sessionId: s.id }), false)
})

test("session.start: each way of working goes to the agent by its own name", LIMIT, async (t) => {
  const w = await world(t)
  for (const [caution, mode] of [["plan_first", "plan"], ["accept_edits", "acceptEdits"], ["own_judgement", "auto"], ["refuse_unasked", "dontAsk"]] as const) {
    const s = await begin(w, { caution })
    assert.equal(after(await givenTo(w, s), "--permission-mode"), mode)
    assert.equal((await w.app.card(s.id, (x) => x.caution === caution)).caution, caution)
  }
})

test("session.start: every refusal before anything is started", LIMIT, async (t) => {
  const w = await world(t)
  const no = async (fields: object, cause: string, says: string, more: object = {}): Promise<void> => {
    const r = refusal(await ask(w, fields))
    assert.deepEqual({ cause: r.cause, says: r.says }, { cause, says })
    for (const [k, v] of Object.entries(more)) assert.deepEqual(r[k], v, k)
  }
  await t.test("a way of working the agent hasn't got", async () => {
    await no({ caution: "read_only" }, "invalid", SAYS.cautionUnknown("claude_code"), { field: "caution" })
    await no({ agent: "codex", caution: "read_only" }, "invalid", SAYS.cautionUnknown("codex"), { field: "caution" })
    await no({ agent: "codex", caution: "own_judgement" }, "invalid", SAYS.cautionUnknown("codex"), { field: "caution" })
  })
  await t.test("a folder that is gone, not named whole, closed, or no folder", async () => {
    await no({ folder: path.join(w.home, "code", "gone") }, "folder_gone", refused("session.start.answer~folder-gone").says.replace("attic-box", "desk-pc"))
    await no({ folder: "code/orchard" }, "invalid", SAYS.folderNotFull, { field: "folder" })
    await no({ folder: w.config }, "file_refused", SAYS.folderClosed, { file: { why: "kept_shut" } })
    fs.writeFileSync(path.join(w.folder, "a.txt"), "")
    assert.equal(refusal(await ask(w, { folder: path.join(w.folder, "a.txt") })).cause, "file_refused")
  })
  await t.test("a provider that isn't set up, or for Codex, which uses its own maker's models only", async () => {
    await no({ providerId: "nobody" }, "machine_cannot", SAYS.noProvider, { field: "providerId" })
    await no({ agent: "codex", providerId: "prov-a" }, "invalid", SAYS.onlyClaudeProviders, { field: "providerId" })
  })
  await t.test("nobody signed in, no account to be read, and \"never\" rules that can't be read: none is passed over", async () => {
    w.accounts.signedOut.add("acc-usual")
    await no({}, "busy", "Nobody is signed in to this account.", { retry: "later" })
    w.accounts.signedOut.clear()
    w.accounts.inUse.claude_code = "acc-nowhere"
    await no({}, "busy", SAYS.accountUnread)
    w.accounts.inUse.claude_code = "acc-usual"
    w.accounts.never = null
    await no({}, "busy", SAYS.neverUnread)
    w.accounts.never = []
  })
  await t.test("Codex not in use, not ready, or refusing in its own words", async () => {
    const codex = w.options.codex
    w.options.codex = () => null
    await no({ agent: "codex" }, "feature_off", SAYS.codexNotUsedHere)
    w.options.codex = codex
    w.codex.readyNow = { ready: false, says: "Nobody is signed in to Codex." }
    await no({ agent: "codex" }, "busy", "Nobody is signed in to Codex.", { retry: "later" })
    w.codex.readyNow = { ready: true, version: "0.130.0" }
    for (const [why, cause] of [["folder_gone", "folder_gone"], ["forbidden", "forbidden"], ["cannot", "machine_cannot"], ["refused", "busy"], ["not_ready", "busy"]] as const) {
      w.codex.fails = { why, says: `Codex says ${why}.` }
      await no({ agent: "codex" }, cause, `Codex says ${why}.`)
    }
    w.codex.fails = { why: undefined as never, says: undefined as never }
    await no({ agent: "codex" }, "busy", SAYS.codexDidnt)
  })
  assert.equal(w.terminals.list().length, 0)
  assert.equal(w.app.sessions.size, 0)
})

test("session.start: a program that isn't there is said, and what to do", LIMIT, async (t) => {
  const w = await world(t, { options: { claude: { program: "/no/such/program" } } })
  assert.equal(refusal(await ask(w)).says, SAYS.notInstalled("claude_code"))
  assert.deepEqual(w.log.filter((p) => p.kind === "start_failed"), [{ kind: "start_failed", agent: "claude_code", why: "program_missing" }])
})

test("VS-8: without asking only after a yes for this one use, in words that say what it means; never with full rights over the computer", LIMIT, async (t) => {
  const { safer: _s, ...stake } = refused("session.start.answer~skip-asking-needs-confirmation").confirmation.atStake
  const looked: string[] = []
  const w = await world(t, { options: { atStake: async (folder) => (looked.push(folder), stake) } })
  const a = refusal(await ask(w, { caution: "skip_asking" }))
  assert.equal(a.cause, "needs_confirmation")
  assert.equal(a.says, refused("session.start.answer~skip-asking-needs-confirmation").says)
  assert.equal(a.confirmation.kind, "skip_asking_mode")
  assert.equal(a.confirmation.says, SAYS.skipAsking(w.folder))
  assert.ok(a.confirmation.warning)
  assert.deepEqual(a.confirmation.atStake, { ...stake, safer: ["copy", "isolated"] })
  assert.deepEqual(looked, [w.folder])
  assert.equal(w.terminals.list().length, 0)
  const s = await begin(w, { caution: "skip_asking" })
  assert.equal(after(await givenTo(w, s), "--permission-mode"), "bypassPermissions")
  w.options.asRoot = () => true
  const r = refusal(await ask(w, { caution: "skip_asking", model: "haiku" }))
  assert.deepEqual([r.cause, r.says, r.field], ["forbidden", SAYS.root, "caution"])
})

test("what is at stake is said as far as it is known: a look that fails is named, and only ways that could be taken now are offered", LIMIT, async (t) => {
  const w = await world(t, { options: { atStake: () => Promise.reject(new Error("no disk")) } })
  const stake = async (): Promise<any> => refusal(await ask(w, { caution: "skip_asking" })).confirmation.atStake
  const nothing = { pushesTo: [], signedIn: [], notKnown: ["pushes", "repository", "sign_ins"] }
  const { runner } = w
  runner.weigh = ((of) => async (o: any) => (o.less?.network !== "maker_only" ? { refused: { cause: "busy", says: "The internet is off for them.", retry: "no" } } : of(o)))(runner.weigh.bind(runner)) as never
  assert.deepEqual(await stake(), { ...nothing, safer: ["copy", "isolated"] }, "also as long as no isolated session may have the internet")
  runner.weigh = ((of) => async (o: any) => (o.onCopy ? { refused: { cause: "busy", says: "No room.", retry: "no" } } : of(o)))(runner.weigh.bind(runner)) as never
  assert.deepEqual(await stake(), { ...nothing, safer: ["isolated"] })
  runner.weigh = (() => new Promise(() => {})) as never
  assert.deepEqual(await stake(), { ...nothing, safer: [] }, "one that isn't weighed in time isn't offered")
  w.options.isolated = { runner: null, says: "There is no Docker here." }
  assert.deepEqual((await stake()).safer, [])
})

test("a provider that charges needs a yes that names it, unless its model is free; the session gets its address and key, and its card its name", LIMIT, async (t) => {
  const w = await world(t)
  const a = refusal(await ask(w, { providerId: "prov-a", model: "dear-one" }))
  assert.deepEqual([a.cause, a.says, a.confirmation.kind], ["needs_confirmation", SAYS.paidProviderShort("Basalt relay"), "paid_provider"])
  const s = await begin(w, { providerId: "prov-a", model: "free-one" })
  const hello = await w.control.waitFor("hello", (e) => e.pid === s.pid)
  assert.ok(hello.vars.includes("ANTHROPIC_AUTH_TOKEN"))
  assert.deepEqual(w.providers.used, [[s.id, "prov-a"]])
  assert.deepEqual((await w.app.card(s.id, (x) => x.provider.id === "prov-a")).provider, { id: "prov-a", name: "Basalt relay" })
})

test("the same start twice is one session, also while it still comes up slowly; the second press hears that it is coming", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_START_MS: "1500" }, options: { timing: { startAnswerMs: 400 } } })
  const fields = { firstMessage: { messageId: "m-1", text: "Prune the apple trees", attachments: [] } }
  const [a, b] = await Promise.all([ask(w, fields), ask(w, fields)])
  for (const r of [a, b]) assert.deepEqual([refusal(r).cause, refusal(r).says, refusal(r).retry, refusal(r).retryAfterSeconds], ["busy", SAYS.stillStarting, "now", 3])
  const c = await until(async () => {
    const r = await ask(w, fields)
    return r.ok ? r : null
  }, "the session")
  assert.equal((await ask(w, fields)).ok.sessionId, c.ok.sessionId)
  assert.equal(w.terminals.list().length, 1)
  assert.equal(kept(w, c.ok.sessionId).length, 1)
})

test("another account in use by then: the same press means a new session with that one, which gets its folder by the variable the agent documents (PROTOCOL §11.5)", LIMIT, async (t) => {
  const w = await world(t)
  const a = await begin(w)
  w.accounts.inUse.claude_code = "acc-other"
  const b = await begin(w)
  assert.notEqual(a.id, b.id)
  assert.equal((await w.control.waitFor("hello", (e) => e.pid === b.pid)).given, w.other)
})

test("what ends or stands still as it starts leaves nothing behind and is said: the sign-in screen, its end, too long", LIMIT, async (t) => {
  for (const [env, says, retry] of [
    [{ STANDIN_SIGNIN: "1" }, SAYS.signIn, "later"], [{ STANDIN_DIE_AT_START: "1" }, SAYS.diedAtStart("claude_code"), "later"], [{ STANDIN_START_MS: "60000" }, SAYS.neverThere("claude_code"), "later"],
  ] as const) {
    await t.test(Object.keys(env)[0]!, async (t) => {
      const w = await world(t, { env: env as never, options: { timing: { agentThereMs: 1_200 } } })
      const r = refusal(await ask(w))
      assert.deepEqual([r.cause, r.says, r.retry], ["busy", says, retry])
      assert.ok(w.terminals.list().every((h) => h.ended))
      assert.equal(w.app.sessions.size, 0)
    })
  }
})

test("a question before the first answer, as about the project's MCP servers, comes on the new session, and the first words wait behind it", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_NEW_SERVERS: "1" } })
  const a = await ask(w, { firstMessage: { messageId: "m-1", text: "Look around", attachments: [] } })
  assert.ok(a.ok, JSON.stringify(a.refused))
  const id = a.ok.sessionId
  const [held] = w.terminals.list()
  const c = await card(w, id, (x) => x.menu !== undefined || x.asks.length > 0 || x.state.kind === "asks_you")
  assert.equal(c.startedBy.deviceId, "d-phone")
  assert.deepEqual([w.control.heard("serversKey").length, w.storage.kept.list(id).map((m) => m.queued.heldBecause)], [0, ["menu_open"]])
  w.terminals.tracker(held!.terminalId)!.client.input("\r")
  assert.equal((await there(w, id)).terminalId, held!.terminalId, "answered, it is that same session")
})

test("Codex starts through its own server, with the account in use and its own window for the person", LIMIT, async (t) => {
  const w = await world(t)
  const a = await ask(w, { agent: "codex", caution: "refuse_unasked", model: "gpt-5.6-luna", effort: "low", firstMessage: { messageId: "m-c", text: "Count the pears", attachments: [] } })
  assert.deepEqual(w.codex.started, [{ how: "start", folder: w.folder, caution: "refuse_unasked", showInTerminal: true, model: "gpt-5.6-luna", effort: "low", accountId: "acc-codex" }])
  assert.equal(kept(w, a.ok.sessionId).length, 1)
})

test("a server that was itself started from a session doesn't hand that on (LISTS 14)", LIMIT, async (t) => {
  const w = await world(t, { options: { serverEnv: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x", CLAUDE_CONFIG_DIR: "/nowhere" } } })
  const s = await begin(w)
  const hello = await w.control.waitFor("hello", (e) => e.pid === s.pid)
  assert.equal(hello.given, null)
  assert.deepEqual(hello.vars.filter((v: string) => v.startsWith("CLAUDE") || v.startsWith("NEBRIO")), ["NEBRIO_BERTH", "NEBRIO_SESSION_KEY"], "only its own berth's")
  assert.ok(terminalOf(w, s.id))
})
