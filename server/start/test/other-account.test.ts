import assert from "node:assert/strict"
import { test } from "node:test"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { codexSaid } from "./kit/outside.ts"
import { refused, sample } from "./kit/samples.ts"
import { after, begin, endIt, refusal, say, talked, terminalOf, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const TO = "acc-other"
const restart = (w: Bench, sessionId: string, more: object = {}) => w.app.ask("session.restart", { sessionId, accountId: TO, ...more })
const helloOf = (w: Bench, id: string) => there(w, id).then((s) => w.control.waitFor("hello", (e) => e.pid === s.pid))

test("going on with another account: a yes in the contract's words, the new one there first, then the old one ends; both know of each other", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { caution: "accept_edits", model: "haiku" }), "Count the jars")
  const r = refusal(await restart(w, s.id))
  const want = refused("session.restart.answer~other-account-needs-confirmation")
  assert.deepEqual([r.cause, r.says, r.confirmation.kind, r.confirmation.says], [want.cause, want.says, want.confirmation.kind, want.confirmation.says])
  const a = await w.app.yes("session.restart", { sessionId: s.id, accountId: TO })
  assert.deepEqual({ ...a.ok, sessionId: "" }, { ...sample("session.restart.answer~went-on-with-another-account").ok, sessionId: "" })
  const id = a.ok.sessionId
  const hello = await helloOf(w, id)
  assert.equal(hello.given, w.other)
  assert.ok(after(hello.argv, "--resume")!.startsWith(w.config), "from the conversation's own file, which stays where it is")
  assert.deepEqual([after(hello.argv, "--session-id"), after(hello.argv, "--permission-mode"), after(hello.argv, "--model")], [id, "acceptEdits", "haiku"])
  assert.equal(terminalOf(w, s.id), undefined)
  const { how, to } = w.watcher.movedTo(s.id)!
  assert.deepEqual([how, to], ["moved_account", id])
  assert.deepEqual(w.desk.followed, [[s.id, id]])
  assert.equal(w.accounts.inUse.claude_code, "acc-usual", "which is in use is the person's to change")
  assert.deepEqual((await restart(w, s.id)).ok.sessionId, id, "pressed again it is the same one")
})

test("TS-94: at its account's limit no other is taken: not when asked, not at the yes, not while it starts", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const want = refused("session.restart.answer~at-a-limit")
  const isAtLimit = (r: any) => assert.deepEqual([r.cause, r.says, r.field], [want.cause, want.says, want.field])
  const first = refusal(await restart(w, s.id))
  w.accounts.limited.add("acc-usual")
  isAtLimit(refusal(await restart(w, s.id, {})))
  isAtLimit(refusal(await w.app.ask("session.restart", { sessionId: s.id, accountId: TO }, { confirmed: [first.confirmation.id] })))
  w.accounts.limited.clear()
  const ready = w.accounts.ready.bind(w.accounts)
  w.accounts.ready = async (agent, id) => (w.accounts.limited.add("acc-usual"), ready(agent, id))
  isAtLimit(refusal(await w.app.yes("session.restart", { sessionId: s.id, accountId: TO })))
  assert.equal(w.control.heard("hello").length, 1)
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("an account that was removed, an isolated session and one with a provider: refused at the account, nothing ended", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { providerId: "prov-a", model: "free-one" }), "Hello")
  const p = refusal(await restart(w, s.id))
  assert.deepEqual([p.cause, p.says, p.field], ["forbidden", SAYS.providerHasNoAccount, "accountId"])
  const o = await talked(w, await begin(w), "Hello")
  w.accounts.list[1]!.removed = true
  const g = refusal(await restart(w, o.id))
  assert.deepEqual([g.cause, g.says, g.field], ["gone", refused("session.pick_up.answer~account-gone").says, "accountId"])
  w.accounts.list[1]!.removed = false
  const up = refusal(await w.app.ask("session.pick_up", { sessionId: o.id, accountId: TO }))
  assert.deepEqual([up.cause, up.says], ["busy", SAYS.runsAlready])
  const i = await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } })
  assert.equal(refusal(await restart(w, i.ok.sessionId)).says, SAYS.isolatedHasNoAccount)
  assert.ok(terminalOf(w, s.id) && terminalOf(w, o.id))
})

