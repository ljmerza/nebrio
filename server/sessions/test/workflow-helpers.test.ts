/**
 * The helpers of a workflow, each with the workflow it belongs to (`runId`), from the journal beside the conversation;
 * and an account that was removed, on the card of a session that runs with it (`account.removed`).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { appendFile, mkdir, rm, symlink, truncate, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { SessionActivity } from "../../codec/src/index.ts"
import { sealedFromRecord } from "../src/sealed-records.ts"
import { sealedOf } from "../src/summary.ts"
import { inWorld, uuid, World } from "./helpers/world.ts"

const SEC = 1000
const MIN = 60 * SEC
type Json = any

const flow = (runId: string, o: Json = {}) => ({ runId, name: "mend-the-fence", stage: "Second coat", running: 1, done: 0, failed: 0, ...o })
const started = (key: string, agentId: string, o: Json = {}) => ({ type: "started", key, agentId, label: `label ${key}`, phase: "Second coat", ...o })
const result = (key: string, agentId: string) => ({ type: "result", key, agentId, result: "Nine boards painted. ghp_secretresult" })
/** A line nobody has seen the agent write. It says nothing of how its helper stands. */
const neverSeen = (key: string, agentId: string) => ({ type: "a_later_word", key, agentId, error: "stopped" })

async function atWork(w: World, said: Json = {}) {
  const id = uuid(1)
  const f = await w.makeFolder("p")
  await w.claudeRunning(5001, id, f, { status: "busy" })
  const path = await w.claudeConvo(id, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" }, ...said })
  const runDir = (run: string) => join(dirname(path), id, "subagents", "workflows", run)
  return {
    id, f, path, runDir,
    async write(run: string, lines: Json[], raw = "") {
      await mkdir(runDir(run), { recursive: true })
      await appendFile(join(runDir(run), "journal.jsonl"), lines.map((l) => `${JSON.stringify(l)}\n`).join("") + raw)
    },
    async helperFile(run: string, agentId: string, at = w.time.now) {
      await mkdir(runDir(run), { recursive: true })
      const file = join(runDir(run), `agent-${agentId}.jsonl`)
      await writeFile(file, "{}\n")
      await utimes(file, at / 1000, at / 1000)
      return file
    },
  }
}
const activity = (w: World, id = uuid(1)): SessionActivity | undefined => w.app!.activity.get(id)
const shown = (w: World) => (activity(w)?.helpers ?? []).map((h) => [h.helperId, h.runId, h.state, h.purpose.text])

test("session_activity~helpers-of-a-workflow: the helper of a workflow says which, one that another helper began doesn't", () =>
  inWorld(async (w) => {
    const want = (loadSample("session_activity~helpers-of-a-workflow").value as Json).activity as SessionActivity
    const t = w.time.now
    const s = await atWork(w, {
      tokensWritten: want.tokensWritten,
      todo: { now: want.todo!.now!.text, next: want.todo!.next.map((x: any) => x.text), later: 0 },
      open: [{ callId: "c", tool: "Read", summary: want.doing!.text, startedAt: t }],
      helpers: want.helpers.map((h) => ({ helperId: h.helperId, purpose: h.purpose.text, startedAt: t, signOfLifeAt: t, state: h.state, tokens: h.tokens, ...(h.parent ? { parent: h.parent } : {}) })),
      workflows: want.workflows,
    })
    // The journal has the id without `agent-` (PROTOCOL §11.17).
    await s.write("wf-31", [started("west-side/1", "b11")])
    await w.start()
    await w.advance(1_100)
    for (const h of want.helpers) if (h.doing) w.news({ agent: "claude_code", sessionId: s.id, kind: "step", tool: "Grep", summary: h.doing.text, helperId: h.helperId, pid: 5001 })
    await w.advance(1_100)
    const at = (a: SessionActivity) => ({ ...a, stepStartedAt: 0, helpers: a.helpers.map((h) => ({ ...h, startedAt: 0 })) })
    assert.deepEqual(at(activity(w)!), at(want))
  }))

test("a workflow's helpers nobody else lists come from its journal: at work, done; two with the same step are two", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_1", { running: 2, done: 1, failed: 1 })] })
    await s.write("wf_1", [{ type: "launched" }, started("a", "a1"), started("b", "a2"), started("c", "a3"), started("d", "a4"), result("a", "a1"), neverSeen("b", "a2"), started("c", "a5")])
    for (const a of ["a1", "a2", "a3", "a4", "a5"]) await s.helperFile("wf_1", a, w.time.now - 1000)
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(shown(w), [
      ["a1", "wf_1", "succeeded", "label a"], ["a2", "wf_1", "running", "label b"], ["a3", "wf_1", "running", "label c"], ["a4", "wf_1", "running", "label d"], ["a5", "wf_1", "running", "label c"],
    ])
    assert.ok(!JSON.stringify(w.app!.events).includes("ghp_secretresult"), "what a helper answered is kept nowhere")
    // The journal grows, in the middle of a line too.
    const line = JSON.stringify(result("d", "a4"))
    await s.write("wf_1", [], line.slice(0, 20))
    await w.advance(6 * SEC)
    assert.equal(shown(w)[3][2], "running")
    await s.write("wf_1", [], `${line.slice(20)}\n`)
    await w.advance(7 * SEC)
    assert.equal(shown(w)[3][2], "succeeded")
  }))

