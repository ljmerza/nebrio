import assert from "node:assert/strict"
import { test } from "node:test"
import { ConversationReader, findConversation } from "../../conversations/src/index.ts"
import { SAYS } from "../src/says.ts"
import { until } from "./kit/helpers.ts"
import { codexSaid, watched } from "./kit/outside.ts"
import { refused, sample } from "./kit/samples.ts"
import { after, anew, begin, card, givenTo, refusal, talked, terminalOf, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
const move = (w: Bench, sessionId: string, more: object = {}) => w.app.yes("session.move_agent", { sessionId, tell: { what: "all" }, ...more })
const provider = (w: Bench, sessionId: string, providerId = "prov-a") => w.app.yes("session.move_provider", { sessionId, providerId })
const isolated = async (w: Bench, less?: object): Promise<string> =>
  (await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: less ? "less" : "internet_only", ...(less ? { less: { clean: "no", ...less } } : {}), readFolders: [] } })).ok.sessionId

/** The agent has begun a turn. */
const atWork = async (w: Bench, s: { id: string; pid: number }): Promise<void> => {
  w.control.tell(s.pid, { do: "work", on: true })
  await card(w, s.id, (c) => c.state.kind === "under_way")
}

test("the person is told who gets to read what before anything goes, and exactly that goes: all of it, from one of their messages on, or nothing", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Print the alto parts")
  await talked(w, s, "Now the tenor")
  const reader = new ConversationReader((await findConversation({ claude: [w.config], codex: [] }, "claude_code", s.id))!, { keepEntries: true })
  await reader.readOnce()
  reader.stop()
  const mine = reader.deriver.entries().filter((e) => e.kind === "person")
  const ask = (tell: object): Promise<any> => w.app.ask("session.move_agent", { sessionId: s.id, tell, caution: "ask" })
  const all = refusal(await ask({ what: "all" }))
  const sampled = refused("session.move_agent.answer~hands-over")
  assert.deepEqual([all.cause, all.says, all.confirmation.kind], [sampled.cause, sampled.says, sampled.confirmation.kind])
  assert.match(all.confirmation.says, /^Codex, and the service whose models it uses, get to read what was said here from “Print the alto parts” on: 4 messages, \d+ characters\. Keys and passwords/)
  assert.equal(SAYS.tells("codex", { begins: { text: "Print the alto parts in choirbook." }, messages: 14, text: "x".repeat(38_112), leftOutChars: 0 }, false), sampled.confirmation.says)
  assert.match(SAYS.tells("codex", { begins: { text: "a" }, messages: 2, text: "x", leftOutChars: 9 }, true), /too long to go along\. What is still said until this one stops goes too\./)
  const from = refusal(await ask({ what: "from", entryId: mine[1]!.id }))
  assert.match(from.confirmation.says, /from “Now the tenor” on: 2 messages/)
  const none = refusal(await ask({ what: "from", entryId: "L99.0" }))
  assert.deepEqual([none.cause, none.says], ["gone", SAYS.noSuchMessage])
  assert.equal(w.codex.started.length, 0, "nothing begins before the yes")
  const moved = await move(w, s.id, { tell: { what: "from", entryId: mine[1]!.id } })
  assert.deepEqual(moved.asked.length, 1)
  const [{ background }] = w.codex.started as any
  assert.ok(background.includes("Now the tenor") && !background.includes("alto"))
})

test("to Codex: the text goes with the start, the old one ends once the new one is there, and pressed twice it is one", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const [a, b] = await Promise.all([move(w, s.id, { caution: "refuse_unasked" }), move(w, s.id, { caution: "refuse_unasked" })])
  assert.deepEqual([Object.keys(a.ok), a.ok.sessionId], [Object.keys(sample("session.move_agent.answer").ok), b.ok.sessionId])
  assert.deepEqual(w.codex.started.map((x: any) => [x.background.includes("Person:\nHello"), x.caution]), [[true, "refuse_unasked"]])
  assert.equal(terminalOf(w, s.id), undefined)
  assert.deepEqual([w.watcher.movedTo(s.id)!.how, w.watcher.movedTo(s.id)!.to], ["moved_agent", a.ok.sessionId])
  assert.deepEqual(w.desk.followed, [[s.id, a.ok.sessionId]])
})

