import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { trustDigest } from "../../codec/src/index.ts"
import { SAYS } from "../src/says.ts"
import { TestClock } from "./kit/clock.ts"
import { until } from "./kit/helpers.ts"
import { refused } from "./kit/samples.ts"
import { after, card, givenTo, refusal, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const FIRST = { messageId: "m-t", text: "Look around", attachments: [] }
const fields = (w: Bench, more: object = {}) => ({ folder: w.folder, agent: "claude_code", caution: "ask", firstMessage: FIRST, ...more })
const said = (r: any) => ({ trust: { questionId: r.trust.id, digest: r.trust.digest } })

test("VS-12: the agent's question whole, in its own words, and the yes given to exactly that; the first words wait for it", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const r = refusal(await w.app.ask("session.start", fields(w)))
  assert.deepEqual([r.cause, r.says, r.retry], ["needs_trust", refused("session.start.answer~needs-trust").says, "no"])
  assert.equal(r.trust.folder, w.folder)
  assert.match(r.trust.words, /Is this a project you created or one you trust\?/)
  assert.equal(r.trust.digest, trustDigest(w.folder, r.trust.words))
  const c = await card(w, r.trust.sessionId, (x) => x.state.kind === "asks_you")
  assert.ok(c.waitsSince > 0, "its card stands there and says since when it waits")
  assert.equal(w.app.sessions.size, 1)
  const again = refusal(await w.app.ask("session.start", fields(w)))
  assert.equal(again.trust.id, r.trust.id, "asked again it is the same question")
  assert.equal(w.terminals.list().length, 1)

  const [a, b] = await Promise.all([w.app.ask("session.start", fields(w, said(r))), w.app.ask("session.start", fields(w, said(r)))])
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.equal(b.ok?.sessionId, a.ok.sessionId, "the yes given twice is one yes")
  assert.equal((await w.app.ask("session.start", fields(w, said(r)))).ok.sessionId, a.ok.sessionId)
  assert.equal(w.control.heard("trust").length, 1)
  assert.equal(w.storage.kept.list(a.ok.sessionId).length, 1)
})

test("VS-12: a yes to other words, or for another folder, answers nothing", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const r = refusal(await w.app.ask("session.start", fields(w)))
  const other = refusal(await w.app.ask("session.start", fields(w, { trust: { questionId: r.trust.id, digest: "e".repeat(64) } })))
  assert.equal(other.cause, "needs_trust")
  assert.notEqual(other.trust.id, r.trust.id, "asked anew")
  const elsewhere = refusal(await w.app.ask("session.start", { ...fields(w, said(other)), folder: w.project("pears") }))
  assert.equal(elsewhere.cause, "needs_trust")
  assert.equal(elsewhere.trust.folder, path.join(w.home, "code", "pears"))
  assert.equal(w.control.heard("trust").length, 0)
})

test("nobody answers for thirty days: it stands there as on the first, and the same press still answers it", LIMIT, async (t) => {
  const c = new TestClock("2026-12-01T09:00Z")
  const w = await world(t, { env: { STANDIN_TRUST: "1" }, clock: c.clock, timer: c.timer })
  const r = refusal(await w.app.ask("session.start", fields(w)))
  const id = r.trust.sessionId
  const since = (await card(w, id, (x) => x.state.kind === "asks_you")).waitsSince
  await c.on(30 * 24 * 3_600_000, async () => {})
  assert.deepEqual(w.terminals.list().map((h) => h.ended === undefined), [true])
  assert.equal((await card(w, id, (x) => x.state.kind === "asks_you")).waitsSince, since)
  assert.equal(w.control.heard("trust").length, 0)
  // The phone comes back after all that time: its connection of then is long closed.
  const back = await w.phone(w.app.deviceId)
  assert.equal(refusal(await back.ask("session.start", fields(w))).trust.id, r.trust.id)
  assert.equal((await back.ask("session.start", fields(w, said(r)))).ok.sessionId, id)
  assert.equal(w.storage.kept.list(id).length, 1, "its first words once")
})

test("a no from the app ends the session that was to begin, and nothing of it runs on", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const r = refusal(await w.app.ask("session.start", fields(w)))
  await card(w, r.trust.sessionId, (x) => x.state.kind === "asks_you")
  assert.ok((await w.app.yes("session.end", { sessionId: r.trust.sessionId })).ok)
  await until(() => w.terminals.list().every((h) => h.ended), "its terminal to end")
  assert.equal(w.control.heard("trust").length, 0)
})