test("a second helper for a step doesn't end the first: each ends by its own line", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_1", { running: 1 })] })
    await s.write("wf_1", [started("a", "a1"), started("a", "a2")])
    await s.helperFile("wf_1", "a1", w.time.now - 1000)
    await s.helperFile("wf_1", "a2")
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(shown(w).map((h) => h[2]), ["running", "running"], "both are at work")
    await s.write("wf_1", [result("a", "a1")])
    await w.advance(7 * SEC)
    assert.deepEqual(shown(w).map((h) => h[2]), ["succeeded", "running"])
    await s.write("wf_1", [{ type: "failed", key: "a", agentId: "a2", error: "stopped" }])
    await w.advance(7 * SEC)
    assert.deepEqual(shown(w).map((h) => h[2]), ["succeeded", "failed"], "as the recorded line for one that failed says")
  }))

test("a workflow's helper without a file of its own has no beginning: when the server first read of it is none", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_1", { running: 2 })] })
    await s.write("wf_1", [started("a", "a1"), started("b", "a2")])
    const at = w.time.now - 1000
    await s.helperFile("wf_1", "a2", at)
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(activity(w)!.helpers.map((h) => [h.helperId, "startedAt" in h, h.state]), [["a1", false, "running"], ["a2", true, "running"]])
  }))

test("without a journal, or with one that says nothing right, every helper is as it was and none is invented", () =>
  inWorld(async (w) => {
    const helper = { helperId: "h1", purpose: "Look", startedAt: w.time.now, signOfLifeAt: w.time.now, state: "running" }
    const s = await atWork(w, { helpers: [helper], workflows: [flow("wf_none"), flow("wf_bad"), flow("../../../../x"), flow("x".repeat(150))] })
    await s.write("wf_bad", [null, 5, [], { type: "started" }, { type: "started", key: "k", agentId: 4 }, { type: "started", key: "k", agentId: "../../etc" }, { type: "started", key: "k", agentId: "" }, result("k", "never-begun")], "{half\n")
    await s.write("x".repeat(150), [started("k", "a1")]) // the message has no room for that id: it would cost the whole activity
    await w.start()
    await w.advance(10 * SEC)
    assert.deepEqual(shown(w), [["h1", undefined, "running", "Look"]])
  }))

test("TS-15: a journal that is a link to a sign-in, or no plain file, is never opened", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_link"), flow("wf_dir")] })
    const signIn = join(w.claude, ".credentials.json")
    await writeFile(signIn, `${JSON.stringify(started("k", "fromsignin"))}\n`)
    await mkdir(s.runDir("wf_link"), { recursive: true })
    await symlink(signIn, join(s.runDir("wf_link"), "journal.jsonl"))
    await mkdir(join(s.runDir("wf_dir"), "journal.jsonl"), { recursive: true })
    await w.start()
    await w.advance(10 * SEC)
    assert.deepEqual(shown(w), [])
  }))

test("the program gone, one that is silent too long ended nobody knows how; a sign of life in its file counts", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_1", { running: 2 })] })
    await s.write("wf_1", [started("a", "a1"), started("b", "a2")])
    await s.helperFile("wf_1", "a1")
    await s.helperFile("wf_1", "a2")
    await w.start()
    await w.advance(5 * MIN)
    await s.helperFile("wf_1", "a2")
    await w.advance(40 * SEC)
    assert.deepEqual(shown(w).map((h) => h[2]), ["running", "running"], "its program lives: a long step is silent too")
    w.kill(5001)
    await w.advance(10 * SEC)
    assert.deepEqual(shown(w).map((h) => h[2]), ["ended_unknown", "running"])
    await w.advance(5 * MIN)
    assert.ok(!shown(w).some((h) => h[2] === "running"))
  }))

