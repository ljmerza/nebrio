import assert from "node:assert/strict"
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { FakeClock } from "../../clock/fake-clock.ts"
import { folder } from "../../folder.ts"
import { ClaudeConversation, ClaudeProcessFile, folderName, writeJob, writePlan, writeSettings } from "./conversation.ts"

const { call } = ClaudeConversation

function start(t: TestContext, more = {}) {
  const at = folder(t)
  const clock = new FakeClock()
  return { at, clock, c: new ClaudeConversation({ config: join(at, "config"), cwd: "/srv/app", clock, ...more }) }
}
const lines = (file: string): any[] => readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))

test("the chain: each line follows the one before it, a result its own call, and a rewind the message before", (t) => {
  const { c } = start(t)
  const one = c.prompt("one")
  c.says("first")
  c.turnEnded(1000)
  const before = c.parent
  const two = c.prompt("two")
  const a = call("Read", { file_path: "a" })
  const b = call("Read", { file_path: "b" })
  const reply = c.reply([a, b])
  assert.equal(new Set(lines(c.file).filter((l) => l.type === "assistant").map((l) => l.message.id)).size, 2)
  c.result(reply.lines[0], a.id, "a", "a")
  const second = c.result(reply.lines[1], b.id, "b", "b")
  assert.equal(lines(c.file).at(-1).parentUuid, reply.lines[1])
  const size = statSync(c.file).size
  c.backBefore(two)
  assert.equal(statSync(c.file).size, size, "nothing is written at that moment")
  c.prompt("two, asked better")
  assert.equal(lines(c.file).at(-1).parentUuid, before)
  c.backBefore(one)
  c.prompt("at the very start")
  assert.notEqual(lines(c.file).at(-1).parentUuid, null)
  assert.ok(second)
  assert.throws(() => c.backBefore("nothing"))
})

test("a compaction begins a new chain; /clear a new file; a fork copies; a resume goes on in the same file", (t) => {
  const { c } = start(t)
  c.prompt("one")
  const last = c.says("first")
  c.compact({ summary: "It was about dates." })
  const [boundary, summary] = lines(c.file).slice(-2)
  assert.deepEqual([boundary.parentUuid, boundary.logicalParentUuid, summary.parentUuid], [null, last, boundary.uuid])
  const size = statSync(c.file).size
  const next = c.clear()
  assert.notEqual(next.sessionId, c.sessionId)
  assert.match(lines(next.file)[1].message.content, /^<command-name>\/clear/)
  assert.equal(statSync(c.file).size, size)
  const copy = c.fork()
  assert.deepEqual(lines(copy.file).map((l) => l.forkedFrom.messageUuid), lines(c.file).map((l) => l.uuid))
  const again = ClaudeConversation.resume({ ...c.wishes, sessionId: c.sessionId })
  again.prompt("more")
  assert.equal(lines(c.file).at(-1).parentUuid, summary.uuid)
})

test("a helper's files stand beside the main one, and its end is told there", (t) => {
  const { c } = start(t)
  const h = c.helper({ description: "Check", prompt: "Look." })
  assert.equal(h.file, join(c.beside, "subagents", `agent-${h.agentId}.jsonl`))
  assert.match(h.agentId, /^a[0-9a-f]{16}$/)
  const meta = () => JSON.parse(readFileSync(h.file.replace(".jsonl", ".meta.json"), "utf8"))
  assert.deepEqual([meta().toolUseId, meta().finished], [h.toolUseId, false])
  const before = lines(c.file).length
  h.finish("All good.")
  assert.equal(meta().finished, true)
  const added = lines(c.file).slice(before)
  assert.deepEqual(added.map((l) => l.toolUseResult.status), ["completed"])
  assert.ok(lines(h.file).every((l) => l.isSidechain && l.sessionId === c.sessionId))
})

test("nothing is there before the first line; a line can come in halves; large files are quickly made", (t) => {
  const { c, at } = start(t)
  assert.equal(existsSync(c.file), false)
  const { text } = c.lineText({ type: "user", message: { role: "user", content: "half" } })
  c.raw(text.slice(0, 50))
  assert.throws(() => lines(c.file))
  c.raw(text.slice(50))
  assert.equal(lines(c.file).length, 1)
  c.many(2000, 200)
  assert.equal(lines(c.file).length, 6001)
  assert.equal(folderName("/home/priya/My Site.v2"), "-home-priya-My-Site-v2")
  const p = new ClaudeProcessFile({ config: join(at, "config"), pid: 424242, sessionId: c.sessionId, cwd: "/srv/app", clock: new FakeClock() })
  const recorded = new Set(["cwd", "entrypoint", "kind", "messagingSocketPath", "name", "nameSince", "nameSource", "peerFeatures", "peerProtocol", "pid", "pidDomain", "procStart", "sessionId", "startedAt", "status", "statusUpdatedAt", "updatedAt", "version"])
  assert.deepEqual(Object.keys(p.value).filter((k) => !recorded.has(k)), [])
  p.status("waiting")
  assert.equal(JSON.parse(readFileSync(p.file, "utf8")).status, "waiting")
  p.half()
  assert.throws(() => JSON.parse(readFileSync(p.file, "utf8")))
  p.remove()
  assert.equal(existsSync(p.file), false)
  assert.ok(existsSync(writeJob(at, "feedbeef", { state: "blocked" })) && existsSync(writePlan(at, "calm-river.md", "# Plan")) && existsSync(writeSettings(at, { hooks: {} })))
})
