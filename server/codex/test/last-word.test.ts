/**
 * The word before a Codex session's end (T-1.3): whichever way it goes, it arrives once. When it is due is said elsewhere; here it is how. And what
 * "always" says for Codex (T-1.6, TS-5).
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { codexOfAlways } from "../src/index.ts"
import { LIMIT, rig, sent, sleep, until, type Rig } from "./kit.ts"

const WORD = "Ten minutes are left. Save your work now: commit it, and say what is unfinished."
const rigs: Rig[] = []
after(async () => {
  for (const r of rigs) await r.close()
})
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<{ r: Rig; id: string }> {
  const r = await rig(tag, o)
  rigs.push(r)
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  return { r, id: sessionId }
}
/** How often the word was taken up in the conversation, whichever way it came. */
const arrived = (r: Rig, id: string) =>
  r.world.store.threads.get(id)!.turns.flatMap((t) => r.world.store.taken.get(t.id) ?? []).filter((x) => JSON.stringify(x.content).includes("Ten minutes are left")).length
const work = async (r: Rig, id: string, words: string) => {
  const n = r.watcher.count(id, "turn_began")
  await r.codex.send(id, words, [])
  await until(() => r.watcher.count(id, "turn_began") === n + 1)
}

test("T-1.3 for Codex: at work it gets the word into its running turn, once; asked again, it isn't sent again", LIMIT, async () => {
  const { r, id } = await make("lwsteer")
  await work(r, id, "count slowly")
  const w = r.codex.wordBeforeEnd(id)
  assert.equal(w.canType(), true)
  assert.equal(await w.type(WORD), true)
  assert.equal(await w.type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 1)
  await sleep(30)
  assert.deepEqual([arrived(r, id), sent(r.world.server, "turn/steer").length, sent(r.world.server, "turn/start").length], [1, 1, 1])
})

test("T-1.3 for Codex: waiting, it gets the word as a message of its own, once", LIMIT, async () => {
  const { r, id } = await make("lwidle")
  assert.equal(await r.codex.wordBeforeEnd(id).type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 1)
  assert.equal(arrived(r, id), 1)
})

test("a turn that took the word and ended without reading it: it goes the other way, and arrives once", LIMIT, async () => {
  const { r, id } = await make("lwdeaf")
  await work(r, id, "deaf")
  assert.equal(await r.codex.wordBeforeEnd(id).type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 2)
  assert.deepEqual([arrived(r, id), sent(r.world.server, "turn/steer").length, sent(r.world.server, "turn/start").length], [1, 1, 2])
})

test("an older Codex that can't be told in the middle of a turn: sent as a message, which Codex blends in; arrives once", LIMIT, async () => {
  const { r, id } = await make("lwold", { world: { standIn: { features: { steer: false } } } })
  await work(r, id, "count slowly")
  assert.equal(await r.codex.wordBeforeEnd(id).type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 1)
  assert.equal(arrived(r, id), 1)
})

/** Codex takes the next word up, and its answer is lost with the connection. */
function lose(r: Rig): void {
  const s = r.world.server
  const say = s.conns.values().next().value!
  const send = say.send
  say.send = (o) => {
    if (JSON.stringify(o).includes("Ten minutes are left") || (o.result as { turnId?: string } | undefined)?.turnId) return s.dropConnections()
    send(o)
  }
}

for (const [how, features] of [["turns listed", {}], ["an older Codex: the whole thread read", { turnsList: false }], ["one that gives no id back: by its words", { clientIds: false }]] as const)
  test(`the connection drops with the word on its way: the conversation is looked at before anything is sent again, so it arrives once (${how})`, LIMIT, async () => {
    const { r, id } = await make("lwdrop", { world: { standIn: { features } } })
    await work(r, id, "count slowly")
    lose(r)
    const w = r.codex.wordBeforeEnd(id)
    let ok = false
    for (let i = 0; i < 100 && !ok; i++) {
      ok = await w.type(WORD)
      if (!ok) await sleep(10)
    }
    assert.equal(ok, true)
    await until(() => r.watcher.count(id, "turn_ended") >= 1)
    await sleep(50)
    assert.equal(arrived(r, id), 1)
    assert.equal(r.world.store.threads.get(id)!.steered.length, 1)
  })

test("the connection drops with the word on its way, and Codex can't say what was said: it isn't sent a second time, and nobody is told it arrived", LIMIT, async () => {
  const { r, id } = await make("lwunk", { world: { standIn: { features: { turnsList: false, threadRead: false } } } })
  await work(r, id, "count slowly")
  lose(r)
  const w = r.codex.wordBeforeEnd(id)
  for (let i = 0; i < 10; i++) {
    assert.equal(await w.type(WORD), false)
    await sleep(20)
  }
  assert.equal(r.world.store.threads.get(id)!.steered.length, 1)
  assert.equal(sent(r.world.server, "turn/start").length, 1)
})

