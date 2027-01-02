import assert from "node:assert/strict"
import fs from "node:fs"
import { test } from "node:test"
import { RUNNER_NAME } from "../src/launch.ts"
import { watched } from "./kit/outside.ts"
import { after, anew, begin, endIt, givenTo, talked, there, world, type Bench } from "./kit/world.ts"

const LIMIT = { timeout: 60_000 }
/** As the asks' piece gives them while "always" is on and workflows are off (DESIGN §10.27, §10.30). */
const gated = {
  hooks: {
    PreToolUse: [{ matcher: "Agent|Task|Workflow", hooks: [{ type: "http", url: "http://127.0.0.1:1/gate", timeout: 10, onFailure: "block" }] }],
    SubagentStart: [{ hooks: [{ type: "http", url: "http://127.0.0.1:1/helper", timeout: 1 }] }],
    Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:1/hook", timeout: 1 }] }],
  },
  disableWorkflows: true,
}
async function gets(w: Bench, s: { pid: number }, on: boolean): Promise<void> {
  const argv = await givenTo(w, s)
  assert.equal(argv.filter((a) => a === "--settings").length, 1, "one file, not two")
  assert.deepEqual(JSON.parse(fs.readFileSync(after(argv, "--settings")!, "utf8")), { ...w.desk.settings, permissions: { deny: w.accounts.never } })
  const agents = after(argv, "--agents")
  assert.deepEqual(agents && JSON.parse(agents), on ? { [RUNNER_NAME]: { ...w.always.runner(), tools: ["Bash"] } } : undefined)
}

test("TS-130, TS-137: while \"always\" is on, every way a session starts or comes back gets the gate, the other hooks, workflows off, and the go-between", LIMIT, async (t) => {
  const w = await world(t)
  w.desk.settings = gated
  w.always.isOn = true
  let s = await talked(w, await begin(w), "Hello")
  await gets(w, s, true)
  assert.ok((await w.app.yes("session.restart", { sessionId: s.id })).ok, "started again")
  s = await anew(w, s)
  await gets(w, s, true)
  assert.ok((await w.app.ask("session.pick_up", { sessionId: (await endIt(w, s)).id })).ok, "picked up")
  await gets(w, await anew(w, s), true)
  const copy = await w.piece.copy(await watched(w), "d-phone")
  assert.ok(copy.ok, "copied")
  await gets(w, await there(w, (copy as { sessionId: string }).sessionId), true)
})

test("TS-137: turned off again, the next start has neither the gate nor the go-between", LIMIT, async (t) => {
  const w = await world(t)
  w.desk.settings = gated
  w.always.isOn = true
  const s = await talked(w, await begin(w), "Hello")
  w.always.isOn = false
  w.desk.settings = { hooks: { Stop: gated.hooks.Stop } }
  assert.ok((await w.app.yes("session.restart", { sessionId: s.id })).ok)
  await gets(w, await anew(w, s), false)
})

test("TS-130: inside a container there is no hook, no gate and no go-between, only the person's \"never\" rules", LIMIT, async (t) => {
  const w = await world(t)
  w.desk.settings = gated
  w.always.isOn = true
  assert.ok((await w.app.yes("session.start", { folder: w.folder, agent: "claude_code", caution: "skip_asking", sealed: { network: "internet_only", readFolders: [] } })).ok)
  const [p] = w.runner.ops("prepare")
  assert.deepEqual([p!.claudeArgs.includes("--settings"), p!.claudeArgs.includes("--agents"), JSON.stringify(p).includes("127.0.0.1:1")], [false, false, false])
  assert.deepEqual(p!.never, w.accounts.never)
})
