/**
 * Marked words are put into everything this part takes in, from the agent, a device, Codex, a file and a screen, with answers of every kind; then the
 * log is searched for them (SAFETY VS-19): it holds ids, words of its own and numbers.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { hook, type Event } from "./helpers/hook-events.ts"
import { makeRig } from "./helpers/rig.ts"
import { FakeTurned } from "./helpers/turned.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { CodexStandIn, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const MARK = "quincemark"
/** The same shape, with the mark in every string that isn't one of Claude Code's own words. */
const KEPT = new Set(["agent_id", "behavior", "destination", "hook_event_name", "session_id", "source", "status", "tool_name", "tool_use_id", "toolName", "type"])
function marked(v: unknown, key = ""): unknown {
  if (typeof v === "string") return KEPT.has(key) ? v : `${v} ${MARK}`
  if (Array.isArray(v)) return v.map((x) => marked(x, key))
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, marked(x, k)]))
  return v
}

test("VS-19: nothing of what anybody said, asked, answered, named or was refused is in the log", { timeout: 60_000 }, async () => {
  const typist = new FakeTypist()
  const codex = new CodexStandIn()
  const turned = new FakeTurned()
  const boom = () => Promise.reject(new Error(MARK))
  const rig = await makeRig({
    typist, codex, turned: { port: turned, program: () => `/w/${MARK}/nebrio` }, folders: { looksInto: boom }, changes: { beforeEdit: boom, notEdited: boom, sessionBegan: boom },
    agentNote: { text: () => `Nebrio note ${MARK}`, on: () => true, notFor: () => { throw new Error(MARK) } }, hooks: { startCommand: () => `ask ${MARK}` },
  })
  try {
    rig.sessions.add(SID, { terminalId: "t-1" })
    rig.sessions.add("cx", { agent: "codex", pid: 5 })
    codex.driven.add("cx")
    const asks = (sid = SID): any[] => rig.sessions.get(sid)!.summary.asks
    const say = (event: string, tool?: string, more: Event = {}) => rig.claude.send(marked(hook(event, SID, tool, more)))
    let id = 0
    // What only tells, of each kind and about each tool.
    for (const event of ["SessionStart", "SubagentStart", "SubagentStop", "UserPromptSubmit"]) await say(event, undefined, { agent_id: "h1", agent_type: "gardener", last_assistant_message: "x" })
    for (const tool of ["Bash", "Edit", "Read", "WebFetch", "Agent", "AskUserQuestion", "mcp__shed__open", MARK]) {
      for (const event of ["PermissionDenied", "PostToolUse", "PostToolUseFailure", "PreToolUse"]) await say(event, tool, { tool_use_id: `toolu_${id}` })
      id++
    }
    // Asked and answered, each way there is, with words of the person's own.
    const answers: [string, object][] = [
      ["Bash", { kind: "allow_once" }], ["Bash", { kind: "refuse", note: MARK }], ["Edit", { kind: "allow_once" }], ["ExitPlanMode", { kind: "keep_planning", note: MARK }],
      ["AskUserQuestion", { kind: "answer", answers: [{ questionId: "q0", chosen: [], freeWords: MARK }] }], ["AskUserQuestion", { kind: "decline" }], ["Bash", { kind: "allow_always", rule: MARK, scope: "project" }],
    ]
    for (const [tool, reply] of answers) {
      const call = rig.claude.call(marked(hook("PermissionRequest", SID, tool)))
      await until(() => asks().length === 1)
      const [ask] = asks()
      const got = await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply, via: "app" })
      if (!got.ok) await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: ask.answers.at(-1) }, via: "app" })
      if (asks().length > 0) call.cut()
      await until(() => asks().length === 0)
    }
    // The gate, also when it fails.
    turned.held.add(SID)
    for (const next of [{ kind: "outside", what: "helper", need: "docker", reason: MARK, task: MARK }, { kind: "denied", says: MARK }, () => { throw new Error(MARK) }] as FakeTurned["next"][]) {
      turned.next = next
      await rig.claude.gate(marked(hook("PreToolUse", SID, "Agent", { tool_use_id: `toolu_${id++}` })))
    }
    await say("Stop")
    turned.held.clear()
    // Messages: typed, kept, held back by left words, set for later, reworded, taken back, turned away.
    const send = (messageId: string, more: object = {}, sessionId = SID) => rig.app.request("message.send", { sessionId, messageId, text: `${MARK} ${messageId}`, attachments: [], ...more })
    await send("m-1")
    typist.words.set("t-1", MARK)
    await send("m-2")
    typist.words.clear()
    await send("m-3", { later: { kind: "next_rest" } })
    await send("m-4", { attachments: [{ kind: "server_file", path: `/w/${MARK}`, name: MARK }] })
    await rig.app.request("queue.hold", { sessionId: SID, messageId: "m-3" })
    await rig.app.request("queue.change", { sessionId: SID, messageId: "m-3", text: MARK })
    await rig.app.request("queue.remove", { sessionId: SID, messageId: "m-3" })
    codex.sendOutcome = { outcome: "not_done", why: MARK }
    await send("m-5", {}, "cx")
    codex.send = boom
    await send("m-6", {}, "cx")
    // Codex's own asks, and a menu.
    for (const more of [{ kind: "run", command: MARK, reason: MARK }, { kind: "tool_server", server: MARK, message: MARK }, { kind: "question", questions: [{ id: MARK, question: MARK }] }]) {
      rig.server.desk.agentAsked({ agent: "codex", sessionId: "cx", callId: `${MARK}-${id++}`, at: 1, ...more } as never, () => { throw new Error(MARK) }).gone("agent")
    }
    const menu = structuredClone((loadSample("session_changed~another-server-own-question").value as any).session.menu)
    delete menu.answersItself
    rig.sessions.set(SID, (_k, s) => (s.menu = { ...menu, question: { ...menu.question, text: MARK } }))
    await rig.app.request("menu.choose", { sessionId: SID, showingId: menu.showingId, press: { kind: "pick", index: 0 } })
    const list = await rig.app.request("refused.list", { sessionId: SID })
    assert.ok(list.ok.calls.length > 0)
    await rig.app.request("refused.let_through", { sessionId: SID, callId: list.ok.calls[0].id })
    await rig.app.request("session.stop", { sessionId: SID })
    // Nothing that can't be read either.
    await rig.claude.send(MARK)
    await say("SessionEnd")
    assert.ok(rig.log.lines.length > 30, `it logged ${rig.log.lines.length} lines`)
    assert.deepEqual(rig.log.lines.filter((l) => JSON.stringify(l).includes(MARK)), [])
  } finally {
    await rig.close()
  }
})