test("to Claude Code: the text is its first message, with what it is for, and told nothing it begins afresh", LIMIT, async (t) => {
  const w = await world(t)
  // Three starts that differ: the same one asked again so soon would be the first.
  const start = async (caution = "ask"): Promise<string> => {
    const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution })).ok.sessionId
    await codexSaid(w, id, "Weigh the parcels")
    return id
  }
  const a = await move(w, await start())
  const s = await there(w, a.ok.sessionId)
  assert.equal(after(await givenTo(w, s), "--permission-mode"), "default")
  const [kept] = w.storage.kept.list(s.id)
  assert.ok(kept!.queued.text.startsWith("Said so far, with Codex:\n\nPerson:\nWeigh the parcels") && kept!.queued.text.endsWith(`\n\n${SAYS.closing}`))
  const b = await move(w, await start("accept_edits"), { tell: { what: "nothing" } })
  assert.equal(w.storage.kept.list(b.ok.sessionId).length, 0)
  w.options.claude.env = { ...w.options.claude.env, STANDIN_TRUST: "1" }
  const third = await start("refuse_unasked")
  const r = refusal(await move(w, third))
  assert.deepEqual([r.cause, r.says], ["busy", SAYS.trustBeforeMove("claude_code", w.folder)])
  await until(() => w.terminals.list().filter((h) => !h.ended).length === 2, "nothing to be left started")
  assert.ok(w.codex.drives(third), "the old one stays")
})

test("a question of Claude Code's before its first answer comes on the session it was moved to, and the handed-over text waits behind it", LIMIT, async (t) => {
  const w = await world(t, { env: { STANDIN_NEW_SERVERS: "1" } })
  const id = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  await codexSaid(w, id, "Weigh the parcels")
  const a = await move(w, id)
  assert.ok(a.ok, JSON.stringify(a.refused))
  assert.deepEqual(w.storage.kept.list(a.ok.sessionId).map((m) => m.queued.heldBecause), ["menu_open"])
  assert.equal(w.control.heard("serversKey").length, 0)
})

test("a session at work moves with a yes for what is told and one for what stops; the old one ends before the new one begins, and what it said last goes along", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const asked = async (tell: object): Promise<any> => refusal(await w.app.ask("session.move_agent", { sessionId: s.id, tell, caution: "ask" }))
  await atWork(w, s)
  assert.match((await asked({ what: "all" })).confirmation.says, /What is still said until this one stops goes too\./)
  const plain = await asked({ what: "nothing" })
  assert.deepEqual([plain.cause, plain.confirmation.kind, plain.says, plain.confirmation.says], ["needs_confirmation", "interrupt_work", SAYS.moveShort([]), SAYS.moveSays("codex", [])])
  assert.equal(terminalOf(w, s.id)!.pid, s.pid, "nothing ends before the yes")
  let there: unknown = "not asked"
  const start = w.codex.start.bind(w.codex)
  w.codex.start = (o) => ((there = terminalOf(w, s.id)), start(o))
  const a = await w.app.yes("session.move_agent", { sessionId: s.id, tell: { what: "all" }, caution: "ask" })
  assert.deepEqual([a.asked.map((q: any) => q.kind ?? q.confirmation?.kind), there, w.watcher.movedTo(s.id)?.to], [["hand_over", "interrupt_work"], undefined, a.ok.sessionId])
})

test("session.move_agent: every no", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w), "Hello")
  const wrong = refusal(await move(w, s.id, { caution: "own_judgement" }))
  assert.deepEqual([wrong.cause, wrong.field], ["invalid", "caution"])
  w.codex.fails = { why: "refused", says: "Codex won't." }
  assert.equal(refusal(await move(w, s.id)).says, "Codex won't.")
  assert.ok(terminalOf(w, s.id), "what couldn't be moved runs on")
  await atWork(w, s)
  const busy = refused("session.move_agent.answer~busy")
  w.codex.asksAbout = { cause: "forbidden", says: "Not trusted." } as never
  const r = await w.app.ask("session.move_agent", { sessionId: s.id, tell: { what: "nothing" }, caution: "ask" })
  assert.deepEqual(refusal(r), { ...busy, says: busy.says.replace("/home/priya/code/choirbook", w.folder) })
  assert.ok(terminalOf(w, s.id), "nothing ends for a move that can't be")
  w.codex.asksAbout = null as never
  const plain = await isolated(w)
  assert.deepEqual([refusal(await move(w, plain)).cause, refusal(await move(w, plain)).says], ["machine_cannot", SAYS.isolatedStays])
  const less = await isolated(w, { network: "maker_only" })
  assert.deepEqual([refusal(await move(w, less)).cause, refusal(await move(w, less)).says], ["forbidden", SAYS.lessStays], "TS-45")
  w.options.codex = () => null
  assert.equal(refusal(await move(w, s.id)).cause, "feature_off")
})

