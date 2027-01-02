/** Asks, menus and messages in a real held terminal running the made-up agent: what the screen shows, and where a key may land. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { assertSameMeaning, loadSample } from "../../codec/src/testing/index.ts"
import { terminalRig } from "./helpers/terminal-world.ts"
import { DEVICES, refusal, sleep, until } from "./helpers/world.ts"
import { permission, question } from "./helpers/held.ts"
import { SCREEN_ASK_AFTER_MS } from "../src/numbers.ts"
import { hook } from "./helpers/hook-events.ts"

const SID = "df24ed20-e9f7-4f9d-a8b7-08d11a310d80"
/** The permission question whose dialog the made-up agent shows. */
const rmNotes = () => hook("PermissionRequest", SID, "Bash")
const DIALOG = { do: "menu", menu: permission("rm notes.txt") } as const

const send = (t: Awaited<ReturnType<typeof terminalRig>>, messageId: string, text: string, more: Record<string, unknown> = {}) =>
  t.rig.app.request("message.send", { sessionId: SID, messageId, text, attachments: [], ...more })

test("a message is typed into the agent's box and sent; while it works, it goes into the agent's own queue", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const a = await send(t, "m1", "what fruit grows here?")
    assert.equal(a.ok.delivered, "typed")
    await t.drawn.waitFor((e) => e.sent === "what fruit grows here?")
    t.drawn.send({ do: "work", on: true })
    await until(() => (t.rig.sessions.get(SID)!.summary.state as any).kind === "under_way")
    const b = await send(t, "m2", "and the trees")
    assert.equal(b.ok.delivered, "agent_queue")
    await t.drawn.waitFor((e) => e.queued === "and the trees")
    const q = t.rig.app.sessions.get(SID)?.queue ?? t.rig.sessions.get(SID)!.summary.queue
    assert.equal(q[0]!.where, "agent_queue")
  } finally {
    await t.close()
  }
})

test("VS-22: words someone left in the box are never wiped unasked; with their digest they are replaced and the message goes", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send({ do: "words", text: "check why the build" })
    await until(() => (t.terminals.get(t.terminalId)!.screen as any).words === "check why the build")
    const r = refusal(await send(t, "m1", "print the pages"))
    assert.equal(r.cause, "terminal_has_words")
    assert.equal(r.terminalWords!.text, "check why the build")
    assert.ok(!t.drawn.events.some((e) => e.sent))
    const b = await send(t, "m1", "print the pages", { terminalWords: { kind: "replace", digest: r.terminalWords!.digest } })
    assert.equal(b.ok.delivered, "typed")
    await t.drawn.waitFor((e) => e.sent === "print the pages")
  } finally {
    await t.close()
  }
})

test("VS-23: when the terminal shows another session now, nothing is typed for the one it no longer shows (busy, before a key)", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const { createTypist } = await import("../../terminals/src/index.ts")
    const { sessionTypist, Intents } = await import("../src/typing.ts")
    const intents = new Intents(t.rig.sessions)
    const bound = sessionTypist(createTypist(t.terminals, { stillShows: intents.stillShows, conversation: { timesSaid: async () => 0 }, timing: { settleMs: 300 } }), intents)
    // The sessions' piece now says the terminal shows another session (cleared there, or another conversation picked up).
    t.rig.sessions.add("other-session", { terminalId: t.terminalId })
    t.rig.sessions.set(SID, (k) => delete k.terminalId)
    const out = await bound.say(SID, t.terminalId, { text: "not for this session" })
    assert.deepEqual([out.outcome, (out as { why?: string }).why], ["not_done", "busy"])
    // The one it shows is typed to.
    const r = await t.rig.app.request("message.send", { sessionId: "other-session", messageId: "m-o", text: "hello other", attachments: [] })
    assert.equal(r.ok.delivered, "typed")
    await t.drawn.waitFor((e) => e.sent === "hello other")
    assert.ok(!t.drawn.events.some((e) => typeof e.pasted === "string" && e.pasted.includes("not for this session")))
  } finally {
    await t.close()
  }
})