test("a workflow that is over keeps no session at work, though a helper of its journal was never said to end; the board lists what it did before", () =>
  inWorld(async (w) => {
    const t = w.time.now
    const s = await atWork(w, { turn: { kind: "closed", startedAt: t - 2000, endedAt: t - 1000, how: "done" }, workflows: [flow("wf_1", { running: 0, done: 2 })] })
    await w.processFile(5001, { sessionId: s.id, cwd: s.f, procStart: String(5001 * 7), kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: t })
    await s.write("wf_1", [started("a", "a1")])
    await s.helperFile("wf_1", "a1")
    await w.start()
    await w.advance(3 * SEC)
    assert.deepEqual(shown(w), [["a1", "wf_1", "running", "label a"]])
    assert.equal((w.app!.sessions.get(s.id)!.state as Json).kind, "at_rest")
    assert.deepEqual(w.watcher.under(s.id)!.helpers, [])
  }))

test("a journal written anew or shorter is read anew; a workflow that is gone from the conversation takes its helpers with it", () =>
  inWorld(async (w) => {
    const s = await atWork(w, { workflows: [flow("wf_1")] })
    await s.write("wf_1", [started("a", "a1"), started("b", "a2")])
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(shown(w).map((h) => h[0]), ["a1", "a2"])
    await truncate(join(s.runDir("wf_1"), "journal.jsonl"))
    await s.write("wf_1", [started("a", "a9")])
    await w.advance(7 * SEC)
    assert.deepEqual(shown(w).map((h) => h[0]), ["a9"])
    await rm(s.runDir("wf_1"), { recursive: true })
    await w.advance(7 * SEC)
    assert.deepEqual(shown(w).map((h) => h[0]), ["a9"], "what was read stands")
    await w.say(s.path, { workflows: [] })
    await w.advance(2 * SEC)
    assert.deepEqual(shown(w), [])
  }))

test("T-12.5, session_changed~account-taken-off: a card says that its session's account was removed, and only then", () =>
  inWorld(async (w) => {
    const work = await w.addAccount("ac-2", "Work")
    const f = await w.makeFolder("p2")
    await w.claudeRunning(5002, uuid(2), f, { status: "busy" }, work)
    await w.claudeConvo(uuid(2), f, { stirredAt: w.time.now }, { home: work })
    await w.start()
    await w.advance(1_100)
    assert.deepEqual(w.app!.sessions.get(uuid(2))!.account, { accountId: "ac-2", name: "Work" })
    w.accounts.set("ac-2", { removed: true })
    await w.advance(3_100)
    assert.deepEqual(w.app!.sessions.get(uuid(2))!.account, { accountId: "ac-2", name: "Work", removed: true })
    w.accounts.set("ac-2", { removed: false })
    await w.advance(3_100)
    assert.deepEqual(w.app!.sessions.get(uuid(2))!.account, { accountId: "ac-2", name: "Work" }, "added again")
  }))

test("an isolated session's image is one the contract has, or not said; names left out of its work have nothing hidden in them", () => {
  const rec = (o: Json) => sealedOf(sealedFromRecord({ network: "maker_only", ...o }, 1)!)
  assert.equal(rec({ image: "small" })!.image, "small")
  assert.equal(rec({ image: "with_tools" })!.image, "with_tools")
  for (const image of ["huge", 5, null, {}]) assert.ok(!("image" in rec({ image })!), String(image))
  const kept = { kind: "kept", files: 1, bytes: 1, at: 1, keptUntil: 2 }
  const left = rec({ leftWork: { ...kept, leftOut: [".env", "\u202Ea\nb", 7, ...Array.from({ length: 60 }, (_, i) => `f${i}`)] } })!.leftWork as Json
  assert.equal(left.leftOut.length, 50)
  assert.equal(left.leftOut[0], ".env")
  assert.ok(!/[\u202E\n]/.test(left.leftOut[1]))
  assert.ok(!("leftOut" in (rec({ leftWork: { ...kept, leftOut: "x" } })!.leftWork as Json)))
})
