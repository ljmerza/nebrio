/**
 * The server stopped and started at every point of a story: whatever point, once all is quiet, every session is where
 * it would have been had the server never stopped.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { World, uuid } from "./helpers/world.ts"

const A = uuid(1) // Claude Code in a held terminal
const B = uuid(2) // Codex outside
const C = uuid(3) // a background job
const D = uuid(4) // taken off

type Step = (w: World, ctx: Record<string, string>) => Promise<void>

const STEPS: [string, Step][] = [
  ["claude starts in a held terminal", async (w, c) => {
    const f = await w.makeFolder("a")
    await w.claudeRunning(5001, A, f)
    c.a = await w.claudeConvo(A, f, { firstMessage: "Mend the gate" })
    w.terminal({ terminalId: "ta", pid: 5001, folder: f })
    const fd = await w.makeFolder("d")
    c.d = await w.claudeConvo(D, fd)
  }],
  ["its turn begins", async (w, c) => {
    await w.say(c.a, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    await w.processFile(5001, { sessionId: A, cwd: w.folder("a"), procStart: "35007", kind: "interactive", entrypoint: "cli", status: "busy", statusUpdatedAt: w.time.now })
    w.terminal({ terminalId: "ta", folder: w.folder("a"), screen: { kind: "box", working: true } })
  }],
  ["a helper starts", async (w, c) => {
    await w.say(c.a, { helpers: [{ helperId: "h", purpose: "Read", state: "running", startedAt: w.time.now, signOfLifeAt: w.time.now }] })
  }],
  ["the main turn ends, the helper runs", async (w, c) => {
    const t = w.time.now
    await w.say(c.a, { turn: { kind: "closed", startedAt: t - 5000, endedAt: t, how: "done" }, helpers: [{ helperId: "h", purpose: "Read", state: "running", startedAt: t - 3000, signOfLifeAt: t }] })
    await w.processFile(5001, { sessionId: A, cwd: w.folder("a"), procStart: "35007", kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: t })
    w.terminal({ terminalId: "ta", folder: w.folder("a"), screen: { kind: "box", working: false } })
  }],
  ["the helper ends", async (w, c) => {
    await w.say(c.a, { helpers: [{ helperId: "h", purpose: "Read", state: "succeeded", startedAt: w.time.now - 9000 }] })
  }],
  ["codex starts working outside", async (w, c) => {
    const f = await w.makeFolder("b")
    w.process({ pid: 6001, argv: ["codex"], cwd: f })
    c.b = await w.codexConvo(B, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
  }],
  ["codex finishes", async (w, c) => {
    await w.say(c.b, { turn: { kind: "closed", startedAt: w.time.now - 9000, endedAt: w.time.now, how: "done" } })
  }],
  ["a background job works", async (w, c) => {
    const f = await w.makeFolder("c")
    await w.claudeRunning(5003, C, f, { kind: "bg", jobId: "jc", status: "busy" })
    await w.job("jc", { state: "working", sessionId: C })
    c.c = await w.claudeConvo(C, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
  }],
  ["the job fails", async (w, c) => {
    await w.job("jc", { state: "failed", sessionId: C, detail: "Tests failed" })
    await w.say(c.c, { turn: { kind: "closed", startedAt: w.time.now - 9000, endedAt: w.time.now, how: "failed", failure: "Tests failed" } })
    w.kill(5003)
  }],
  ["one is taken off", async (w) => {
    await w.watcher.takeOff(D)
  }],
  ["the claude session's process exits", async (w) => {
    w.kill(5001)
    w.terminal({ terminalId: "ta", folder: w.folder("a"), ended: { at: w.time.now, exitCode: 0 } })
  }],
]

async function run(restartAfter: number | null): Promise<Record<string, unknown>> {
  const w = await World.make()
  try {
    const ctx: Record<string, string> = {}
    await w.start()
    for (const [i, [, step]] of STEPS.entries()) {
      await step(w, ctx)
      await w.advance(3_000)
      if (restartAfter === i) await w.restartServer()
    }
    await w.advance(60_000)
    const out: Record<string, unknown> = {}
    for (const id of [A, B, C, D]) {
      const s = w.app!.sessions.get(id)
      out[id] = s ? { state: s.state, place: s.place } : "not listed"
    }
    out.count = w.app!.sessions.size
    out.listed = w.watcher.list().length
    return out
  } finally {
    await w.close()
  }
}

test("the server stopped and started at every point of a story ends where the story ends", async () => {
  const want = await run(null)
  assert.deepEqual(want[A], { state: { kind: "at_rest", outcome: "done" }, place: "outside_terminal" })
  assert.deepEqual(want[B], { state: { kind: "at_rest", outcome: "done" }, place: "outside_terminal" })
  assert.deepEqual(want[C], { state: { kind: "at_rest", outcome: "failed", failure: { text: "Tests failed", cut: false, covered: false, cleaned: false } }, place: "background_job" })
  assert.equal(want[D], "not listed")
  assert.equal(want.count, 3)
  for (let i = 0; i < STEPS.length; i++) {
    const got = await run(i)
    assert.deepEqual(got, want, `restarted after "${STEPS[i][0]}"`)
  }
})

test("the server stopped and started in the middle of the turn: it shows the work going on (V-28)", async () => {
  const w = await World.make()
  try {
    const ctx: Record<string, string> = {}
    await w.start()
    for (const [, step] of STEPS.slice(0, 2)) {
      await step(w, ctx)
      await w.advance(3_000)
    }
    await w.stopServer()
    await w.advance(120_000) // down for two minutes; the agent keeps working
    await w.restartServer()
    assert.deepEqual(w.appState(A), { kind: "under_way", because: "main" })
    const restings = w.app!.events.filter((e) => e.type === "session_changed" && e.session.id === A && e.session.state.kind === "at_rest")
    assert.equal(restings.length, 0)
  } finally {
    await w.close()
  }
})