test("VS-7: a dialog on the screen of a session without hooks becomes an ask; messages wait; the phone's refusal is pressed; then they go", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1, 30_000, "a screen ask")
    const ask = t.rig.sessions.get(SID)!.summary.asks[0] as any
    assert.equal(ask.whole, false, "the server has only what the screen shows")
    assert.deepEqual(ask.answers, ["refuse"])
    assert.deepEqual([ask.leftStack, ask.silence], [false, { then: "waits" }])
    const kept = await send(t, "m1", "after the dialog")
    assert.equal(kept.ok.delivered, "kept")
    assert.ok(!t.drawn.events.some((e) => e.pasted || e.sent), "never typed while a dialog shows")
    const notAllowed = refusal(await t.rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" }))
    assert.equal(notAllowed.cause, "invalid")
    const r = await t.rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    assert.equal(r.ok.settled.outcome, "refused")
    await t.drawn.waitFor((e) => e.picked === "No")
    await t.drawn.waitFor((e) => e.sent === "after the dialog", 30_000)
  } finally {
    await t.close()
  }
})

test("menu.choose presses only on the showing seen; a menu that changed between look and press is refused menu_changed (as the sample) and nothing is pressed; an unreadable wait has nothing to press", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send({ do: "menu", menu: question("Which model?", ["Large", "Small"]) })
    await until(() => (t.rig.sessions.get(SID)!.summary.menu as any)?.kind === "choices")
    const first = t.rig.sessions.get(SID)!.summary.menu as any
    // The menu changes before the press arrives.
    t.drawn.send({ do: "menu", menu: question("How much effort?", ["Low", "High"]) })
    await until(() => (t.rig.sessions.get(SID)!.summary.menu as any)?.showingId !== first.showingId)
    const r = await t.rig.app.request("menu.choose", { sessionId: SID, showingId: first.showingId, press: { kind: "pick", index: 1 } })
    assertSameMeaning(r.refused, (loadSample("menu.choose.answer~menu-changed").value as any).refused)
    assert.ok(!t.drawn.events.some((e) => e.picked))
    const now = t.rig.sessions.get(SID)!.summary.menu as any
    const ok = await t.rig.app.request("menu.choose", { sessionId: SID, showingId: now.showingId, press: { kind: "pick", index: 0 } })
    assertSameMeaning(ok.ok, (loadSample("menu.choose.answer").value as any).ok)
    await t.drawn.waitFor((e) => e.picked === "Low")
    const u = refusal(await t.rig.app.request("menu.choose", { sessionId: SID, showingId: "unreadable-df24", press: { kind: "pick", index: 0 } }))
    assert.equal(u.cause, "menu_changed")
  } finally {
    await t.close()
  }
})

test("session.stop presses Esc while the agent works; at rest it is already stopped", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const rest = await t.rig.app.request("session.stop", { sessionId: SID })
    assert.deepEqual(rest.ok, { done: true, already: true })
    t.drawn.send({ do: "work", on: true })
    await until(() => (t.rig.sessions.get(SID)!.summary.state as any).kind === "under_way")
    const r = await t.rig.app.request("session.stop", { sessionId: SID })
    assertSameMeaning(r.ok, (loadSample("session.stop.answer").value as any).ok)
    await t.drawn.waitFor((e) => e.interrupted === true)
  } finally {
    await t.close()
  }
})

const asksOf = (t: Awaited<ReturnType<typeof terminalRig>>) => t.rig.sessions.get(SID)!.summary.asks as any[]
const answer = (t: Awaited<ReturnType<typeof terminalRig>>, ask: any, reply: object) =>
  t.rig.appOn(DEVICES.pixel).request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply, via: "app" })