test("an earlier end's word still in the conversation isn't taken for this one's, and neither is another message taken up meanwhile", LIMIT, async () => {
  const { r, id } = await make("lwagain")
  assert.equal(await r.codex.wordBeforeEnd(id).type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 1)
  await work(r, id, "deaf")
  assert.equal(await r.codex.wordBeforeEnd(id).type(WORD), true)
  await until(() => r.watcher.count(id, "turn_ended") === 3)
  assert.equal(arrived(r, id), 2)

  await work(r, id, "pick fruit")
  await r.desk.next(0)
  let is: boolean | undefined
  void r.codex.wordBeforeEnd(id).type(WORD).then((x) => (is = x))
  await until(() => r.world.store.threads.get(id)!.steered.length === 2)
  r.world.server.inject(id, { method: "item/completed", params: { threadId: id, turnId: "x", item: { type: "userMessage", id: "um-1", clientId: "somebody-else", content: [{ type: "text", text: "hello" }] } } })
  await sleep(50)
  assert.equal(is, undefined)
  r.desk.asks[0]!.answer({ kind: "allow" })
  await until(() => is === true)
  await until(() => r.watcher.count(id, "turn_ended") >= 4)
  await sleep(30)
  assert.equal(arrived(r, id), 3)
})

test("a session being ended gets no word, not even a slow end's; one closed by Codex itself while the word waits is told no at once", LIMIT, async () => {
  const { r, id } = await make("lwend")
  await work(r, id, "pick fruit")
  await r.desk.next(0)
  const waiting = r.codex.wordBeforeEnd(id).type(WORD)
  await until(() => r.world.store.threads.get(id)!.steered.length === 1)
  await sleep(20)
  r.world.server.o.delayMs = 40
  const ending = r.codex.end(id)
  assert.equal(r.codex.wordBeforeEnd(id).canType(), false)
  assert.equal(await waiting, false)
  await ending
  assert.equal(sent(r.world.server, "turn/start").length, 1)

  const two = await make("lwclosed")
  await work(two.r, two.id, "pick fruit")
  await two.r.desk.next(0)
  const word = two.r.codex.wordBeforeEnd(two.id).type(WORD)
  await until(() => two.r.world.store.threads.get(two.id)!.steered.length === 1)
  await sleep(20)
  two.r.world.server.inject(two.id, { method: "thread/closed", params: { threadId: two.id } })
  assert.equal(await Promise.race([word, sleep(1_000).then(() => "still waiting")]), false)
})

test("two words asked for at once are one; a session that is gone gets none; one that goes while it waits is told no", LIMIT, async () => {
  const { r, id } = await make("lwgone")
  await work(r, id, "pick fruit")
  await r.desk.next(0)
  const w = r.codex.wordBeforeEnd(id)
  const both = Promise.all([w.type(WORD), w.type(WORD)])
  await until(() => r.world.store.threads.get(id)!.steered.length === 1)
  // It never answers the ask that is open.
  assert.deepEqual([r.world.server.answers.length, r.desk.asks[0]!.gone], [0, undefined])
  assert.equal((await r.codex.end(id)).outcome, "done")
  assert.deepEqual(await both, [false, false])
  assert.equal(w.canType(), false)
  assert.equal(await w.type(WORD), false)
  assert.equal(r.world.store.threads.get(id)!.steered.length, 1)
})

test("T-1.6 for Codex: the setting says that \"always\" is Claude Code's; where Codex isn't used nothing is said of it", () => {
  assert.equal(codexOfAlways(true), "This is for Claude Code. Codex sessions aren't told, and their sub-agents work as before.")
  assert.equal(codexOfAlways(false), null)
})

test("TS-5 for Codex: a session is given no note and no standing words of the server's, in any way it can begin", LIMIT, async () => {
  const { r, id } = await make("always")
  await r.codex.send(id, "hello", [])
  await until(() => r.watcher.count(id, "turn_ended") === 1)
  await r.codex.start({ folder: r.folder, caution: "accept_edits", showInTerminal: false, branchOf: { sessionId: id } })
  await r.codex.end(id)
  await r.codex.start({ folder: r.folder, caution: "plan_first", showInTerminal: false, pickUp: id })
  const all = r.world.server.allConns.flatMap((c) => c.received)
  assert.equal(all.filter((m) => m.method === "thread/inject_items").length, 0)
  const text = JSON.stringify(all)
  assert.ok(!/isolated|sealed|nebrio (?!")/i.test(text.replaceAll(r.dir, "")), "words of ours in what Codex was sent")
  assert.ok(!/additionalContext|baseInstructions|"developerInstructions"/.test(text))
})

test("Codex is told who speaks to it: the server's own name and title", LIMIT, async () => {
  const { r } = await make("named")
  const hello = sent(r.world.server, "initialize")[0]!.clientInfo as { name: string; title: string }
  assert.deepEqual([hello.name, hello.title], ["nebrio-host", "Nebrio"])
})
