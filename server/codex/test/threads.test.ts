/**
 * Picking up and copying threads, and the threads others run on the shared server (Codex's own terminal, an editor):
 * joined to see and drive them, never their settings changed; temporary and helper threads aren't sessions.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { WebSocket } from "ws"
import { CodexRefused } from "../src/codex/codex.ts"
import { LIMIT, rig, sent, sleep, until, type Rig } from "./kit.ts"

const rigs: Rig[] = []
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<Rig> {
  const r = await rig(tag, o)
  rigs.push(r)
  return r
}
const sockets: WebSocket[] = []
after(async () => {
  for (const s of sockets) s.terminate()
  for (const r of rigs) await r.close()
})

/** Another client on the shared server: say what it sends, and what it gets back. */
async function client(r: Rig, name = "codex-tui"): Promise<{ ws: WebSocket; got: Record<string, unknown>[]; call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> }> {
  const ws = new WebSocket("ws://localhost/rpc", { createConnection: () => net.createConnection({ path: r.world.socketPath }) })
  sockets.push(ws)
  const got: Record<string, unknown>[] = []
  ws.on("message", (d) => got.push(JSON.parse(String(d))))
  await new Promise((res, rej) => {
    ws.once("open", res)
    ws.once("error", rej)
  })
  let n = 0
  const call = async (method: string, params: Record<string, unknown>) => {
    const id = `c-${++n}`
    ws.send(JSON.stringify({ id, method, params }))
    await until(() => got.some((m) => m.id === id), 5_000, method)
    const m = got.find((x) => x.id === id)!
    if (m.error) throw new Error(JSON.stringify(m.error))
    return m.result as Record<string, unknown>
  }
  await call("initialize", { clientInfo: { name, version: "1" } })
  return { ws, got, call }
}

async function spokenTo(r: Rig): Promise<string> {
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.sessionId === sessionId && n.kind === "turn_ended"))
  await r.codex.end(sessionId)
  return sessionId
}

test("pick up: thread/resume with the caution, began picked_up, and driven from here", LIMIT, async () => {
  const r = await make("pick")
  const id = await spokenTo(r)
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false })
  assert.equal(sessionId, id)
  assert.equal(r.watcher.kinds(id).at(-1), "began:picked_up")
  assert.equal(r.codex.drives(id), true)
  assert.equal(sent(r.world.server, "thread/resume").at(-1)!.excludeTurns, true)
})

test("V-23 picking up twice at once (a double tap) gives one session", LIMIT, async () => {
  const r = await make("v23")
  const id = await spokenTo(r)
  const [a, b] = await Promise.all([
    r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false }),
    r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false }),
  ])
  assert.equal(a.sessionId, b.sessionId)
  assert.equal(sent(r.world.server, "thread/resume").length, 1)
  assert.equal(r.watcher.count(id, "began:picked_up"), 1)
  // And once more later: still one.
  await r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false })
  assert.equal(r.watcher.count(id, "began:picked_up"), 1)
})

test("V-24 picking up when the folder is gone is refused, saying the folder is gone; Codex is not asked", LIMIT, async () => {
  const r = await make("v24")
  const id = await spokenTo(r)
  const gone = path.join(r.dir, "gone")
  fs.mkdirSync(gone)
  fs.rmdirSync(gone)
  await assert.rejects(
    () => r.codex.start({ folder: gone, caution: "ask", pickUp: id, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "folder_gone" && /folder isn't there/.test(e.says),
  )
  assert.equal(sent(r.world.server, "thread/resume").length, 0)
})

test("picking up a thread nobody spoke to yet: refused as not yet (Codex has no rollout), in plain words", LIMIT, async () => {
  const r = await make("notyet")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.end(sessionId)
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", pickUp: sessionId, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "not_yet" && !/rollout/.test(e.says),
  )
})

test("copy (fork): a new thread up to a turn, with the caution chosen; the original stays", LIMIT, async () => {
  const r = await make("fork")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  for (let i = 0; i < 3; i++) {
    await r.codex.send(sessionId, "hello", [])
    await r.watcher.wait((h) => h.filter((n) => n.kind === "turn_ended").length === i + 1)
  }
  const turns = r.world.server.store.threads.get(sessionId)!.turns
  const copy = await r.codex.start({ folder: r.folder, caution: "read_only", branchOf: { sessionId, upTo: turns[1]!.id }, showInTerminal: false })
  assert.notEqual(copy.sessionId, sessionId)
  const t = r.world.server.store.threads.get(copy.sessionId)!
  assert.equal(t.turns.length, 2)
  assert.equal(t.forkedFromId, sessionId)
  assert.equal(t.sandboxPolicy.type, "readOnly")
  assert.equal(r.watcher.kinds(copy.sessionId)[0], "began:new")
  assert.equal(r.codex.drives(sessionId), true)
  assert.equal(r.codex.drives(copy.sessionId), true)
})

test("Codex not there: start refused as not ready, in plain words", LIMIT, async () => {
  const r = await make("nocodex", { world: { missing: true, sharedRunning: false } })
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "not_ready" && /There is no Codex on this computer/.test(e.says),
  )
  assert.deepEqual(await r.codex.ready(), { ready: false, says: "There is no Codex on this computer. Install it there first.", notThere: true })
})