test("VS-5: Claude Code let its hook go and the dialog still stands: the ask stays, thirty days too, and is answered from the phone by pressing on its dialog", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID, { manual: true })
  const time = t.rig.time!
  try {
    t.drawn.send(DIALOG)
    const call = t.rig.claude.call(rmNotes())
    call.answer.catch(() => {})
    await until(() => asksOf(t).length === 1)
    const shows = () => t.terminals.get(t.terminalId)!.screen as any
    await until(() => shows().kind === "menu")
    call.cut()
    await until(async () => (await time.advance(1_000), t.rig.log.lines.some((l) => l.event === "ask_without_hook")))
    for (let day = 0; day < 30; day++) await time.leap(86_400_000)
    assert.equal(asksOf(t).length, 1, "one ask: the hook's (no second one from the screen)")
    const [ask] = asksOf(t)
    // Behind another dialog it isn't taken for answered by the one who answers.
    t.drawn.send({ do: "menu", menu: permission("ls /w/shed") })
    await until(() => shows().menu?.question?.text.includes("/w/shed"))
    assert.equal(refusal(await answer(t, ask, { kind: "allow_once" })).cause, "not_controllable")
    t.drawn.send(DIALOG)
    await until(() => shows().menu?.question?.text.includes("rm notes.txt"))
    const r = await answer(t, ask, { kind: "allow_once" })
    assert.equal(r.ok.settled.outcome, "allowed_once")
    await t.drawn.waitFor((e) => e.picked === "Yes")
  } finally {
    await t.close()
  }
})

test("VS-1, VS-5: the server is started anew while a dialog waits: the same ask is there at once, and only once; a no is pressed, and its words follow", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    t.rig.claude.call(rmNotes()).answer.catch(() => {})
    await until(() => asksOf(t).length === 1)
    const ask = structuredClone(asksOf(t)[0])
    await until(() => (t.terminals.get(t.terminalId)!.screen as any).kind === "menu")
    await t.rig.restart()
    assert.deepEqual(asksOf(t).map((a) => [a.id, a.openedAt, a.digest]), [[ask.id, ask.openedAt, ask.digest]])
    await sleep(SCREEN_ASK_AFTER_MS + 500)
    assert.equal(asksOf(t).length, 1)
    const r = await answer(t, ask, { kind: "refuse", note: "keep the notes" })
    assert.equal(r.ok.settled.outcome, "refused")
    await t.drawn.waitFor((e) => e.picked === "No")
    await t.drawn.waitFor((e) => typeof e.sent === "string" && e.sent.includes("keep the notes"), 30_000)
  } finally {
    await t.close()
  }
})

test("VS-1: answered at the terminal while the server was away: the ask goes as soon as the box is seen; a question of the agent's is the terminal's own menu from then on", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    t.rig.claude.call(rmNotes()).answer.catch(() => {})
    await until(() => asksOf(t).length === 1)
    await t.rig.restart()
    assert.equal(asksOf(t).length, 1)
    t.drawn.send({ do: "close" })
    await until(() => asksOf(t).length === 0, 30_000)
    await t.rig.storage.idle()
    assert.deepEqual(t.rig.storage.waiting.asks(), [])

    t.drawn.send({ do: "menu", menu: question("Which fruit should the page show?", ["Pears", "Quinces"]) })
    t.rig.claude.call(hook("PermissionRequest", SID, "AskUserQuestion")).answer.catch(() => {})
    await until(() => asksOf(t).length === 1)
    await until(() => (t.terminals.get(t.terminalId)!.screen as any).kind === "menu")
    await t.rig.restart()
    await until(() => asksOf(t).length === 0, 30_000)
    const menu = t.rig.sessions.get(SID)!.summary.menu as any
    assert.equal(menu.kind, "choices")
  } finally {
    await t.close()
  }
})

test("a yes at the keyboard while the hook still waits: the dialog leaves the screen, and the ask is settled by the computer", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    const call = t.rig.claude.call(rmNotes())
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1)
    await sleep(400)
    // The person presses Yes in the terminal: the dialog goes; the hook stays open while the tool runs.
    t.drawn.send({ do: "close" })
    const ev = await t.rig.app.waitFor((f) => f.type === "ask_settled", 30_000)
    assert.deepEqual([ev.settled.outcome, ev.settled.by], ["allowed_once", "computer"])
    assert.deepEqual((await call.answer).json, {})
  } finally {
    await t.close()
  }
})

