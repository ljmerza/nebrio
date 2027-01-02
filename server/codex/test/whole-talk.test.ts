/**
 * A whole conversation played into a session held here, one frame after the other: what it becomes, and nothing more. And what is never understood.
 */
import { test, after } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { LIMIT, rig, sleep, until, type Rig } from "./kit.ts"
import { ALL, COMMAND_ASKED, COMPACT, EDIT_ASKED, END, GOES_ON, MADE, MADE_AT, QUESTION, START, WAITS, WALL, command, edit, item, request, substitute, type Frame } from "./stand-in/talk.ts"

const rigs: Rig[] = []
after(async () => {
  for (const r of rigs) await r.close()
})

/** One turn after the other, each with ids of its own. */
function turns(all: Frame[][]): Frame[] {
  return all.flatMap((t, i) => t.filter((f) => "method" in f).map((f) => substitute(f, new Map([[MADE.turn, MADE.turn.replace("a1", `b${i}`)], ["call_2", `call_${i}`]]))))
}

test("a whole conversation, played in order: the news and asks it makes, each once, with Codex's own times", LIMIT, async () => {
  const r = await rig("whole")
  rigs.push(r)
  r.desk.auto = (a) => (a.kind === "question" ? { kind: "answers", answers: { colour: ["Red"] } } : { kind: "allow" })
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const talk = turns([
    [...START(), ...END()],
    [...START(), item("started", command("inProgress")), WAITS, COMMAND_ASKED, GOES_ON, item("completed", command("completed")), ...END()],
    [...START(), item("started", edit("inProgress")), WAITS, { ...EDIT_ASKED, id: 1 }, GOES_ON, item("completed", edit("completed")), ...END()],
    [...START(), { ...QUESTION, id: 2 }, ...END()],
    WALL(),
    COMPACT(),
  ])
  for (const f of talk) {
    r.world.server.inject(sessionId, substitute(f, new Map([[MADE.thread, sessionId], [MADE.cwd, r.folder]])))
    await sleep(1)
  }
  await until(() => r.watcher.count(sessionId, "turn_ended") === 6)
  assert.deepEqual(r.desk.asks.map((a) => a.ask.kind), ["run", "edit", "question"])
  await until(() => r.world.server.allConns[0]!.received.filter((m) => !("method" in m)).length === 3)
  assert.deepEqual(r.world.server.allConns[0]!.received.filter((m) => !("method" in m)).map((m) => m.result), [{ decision: "accept" }, { decision: "accept" }, { answers: { colour: { answers: ["Red"] } } }])
  assert.deepEqual(r.watcher.kinds(sessionId), [
    "began:new", "turn_began", "turn_ended:done", "turn_began", "step", "turn_ended:done", "turn_began", "step", "turn_ended:done", "turn_began", "turn_ended:done", "turn_began", "turn_ended:wall", "turn_began", "began:condensed",
    "turn_ended:done",
  ])
  assert.ok(r.watcher.of(sessionId).slice(1).every((n) => n.at === MADE_AT))
})

test("an item, a notification and a request of a kind nobody knows: passed over, never allowed, and what comes after is understood", LIMIT, async () => {
  const r = await rig("odd")
  rigs.push(r)
  const { sessionId } = await r.codex.start({ folder: r.folder, caution: "ask", showInTerminal: false })
  const odd = [
    ...START(), item("started", { type: "timeMachine", id: "x", status: "inProgress", odd: [1, { a: null }] }), item("completed", { type: "timeMachine", id: "x" }), item("started", { id: 7 } as Frame), item("started", null as unknown as Frame),
    { method: "thread/dreams/updated", params: { threadId: MADE.thread, dreams: "marked-word" } }, { method: "item/started", params: null } as unknown as Frame, request("item/timeMachine/requestApproval", { itemId: "x", words: "marked-word" }), ...END(),
  ].filter((f) => "method" in f)
  for (const f of odd) r.world.server.inject(sessionId, substitute(f, new Map([[MADE.thread, sessionId]])))
  await until(() => r.watcher.count(sessionId, "turn_ended") === 1)
  assert.deepEqual(r.watcher.kinds(sessionId), ["began:new", "turn_began", "turn_ended:done"])
  assert.equal(r.desk.asks.length, 0)
  assert.ok(!JSON.stringify([r.problems, r.watcher.heard]).includes("marked-word"))
  assert.ok(!r.world.server.allConns[0]!.received.some((m) => JSON.stringify(m.result ?? null).includes("accept")))
  await r.codex.send(sessionId, "hello", [])
  await until(() => r.watcher.count(sessionId, "turn_ended") === 2)
})

test("every kind of notification and request in the made-up talk is one this part names, or one it passes over on purpose", () => {
  const src = path.join(import.meta.dirname, "../src/codex")
  const text = fs.readdirSync(src).map((f) => fs.readFileSync(path.join(src, f), "utf8")).join("\n")
  const OF_NO_CONCERN = new Set(["configWarning", "deprecationNotice", "item/agentMessage/delta", "thread/started", "thread/tokenUsage/updated"])
  const methods = new Set(ALL().flatMap((f) => (typeof f.method === "string" ? [f.method] : [])))
  assert.deepEqual([...methods].filter((m) => !text.includes(`"${m}"`) && !OF_NO_CONCERN.has(m)), [])
})