test("answered at the computer instead: the session is there with its first words, and a yes from the app afterwards presses nothing", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const r = refusal(await w.app.ask("session.start", fields(w)))
  const { client } = w.terminals.tracker(w.terminals.list()[0]!.terminalId)!
  client.input("\x1b[B")
  client.input("\r")
  const { sessionId } = await w.control.waitFor("ready")
  await until(() => w.storage.kept.list(sessionId).length === 1, "its first words")
  const keys = w.control.heard("keys").length
  assert.equal((await w.app.ask("session.start", fields(w, said(r)))).ok.sessionId, sessionId)
  assert.equal(w.control.heard("keys").length, keys)
})

test("a yes that would reach beyond the folder is shown in the app with the agent's words, and given at the computer", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "repo" } })
  const whole = w.project("vineyard")
  fs.mkdirSync(path.join(whole, ".git"))
  const folder = w.project("vineyard/tools")
  const r = refusal(await w.app.ask("session.start", { ...fields(w), folder }))
  const want = refused("session.start.answer~larger-repository")
  const [own, ...words] = r.says.split("\n")
  assert.deepEqual([r.cause, own, r.retry, r.howAtTerminal, r.trust], [want.cause, want.says.split("\n")[0], want.retry, want.howAtTerminal.replace("/home/priya/code/choirbook/booklets", folder), undefined])
  assert.match(words.join("\n"), /Is this a project you created or one you trust\?/)
  assert.ok(words.length > 1, "with the line ends they have")
  await until(() => w.terminals.list().every((h) => h.ended), "nothing to be left started")
  assert.equal(w.control.heard("trust").length, 0)
})

test("home, whatever lies around it, and folders with keys: whether to trust those can't be answered from the app", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const keys = w.project("keys")
  fs.writeFileSync(path.join(keys, "id_ed25519"), "made up")
  const r = refusal(await w.app.ask("session.start", { ...fields(w), folder: keys }))
  assert.deepEqual([r.cause, r.says], ["forbidden", SAYS.trustKeys])
  const judge = w.options.folders
  w.options.folders = { verdict: async (folder) => ({ open: true, real: folder }), judgeReal: (real, use) => judge.judgeReal(real, use), closedPlaces: () => judge.closedPlaces() }
  const h = refusal(await w.app.ask("session.start", { ...fields(w), folder: w.home }))
  assert.deepEqual([h.cause, h.says], ["forbidden", SAYS.trustHome])
  // A project with an `.env` is an ordinary one.
  fs.writeFileSync(path.join(w.folder, ".env"), "LADDER=in the cherry tree\n")
  assert.equal(refusal(await w.app.ask("session.start", fields(w))).cause, "needs_trust")
})

test("VS-8: a session that doesn't ask takes its yes first and the folder's question after, each once", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_TRUST: "1" } })
  const r = await w.app.yes("session.start", fields(w, { caution: "skip_asking" }))
  assert.deepEqual(r.asked.map((q) => q.kind), ["skip_asking_mode"])
  assert.equal(r.refused.cause, "needs_trust")
  const a = await w.app.ask("session.start", fields(w, { caution: "skip_asking", ...said(r.refused) }))
  const s = await there(w, a.ok.sessionId)
  assert.equal(after(await givenTo(w, s), "--permission-mode"), "bypassPermissions")
})

test("a server that starts again finds it at its question, with its card and its first words, and doesn't end it", LIMIT, async (t) => {
  const first = await world(t, { env: { STANDIN_TRUST: "1" } })
  const id = refusal(await first.app.ask("session.start", fields(first))).trust.sessionId
  const since = (await card(first, id, (x) => x.state.kind === "asks_you")).waitsSince
  await first.stopServer()
  const w = await world(t, { over: first })
  const c = await card(w, id, (x) => x.state.kind === "asks_you")
  assert.equal(c.waitsSince, since)
  assert.equal(c.project.folder, w.folder)
  assert.equal(w.storage.kept.list(id).length, 1)
  const { client } = w.terminals.tracker(w.terminals.list()[0]!.terminalId)!
  client.input("\x1b[B")
  client.input("\r")
  await card(w, id, (x) => x.state.kind !== "asks_you")
  assert.ok(w.terminals.list().some((h) => !h.ended))
})