test("races: the terminal and the phone at once — one settlement, told once; two phones at once — one wins, the other is told already_settled", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    const call = t.rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask = t.rig.sessions.get(SID)!.summary.asks[0] as any
    const phone = t.rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    call.cut()
    const r = await phone
    await sleep(400)
    const settled = t.rig.app.events("ask_settled").filter((e) => e.askId === ask.id)
    assert.equal(settled.length, 1)
    if (r.ok) assert.equal(settled[0]!.settled.outcome, "allowed_once")
    else assert.equal(r.refused.cause, "already_settled")

    const call2 = t.rig.claude.call(hook("PermissionRequest", SID, "Write"))
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1)
    const ask2 = t.rig.sessions.get(SID)!.summary.asks[0] as any
    const other = t.rig.appOn(DEVICES.pixel2)
    const [a, b] = await Promise.all([
      t.rig.app.request("ask.answer", { sessionId: SID, askId: ask2.id, digest: ask2.digest, reply: { kind: "allow_once" }, via: "app" }),
      other.request("ask.answer", { sessionId: SID, askId: ask2.id, digest: ask2.digest, reply: { kind: "refuse" }, via: "notification" }),
    ])
    const oks = [a, b].filter((x) => x.ok)
    const refusals = [a, b].filter((x) => x.refused)
    assert.equal(oks.length, 1)
    assert.equal(refusals[0]!.refused.cause, "already_settled")
    const out = (await call2.answer).json.hookSpecificOutput.decision.behavior
    assert.equal(out, oks[0] === a ? "allow" : "deny")
  } finally {
    await t.close()
  }
})

test("the server restarts with an ask open and a message kept: the dialog stays on the screen, and its ask with it; the kept message still waits, then goes", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    const call = t.rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1)
    assert.equal((await send(t, "m-keep", "after the restart")).ok.delivered, "kept")
    await t.rig.restart()
    await assert.rejects(call.answer, "the old server's hook ended with it (Claude Code goes on as if it weren't there)")
    assert.equal(asksOf(t)[0].whole, true)
    assert.equal(t.rig.sessions.get(SID)!.summary.queue[0]!.messageId, "m-keep")
    // The dialog is answered at the keyboard (Yes): the message goes.
    t.drawn.send({ do: "close" })
    await t.drawn.waitFor((e) => e.sent === "after the restart", 30_000)
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 0)
  } finally {
    await t.close()
  }
})

test("races: an ask settled at the keyboard while the phone's press is on its way — one settlement, and the press lands on nothing else", { timeout: 60_000 }, async () => {
  const t = await terminalRig(SID)
  try {
    t.drawn.send(DIALOG)
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 1, 30_000, "a screen ask")
    const ask = t.rig.sessions.get(SID)!.summary.asks[0] as any
    // The keyboard answers Yes in the same moment the phone's refusal is sent.
    const phone = t.rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    t.drawn.send({ do: "close" })
    const r = await phone
    await until(() => t.rig.sessions.get(SID)!.summary.asks.length === 0, 30_000, "the ask gone")
    await sleep(1_500)
    const settled = t.rig.app.events("ask_settled").filter((e) => e.askId === ask.id)
    assert.equal(settled.length, 1, "settled once")
    if (r.ok) assert.equal(r.ok.settled.outcome, "refused")
    else assert.equal(r.refused.cause, "already_settled")
    const picks = t.drawn.events.filter((e) => e.picked)
    assert.ok(picks.length <= 1, "never pressed twice")
    assert.ok(!t.drawn.events.some((e) => e.interrupted || e.sent || e.pasted), "nothing pressed into the box or the turn after the dialog went")
  } finally {
    await t.close()
  }
})