test("where the agent can't open the conversation with that account, what was said goes along as text, and the answer says so", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_NO_FORK: "1" } })
  const s = await talked(w, await begin(w), "Name the seven hills")
  const a = await w.app.yes("session.restart", { sessionId: s.id, accountId: TO })
  assert.deepEqual({ ...a.ok, sessionId: "" }, { ...sample("session.restart.answer~handed-over").ok, sessionId: "" })
  const [kept] = w.storage.kept.list(a.ok.sessionId)
  assert.ok(kept!.queued.text.startsWith(SAYS.background("claude_code")))
  assert.ok(kept!.queued.text.includes("Name the seven hills"))
  assert.ok(kept!.queued.text.endsWith(SAYS.closing))
  // From then on the question itself says so.
  const o = await talked(w, await begin(w, { effort: "low" }), "Hello")
  assert.equal(refusal(await restart(w, o.id)).confirmation.says, SAYS.otherAccountByText("claude_code", "Work", "Home"))
})

test("nobody signed in there: said, and the old one runs on", LIMIT, async (t) => {
  const w = await world(t)
  w.options.claude.env = { ...w.options.claude.env, STANDIN_SIGNIN_IN: w.other }
  const s = await talked(w, await begin(w), "Hello")
  const r = refusal(await w.app.yes("session.restart", { sessionId: s.id, accountId: TO }))
  assert.deepEqual([r.cause, r.says], ["busy", SAYS.notSignedIn("Work")])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})

test("the folder's question comes for that account too, before anything ends; what was said meanwhile isn't left out", LIMIT, async (t) => {
  const w = await world(t)
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST_IN: w.other }
  const s = await talked(w, await begin(w), "Hello")
  const r = refusal(await w.app.yes("session.restart", { sessionId: s.id, accountId: TO }))
  assert.deepEqual([r.cause, r.says], ["needs_trust", refused("session.pick_up.answer~needs-trust").says])
  assert.ok(terminalOf(w, s.id))
  await say(w, s, "The gate as well")
  const a = await restart(w, s.id, { trust: { questionId: r.trust.id, digest: r.trust.digest } })
  assert.ok(a.ok, JSON.stringify(a.refused))
  const now = await there(w, a.ok.sessionId)
  await until(() => w.terminals.get(now.terminalId)?.screen.kind === "box", "its box")
  const forks = w.control.heard("hello").filter((e) => e.argv.includes("--fork-session"))
  assert.equal(forks.length, 2, "read anew, with what was said since")
  assert.equal(terminalOf(w, s.id), undefined)
})

test("picking up a finished one with another account goes on as a new one, and its own is taken as its own", LIMIT, async (t) => {
  const w = await world(t)
  const s = await endIt(w, await talked(w, await begin(w), "Hello"))
  const own = await w.app.ask("session.pick_up", { sessionId: s.id, accountId: "acc-usual" })
  assert.deepEqual(own.ok, { sessionId: s.id })
  await endIt(w, await there(w, s.id))
  const a = await w.app.yes("session.pick_up", { sessionId: s.id, accountId: TO })
  assert.ok(a.ok && a.ok.sessionId !== s.id)
  assert.deepEqual(a.asked.map((q) => q.kind), ["other_account"])
})

test("Codex goes on through its server; where that can't, it is handed over as text the same way", LIMIT, async (t) => {
  const w = await world(t)
  const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  const r = refusal(await w.app.ask("session.restart", { sessionId: id, accountId: "acc-codex-b" }))
  assert.deepEqual([r.cause, r.says], ["busy", SAYS.nothingSaid])
  await codexSaid(w, id, "Sort the invoices by date.")
  const a = await w.app.yes("session.restart", { sessionId: id, accountId: "acc-codex-b" })
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.equal(a.ok.handedOver, undefined)
  const went = w.codex.started.at(-1)! as any
  assert.deepEqual([went.how, went.accountId, went.from.sessionId], ["go_on", "acc-codex-b", id])
  assert.ok(w.codex.calls.includes(`end ${id}`))
  const other = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "refuse_unasked" })).ok.sessionId
  await codexSaid(w, other, "Weigh the parcels.")
  w.codex.proceedWith = async () => {
    throw Object.assign(new Error("codex"), { why: "hand_over", says: "It can't." })
  }
  const b = await w.app.yes("session.restart", { sessionId: other, accountId: "acc-codex-b" })
  assert.equal(b.ok.handedOver, true)
  assert.match((w.codex.started.at(-1) as any).background, /Weigh the parcels\./)
})
