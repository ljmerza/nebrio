/** What Claude Code's hooks ask and tell, over http as it calls them: who may call, what is answered when, and how an ask is settled. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { assertSameMeaning, loadSample } from "../../codec/src/testing/index.ts"
import { makeRig, HOOK_KEY } from "./helpers/rig.ts"
import { DEVICES, FakeClaude, refusal, sleep, until } from "./helpers/world.ts"
import { hook, permissionOf } from "./helpers/hook-events.ts"
import { HOOK_HELD_DAYS, HOOK_TIMEOUT_S, KEYS_STILL_MS, PERMISSION_TIMEOUT_S } from "../src/numbers.ts"
import { hookHttpHandler, startHookListener } from "../src/hooks/endpoint.ts"
import type { ClaudeHooks } from "../src/hooks/claude.ts"

const SID = "df24ed20-e9f7-4f9d-a8b7-08d11a310d80"

test("claudeSettings: every event by http, to an address that ends in its name and with the key in a header; a permission as long as it is held, a second for the rest; Interrupt only when the version knows it; null when off", { timeout: 60_000 }, async () => {
  let version: string | undefined = "2.1.334"
  let on = true
  const rig = await makeRig({ hooks: { claudeVersion: () => version, enabled: () => on } })
  try {
    const s = rig.server.desk.claudeSettings() as any
    assert.ok(s)
    const perm = s.hooks.PermissionRequest[0].hooks[0]
    assert.equal(perm.type, "http")
    assert.equal(perm.timeout, PERMISSION_TIMEOUT_S)
    assert.ok(perm.timeout * 1000 < 2 ** 31, "a timer set for longer goes off at once")
    assert.equal(s.askUserQuestionTimeout, "never")
    for (const [event, groups] of Object.entries<any>(s.hooks)) {
      assert.match(groups[0].hooks[0].url, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/v1/agent-event/${event}$`))
      assert.deepEqual(groups[0].hooks[0].headers, { Authorization: `Bearer ${HOOK_KEY}` })
      assert.ok(!groups[0].hooks[0].url.includes(HOOK_KEY), "Claude Code writes addresses into the conversation")
    }
    assert.equal(s.hooks.SessionStart, undefined, "Claude Code calls no address there: only a command")
    for (const e of ["PermissionDenied", "PostToolUse", "PreToolUse", "SessionEnd", "Stop", "StopFailure", "SubagentStart", "SubagentStop", "UserPromptSubmit"]) {
      assert.equal(s.hooks[e][0].hooks[0].timeout, HOOK_TIMEOUT_S, e)
    }
    assert.equal(s.hooks.Interrupt, undefined, "2.1.334 would stop at start on a warning")
    version = "2.1.335"
    assert.ok((rig.server.desk.claudeSettings() as any).hooks.Interrupt)
    version = undefined
    assert.equal((rig.server.desk.claudeSettings() as any).hooks.Interrupt, undefined, "not known: left out")
    on = false
    assert.equal(rig.server.desk.claudeSettings(), null)
  } finally {
    await rig.close()
  }
})

test("TS-138: the hooks' address is there only for this person's own programs that bring the key: anything else is answered as an address that isn't there", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    const body = hook("SessionStart", SID)
    const at = (url: string, headers: Record<string, string> = {}) => rig.claude.call(body, headers, url).answer
    const good = rig.claude.at(body)
    const base = new URL(good).origin
    const missing = await at(`${base}/nothing/here`)
    assert.deepEqual([missing.status, missing.json], [404, ""])
    const port = new URL(good).port
    const gate = `${base}/v1/agent-event/PreToolUse/gate`
    const bears = (key: string) => ({ authorization: `Bearer ${key}` })
    const no: [string, string, Record<string, string>][] = [
      ["no key", good, { authorization: "" }], ["another key", good, bears("k".repeat(32))], ["part of the key", good, bears(HOOK_KEY.slice(0, -1))], ["the key alone", good, { authorization: HOOK_KEY }],
      ["the key in the address", `${base}/v1/agent-event/${HOOK_KEY}/SessionStart`, { authorization: "" }], ["no event", `${base}/v1/agent-event`, {}], ["more behind it", `${good}/more`, {}],
      ["a web page", good, { origin: "https://pears.example" }], ["a page of this computer", good, { origin: `http://127.0.0.1:${port}` }], ["a page without a name", good, { origin: "null" }],
      ["a foreign host", good, { host: "pears.example" }], ["a name that leads here", good, { host: `pears.example:${port}` }], ["another port", good, { host: "127.0.0.1:1" }],
      ["the gate, another key", gate, bears("k".repeat(32))], ["the gate, a web page", gate, { origin: "https://pears.example" }],
    ]
    for (const [why, url, headers] of no) assert.deepEqual(await at(url, headers), missing, why)
    assert.equal(rig.sessions.heard.length, 0)
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) assert.equal((await at(good, { host })).status, 200, host)
    assert.equal(rig.sessions.heard.length, 2)
    assert.ok(!rig.log.text().includes(HOOK_KEY))
  } finally {
    await rig.close()
  }
})

test("TS-138: the same key from another user of this computer is refused, by the user the system gives for the calling socket", async () => {
  const taken: unknown[] = []
  const hooks = { take: async (b: unknown, out: { answer(j: object): boolean }) => (taken.push(b), void out.answer({})) } as unknown as ClaudeHooks
  const mine = process.getuid!()
  for (const [uid, status] of [[mine + 1, 404], [mine, 200]] as const) {
    const at = await startHookListener(hookHttpHandler(hooks, { key: HOOK_KEY, uid, log: () => {} }), { port: 0 })
    try {
      assert.equal((await new FakeClaude({ url: at.url, key: HOOK_KEY }).send(hook("SessionStart", SID))).status, status)
    } finally {
      await at.close()
    }
  }
  assert.equal(taken.length, 1)
})

test("a call that can't be read, or is larger than any file, gets no opinion; one that fails inside is passed over by Claude Code itself", async () => {
  const lines: { event: string }[] = []
  const hooks = { take: async (b: unknown, out: { answer(j: object): boolean }) => { if ((b as any)?.fail) throw new Error("orchard"); out.answer({ body: b === undefined }) } } as unknown as ClaudeHooks
  const at = await startHookListener(hookHttpHandler(hooks, { key: HOOK_KEY, maxBody: 200, log: (l) => void lines.push(l) }), { port: 0 })
  try {
    const raw = (body: string) => fetch(`${at.url}/Stop`, { method: "POST", body, headers: { authorization: `Bearer ${HOOK_KEY}` } })
    assert.deepEqual(await (await raw("{ not json")).json(), { body: true })
    assert.deepEqual(await (await raw(JSON.stringify("x".repeat(300)))).json(), { body: true })
    const failed = await raw('{"hook_event_name":"Stop","fail":true}')
    assert.deepEqual([failed.status, await failed.text()], [500, ""])
    assert.deepEqual(await (await raw('{"hook_event_name":"SessionEnd","fail":true}')).json(), { body: true }, "one event told as another")
    assert.deepEqual(lines.map((l) => l.event), ["hook_unreadable", "hook_too_large", "hook_misnamed"])
  } finally {
    await at.close()
  }
})

test("every event that only tells is answered at once with no opinion, and what it means reaches the sessions", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    const day = [
      hook("SessionStart", SID, undefined, { model: "claude-opus-5-5" }), hook("UserPromptSubmit", SID), hook("PreToolUse", SID, "Bash"), hook("PostToolUse", SID, "Bash"),
      hook("Notification", SID), hook("Stop", SID), hook("StopFailure", SID), hook("Interrupt", SID, undefined, { source: "user" }), hook("Interrupt", SID, undefined, { source: "session" }),
      hook("SubagentStop", SID, undefined, { agent_id: "a1" }), hook("SessionStart", SID, undefined, { source: "clear" }), hook("SessionStart", SID, undefined, { source: "compact" }), hook("SessionEnd", SID),
    ]
    for (const e of day) {
      const r = await rig.claude.send(e)
      assert.deepEqual([r.status, r.json], [200, {}], e.hook_event_name)
    }
    const heard = rig.sessions.heard.map(({ agent: _a, sessionId: _s, at: _t, path: _p, folder: _f, ...n }) => n)
    assert.deepEqual(heard, [
      { kind: "began", how: "new", model: "claude-opus-5-5" }, { kind: "turn_began" }, { kind: "step", tool: "Bash", summary: "Remove the notes" },
      { kind: "turn_ended", how: "done", tasks: [] }, { kind: "turn_ended", how: "failed" }, { kind: "turn_ended", how: "stopped", by: "person" }, { kind: "turn_ended", how: "stopped", by: "other_session" },
      { kind: "helper_ended", helperId: "a1" }, { kind: "began", how: "cleared" }, { kind: "began", how: "condensed" }, { kind: "left" },
    ])
    assert.deepEqual([rig.sessions.heard[0]!.sessionId, rig.sessions.heard[0]!.folder, rig.sessions.heard[0]!.path], [SID, "/w/orchard", `/w/projects/${SID}.jsonl`])
  } finally {
    await rig.close()
  }
})

test("a helper that fails or is stopped ends its own turn, never the main agent's", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    for (const e of [hook("StopFailure", SID, undefined, { agent_id: "a1", error: "rate_limit" }), hook("Interrupt", SID, undefined, { agent_id: "a2", source: "user" })]) {
      assert.deepEqual((await rig.claude.send(e)).json, {})
    }
    assert.deepEqual(rig.sessions.heard.map((n: any) => [n.kind, n.helperId]), [["helper_ended", "a1"], ["helper_ended", "a2"]])
  } finally {
    await rig.close()
  }
})

test("a slow or dead server never stops Claude Code: other hooks answer at once while a permission is held; a closed listener refuses at once", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const held = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => (rig.sessions.get(SID)?.summary.asks.length ?? 0) === 1)
    const t0 = Date.now()
    assert.deepEqual((await rig.claude.send(hook("Notification", SID))).json, {})
    assert.ok(Date.now() - t0 < 500)
    held.cut()
  } finally {
    await rig.close()
  }
  // Nothing listens any more: Claude Code's call fails at once (and it goes on as if there were no hook).
  await assert.rejects(rig.claude.send(hook("Stop", SID)))
})

test("a permission ask is held open, reaches the app's picture, and the phone's yes answers the hook (VS-1, NS-13: only a person's yes, to exactly what was shown)", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await rig.app.waitFor((f) => f.type === "session_changed" && f.session.id === SID && f.session.asks.length === 1)
    const ask = rig.app.sessions.get(SID)!.asks[0] as any
    assert.equal(ask.kind, "tool")
    assert.equal(ask.action.command, "rm notes.txt")
    assert.equal((rig.app.sessions.get(SID)!.state as any).kind, "asks_you")
    // Not answered yet: nothing goes back to Claude Code by itself.
    const raced = await Promise.race([call.answer.then(() => "answered"), sleep(300).then(() => "waiting")])
    assert.equal(raced, "waiting")
    const a = await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.equal(a.ok.settled.outcome, "allowed_once")
    assert.equal(a.ok.settled.by, "this_device")
    assert.equal(a.ok.settled.deviceName, "Priya's phone")
    assert.deepEqual((await call.answer).json, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } })
    const ev = await rig.app.waitFor((f) => f.type === "ask_settled" && f.askId === ask.id)
    assert.equal(ev.settled.by, "other_device")
    assert.equal(ev.settled.deviceName, "Priya's phone")
    await rig.app.waitFor((f) => f.type === "session_changed" && f.session.id === SID && f.session.asks.length === 0)
  } finally {
    await rig.close()
  }
})

test("ask.answer refusals: VS-4 a digest that isn't the open ask's is invalid; a reply not offered is invalid; NS-11 a lasting yes from a notification is forbidden; VS-10 look-ups only for look-only asks", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const body = hook("PermissionRequest", SID, "Bash")
    body.permission_suggestions = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm *" }], behavior: "allow", destination: "localSettings" }]
    const call = rig.claude.call(body)
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = rig.sessions.get(SID)!.summary.asks[0] as any
    const base = { sessionId: SID, askId: ask.id, digest: ask.digest, via: "app" }
    let r = refusal(await rig.app.request("ask.answer", { ...base, digest: "0".repeat(64), reply: { kind: "allow_once" } }))
    assert.equal(r.cause, "invalid")
    r = refusal(await rig.app.request("ask.answer", { ...base, reply: { kind: "approve_plan" } }))
    assert.equal(r.cause, "invalid")
    r = refusal(await rig.app.request("ask.answer", { ...base, via: "notification", reply: { kind: "allow_always", rule: "Bash(rm *)", scope: "project" } }))
    assert.equal(r.cause, "forbidden")
    r = refusal(await rig.app.request("ask.answer", { ...base, via: "widget", reply: { kind: "allow_always", rule: "Bash(rm *)", scope: "project" } }))
    assert.equal(r.cause, "forbidden")
    r = refusal(await rig.app.request("ask.answer", { ...base, reply: { kind: "allow_lookups" } }))
    assert.equal(r.cause, "invalid")
    r = refusal(await rig.app.request("ask.answer", { ...base, reply: { kind: "allow_always", rule: "Bash(curl *)", scope: "project" } }))
    assert.equal(r.cause, "invalid", "a rule that wasn't offered")
    // Still open after all that: none of them was an answer.
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 1)
    const ok = await rig.app.request("ask.answer", { ...base, reply: { kind: "allow_always", rule: "Bash(rm *)", scope: "session" } })
    assert.equal(ok.ok.settled.outcome, "allowed_always")
    const out = (await call.answer).json
    assert.deepEqual(out.hookSpecificOutput.decision.updatedPermissions, [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm *" }], behavior: "allow", destination: "session" }])
    // gone: settled ones are already_settled with who; never seen ones gone.
    const again = refusal(await rig.app.request("ask.answer", { ...base, reply: { kind: "allow_once" } }))
    assert.equal(again.cause, "already_settled")
    const gone = refusal(await rig.app.request("ask.answer", { ...base, askId: "ask-nothing", reply: { kind: "allow_once" } }))
    assert.equal(gone.cause, "gone")
    assertSameMeaning(gone, (loadSample("ask.answer.answer~gone").value as any).refused)
  } finally {
    await rig.close()
  }
})

test("VS-5: the terminal says no first (Claude Code closes the hook); the phone's allow is refused already_settled by the computer, as the sample", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = rig.sessions.get(SID)!.summary.asks[0] as any
    call.cut()
    const ev = await rig.app.waitFor((f) => f.type === "ask_settled" && f.askId === ask.id)
    assert.deepEqual({ outcome: ev.settled.outcome, by: ev.settled.by }, { outcome: "refused", by: "computer" })
    const a = await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "notification" })
    const sample = (loadSample("ask.answer.answer~already-settled").value as any).refused
    assertSameMeaning({ ...a.refused, settled: { ...a.refused.settled, at: sample.settled.at } }, sample)
  } finally {
    await rig.close()
  }
})

test("a yes at the terminal (the tool ran: PostToolUse) settles the ask by the computer; the hook is let go", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const pr = hook("PermissionRequest", SID, "Write")
    const call = rig.claude.call(pr)
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    await rig.claude.send(hook("PostToolUse", SID, "Write"))
    const ev = await rig.app.waitFor((f) => f.type === "ask_settled")
    assert.deepEqual([ev.settled.outcome, ev.settled.by], ["allowed_once", "computer"])
    assert.deepEqual((await call.answer).json, {})
  } finally {
    await rig.close()
  }
})

test("V-9: a question sounds at once, a helper's too; with somebody at the keys of its own terminal only once those were still for 45 seconds, and not at all if it is settled there", { timeout: 60_000 }, async () => {
  let keysAt: number | undefined
  const terminals = { list: () => [], onChange: () => () => {}, tracker: () => undefined, keysAt: (id: string) => (id === "t-loom" ? keysAt : undefined) }
  const rig = await makeRig({ manual: true, terminals: terminals as never })
  try {
    assert.equal(KEYS_STILL_MS, 45_000)
    rig.sessions.add(SID, { terminalId: "t-loom" } as never)
    const announced: string[] = []
    rig.server.onAnnounce((a) => announced.push(a.id))
    const asked = () => rig.sessions.get(SID)!.summary.asks as any[]
    const step = hook("PreToolUse", SID, "WebFetch", { agent_id: "a1b2c3", agent_type: "general-purpose" })

    const alone = rig.claude.call(permissionOf(step))
    await until(() => asked().length === 1)
    assert.equal(asked()[0].helper.id, "a1b2c3")
    assert.equal(asked()[0].announceAt, asked()[0].openedAt)
    await rig.time!.advance(0)
    assert.equal(announced.length, 1, "nobody sits there")
    await rig.claude.send({ ...step, hook_event_name: "PostToolUse" })
    await until(() => asked().length === 0)
    await alone.answer

    // Twelve seconds after a key: 33 are left.
    keysAt = rig.time!.now()
    await rig.time!.advance(12_000)
    const there = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => asked().length === 1)
    assert.equal(asked()[0].announceAt - asked()[0].openedAt, 33_000)
    await rig.time!.advance(32_999)
    assert.equal(announced.length, 1)
    await rig.time!.advance(1)
    assert.equal(announced.length, 2, "still open: they have gone")
    there.cut()
    rig.sessions.add("other-session", { terminalId: "t-elsewhere" } as never)
    keysAt = rig.time!.now()
    const elsewhere = rig.claude.call({ ...hook("PermissionRequest", "other-session", "Bash") })
    await until(() => rig.sessions.get("other-session")!.summary.asks.length === 1)
    await rig.time!.advance(0)
    assert.equal(announced.length, 3, "keys in another session's terminal hold nothing back")
    elsewhere.cut()

    // Settled at the keyboard before the time is up.
    rig.server.onAnnounce(() => {})
    keysAt = rig.time!.now()
    const url = { ...step, tool_input: { url: "https://pears.example/2" } }
    await rig.claude.send(url)
    const settled = rig.claude.call(permissionOf(url))
    await until(() => asked().some((x) => x.helper))
    await rig.claude.send({ ...url, hook_event_name: "PostToolUse" })
    await until(() => !asked().some((x) => x.helper))
    await rig.time!.advance(KEYS_STILL_MS)
    assert.equal(announced.length, 3)
    await settled.answer
  } finally {
    await rig.close()
  }
})

const asksOf = (rig: Awaited<ReturnType<typeof makeRig>>) => rig.sessions.get(SID)!.summary.asks as any[]

test("VS-1: nobody answers for thirty days: the hook is held as long as Claude Code holds it, the ask stays as it was and sounds once; answered then, it is allowed", { timeout: 60_000 }, async () => {
  const rig = await makeRig({ manual: true })
  try {
    rig.sessions.add(SID)
    const announced: string[] = []
    rig.server.onAnnounce((a) => void announced.push(a.id))
    let answered = false
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    void call.answer.then(() => (answered = true))
    await until(() => asksOf(rig).length === 1)
    const ask = structuredClone(asksOf(rig)[0])
    assert.deepEqual([ask.silence, ask.leftStack], [{ then: "waits" }, false])
    for (let day = 0; day < 30; day++) await rig.time!.leap(86_400_000)
    assert.equal(answered, false)
    assert.deepEqual(asksOf(rig), [ask])
    assert.deepEqual(announced, [ask.id])
    const app = rig.appOn(DEVICES.pixel)
    const r = await app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.equal(r.ok.settled.outcome, "allowed_once")
    assert.equal((await call.answer).json.hookSpecificOutput.decision.behavior, "allow")
  } finally {
    await rig.close()
  }
})

test("VS-1: Claude Code lets its hook go at the longest time it can hold one: where nobody can look into the terminal the ask stays, to be answered there", { timeout: 60_000 }, async () => {
  const rig = await makeRig({ manual: true })
  try {
    rig.sessions.add(SID, { pid: 7 })
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    call.answer.catch(() => {})
    await until(() => asksOf(rig).length === 1)
    await rig.time!.leap(HOOK_HELD_DAYS * 86_400_000)
    call.cut()
    await until(async () => (await rig.time!.advance(1_000), rig.log.lines.some((l) => l.event === "ask_without_hook")))
    await rig.time!.leap(6 * 86_400_000)
    const [ask] = asksOf(rig)
    assert.ok(!ask.answers.includes("allow_always"), "the dialog's own yes and no alone")
    const app = rig.appOn(DEVICES.pixel)
    const r = refusal(await app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" }))
    assert.equal(r.cause, "not_controllable")
    assert.ok(r.howAtTerminal)
    assert.equal(asksOf(rig).length, 1)
    // Its turn went on: it was answered there.
    await rig.claude.send(hook("Stop", SID))
    assert.equal(asksOf(rig).length, 0)
  } finally {
    await rig.close()
  }
})

test("VS-1: the server is started anew while a question waits in a terminal it doesn't hold: the ask is the same one, until its program is gone; what doesn't wait any more isn't taken up", { timeout: 60_000 }, async () => {
  const rig = await makeRig({ manual: true })
  const waits = () => rig.sessions.set(SID, (k, s) => ((k.pid = 7), (s.menu = { kind: "unreadable", showingId: "unreadable-1" } as never)))
  try {
    rig.sessions.add(SID, { pid: 7 })
    waits()
    rig.claude.call(hook("PermissionRequest", SID, "Bash")).answer.catch(() => {})
    await until(() => asksOf(rig).length === 1)
    const ask = structuredClone(asksOf(rig)[0])
    await rig.time!.leap(86_400_000)
    await rig.restart()
    const announced: unknown[] = []
    rig.server.onAnnounce((a) => void announced.push(a))
    const [again] = asksOf(rig)
    assert.deepEqual([again.id, again.openedAt, again.digest], [ask.id, ask.openedAt, ask.digest])
    await rig.time!.leap(29 * 86_400_000)
    assert.equal(asksOf(rig).length, 1)
    assert.deepEqual(announced, [])
    rig.sessions.set(SID, (k, s) => (delete k.pid, delete s.menu))
    assert.equal(asksOf(rig).length, 0, "its program has gone")
    await rig.storage.idle()
    assert.deepEqual(rig.storage.waiting.asks(), [])

    waits()
    rig.claude.call(hook("PermissionRequest", SID, "Bash")).answer.catch(() => {})
    await until(() => asksOf(rig).length === 1)
    rig.sessions.set(SID, (_k, s) => void delete s.menu)
    await rig.restart()
    assert.equal(asksOf(rig).length, 0, "answered at the terminal while the server was away")
    await rig.time!.leap(3_600_000)
    await rig.storage.idle()
    assert.deepEqual(rig.storage.waiting.asks(), [])
  } finally {
    await rig.close()
  }
})

test("questions and plans: answered from the phone, in Claude Code's own shape", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const q = rig.claude.call(hook("PermissionRequest", SID, "AskUserQuestion"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const qa = rig.sessions.get(SID)!.summary.asks[0] as any
    assert.equal(qa.kind, "question")
    const r = await rig.app.request("ask.answer", { sessionId: SID, askId: qa.id, digest: qa.digest, reply: { kind: "answer", answers: [{ questionId: "q0", chosen: [1] }] }, via: "app" })
    assert.equal(r.ok.settled.outcome, "answered")
    assert.deepEqual((await q.answer).json.hookSpecificOutput.decision.updatedInput.answers, { "Which fruit should the page show?": "Quinces" })

    // The plan: the request has no plan in it; it is read from the conversation's plan file.
    const planFile = path.join(rig.dir, "plan.md")
    fs.writeFileSync(planFile, "# Gate\n\n1. Paint it green.\n")
    const transcript = path.join(rig.dir, "t.jsonl")
    fs.writeFileSync(transcript, JSON.stringify({ attachment: { type: "plan_mode", planFilePath: planFile, planExists: true }, type: "attachment" }) + "\n")
    const pr = hook("PermissionRequest", SID, "ExitPlanMode")
    pr.transcript_path = transcript
    const p = rig.claude.call(pr)
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const pa = rig.sessions.get(SID)!.summary.asks[0] as any
    assert.equal(pa.kind, "plan")
    assert.match(pa.markdown, /Paint it green/)
    await rig.app.request("ask.answer", { sessionId: SID, askId: pa.id, digest: pa.digest, reply: { kind: "approve_plan" }, via: "app" })
    assert.deepEqual((await p.answer).json.hookSpecificOutput.decision, { behavior: "allow", updatedInput: {} })
  } finally {
    await rig.close()
  }
})

test("refusing from the phone tells Claude Code in words it reads; ask.allow_many allows only whole, uncleaned asks of tools that are still open (VS-3)", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const a = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    const b = rig.claude.call(hook("PermissionRequest", SID, "Write"))
    const bidi = rig.claude.call({ ...hook("PermissionRequest", SID, "Bash"), tool_input: { command: "echo ‮gone" } })
    const q = rig.claude.call(hook("PermissionRequest", SID, "AskUserQuestion"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 4)
    const asks = rig.sessions.get(SID)!.summary.asks as any[]
    const [askA, askB, askBidi, askQ] = [
      asks.find((x) => x.tool === "Bash" && !x.cleaned), asks.find((x) => x.tool === "Write"), asks.find((x) => x.cleaned), asks.find((x) => x.kind === "question"),
    ]
    // One of them settled meanwhile at the terminal.
    b.cut()
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 3)
    const r = await rig.app.request("ask.allow_many", {
      items: [askA, askB, askBidi, askQ].map((x) => ({ sessionId: SID, askId: x.id, digest: x.digest })),
    })
    const by = Object.fromEntries(r.ok.results.map((x: any) => [x.askId, x.result]))
    assert.deepEqual(by, { [askA.id]: "allowed", [askB.id]: "already_settled", [askBidi.id]: "not_eligible", [askQ.id]: "not_eligible" })
    assert.equal((await a.answer).json.hookSpecificOutput.decision.behavior, "allow")
    const refused = await rig.app.request("ask.answer", { sessionId: SID, askId: askBidi.id, digest: askBidi.digest, reply: { kind: "refuse", note: "not that" }, via: "app" })
    assert.equal(refused.ok.settled.outcome, "refused")
    const deny = (await bidi.answer).json.hookSpecificOutput.decision
    assert.equal(deny.behavior, "deny")
    assert.match(deny.message, /not that/)
    q.cut()
  } finally {
    await rig.close()
  }
})

test("the reason an agent had to ask is told only when it is known: a folder really outside is named, the session's own isn't", { timeout: 60_000 }, async () => {
  const rig = await makeRig({ hooks: { addedFolders: (sid) => (sid === SID ? ["/w/shed"] : undefined) } })
  try {
    rig.sessions.add(SID)
    const about = async (directories: string[]) => {
      const call = rig.claude.call(hook("PermissionRequest", SID, "Bash", { permission_suggestions: [{ type: "addDirectories", directories, destination: "session" }] }))
      await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
      const { why } = rig.sessions.get(SID)!.summary.asks[0] as any
      call.cut()
      await until(() => rig.sessions.get(SID)!.summary.asks.length === 0)
      return why
    }
    assert.equal(await about(["/w/orchard"]), undefined)
    assert.deepEqual(await about(["/w/shed", "/w/barn"]), { text: "It reaches outside the folders it may use (/w/barn).", source: "inferred" })
  } finally {
    await rig.close()
  }
})

/** One of each kind, as recorded, by both names where there are two. */
const LISTED = [
  { id: "a1", type: "subagent", status: "running", description: "Count the pears", agent_type: "general-purpose" },
  { id: "a2", type: "local_agent", status: "running", description: "Count the plums" },
  { id: "w3k8d2p5r", type: "workflow", status: "running", description: "Audit the ledger", name: "ledger-audit" },
  { id: "w3k8d2p5s", type: "local_workflow", status: "completed" },
  { id: "b7x2k9m4q", type: "shell", status: "running", description: "Long tests", command: "npm test --token made-up-russet" },
  { id: "b1p6v3z8c", type: "monitor", status: "running", command: "tail -f app.log" },
  { id: "bk7x2m9q", type: "MCP task", status: "running", server: "tests", tool: "run_suite" },
  { id: "n1", type: "something new", status: "resting" },
]
const HEARD = [
  { taskId: "a1", kind: "helper", runs: true, description: "Count the pears", agentType: "general-purpose" },
  { taskId: "a2", kind: "helper", runs: true, description: "Count the plums" },
  { taskId: "w3k8d2p5r", kind: "workflow", runs: true, description: "Audit the ledger", name: "ledger-audit" },
  { taskId: "w3k8d2p5s", kind: "workflow", runs: false },
  { taskId: "b7x2k9m4q", kind: "command", runs: true, description: "Long tests", command: "npm test --token made-up-russet" },
  { taskId: "b1p6v3z8c", kind: "watch", runs: true, command: "tail -f app.log" },
  { taskId: "bk7x2m9q", kind: "tool_call", runs: true, server: "tests", tool: "run_suite" },
  { taskId: "n1", kind: "other", runs: true },
]