test("a thread started in Codex's own terminal: joined when it changes, seen at work, and drivable; its settings left alone", LIMIT, async () => {
  const r = await make("others")
  await r.codex.open()
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder, sandbox: "read-only", approvalPolicy: "never" })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "count slowly" }] })
  await r.watcher.wait((h) => h.some((n) => n.sessionId === id && n.kind === "turn_began"), 30_000, "seen at work")
  assert.equal(r.codex.drives(id), true)
  const resume = sent(r.world.server, "thread/resume").find((p) => p.threadId === id)!
  assert.deepEqual([resume.sandbox, resume.approvalPolicy, resume.approvalsReviewer], [undefined, undefined, undefined])
  // Both see the same: the end of the turn.
  assert.deepEqual(await r.codex.stop(id), { outcome: "done" })
  await until(() => tui.got.some((m) => m.method === "turn/completed"))
  assert.equal(r.watcher.kinds(id).at(-1), "turn_ended:stopped:person")
})

test("threads already running on the shared server when this server starts are joined", LIMIT, async () => {
  const r = await make("loaded")
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "count slowly" }] })
  await r.codex.open()
  await r.watcher.wait((h) => h.some((n) => n.sessionId === id && n.kind === "turn_began"), 30_000, "joined")
  assert.equal(sent(r.world.server, "thread/loaded/list").length, 1)
})

test("temporary threads are not sessions: let go at once, and never joined again", LIMIT, async () => {
  const r = await make("ephem")
  await r.codex.open()
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder, ephemeral: true })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await until(() => sent(r.world.server, "thread/unsubscribe").some((p) => p.threadId === id))
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await sleep(50)
  assert.equal(r.codex.drives(id), false)
  assert.equal(r.watcher.of(id).length, 0)
  assert.equal(sent(r.world.server, "thread/resume").filter((p) => p.threadId === id).length, 1)
})

test("joinOthers off: threads others started are left alone", LIMIT, async () => {
  const r = await make("noothers", { codex: { joinOthers: false } })
  await r.codex.open()
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await sleep(100)
  assert.equal(r.codex.drives(id), false)
  assert.equal(sent(r.world.server, "thread/resume").length, 0)
})

test("a joined thread quiet for long is let go, and joined again when it next changes", LIMIT, async () => {
  const r = await make("idle", { codex: { idleLetGoMs: 200 } })
  await r.codex.open()
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await until(() => r.codex.drives(id), 30_000, "joined")
  await until(() => !r.codex.drives(id), 30_000, "let go")
  assert.ok(sent(r.world.server, "thread/unsubscribe").some((p) => p.threadId === id))
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await until(() => r.codex.drives(id), 30_000, "joined again")
})

test("V-2 helpers: each helper's start is a step with its id; the session's own turn end comes after both helpers ended", LIMIT, async () => {
  const r = await make("v2")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "helpers", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  const news = r.watcher.of(sessionId)
  const helperStep = news.find((n) => n.kind === "step" && n.helperId)
  assert.ok(helperStep && helperStep.kind === "step")
  assert.equal(helperStep.tool, "helper")
  const helperId = helperStep.helperId!
  const ended = news.filter((n) => n.kind === "helper_ended")
  assert.ok(ended.length >= 1)
  assert.ok(ended.every((n) => n.kind === "helper_ended" && n.helperId === helperId))
  const iEnded = news.findIndex((n) => n.kind === "helper_ended")
  const iTurn = news.findIndex((n) => n.kind === "turn_ended")
  assert.ok(iEnded < iTurn)
})

test("V-22 VS-8 picking up a thread joined from Codex's own terminal, where it skipped asking: it gets the caution chosen (ask)", LIMIT, async () => {
  const r = await make("pickjoined")
  await r.codex.open()
  const tui = await client(r)
  const started = await tui.call("thread/start", { cwd: r.folder, sandbox: "danger-full-access", approvalPolicy: "never" })
  const id = (started.thread as { id: string }).id
  await tui.call("turn/start", { threadId: id, input: [{ type: "text", text: "hello" }] })
  await until(() => r.codex.drives(id), 30_000, "joined")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false })
  assert.equal(sessionId, id)
  const t = r.world.server.store.threads.get(id)!
  assert.equal(t.sandboxPolicy.type, "readOnly")
  assert.equal(t.approvalPolicy, "on-request")
  // Asks before acting.
  const before = r.desk.asks.length
  await r.codex.send(id, "pick fruit", [])
  const a = await r.desk.next(before)
  a.answer({ kind: "refuse" })
})

test("VS-8 picking up as root with skip_asking is refused (forbidden), whether or not the thread is held already", LIMIT, async () => {
  const r = await make("pickroot", { codex: { isRoot: () => true } })
  const id = await spokenTo(r)
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "skip_asking", pickUp: id, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "forbidden",
  )
  await r.codex.start({ folder: r.folder, caution: "ask", pickUp: id, showInTerminal: false })
  await assert.rejects(
    () => r.codex.start({ folder: r.folder, caution: "skip_asking", pickUp: id, showInTerminal: false }),
    (e: unknown) => e instanceof CodexRefused && e.why === "forbidden",
  )
  assert.equal(r.world.server.store.threads.get(id)!.sandboxPolicy.type, "readOnly")
})