test("session.move_provider: a yes where it charges, then the same conversation with that provider's address, its usual model, and its name on the card; and back", LIMIT, async (t) => {
  const w = await world(t)
  const s = await talked(w, await begin(w, { model: "haiku", caution: "accept_edits" }), "Hello")
  const a = await provider(w, s.id)
  assert.deepEqual(a.asked.map((q) => [q.kind, q.short, q.says]), [["paid_provider", SAYS.paidProviderShort("Basalt relay"), SAYS.paidProvider("Basalt relay")]])
  assert.deepEqual(a.ok, { ...sample("session.move_provider.answer").ok, sessionId: s.id })
  const two = await anew(w, s)
  const hello = await w.control.waitFor("hello", (e) => e.pid === two.pid)
  assert.ok(hello.vars.includes("ANTHROPIC_AUTH_TOKEN"))
  assert.deepEqual([after(hello.argv, "--resume"), after(hello.argv, "--model"), after(hello.argv, "--permission-mode")], [s.id, undefined, "acceptEdits"])
  assert.equal((await card(w, s.id, (c) => c.provider.id === "prov-a")).provider.name, "Basalt relay")
  assert.deepEqual((await provider(w, s.id)).ok, { sessionId: s.id, copied: false }, "it is there already")
  const back = await provider(w, s.id, "subscription")
  assert.deepEqual([back.asked, back.ok], [[], { sessionId: s.id, copied: false }])
  const three = await anew(w, two)
  assert.ok(!(await w.control.waitFor("hello", (e) => e.pid === three.pid)).vars.includes("ANTHROPIC_AUTH_TOKEN"))
})

test("a session that is only watched goes to another provider as a copy, and the first stays as it is", LIMIT, async (t) => {
  const w = await world(t)
  const id = await watched(w)
  const a = await provider(w, id)
  assert.equal(a.ok.copied, true)
  assert.notEqual(a.ok.sessionId, id)
  assert.ok(w.watcher.get(id))
})

test("session.move_provider: every no", LIMIT, async (t) => {
  const w = await world(t)
  const no = async (id: string, cause: string, says: string, to?: string): Promise<void> => {
    const r = refusal(await provider(w, id, to))
    assert.deepEqual([r.cause, r.says], [cause, says])
  }
  const want = refused("session.move_provider.answer~would-reach-more")
  await no(await isolated(w, { network: "maker_only" }), want.cause, want.says)
  await no(await isolated(w, { network: "places", places: { lists: [], names: ["registry.npmjs.org"] } }), "forbidden", SAYS.placesNoProvider)
  await no(await isolated(w), "forbidden", SAYS.isolatedKeepsProvider)
  const codex = (await w.app.ask("session.start", { folder: w.folder, agent: "codex", caution: "ask" })).ok.sessionId
  await no(codex, "feature_off", SAYS.onlyClaudeProviders)
  const s = await talked(w, await begin(w), "Hello")
  await no(s.id, "feature_off", SAYS.noProvider, "nobody")
  w.control.tell(s.pid, { do: "permission" })
  await until(() => w.terminals.get(s.terminalId)!.screen.kind === "menu", "the question")
  await no(s.id, "busy", SAYS.answerFirst)
  // Stopped by something beside it, the question is still one to answer first; only a limit's own menu is no obstacle.
  const get = w.watcher.get.bind(w.watcher)
  const stoppedBy = (trouble: object): void => {
    w.watcher.get = (id) => {
      const k = get(id)
      return k && ({ ...k, summary: { ...k.summary, stop: { wall: { kind: "account", agent: "claude_code", trouble }, since: 1, whatNext: { kind: "nothing" } } } } as never)
    }
  }
  stoppedBy({ kind: "sign_in" })
  await no(s.id, "busy", SAYS.answerFirst)
  stoppedBy({ kind: "wait", window: "five_hours" })
  assert.deepEqual((await w.app.ask("session.move_provider", { sessionId: s.id, providerId: "prov-a" })).refused.cause, "needs_confirmation")
  w.watcher.get = get
  w.control.tell(s.pid, { do: "close" })
  w.control.tell(s.pid, { do: "work", on: true })
  await until(() => (w.terminals.get(s.terminalId)!.screen as any).working, "it to work")
  await no(s.id, "busy", SAYS.atWorkMove)
  assert.equal(terminalOf(w, s.id)!.pid, s.pid)
})
