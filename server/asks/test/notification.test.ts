/**
 * Answering and replying from a notification (PROTOCOL §10.5, SAFETY NS-11, NS-13): what may be said there at all, and that a Reply goes only while
 * nothing was said since. Typing by a stand-in or, where the order of keys matters, by the given typist in a real pseudo-terminal.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { assertSameMeaning, loadSample } from "../../codec/src/testing/index.ts"
import { ConversationFiles } from "../../conversations/src/conversations.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { terminalRig } from "./helpers/terminal-world.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, CodexStandIn, flush, refusal, removeDir, sleep, tempDir, until } from "./helpers/world.ts"
import { hook } from "./helpers/hook-events.ts"

const SID = "6b1f0e2a-orchard"
const T = "t-orchard"
const SHOWN = 1_797_238_400_000
const WORDS = "Yes, go ahead and open the pull request."

const said = (rig: Rig, at: number | undefined, sid = SID) =>
  rig.sessions.set(sid, (_k, s) => {
    if (at === undefined) delete s.lastReadableAt
    else s.lastReadableAt = at
  })

async function rigWithTerminal(o: Parameters<typeof makeRig>[0] = {}): Promise<{ rig: Rig; typist: FakeTypist }> {
  const typist = new FakeTypist()
  const rig = await makeRig({ typist: (stillShows) => ((typist.stillShows = stillShows), typist), ...o })
  rig.sessions.add(SID, { terminalId: T })
  said(rig, SHOWN)
  return { rig, typist }
}

const reply = (rig: Rig, messageId: string, more: Record<string, unknown> = {}, app = rig.app) =>
  app.request("message.send", { sessionId: SID, messageId, text: WORDS, attachments: [], via: "notification", ifStill: { lastReadableAt: SHOWN }, ...more })

const question = (over: Record<string, unknown> = {}) => ({ question: "Which branch?", header: "Branch", multiSelect: false, options: [{ label: "main" }, { label: "next" }, { label: "a new one" }], ...over })
const askQuestion = (questions: unknown[]) => ({ ...hook("PermissionRequest", SID, "Bash"), tool_name: "AskUserQuestion", tool_input: { questions }, permission_suggestions: undefined })
const askPlan = () => ({ ...hook("PermissionRequest", SID, "Bash"), tool_name: "ExitPlanMode", tool_input: { plan: "# Move the pump\n\n1. Drain it" }, permission_suggestions: undefined })

async function open(rig: Rig, body: unknown) {
  const call = rig.claude.call(body)
  await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
  const ask = rig.sessions.get(SID)!.summary.asks[0] as any
  const answer = (r: unknown, more: Record<string, unknown> = {}) => rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: r, via: "notification", ...more })
  return { call, ask, answer }
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers

test("NS-11: a question with one choice of three is answered from a notification, as the sample asks it", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    const { call, ask } = await open(rig, askQuestion([question()]))
    const { requestId: _r, ...sample } = loadSample("ask.answer.request~notification-choice").value as any
    const q = ask.questions[0].id
    const a = await rig.app.request("ask.answer", { ...sample, sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "answer", answers: [{ ...sample.reply.answers[0], questionId: q }] } })
    assert.equal(a.ok?.settled.outcome, "answered", JSON.stringify(a))
    assert.deepEqual((await call.answer).json.hookSpecificOutput.decision.updatedInput.answers, { "Which branch?": "next" })
  } finally {
    await rig.close()
  }
})

test("NS-11: a question that isn't one single choice of at most three is forbidden from a notification or the widget, and stays open", { timeout: 60_000 }, async () => {
  const cases: [string, unknown[]][] = [
    ["four options", [question({ options: ["a", "b", "c", "d"].map((label) => ({ label })) })]],
    ["several choices may be made", [question({ multiSelect: true })]],
    ["two questions, one of them answered", [question(), question({ question: "And the tag?" })]],
  ]
  for (const [name, questions] of cases) {
    const { rig } = await rigWithTerminal()
    try {
      const { call, ask, answer } = await open(rig, askQuestion(questions))
      const one = { kind: "answer", answers: [{ questionId: ask.questions[0].id, chosen: [0] }] }
      for (const via of ["notification", "widget"]) {
        const r = refusal(await answer(one, { via }))
        assert.equal(r.cause, "forbidden", `${name}, ${via}`)
        assertSameMeaning(r, (loadSample("ask.answer.answer~not-from-notification").value as any).refused)
      }
      assert.equal(rig.sessions.get(SID)!.summary.asks.length, 1, `${name}: still open`)
      call.cut()
    } finally {
      await rig.close()
    }
  }
})

test("NS-11: the answers a notification may never give are forbidden by this part itself, whatever reached it", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    const direct = (ask: any, r: any, via = "notification") => rig.server.handlers["ask.answer"]!({ type: "ask.answer", requestId: "r", sessionId: SID, askId: ask.id, digest: ask.digest, reply: r, via } as any, { deviceId: DEVICES.pixel } as any) as Promise<any>
    const q = await open(rig, askQuestion([question()]))
    const id = q.ask.questions[0].id
    for (const r of [
      { kind: "answer", answers: [{ questionId: id, chosen: [0], freeWords: "and the tag" }] },
      { kind: "answer", answers: [{ questionId: id, chosen: [], freeWords: "neither" }] },
      { kind: "answer", answers: [{ questionId: id, chosen: [0, 1] }] },
      { kind: "answer", answers: [{ questionId: id, chosen: [0] }, { questionId: id, chosen: [1] }] },
      { kind: "answer", answers: [] },
      { kind: "decline" },
      { kind: "allow_lookups" },
      { kind: "allow_always", rule: "Bash", scope: "everywhere" },
    ]) for (const via of ["notification", "widget"]) assert.equal(refusal((await direct(q.ask, r, via)) as any).cause, "forbidden", JSON.stringify(r))
    // The same from the app is judged as it always was.
    assert.equal(((await direct(q.ask, { kind: "answer", answers: [{ questionId: id, chosen: [], freeWords: "neither" }] }, "app")) as any).ok.settled.outcome, "answered")
    await q.call.answer
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 0)
    const p = await open(rig, askPlan())
    assert.equal(refusal((await direct(p.ask, { kind: "keep_planning", note: "first the drain" })) as any).cause, "forbidden")
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 1)
    p.call.cut()
  } finally {
    await rig.close()
  }
})

test("NS-11: a plan is approved, or kept planning without a note, from a notification", { timeout: 60_000 }, async () => {
  for (const [kind, behavior] of [["approve_plan", "allow"], ["keep_planning", "deny"]] as const) {
    const { rig } = await rigWithTerminal()
    try {
      const { call, answer } = await open(rig, askPlan())
      const a = await answer({ kind })
      assert.ok(a.ok, JSON.stringify(a))
      assert.equal((await call.answer).json.hookSpecificOutput.decision.behavior, behavior)
    } finally {
      await rig.close()
    }
  }
})

test("NS-12: from a notification a yes and a no go through as such and say from where; that a yes needs the unlocked phone is the app's", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    for (const [r, behavior] of [[{ kind: "allow_once" }, "allow"], [{ kind: "refuse" }, "deny"]] as const) {
      const { call, answer } = await open(rig, hook("PermissionRequest", SID, "Bash"))
      assert.ok((await answer(r)).ok)
      assert.equal((await call.answer).json.hookSpecificOutput.decision.behavior, behavior)
    }
  } finally {
    await rig.close()
  }
})

test("NS-14: an agent's options reach the app letter for letter, so that it can judge by them which may be a button; the line for a card has what hides or turns words made visible", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    const labels = ["Allow", "Approve plan", "Refuse \u202e"]
    const { ask } = await open(rig, askQuestion([question({ question: "Which \u202ebranch?", options: labels.map((label) => ({ label })) })]))
    assert.deepEqual(ask.questions[0].options.map((o: any) => o.label), labels)
    assert.ok(ask.short.cleaned && ask.short.text.includes("U+202E") && !ask.short.text.includes("\u202e"))
  } finally {
    await rig.close()
  }
})

test("NS-13: the question changed after the notification showed: the old answer is refused and nothing is answered", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    const first = await open(rig, askQuestion([question()]))
    const shown = first.ask
    first.call.cut()
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 0)
    const second = await open(rig, askQuestion([question({ question: "Which paper?", options: [{ label: "cream" }, { label: "white" }] })]))
    const r = { kind: "answer", answers: [{ questionId: shown.questions[0].id, chosen: [1] }] }
    assert.equal(refusal(await second.answer(r, { digest: shown.digest })).cause, "invalid", "another question under the button")
    assert.equal(refusal(await second.answer(r, { askId: shown.id, digest: shown.digest })).cause, "already_settled")
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 1, "still open")
    second.call.cut()
  } finally {
    await rig.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Reply

test("NS-13: a Reply goes when nothing was said since the notification, as the sample sends it", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const { requestId: _r, ...sample } = loadSample("message.send.request~from-notification").value as any
    const a = await rig.app.request("message.send", { ...sample, sessionId: SID })
    assert.equal(a.ok?.delivered, "typed", JSON.stringify(a))
    assert.deepEqual(typist.said.map((s) => s.text), [WORDS])
  } finally {
    await rig.close()
  }
})

test("NS-13: the agent said more since: moved_on, nothing typed or kept, no word of it in the log; from the box the same message goes", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    said(rig, SHOWN + 1)
    const r = refusal(await reply(rig, "m-1"))
    rig.sessions.set(SID, (_k, s) => (s.name.text = { ...s.name.text, text: "choirbook" }))
    assertSameMeaning(refusal(await reply(rig, "m-0")), (loadSample("message.send.answer~moved-on").value as any).refused)
    assert.equal(r.cause, "moved_on")
    assert.deepEqual(typist.said, [])
    assert.equal(rig.storage.kept.list().length, 0)
    assert.ok(!rig.log.text().includes("pull request"))
    const a = await reply(rig, "m-1", { via: "app", ifStill: undefined })
    assert.equal(a.ok?.delivered, "typed", JSON.stringify(a))
  } finally {
    await rig.close()
  }
})

test("NS-13, order forced: the agent speaks after the look and before the first key: moved_on, nothing typed", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    typist.during = () => said(rig, SHOWN + 5)
    assert.equal(refusal(await reply(rig, "m-1")).cause, "moved_on")
    assert.deepEqual(typist.said, [])
  } finally {
    await rig.close()
  }
})

test("NS-13 in a real terminal: the agent speaks while the typist waits for the screen: no key goes, and the box stays empty", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    said(t.rig, SHOWN)
    // Told by the typist's own first question: the reply is on its way, and then the agent speaks.
    let looks = 0
    const tracker = t.terminals.tracker(t.terminalId)!
    const settle = tracker.settle.bind(tracker)
    tracker.settle = async (ms) => {
      looks++
      const r = await settle(ms)
      said(t.rig, SHOWN + 9)
      return r
    }
    const r = refusal(await reply(t.rig, "m-1"))
    assert.equal(r.cause, "moved_on")
    assert.ok(looks > 0, "the typist had begun")
    await sleep(200)
    assert.ok(!t.drawn.events.some((e) => e.pasted !== undefined || e.sent !== undefined))
    assert.equal((t.terminals.get(t.terminalId)!.screen as any).words, undefined)
  } finally {
    await t.close()
  }
})

test("NS-13: the last words are read a moment after the Stop hook; a Reply in between waits for them", { timeout: 60_000 }, async () => {
  for (const more of [true, false]) {
    const { rig, typist } = await rigWithTerminal({ manual: true })
    try {
      await rig.claude.send(hook("Stop", SID))
      const answer = reply(rig, `m-${more}`)
      await flush()
      assert.equal(typist.said.length, 0, "not before what was said can have been read")
      if (more) said(rig, SHOWN + 100)
      await rig.time!.advance(1_000)
      const a = await answer
      if (more) assert.equal(refusal(a).cause, "moved_on")
      else assert.equal(a.ok?.delivered, "typed", JSON.stringify(a))
      assert.equal(typist.said.length, more ? 0 : 1)
    } finally {
      await rig.close()
    }
  }
})

test("NS-13: a question or menu open now wasn't in the notification: moved_on, and nothing is left waiting to go later", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const { answer } = await open(rig, hook("PermissionRequest", SID, "Bash"))
    assert.equal(refusal(await reply(rig, "m-ask")).cause, "moved_on")
    await answer({ kind: "refuse" })
    rig.sessions.set(SID, (_k, s) => (s.menu = { kind: "unreadable", showingId: "unreadable-6b1f" }))
    assert.equal(refusal(await reply(rig, "m-menu")).cause, "moved_on")
    rig.sessions.set(SID, (_k, s) => delete s.menu)
    typist.next = [{ outcome: "not_done", why: "stale" }]
    assert.equal(refusal(await reply(rig, "m-stale")).cause, "moved_on", "a menu that came up while typing began")
    assert.equal(rig.storage.kept.list().length, 0)
    await rig.server.idle()
    assert.deepEqual(typist.said, [])
  } finally {
    await rig.close()
  }
})

test("NS-13: behind messages that wait, a Reply isn't kept (its moment couldn't be kept with it): busy, the words stay with the app", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    typist.words.set(T, "somebody's words")
    const call = await open(rig, hook("PermissionRequest", SID, "Bash"))
    await rig.app.request("message.send", { sessionId: SID, messageId: "m-first", text: "first", attachments: [] })
    await call.answer({ kind: "refuse" })
    await rig.server.idle()
    const r = refusal(await reply(rig, "m-behind"))
    assert.deepEqual([r.cause, r.retry], ["busy", "no"])
    assert.deepEqual(rig.storage.kept.list(SID).map((m) => m.queued.messageId), ["m-first"])
  } finally {
    await rig.close()
  }
})

test("NS-13: the conversation the notification showed was cleared since: a Reply doesn't follow into the new one, an ordinary message does", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    rig.sessions.add("new-one", { terminalId: T })
    rig.sessions.set("new-one", (_k, s) => delete s.lastReadableAt)
    rig.sessions.moves.set(SID, { to: "new-one", how: "cleared", old: "still_there", at: Date.now() })
    assert.equal(refusal(await reply(rig, "m-r")).cause, "moved_on")
    // Also while the sessions' piece doesn't know the new one yet.
    rig.sessions.moves.set(SID, { to: "not-known-yet", how: "cleared", old: "still_there", at: Date.now() })
    assert.equal(refusal(await reply(rig, "m-r2")).cause, "moved_on")
    rig.sessions.moves.set(SID, { to: "new-one", how: "cleared", old: "still_there", at: Date.now() })
    const a = await rig.app.request("message.send", { sessionId: SID, messageId: "m-o", text: "hello", attachments: [] })
    assert.deepEqual([a.ok?.delivered, a.ok?.sessionId], ["typed", "new-one"])
    assert.deepEqual(typist.said.map((s) => s.text), ["hello"])
  } finally {
    await rig.close()
  }
})

test("NS-13: a finished session is picked up first; the Reply goes if still nothing was said, and comes back with its words if something was", { timeout: 60_000 }, async () => {
  for (const more of [false, true]) {
    const picked: string[] = []
    const { rig, typist } = await rigWithTerminal({ pickUp: async (id) => (picked.push(id), { ok: true }) })
    try {
      rig.sessions.set(SID, (k, s) => {
        delete k.terminalId
        s.control = "watches"
      })
      const a = await reply(rig, "m-p")
      assert.equal(a.ok?.delivered, "kept", JSON.stringify(a))
      assert.deepEqual(picked, [SID])
      if (more) said(rig, SHOWN + 50)
      rig.sessions.set(SID, (k, s) => {
        k.terminalId = T
        s.control = "types"
      })
      rig.server.desk.flush(SID)
      if (more) {
        const ev = await rig.app.waitFor((f) => f.type === "message_returned")
        assert.deepEqual([ev.messageId, ev.text], ["m-p", WORDS])
        assert.deepEqual(typist.said, [])
      } else {
        await until(() => typist.said.length === 1)
        assert.ok(!rig.app.frames.some((f) => f.type === "message_returned"))
      }
      await until(() => rig.storage.kept.list().length === 0)
    } finally {
      await rig.close()
    }
  }
})

test("NS-13: when the agent last spoke isn't known, nothing is sent; once it is, the same Reply goes", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    said(rig, undefined)
    const r = refusal(await reply(rig, "m-1"))
    assert.deepEqual([r.cause, r.retry], ["busy", "later"])
    assert.deepEqual(typist.said, [])
    said(rig, SHOWN)
    assert.equal((await reply(rig, "m-1")).ok?.delivered, "typed")
  } finally {
    await rig.close()
  }
})

test("NS-13: a Reply can't be set for later, and one that went is not sent twice when asked again", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const r = refusal(await reply(rig, "m-l", { later: { kind: "at", at: Date.now() + 60_000 } }))
    assert.deepEqual([r.cause, r.field], ["invalid", "later"])
    const a = await reply(rig, "m-1")
    said(rig, SHOWN + 60_000)
    // The answer was lost; by now the agent has answered it. The same message is told as it was, and typed once.
    assert.deepEqual((await reply(rig, "m-1")).ok, a.ok)
    assert.equal(typist.said.length, 1)
  } finally {
    await rig.close()
  }
})

test("NS-13: through Codex's server too: nothing goes once Codex said more", { timeout: 60_000 }, async () => {
  const codex = new CodexStandIn()
  const rig = await makeRig({ codex })
  try {
    rig.sessions.add(SID, { agent: "codex", pid: 9 })
    codex.driven.add(SID)
    said(rig, SHOWN + 1)
    assert.equal(refusal(await reply(rig, "m-1")).cause, "moved_on")
    assert.deepEqual(codex.sent, [])
    said(rig, SHOWN)
    assert.equal((await reply(rig, "m-2")).ok?.delivered, "typed")
  } finally {
    await rig.close()
  }
})

test("NS-13: a finished Codex session is picked up first; the Reply comes back with its words when Codex said more meanwhile", { timeout: 60_000 }, async () => {
  const codex = new CodexStandIn()
  const rig = await makeRig({ codex, pickUp: async () => ({ ok: true }) })
  try {
    rig.sessions.add(SID, { agent: "codex" })
    rig.sessions.set(SID, (k, s) => {
      delete k.terminalId
      s.control = "watches"
    })
    said(rig, SHOWN)
    const a = await reply(rig, "m-p")
    assert.equal(a.ok?.delivered, "kept", JSON.stringify(a))
    said(rig, SHOWN + 50)
    codex.driven.add(SID)
    rig.server.desk.flush(SID)
    const ev = await rig.app.waitFor((f) => f.type === "message_returned")
    assert.deepEqual([ev.messageId, ev.text], ["m-p", WORDS])
    assert.deepEqual(codex.sent, [])
  } finally {
    await rig.close()
  }
})

test("NS-13: the real reader moves lastReadableAt for the person's own words too, so words written at the terminal also stop a Reply", async () => {
  const dir = tempDir("reader")
  try {
    const file = path.join(dir, `${SID}.jsonl`)
    const line = (type: "assistant" | "user", uuid: string, timestamp: string, content: unknown) =>
      JSON.stringify({ parentUuid: null, isSidechain: false, type, uuid, timestamp, sessionId: SID, cwd: "/w/orchard", version: "2.1.347", userType: "external", message: type === "user" ? { role: "user", content } : { id: `msg_${uuid}`, role: "assistant", model: "claude-opus-4-1", type: "message", stop_reason: "end_turn", content } }) + "\n"
    fs.writeFileSync(file, line("user", "u1", "2026-08-01T10:00:00.000Z", "look at the pump") + line("assistant", "a1", "2026-08-01T10:00:05.000Z", [{ type: "text", text: "The pump is fine." }]))
    const reader = new ConversationFiles({} as never)
    const at = { agent: "claude_code", path: file, sessionId: SID } as never
    assert.equal((await reader.look(at))?.lastReadableAt, Date.parse("2026-08-01T10:00:05.000Z"))
    fs.appendFileSync(file, line("user", "u2", "2026-08-01T10:01:00.000Z", "and the valve?"))
    assert.equal((await new ConversationFiles({} as never).look(at))?.lastReadableAt, Date.parse("2026-08-01T10:01:00.000Z"))
  } finally {
    removeDir(dir)
  }
})
