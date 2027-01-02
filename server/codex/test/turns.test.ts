/**
 * Starting, sending, stopping: a plain turn as the recording shows it, sending while a turn runs (steer, and the blend
 * of an older Codex), stopping, model, effort, name, letting go.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LIMIT, rig, sent, until, type Rig } from "./kit.ts"

const rigs: Rig[] = []
async function make(tag: string, o: Parameters<typeof rig>[1] = {}): Promise<Rig> {
  const r = await rig(tag, o)
  rigs.push(r)
  return r
}
after(async () => {
  for (const r of rigs) await r.close()
})

test("a plain turn: began, turn_began, a step-less reply, turn_ended done, all handed to the watcher", LIMIT, async () => {
  const r = await make("plain")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.match(sessionId, /^[0-9a-f-]{36}$/)
  assert.equal(r.codex.drives(sessionId), true)
  const out = await r.codex.send(sessionId, "hello", [])
  assert.deepEqual(out, { outcome: "done" })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "turn end")
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
  const began = r.watcher.of(sessionId)[0]!
  assert.equal(began.agent, "codex")
  assert.equal(began.folder, r.folder)
  assert.equal(began.kind === "began" && began.model, "gpt-example")
  // The turn's start time is Codex's own (seconds, made milliseconds).
  const tb = r.watcher.of(sessionId)[1]!
  assert.ok(Math.abs(tb.at - Date.now()) < 5_000)
  // What was sent: the person's words as Codex takes them.
  const ts = sent(r.world.server, "turn/start")[0]!
  assert.deepEqual(ts.input, [{ type: "text", text: "hello", text_elements: [] }])
})

test("files go with the words: pictures by path, other files mentioned", LIMIT, async () => {
  const r = await make("files")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "look", ["/w/a.png", "/w/notes.md"])
  const ts = sent(r.world.server, "turn/start")[0]!
  assert.deepEqual(ts.input, [
    { type: "text", text: "look", text_elements: [] },
    { type: "localImage", path: "/w/a.png" },
    { type: "mention", name: "notes.md", path: "/w/notes.md" },
  ])
})

test("sending while a turn runs goes into it (turn/steer) and says queued", LIMIT, async () => {
  const r = await make("steer")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  const out = await r.codex.send(sessionId, "and then stop", [])
  assert.deepEqual(out, { outcome: "done", queued: true })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "turn end")
  const steer = sent(r.world.server, "turn/steer")[0]!
  assert.equal(typeof steer.expectedTurnId, "string")
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
})

test("an older Codex without turn/steer: a second turn/start, which Codex blends into the running turn", LIMIT, async () => {
  const r = await make("blend", { world: { cliVersion: "0.165.0", standIn: { features: { steer: false } } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  const out = await r.codex.send(sessionId, "and then stop", [])
  assert.deepEqual(out, { outcome: "done", queued: true })
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "turn end")
  assert.equal(sent(r.world.server, "turn/start").length, 2)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
})

test("stop: turn/interrupt, and the end Codex says is stopped by the person", LIMIT, async () => {
  const r = await make("stop")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_began"))
  assert.deepEqual(await r.codex.stop(sessionId), { outcome: "done" })
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:stopped:person"])
  // Stopping again, with no turn: nothing to do, and done.
  assert.deepEqual(await r.codex.stop(sessionId), { outcome: "done" })
  assert.equal(sent(r.world.server, "turn/interrupt").length, 1)
})

test("a turn that hits Codex's limit ends at a wall, not failed", LIMIT, async () => {
  const r = await make("wall")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hit wall", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "turn end")
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:wall"])
})

test("steps: what Codex does, in plain words (reading, editing)", LIMIT, async () => {
  const r = await make("steps")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "two steps", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"), 30_000, "turn end")
  const steps = r.watcher.of(sessionId).filter((n) => n.kind === "step")
  assert.equal(steps.length, 2)
  assert.deepEqual(
    steps.map((s) => s.kind === "step" && s.tool),
    ["shell", "edit"],
  )
})

test("model and effort: thread/settings/update now; with no turn running, from now", LIMIT, async () => {
  const r = await make("model")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false, model: "gpt-example", effort: "high" })
  const t = r.world.server.store.threads.get(sessionId)!
  assert.equal(t.effort, "high")
  assert.deepEqual(await r.codex.setModel(sessionId, "gpt-marten", "low"), { outcome: "done", turnUnderway: "follows" })
  assert.equal(t.model, "gpt-marten")
  assert.equal(t.effort, "low")
  const back = await r.codex.setModel(sessionId, null, null)
  assert.equal(back.outcome, "not_done")
})

test("model on an older Codex without thread/settings/update: goes with the next turn/start, and holds", LIMIT, async () => {
  const r = await make("model2", { world: { standIn: { features: { settingsUpdate: false } } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.equal((await r.codex.setModel(sessionId, "gpt-marten", null)).outcome, "done")
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.equal(sent(r.world.server, "turn/start")[0]!.model, "gpt-marten")
  await r.codex.send(sessionId, "hello", [])
  await until(() => sent(r.world.server, "turn/start").length === 2)
  assert.equal(sent(r.world.server, "turn/start")[1]!.model, undefined)
  assert.equal(r.world.server.store.threads.get(sessionId)!.model, "gpt-marten")
})

test("rename: thread/name/set; an older Codex without it says so plainly", LIMIT, async () => {
  const r = await make("name")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  assert.deepEqual(await r.codex.rename(sessionId, "Fruit"), { outcome: "done" })
  assert.equal(r.world.server.store.threads.get(sessionId)!.name, "Fruit")
  const r2 = await make("name2", { world: { standIn: { features: { nameSet: false } } } })
  const s2 = await r2.codex.start({ folder: r2.folder, caution: "ask", showInTerminal: false })
  const out = await r2.codex.rename(s2.sessionId, "Fruit")
  assert.equal(out.outcome, "not_done")
  assert.match(out.outcome === "not_done" ? out.why : "", /can't name/)
})

test("one MCP server of a session: what Codex's own list says, through all its pages; what it can't tell is never none", LIMIT, async () => {
  const entry = (name: string, runtimeStatus: string, more: object = {}) => ({ name, tools: {}, toolsError: null, runtimeStatus, ...more })
  const tools = { echo: { name: "echo", description: "Says back.", annotations: { readOnlyHint: true } }, wipe: { name: "wipe", annotations: { destructiveHint: true } }, plain: {} }
  const r = await make("servers", { world: { standIn: { toolServers: [
    entry("trees", "connected", { tools }), entry("shut", "disabled"), entry("gate", "authenticationRequired"), entry("odd", "of a newer version"), entry("half", "connected", { toolsError: "timed out" }),
  ] } } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const of = (name: string) => r.codex.toolServer(sessionId, name)
  assert.deepEqual(await of("trees"), { state: "connected", tools: [{ name: "echo", description: "Says back.", readOnly: true }, { name: "wipe", destructive: true }, { name: "plain" }] })
  assert.deepEqual([await of("shut"), await of("gate")], [{ state: "off", tools: [] }, { state: "needs_sign_in", tools: [] }])
  assert.deepEqual([await of("odd"), await of("half"), await of("nobody"), await r.codex.toolServer("not-here", "trees")], [null, null, null, null])
})

test("end: lets go (thread/unsubscribe), says left, and no longer drives it; Codex keeps the thread", LIMIT, async () => {
  const r = await make("end")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.deepEqual(await r.codex.end(sessionId), { outcome: "done" })
  assert.equal(r.codex.drives(sessionId), false)
  assert.equal(r.watcher.kinds(sessionId).at(-1), "left")
  assert.equal(sent(r.world.server, "thread/unsubscribe").length, 1)
  assert.ok(r.world.server.store.threads.has(sessionId))
  const out = await r.codex.send(sessionId, "more", [])
  assert.equal(out.outcome, "not_done")
})

test("background words go before the conversation without running the model (thread/inject_items)", LIMIT, async () => {
  const r = await make("bg")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false, background: "We were planting trees." })
  const t = r.world.server.store.threads.get(sessionId)!
  assert.deepEqual(t.injected, [{ type: "message", role: "user", content: [{ type: "input_text", text: "We were planting trees." }] }])
  assert.equal(t.turnStarts.length, 0)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new"])
})

test("a private server (no shared one): the same turn, over stdin/stdout", LIMIT, async () => {
  const r = await make("priv", { world: { sharedRunning: false, daemon: false } })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "hello", [])
  await r.watcher.wait((h) => h.some((n) => n.kind === "turn_ended"))
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
  assert.equal(r.world.privates.length, 1)
  assert.ok(fs.existsSync(path.dirname(r.world.socketPath)))
})

// ---- A limit is a wall --------------------------------------------------------------------------------------

test("a limit is known by Codex's machine word alone, in the turn's end or in the `error` before it; every other trouble is a failure, whatever its sentence says", LIMIT, async () => {
  const r = await make("limits")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const s = r.world.server
  let n = 0
  const turn = async (error: Record<string, unknown> | null, before?: { error: Record<string, unknown>; willRetry: boolean; of?: string }): Promise<string> => {
    const id = `turn-${++n}`
    const say = (method: string, params: Record<string, unknown>) => s.inject(sessionId, { method, params: { threadId: sessionId, ...params }, emittedAtMs: Date.now() })
    say("turn/started", { turn: { id, status: "inProgress", error: null } })
    if (before) say("error", { error: before.error, willRetry: before.willRetry, turnId: before.of ?? id })
    say("turn/completed", { turn: { id, status: "failed", error } })
    await r.watcher.wait(() => r.watcher.count(sessionId, "turn_ended") === n, 30_000, "turn end")
    return r.watcher.kinds(sessionId).at(-1)!
  }
  const limit = { message: "m", codexErrorInfo: "usageLimitExceeded" }
  const got = [
    await turn(limit),
    await turn({ message: "m", codexErrorInfo: "rateLimitExceeded" }),
    await turn({ message: "m", codexErrorInfo: { usageLimitExceeded: { resetsAt: 1 } } }),
    // Said in `error` only (the same trouble can be told twice, and the end's words can be missing).
    await turn(null, { error: limit, willRetry: false }),
  ]
  assert.deepEqual(got, Array(4).fill("turn_ended:wall"))
  const failed = [
    await turn(limit && { message: "You've hit your usage limit.", codexErrorInfo: null }),
    await turn({ message: "You've hit your usage limit." }),
    await turn({ message: "m", codexErrorInfo: "serverOverloaded" }),
    await turn({ message: "m", codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } } }),
    await turn({ message: "m", codexErrorInfo: "contextWindowExceeded" }),
    await turn(null),
    // One it tried again after, and one of another turn.
    await turn(null, { error: limit, willRetry: true }),
    await turn(null, { error: limit, willRetry: false, of: "turn-1" }),
  ]
  assert.deepEqual(failed, Array(8).fill("turn_ended:failed"))
  // Codex's sentence goes nowhere.
  assert.ok(!JSON.stringify([r.watcher.heard, r.problems]).includes("usage limit"))
})

test("a limit a helper reached isn't taken for its session's, and doesn't hide the session's own", LIMIT, async () => {
  const r = await make("limhelper")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "helpers", [])
  await r.watcher.wait(() => r.watcher.count(sessionId, "turn_ended") === 1, 30_000, "turn end")
  const helper = "01a275e4-9999-7000-8000-00000000beef"
  const say = (method: string, params: Record<string, unknown>) => r.world.server.inject(sessionId, { method, params: { threadId: sessionId, ...params }, emittedAtMs: Date.now() })
  const error = { message: "m", codexErrorInfo: "usageLimitExceeded" }
  say("turn/started", { turn: { id: "own", status: "inProgress", error: null } })
  say("error", { error, willRetry: false, turnId: "own" })
  say("error", { threadId: helper, error, willRetry: false, turnId: "helpers" })
  say("turn/completed", { turn: { id: "own", status: "failed", error: null } })
  await r.watcher.wait(() => r.watcher.count(sessionId, "turn_ended") === 2, 30_000, "turn end")
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:wall")
})

test("a limit reached while the connection was gone is told as a wall after joining again", LIMIT, async () => {
  const r = await make("limaway")
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  await r.codex.send(sessionId, "count slowly", [])
  await r.watcher.wait(() => r.watcher.count(sessionId, "turn_began") === 1, 30_000, "turn")
  const live = r.world.server.live.get(sessionId)!
  const a = live.active!
  r.world.server.dropConnections()
  a.stopped = true
  a.turn.status = "failed"
  a.turn.error = { message: "m", codexErrorInfo: "usageLimitExceeded" }
  live.active = undefined
  await r.watcher.wait(() => r.watcher.count(sessionId, "turn_ended") === 1, 30_000, "turn end")
  assert.equal(r.watcher.kinds(sessionId).at(-1), "turn_ended:wall")
})