test("T-19.1: the list at a stop, a helper's too, reaches the sessions whole; no list, or one with an entry that can't be read, isn't an empty one; nothing of it is logged", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    const { background_tasks: _none, ...older } = hook("Stop", SID)
    const last = async (e: object): Promise<any> => (await rig.claude.send(e), rig.sessions.heard.at(-1))
    const main = await last(hook("Stop", SID, undefined, { background_tasks: LISTED }))
    assert.deepEqual([main.kind, main.tasks], ["turn_ended", HEARD])
    const helper = await last(hook("SubagentStop", SID, undefined, { agent_id: "a1", background_tasks: LISTED }))
    assert.deepEqual([helper.kind, helper.helperId, helper.tasks], ["helper_ended", "a1", HEARD])
    assert.deepEqual((await last(hook("Stop", SID, undefined, { background_tasks: [] }))).tasks, [])
    for (const e of [older, { ...older, background_tasks: null }, { ...older, background_tasks: "none" }, { ...older, background_tasks: [LISTED[0], { type: "shell", status: "running" }] }, { ...older, background_tasks: [null] }]) {
      const n = await last(e)
      assert.deepEqual([n.kind, "tasks" in n], ["turn_ended", false])
    }
    assert.doesNotMatch(rig.log.text(), /pears|ledger|npm|tail|made-up/)
  } finally {
    await rig.close()
  }
})

test("T-19.1: a prompt begins a turn of the session's own while only what it set going still runs, and none while its own turn runs", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add(SID)
    const began = async (because: "helpers" | "isolated" | "main" | "set_going" | "watching"): Promise<boolean> => {
      rig.sessions.setState(SID, { kind: "under_way", because })
      const before = rig.sessions.heard.length
      await rig.claude.send(hook("UserPromptSubmit", SID))
      return rig.sessions.heard.length > before
    }
    assert.equal(await began("main"), false)
    for (const because of ["helpers", "isolated", "set_going", "watching"] as const) assert.equal(await began(because), true, because)
  } finally {
    await rig.close()
  }
})
