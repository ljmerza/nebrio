/**
 * Nothing lost when the connection drops or either side restarts: threads joined again, a turn that ended while away told as
 * it ended, an ask Codex sends again answered once, the order Codex says things in doesn't matter, a slow Codex is fine.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import net from "node:net"
import { WebSocket } from "ws"
import { CodexRefused, CodexServer } from "../src/codex/codex.ts"
import { LIMIT, PROGRAM, rig, sent, sleep, StandInDesk, StandInWatcher, until, type Rig } from "./kit.ts"
import { TEXTS } from "./texts.ts"

const rigs: Rig[] = []
const extra: CodexServer[] = []
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<Rig> {
  const r = await rig(tag, o)
  rigs.push(r)
  return r
}
after(async () => {
  for (const c of extra) c.close()
  for (const r of rigs) await r.close()
})

async function interruptFromElsewhere(r: Rig, threadId: string): Promise<void> {
  const ws = new WebSocket("ws://localhost/rpc", { createConnection: () => net.createConnection({ path: r.world.socketPath }) })
  await new Promise((res, rej) => {
    ws.once("open", res)
    ws.once("error", rej)
  })
  const turnId = r.world.server.live.get(threadId)!.active!.turn.id
  ws.send(JSON.stringify({ id: "x-1", method: "initialize", params: { clientInfo: { name: "elsewhere", version: "1" } } }))
  ws.send(JSON.stringify({ id: "x-2", method: "turn/interrupt", params: { threadId, turnId } }))
  await until(() => r.world.server.live.get(threadId)?.active === undefined)
  ws.close()
}

test("the connection drops mid-turn and the turn ends while away: joined again, and the end is told as Codex has it", LIMIT, async () => {
  const r = await make("drop", { codex: { retryMs: { first: 300, max: 300 } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  r.world.server.dropConnections()
  await interruptFromElsewhere(r, sessionId)
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "the missed end")
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:stopped"])
  // Joined again with the caution it was started with.
  const resumes = sent(r.world.server, "thread/resume")
  assert.equal(resumes.length, 1)
  assert.deepEqual([resumes[0]!.threadId, resumes[0]!.sandbox, resumes[0]!.approvalPolicy], [sessionId, "read-only", "on-request"])
  assert.ok(r.problems.some((p) => p.kind === "codex_connection_lost"))
  assert.ok(r.problems.some((p) => p.kind === "codex_joined_again"))
  // And it can be driven again.
  assert.equal((await r.codex.send(sessionId, "hello", [])).outcome, "done")
})

test("the connection drops while the turn runs on: joined again, still at work, and its end is told once", LIMIT, async () => {
  const r = await make("drop2")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  r.world.server.dropConnections()
  await until(() => sent(r.world.server, "thread/resume").length === 1)
  await sleep(50)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began"])
  // Sending into it after joining again: into the running turn.
  assert.deepEqual(await r.codex.send(sessionId, "that's enough", []), { outcome: "done", queued: true })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
})

test("an ask open when the connection drops: Codex sends it again, the desk keeps one ask, and the answer reaches Codex once", LIMIT, async () => {
  const r = await make("askdrop")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "pick fruit", [])
  const a = await r.desk.next(0)
  r.world.server.dropConnections()
  await until(() => sent(r.world.server, "thread/resume").length === 1)
  await sleep(100)
  assert.equal(r.desk.asks.length, 1)
  assert.equal(a.gone, undefined)
  a.answer({ kind: "allow" })
  await until(() => r.world.server.answers.length === 1)
  assert.deepEqual(r.world.server.answers[0]!.result, { decision: "accept" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:done")
})

test("an ask answered while the connection is down: the answer is kept and sent when Codex asks again", LIMIT, async () => {
  const r = await make("askheld", { codex: { retryMs: { first: 300, max: 300 } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "pick fruit", [])
  const a = await r.desk.next(0)
  r.world.server.dropConnections()
  await until(() => !r.codex.link.current)
  a.answer({ kind: "refuse" })
  await until(() => r.world.server.answers.length === 1, 30_000, "the kept answer")
  assert.deepEqual(r.world.server.answers[0]!.result, { decision: "decline" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:done")
})

test("Codex's server dies mid-turn and comes back: the thread is joined again, the cut turn ends stopped, its ask is gone", LIMIT, async () => {
  const r = await make("die")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "pick fruit", [])
  const a = await r.desk.next(0)
  await r.world.killShared()
  await sleep(50)
  await r.world.startShared()
  await until(() => sent(r.world.server, "thread/resume").length === 1, 30_000, "joining the new server")
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "the cut turn's end")
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:stopped")
  await until(() => a.gone !== undefined, 30_000)
  assert.ok(a.gone === "turn_ended" || a.gone === "agent")
  // Never allowed.
  assert.equal(r.world.server.answers.length, 0)
  assert.equal((await r.codex.send(sessionId, "hello", [])).outcome, "done")
  await r.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === 2)
})

test("Codex's server dies before a new thread was spoken to: nothing is left of it, and the session is let go", LIMIT, async () => {
  const r = await make("die0")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.world.killShared()
  await sleep(30)
  await r.world.startShared()
  await r.watcher.wait((h) => h.some((n) => n.kind === "left"), 30_000, "let go")
  assert.equal(r.codex.drives(sessionId), false)
})

test("a private server dies: a new one is started and the thread joined again", LIMIT, async () => {
  const r = await make("pdie", { world: { sharedRunning: false, daemon: false } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  r.world.killPrivate()
  await until(() => r.world.privates.length === 2, 30_000, "a new private server")
  await until(() => sent(r.world.privates[1]!.s, "thread/resume").length === 1, 30_000)
  assert.equal((await r.codex.send(sessionId, "hello", [])).outcome, "done")
  await r.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === 2)
})

test("V-28 this server restarts while a Codex session works: the new one finds it at work again, and no old failure is told", LIMIT, async () => {
  const r = await make("v28")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  r.codex.close()
  const watcher = new StandInWatcher()
  const again = new CodexServer({ texts: TEXTS, program: PROGRAM, runner: r.world, desk: new StandInDesk(), sessions: watcher, pollMs: 10, retryMs: { first: 20, max: 100 }, isRoot: () => false })
  extra.push(again)
  await again.open()
  await watcher.wait((h) => h.some((n) => n.sessionId === sessionId && n.kind === "turn_began"), 30_000, "found at work")
  assert.equal(again.drives(sessionId), true)
  assert.ok(!watcher.heard.some((n) => n.kind === "turn_ended"))
  // Picking it up gives the same session, still at work.
  const p = await again.start({ folder: r.folder, caution: "ask", pickUp: sessionId, showInTerminal: false })
  assert.equal(p.sessionId, sessionId)
  assert.equal(watcher.count(sessionId, "turn_began"), 1)
  assert.equal((await again.stop(sessionId)).outcome, "done")
  assert.equal(watcher.kinds(sessionId).at(-1), "turn_ended:stopped:person")
})

test("Codex says things out of order (the answer after the turn's end, an item's end before its start, idle after the end): told right", LIMIT, async () => {
  const r = await make("order", { world: { standIn: { reorder: true } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.deepEqual(await r.codex.send(sessionId, "two steps", []), { outcome: "done" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  await sleep(50)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "step", "step", "turn_ended:done"])
  // A turn's late answer never opens it again; the next turn is its own.
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === 2)
  await sleep(50)
  assert.deepEqual(r.watcher.kinds(sessionId).slice(5), ["turn_began", "turn_ended:done"])
})

test("a slow Codex: every frame late, the same news in the same order", LIMIT, async () => {
  const r = await make("slow", { world: { standIn: { delayMs: 15 } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "pick fruit", [])
  const a = await r.desk.next(0)
  a.answer({ kind: "allow" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "step", "turn_ended:done"])
})

test("fast news: many turns one after another, each begun and ended once, in time order", LIMIT, async () => {
  const r = await make("fast")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  for (let i = 0; i < 10; i++) {
    await r.codex.send(sessionId, "hello", [])
    await r.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === i + 1)
  }
  assert.equal(r.watcher.count(sessionId, "turn_began"), 10)
  assert.equal(r.watcher.count(sessionId, "turn_ended"), 10)
  // Each turn's start is told no earlier than the last one's end (the watcher orders a session's claims by time).
  const turnNews = r.watcher.of(sessionId).filter((n) => n.kind === "turn_began" || n.kind === "turn_ended")
  for (let i = 1; i < turnNews.length; i++) assert.ok(turnNews[i]!.at >= turnNews[i - 1]!.at, `news ${i} went back in time`)
})

test("TS-150: before Codex reads a folder's settings they are looked at: at a start, a copy, a pick-up, and at a joining again that opens it anew", LIMIT, async () => {
  const NO = "Not started: this folder's Codex settings would send Codex elsewhere."
  let says: string | undefined = NO
  const looked: { folder: string; home?: string }[] = []
  const r = await make("ledaway", { codex: { look: async (x) => (looked.push(x), says) } })
  const begin = { folder: r.folder, caution: "ask" as const, showInTerminal: false }
  const refused = (e: unknown): boolean => e instanceof CodexRefused && e.why === "forbidden" && e.says === NO
  await assert.rejects(r.codex.start(begin), refused)
  await assert.rejects(r.codex.start({ ...begin, pickUp: "019b0000-0000-7000-8000-0000000000aa" }), refused)
  await assert.rejects(r.codex.start({ ...begin, branchOf: { sessionId: "019b0000-0000-7000-8000-0000000000aa" } } as never), refused)
  assert.deepEqual([sent(r.world.server, "thread/start").length, sent(r.world.server, "thread/resume").length, sent(r.world.server, "thread/fork").length], [0, 0, 0])
  assert.deepEqual(looked, [{ folder: r.folder }, { folder: r.folder }, { folder: r.folder }])

  says = undefined
  const { sessionId } = await r.codex.start(begin)
  assert.equal((await r.codex.send(sessionId, "hello", [])).outcome, "done")
  // The folder changes while it runs. Only the connection goes: Codex still has it open, with the settings it began with.
  says = NO
  r.world.server.dropConnections()
  await until(() => r.problems.some((p) => p.kind === "codex_joined_again"))
  assert.equal((await r.codex.send(sessionId, "again", [])).outcome, "done")
  // Codex itself went: it would open it with what the folder says now.
  r.world.server.live.delete(sessionId)
  r.world.server.dropConnections()
  await until(() => looked.length >= 6, 30_000)
  assert.deepEqual(await r.codex.send(sessionId, "and again", []), { outcome: "not_done", why: NO })
  says = undefined
  assert.equal((await r.codex.send(sessionId, "put right", [])).outcome, "done")
})
