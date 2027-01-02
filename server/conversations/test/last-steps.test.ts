/** What a helper or an agent program did last, for the list of what a session waits for: from the end of its own file (DESIGN §10.31). */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { LastSteps } from "../src/index.ts"
import { HISTORY_LIMITS } from "../src/limits.ts"
import { jsonl, tempDir } from "./helpers.ts"
import { Claude, Codex, put, sec } from "./work-lines.ts"

const LIMIT = { timeout: 60_000 }

async function world(name: string, f: (w: { steps: LastSteps; claude: string; codex: string }) => Promise<void>): Promise<void> {
  const d = await tempDir(name)
  try {
    const home = (n: string): string => path.join(d.dir, n)
    await f({ steps: new LastSteps({ homes: { claude: [home("claude")], codex: [home("codex")] } }), claude: path.join(home("claude"), "projects/-w-orchard"), codex: path.join(home("codex"), "sessions/2027/03/04") })
  } finally {
    await d.cleanup()
  }
}
const short = (text: string, more = {}) => ({ text, cut: false, covered: false, cleaned: false, ...more })

test("T-19.2 (the reader's half): an agent program's last step, as in session.awaited.answer, from its own conversation, of either agent", LIMIT, async () => {
  const things = (loadSample("session.awaited.answer").value as { ok: { things: { kind: string; last?: { text: string }; sessionId?: string }[] } }).ok.things
  const want = things.find((x) => x.kind === "agent_program")!
  await world("ls-program", async (w) => {
    const file = want.last!.text.replace("Edited ", "/w/orchard/")
    const c = new Claude().person("go", 0).say("Looking.", 1).call("e", "Edit", { file_path: file, old_string: "a", new_string: "b" }, 2)
    put(w.claude, "claude_code", c.lines, want.sessionId)
    assert.deepEqual(await w.steps.ofProgram("claude_code", want.sessionId!), { last: want.last, lastAt: sec(2), signAt: sec(2), turn: "under_way" })
    // A sign that it gets on comes with every line, the step stays the last one.
    put(w.claude, "claude_code", c.result("e", 5, "GAVE BACK", { filePath: file, structuredPatch: [] }).lines, want.sessionId)
    assert.deepEqual(await w.steps.ofProgram("claude_code", want.sessionId!), { last: want.last, lastAt: sec(2), signAt: sec(5), turn: "under_way" })

    const cx = new Codex().meta().start(0).item(1, { type: "AgentMessage", id: "m", content: [{ type: "Text", text: "The build stopped at bar 41.\nMore." }] })
    const id = "0199aaaa-0000-7000-8000-000000000001"
    put(w.codex, "codex", cx.lines, `rollout-2027-03-04T09-00-00-${id}`)
    assert.deepEqual(await w.steps.ofProgram("codex", id), { last: short("The build stopped at bar 41."), lastAt: sec(1), signAt: sec(1), turn: "under_way" })
    put(w.codex, "codex", cx.end(3).lines, `rollout-2027-03-04T09-00-00-${id}`)
    assert.equal((await w.steps.ofProgram("codex", id))!.turn, "done")
    assert.equal(await w.steps.ofProgram("codex", "nobody"), undefined)
    assert.equal(await w.steps.ofProgram("claude_code", "../../etc"), undefined)
  })
})

test("TS-144 (the reader's half): how the last turn stands is what the file says, and only a finished one is done", LIMIT, async () => {
  await world("ls-turns", async (w) => {
    let n = 0
    const turn = async (c: Claude): Promise<string> => {
      put(w.claude, "claude_code", c.lines, `t${++n}`)
      return (await w.steps.ofProgram("claude_code", `t${n}`))!.turn
    }
    const go = (): Claude => new Claude().person("go", 0)
    assert.equal(await turn(new Claude()), "not_known")
    assert.equal(await turn(go().say("I'll look.", 1)), "under_way")
    assert.equal(await turn(go().say("All done.", 1, "end_turn")), "done", "no line for the turn's end comes in a helper's file")
    assert.equal(await turn(go().say("All done.", 1, "end_turn").person("And now?", 2)), "under_way")
    assert.equal(await turn(go().say("I'll look.", 1, "tool_use")), "under_way")
    assert.equal(await turn(go().say("All done.", 1).end(2, 2000)), "done")
    assert.equal(await turn(go().say("Hm.", 1).interrupted(2)), "stopped")
    assert.equal(await turn(go().add("assistant", 1, { isApiErrorMessage: true, error: "server_error", message: { id: "e", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "API Error: 500" }] } })), "failed")
  })
})

test("TS-34: a helper's last step is covered, cleaned and cut, without a word of an output", LIMIT, async () => {
  await world("ls-helper", async (w) => {
    const at = put(w.claude, "claude_code", new Claude().person("go", 0).lines)
    const c = new Claude("h").person("do", 1).call("b", "Bash", { command: "deploy --token abc123 \u202eon" }, 2).result("b", 3, "PRINTED", { stdout: "PRINTED", stderr: "", interrupted: false })
    put(path.join(w.claude, "s/subagents"), "claude_code", c.lines, "agent-a1")
    put(path.join(w.claude, "s/subagents/workflows/wf_1"), "claude_code", new Claude("k").person("do", 1).say("Reading.", 4).lines, "agent-a2")
    assert.deepEqual(await w.steps.ofHelper(at, "a1"), { last: short("Ran deploy --token ⟦hidden⟧ ⟨U+202E⟩on", { covered: true, cleaned: true }), lastAt: sec(2), signAt: sec(3), turn: "under_way" })
    assert.deepEqual((await w.steps.ofHelper(at, "a2"))!.last, short("Reading."))
    assert.equal(await w.steps.ofHelper(at, "a3"), undefined)
  })
})

test("only the end of a large file is read, further back where one line fills it, and nothing again that hasn't changed", LIMIT, async () => {
  await world("ls-large", async (w) => {
    const big = (bytes: number): unknown => ({ type: "user", uuid: "big", timestamp: new Date(sec(5)).toISOString(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "none", content: "x".repeat(bytes) }] } })
    const c = new Claude().person("go", 0).say("Far back.", 1)
    const at = put(w.claude, "claude_code", [...c.lines, big(HISTORY_LIMITS.endBytes + 10)])
    assert.deepEqual((await w.steps.ofProgram("claude_code", "s"))!.last, short("Far back."))
    fs.appendFileSync(at.path, jsonl([big(HISTORY_LIMITS.wholeBytes)]))
    assert.deepEqual(await w.steps.ofProgram("claude_code", "s"), { turn: "not_known" }, "nothing that can be seen is said so")
    fs.appendFileSync(at.path, jsonl(new Claude("n").say("Near.", 9).lines))
    fs.utimesSync(at.path, 1000, 1000)
    const near = await w.steps.ofProgram("claude_code", "s")
    assert.deepEqual(near, { last: short("Near."), lastAt: sec(9), signAt: sec(9), turn: "under_way" })
    // The same size and time: the file isn't opened again.
    const fd = fs.openSync(at.path, "r+")
    fs.writeSync(fd, "~".repeat(100), fs.statSync(at.path).size - 100)
    fs.closeSync(fd)
    fs.utimesSync(at.path, 1000, 1000)
    assert.deepEqual(await w.steps.ofProgram("claude_code", "s"), near)
  })
})
