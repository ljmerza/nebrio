/**
 * What the hooks say of calls to MCP servers, told to the set of running calls (DESIGN §10.23): the beginning, the question, the yes and the end,
 * in any order, twice, or with one missing. And what a session's start says of the terminal and process it is in.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { AgentNote } from "../src/hooks/claude.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { callHook, FakeCalls, moved, TOOL } from "./helpers/calls.ts"
import { makeRig, type Rig, type RigOptions } from "./helpers/rig.ts"
import { flush, until } from "./helpers/world.ts"
import { hook } from "./helpers/hook-events.ts"

const SID = "df24ed20-e9f7-4f9d-a8b7-08d11a310d80"

async function withCalls(o: RigOptions, run: (rig: Rig, calls: FakeCalls) => Promise<void>): Promise<void> {
  const calls = new FakeCalls()
  const rig = await makeRig({ callsOut: calls, ...o })
  rig.sessions.add(SID)
  try {
    await run(rig, calls)
  } finally {
    await rig.close()
  }
}
const asksOf = (rig: Rig) => rig.sessions.get(SID)!.summary.asks as any[]
async function askOpen(rig: Rig, more: Record<string, unknown> = {}) {
  const had = asksOf(rig).length
  const call = rig.claude.call(callHook("PermissionRequest", SID, undefined, more))
  await until(() => asksOf(rig).length === had + 1, 30_000, "the ask")
  return { call, ask: asksOf(rig).at(-1)! }
}
const answer = (rig: Rig, ask: any, reply: unknown) => rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply, via: "app" })

test("the hook before a call tells its beginning, by the agent's own id, with server and tool and whose helper's; other tools aren't told; the step is told first", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  const order: string[] = []
  const hear = rig.sessions.hear.bind(rig.sessions)
  rig.sessions.hear = (n) => (order.push(n.kind), hear(n))
  const hearCall = calls.hearToolCall.bind(calls)
  calls.hearToolCall = (n) => (order.push(n.kind), hearCall(n))
  const body = callHook("PreToolUse", SID, "toolu_pear")
  assert.deepEqual((await rig.claude.send(body)).json, {})
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum", { agent_id: "a1b2" }))
  await rig.claude.send(hook("PreToolUse", SID, "Bash"))
  assert.deepEqual(calls.said(), [{ kind: "begins", callId: "toolu_pear", name: TOOL }, { kind: "begins", callId: "toolu_plum", name: TOOL, helperId: "a1b2" }])
  assert.equal(calls.news[0]!.agent, "claude_code")
  assert.equal(calls.news[0]!.sessionId, SID)
  assert.equal(calls.news[0]!.path, body.transcript_path)
  assert.deepEqual(order, ["step", "begins", "step", "begins", "step"])
}))

test("a question about a call holds it back, the phone's yes says from when it runs, its answer that it is over", { timeout: 60_000 }, () => withCalls({ manual: true }, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  const { call, ask } = await askOpen(rig)
  assert.deepEqual(calls.said().slice(1), [{ kind: "waits", callId: "toolu_pear" }])
  await rig.time!.advance(9_000)
  const yes = rig.clock.now()
  assert.ok((await answer(rig, ask, { kind: "allow_once" })).ok)
  await call.answer
  assert.deepEqual(calls.said().slice(2), [{ kind: "yes", callId: "toolu_pear" }])
  assert.equal(calls.news.at(-1)!.at, yes)
  await rig.time!.advance(4_000)
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_pear", { tool_response: [{ type: "text", text: "12 passed" }], duration_ms: 4_000 }))
  assert.deepEqual(calls.said().slice(3), [{ kind: "ended", callId: "toolu_pear", text: "12 passed" }], "the yes is told once")
}))

test("a no ends it, from the phone, at the terminal, or by the agent's own judgement", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  const a = await askOpen(rig)
  await answer(rig, a.ask, { kind: "refuse" })
  assert.deepEqual(calls.said().at(-1), { kind: "ended", callId: "toolu_pear" })
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  const b = await askOpen(rig)
  b.call.cut()
  await until(() => asksOf(rig).length === 0)
  assert.deepEqual(calls.said().at(-1), { kind: "ended", callId: "toolu_plum" })
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_quince"))
  await rig.claude.send(callHook("PermissionDenied", SID, "toolu_quince", { reason: "no" }))
  assert.deepEqual(calls.said().at(-1), { kind: "ended", callId: "toolu_quince" })
}))

test("a yes at a terminal nobody sees is told with the call's end, and by the agent's own measure of how long it ran; without one it isn't made up", { timeout: 60_000 }, () => withCalls({ manual: true }, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  await askOpen(rig)
  await rig.time!.advance(130_000)
  const end = rig.clock.now()
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_pear", { tool_response: [{ type: "text", text: moved("bk7x2m9q") }], duration_ms: 120_500 }))
  assert.equal(asksOf(rig).length, 0, "it ran, so somebody said yes")
  const [yes, over] = calls.news.slice(2)
  assert.deepEqual([yes!.kind, yes!.at], ["yes", end - 120_500])
  assert.deepEqual([over!.kind, (over as any).text], ["ended", moved("bk7x2m9q")], "with the sentence: whoever keeps the set sees that it was only moved")
  assert.equal(calls.news.length, 4, "and no second yes at the end, which would say that it began just now")

  for (const duration_ms of [undefined, "long", -4, 500_000]) {
    const from: number = calls.news.length
    await rig.claude.send(callHook("PreToolUse", SID, `toolu_x${from}`))
    await askOpen(rig)
    await rig.time!.advance(130_000)
    await rig.claude.send(callHook("PostToolUse", SID, `toolu_x${from}`, { tool_response: "ok", duration_ms }))
    assert.deepEqual(calls.said().slice(from).map((n) => n.kind), ["begins", "waits", "ended"], String(duration_ms))
  }
}))

test("the answer's first text goes along whatever its shape, cut short, and only of a good answer", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  const said = moved("bk7x2m9q")
  const shapes: [unknown, string | undefined][] = [
    [said, said], [[{ type: "text", text: said }, { type: "text", text: "more" }], said], [{ content: [{ type: "text", text: said }] }, said], [{ content: said }, said],
    [[{ type: "image", source: {} }, { type: "text", text: said }], undefined], [{ structured: { x: said } }, undefined], [undefined, undefined], [null, undefined], [7, undefined], [[], undefined],
  ]
  for (const [i, [tool_response, text]] of shapes.entries()) {
    await rig.claude.send(callHook("PostToolUse", SID, `toolu_${i}`, { tool_response }))
    assert.deepEqual(calls.said().at(-1), { kind: "ended", callId: `toolu_${i}`, ...(text !== undefined ? { text } : {}) }, JSON.stringify(tool_response)?.slice(0, 60))
  }
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_long", { tool_response: "x".repeat(100_000) }))
  assert.ok((calls.news.at(-1) as any).text.length <= 2_000)
  await rig.claude.send(callHook("PostToolUseFailure", SID, "toolu_f", { error: said, tool_response: said }))
  assert.deepEqual(calls.said().at(-1), { kind: "ended", callId: "toolu_f" })
}))

test("a task stopped by the agent's own tool is told as ended, for no notification follows; a stop that failed isn't", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  const stop = (event: "PostToolUse" | "PostToolUseFailure", more: Record<string, unknown>) => rig.claude.send(callHook(event, SID, "toolu_s", { tool_name: "TaskStop", tool_input: { task_id: "bk7x2m9q" }, ...more }))
  await stop("PostToolUseFailure", { error: "Task bk7x2m9q is not running (status: completed)" })
  assert.deepEqual(calls.news, [])
  await stop("PostToolUse", { tool_response: { message: "Successfully stopped task: bk7x2m9q", task_id: "bk7x2m9q" } })
  await stop("PostToolUse", {})
  assert.deepEqual(calls.said(), [{ kind: "task_ended", taskId: "bk7x2m9q" }, { kind: "task_ended", taskId: "bk7x2m9q" }])
  await stop("PostToolUse", { tool_input: { task_id: 7 } })
  assert.equal(calls.news.length, 2)
}))

test("the hook at a stop hands on what runs in the background, whole, also when it is nothing; a list that is missing or can't be read whole says nothing", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  const stop = async (background_tasks: unknown, more: Record<string, unknown> = {}) => {
    calls.news.length = 0
    rig.sessions.heard.length = 0
    await rig.claude.send({ ...hook("Stop", SID), background_tasks, ...more })
    return calls.said()
  }
  const task = { id: "bk7x2m9q", type: "MCP task", status: "running", server: "tests", tool: "run_suite" }
  const shell = { id: "b7x2k9m4q", type: "shell", status: "running", description: "Long tests", command: "pytest -x" }
  assert.deepEqual(await stop([task, shell]), [{ kind: "tasks", tasks: [{ taskId: "bk7x2m9q", server: "tests", tool: "run_suite" }] }])
  assert.equal(rig.sessions.heard.at(-1)!.kind, "turn_ended")
  assert.deepEqual(await stop([shell]), [{ kind: "tasks", tasks: [] }])
  assert.deepEqual(await stop([]), [{ kind: "tasks", tasks: [] }])
  for (const status of ["completed", "failed", "killed", "stopped"]) assert.deepEqual(await stop([{ ...task, status }]), [{ kind: "tasks", tasks: [] }], status)
  assert.deepEqual(await stop([{ ...task, status: "finishing" }]), [{ kind: "tasks", tasks: [{ taskId: "bk7x2m9q", server: "tests", tool: "run_suite" }] }], "not known to be over")
  assert.deepEqual(await stop(undefined), [], "an older version: not said is not none")
  for (const bad of [{ ...task, id: 7 }, { ...task, server: undefined }, { ...task, tool: "" }]) assert.deepEqual(await stop([bad]), [], JSON.stringify(bad))
  assert.deepEqual(await stop([task], { agent_id: "a1", hook_event_name: "SubagentStop" }), [])
}))

test("TS-100, orders forced: an end before its beginning, everything twice, or one of them missing: the set hears each as it comes, and a late beginning is never tied to a new question", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  // The end overtakes the beginning.
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_pear", { tool_response: "ok" }))
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  // The same call once more, its own beginning first: the question is about this one.
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  const { ask } = await askOpen(rig)
  assert.deepEqual(calls.said().at(-1), { kind: "waits", callId: "toolu_plum" })
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  await answer(rig, ask, { kind: "allow_once" })
  assert.deepEqual(calls.said().at(-1), { kind: "yes", callId: "toolu_plum" })
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_plum", { tool_response: "ok" }))
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_plum", { tool_response: "ok" }))
  assert.deepEqual(calls.said().slice(-2), [{ kind: "ended", callId: "toolu_plum", text: "ok" }, { kind: "ended", callId: "toolu_plum", text: "ok" }])
  // No beginning was told: nobody can say which call is asked about, and nothing is guessed.
  const from = calls.news.length
  const b = await askOpen(rig, { tool_input: { suite: "pears" } })
  await answer(rig, b.ask, { kind: "allow_once" })
  assert.equal(calls.news.length, from)
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_quince", { tool_input: { suite: "pears" }, tool_response: "ok" }))
  assert.deepEqual(calls.said().slice(from), [{ kind: "ended", callId: "toolu_quince", text: "ok" }])
}))

test("a call broken off with its turn leaves nothing behind: the same call in the next turn is tied to its own question", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  await rig.claude.send({ ...hook("Stop", SID), hook_event_name: "Interrupt", source: "user" })
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  await askOpen(rig)
  assert.deepEqual(calls.said().at(-1), { kind: "waits", callId: "toolu_plum" })
}))

test("TS-100: a beginning told again after its question doesn't make the call one to be asked about: the same words asked by the next call are the next one's", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  const { ask } = await askOpen(rig)
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))
  await answer(rig, ask, { kind: "allow_once" })
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_plum"))
  await askOpen(rig)
  assert.deepEqual(calls.said().at(-1), { kind: "waits", callId: "toolu_plum" })
}))

test("the set failing costs the agent nothing, and without a set nothing is told", { timeout: 60_000 }, async () => {
  await withCalls({}, async (rig, calls) => {
    calls.hearToolCall = () => { throw new Error("orchard") }
    assert.deepEqual((await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))).json, {})
    const { call, ask } = await askOpen(rig)
    assert.ok((await answer(rig, ask, { kind: "allow_once" })).ok)
    assert.equal((await call.answer).json.hookSpecificOutput.decision.behavior, "allow")
    assert.ok(!rig.log.text().includes("orchard"))
  })
  const rig = await makeRig()
  try {
    assert.deepEqual((await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear"))).json, {})
    assert.ok(!("session.tool_call.stop" in rig.server.handlers), "nothing to serve it from")
  } finally {
    await rig.close()
  }
})

test("TS-99: nothing of what a call was given is told or logged; what it gave back only as the first text, for the agent's sentence", { timeout: 60_000 }, () => withCalls({}, async (rig, calls) => {
  await rig.claude.send(callHook("PreToolUse", SID, "toolu_pear", { tool_input: { q: "PEARSECRET" } }))
  const { ask } = await askOpen(rig, { tool_input: { q: "PEARSECRET" } })
  await answer(rig, ask, { kind: "allow_once" })
  await rig.claude.send(callHook("PostToolUse", SID, "toolu_pear", { tool_input: { q: "PEARSECRET" }, tool_response: [{ type: "text", text: "fine" }, { type: "text", text: "PEARSECRET" }] }))
  await rig.claude.send(callHook("PostToolUseFailure", SID, "toolu_plum", { tool_input: { q: "PEARSECRET" }, error: "PEARSECRET" }))
  assert.ok(!JSON.stringify(calls.news).includes("PEARSECRET"))
  assert.ok(!rig.log.text().includes("PEARSECRET"))
  assert.ok(!rig.log.text().includes("run_suite"))
}))

// ---------------------------------------------------------------------------------------------------------------------
// A session's start

const HERE = { "x-nebrio-berth": "h-orchard", "x-nebrio-agent-pid": "4242" }
const held = (o: Partial<HeldTerminal> = {}): HeldTerminal => ({ terminalId: "h-orchard", agent: "claude_code", pid: 4242, folder: "/w/orchard", startedAt: 1, cols: 80, rows: 24, screen: { kind: "starting" }, ...o })
const NOTE = "Nebrio note: an isolated session works in a container on one folder, with the internet but never the home network, and nothing in it asks."

async function started(note: Partial<AgentNote>, run: (rig: Rig, begin: (source?: string, headers?: Record<string, string>) => Promise<string | undefined>) => Promise<void>, terminal = held(), noInternet: () => boolean = () => false) {
  const rig = await makeRig({
    terminals: { list: () => [terminal], onChange: () => () => {}, tracker: () => undefined },
    agentNote: { on: () => true, text: () => NOTE, ...note }, hooks: { startCommand: () => "ask" }, agentsNoInternet: noInternet,
  } as RigOptions)
  try {
    await run(rig, async (source = "startup", headers = HERE) =>
      (await rig.claude.call({ ...hook("SessionStart", SID), source }, headers).answer).json.hookSpecificOutput?.additionalContext)
  } finally {
    await rig.close()
  }
}

test("the note is read at each start, not once: other words, the switch turned, or none for now", async () => {
  let text: string | null = "Nebrio note: one."
  let on = true
  await started({ text: () => text, on: () => on }, async (rig, begin) => {
    assert.equal(await begin(), "Nebrio note: one.")
    text = "Nebrio note: two."
    assert.equal(await begin(), "Nebrio note: two.")
    on = false
    assert.equal(await begin(), undefined)
    on = true
    for (const none of [null, "", "word ".repeat(111)]) {
      text = none
      assert.equal(await begin(), undefined)
      assert.equal(rig.server.tellsNote, false)
    }
    text = "Nebrio note: three."
    assert.equal(await begin("clear"), "Nebrio note: three.")
    assert.equal(rig.server.tellsNote, true)
  })
  await started({ text: () => { throw new Error("orchard") } }, async (rig, begin) => {
    assert.equal(await begin(), undefined)
    assert.ok(!rig.log.text().includes("orchard"))
  })
})

test("DESIGN §10.13: while agents may only start sessions without the internet, the note says so, from the next start on; not known: nothing that would be refused", async () => {
  let without = false
  await started({}, async (_rig, begin) => {
    assert.equal(await begin(), NOTE)
    without = true
    assert.equal(await begin(), NOTE.replace("with the internet but never the home network", "without the internet"))
  }, held(), () => without)
  await started({ text: () => NOTE.replace("with the internet, but", "with the internet,\nbut") }, async (_rig, begin) => {
    assert.equal(await begin(), undefined)
  }, held(), () => { throw new Error("x") })
})

test("a session's start says which process and terminal it is in, for calls in the background go along with that; only where the server holds the very process", async () => {
  const began = (rig: Rig) => rig.sessions.heard.filter((n) => n.kind === "began").at(-1)!
  await started({}, async (rig, begin) => {
    await begin("clear")
    assert.deepEqual([began(rig).pid, began(rig).terminalId, (began(rig) as any).how], [4242, "h-orchard", "cleared"])
    for (const headers of [{ ...HERE, "x-nebrio-agent-pid": "4243" }, { "x-nebrio-berth": "h-orchard" }, { ...HERE, "x-nebrio-berth": "h-other" }, {}] as Record<string, string>[]) {
      await begin("startup", headers)
      assert.deepEqual([began(rig).pid, began(rig).terminalId], [undefined, undefined], JSON.stringify(headers))
    }
  })
  for (const t of [held({ ended: { at: 2 } }), held({ agent: "codex" })]) await started({}, async (rig, begin) => {
    await begin()
    assert.deepEqual([began(rig).pid, began(rig).terminalId], [undefined, undefined])
  }, t)
  await flush()
})
