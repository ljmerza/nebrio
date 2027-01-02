/**
 * `menu.choose` (PROTOCOL §6.5, §11.6): only what the person saw is pressed, by its showing, and what was blocked is allowed only by the digest of
 * the words they read (SAFETY TS-25, TS-48).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { blockedDigest, type SessionSummary } from "../../codec/src/index.ts"
import { assertSameMeaning, listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, refusal, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-orchard"
const T = "t-orchard"
type Menu = NonNullable<SessionSummary["menu"]>
type Blocked = Menu & { digest: string; choices: string[]; showingId: string; what: string; blockedBy: string }
/** With the digest of its own words, for menus made here. */
const digested = (m: Blocked): Blocked => ({ ...m, digest: blockedDigest(m.what, m.blockedBy) })
const sampleMenu = (name: string): Blocked => structuredClone((loadSample(name).value as any).session.menu)
const answerOf = (name: string) => (loadSample(name).value as any).refused
const CHOICES = { kind: "choices", showingId: "show-31", question: { text: "Which size?", cut: false, covered: false, cleaned: false }, options: ["Small", "Large", "Huge"].map((text) => ({ label: { text, cut: false, covered: false, cleaned: false }, current: false })), multiple: false, more: false } as unknown as Menu

interface World {
  rig: Rig
  typist: FakeTypist
  show(m: Menu | undefined): void
  choose(showingId: string, press: object, app?: Rig["app"]): Promise<Record<string, any>>
}
async function world(run: (w: World) => Promise<void>): Promise<void> {
  const typist = new FakeTypist()
  const rig = await makeRig({ typist })
  rig.core.offer("after_turn_prompts")
  rig.sessions.add(SID, { terminalId: T })
  try {
    await run({
      rig, typist,
      show: (m) => rig.sessions.set(SID, (_k, s) => (m ? (s.menu = m) : delete s.menu)),
      choose: (showingId, press, app = rig.app) => app.request("menu.choose", { sessionId: SID, showingId, press }),
    })
  } finally {
    await rig.close()
  }
}

test("a choice, a step, a tick and a submit are pressed on the very showing that was seen, as the samples ask", { timeout: 60_000 }, () => world(async ({ rig, typist, show }) => {
  const requests = listSamples().filter((s) => /^menu\.choose\.request(~(step|submit|toggle))?$/.test(s.name))
  assert.equal(requests.length, 4)
  show(CHOICES)
  for (const s of requests) {
    const { requestId: _r, ...req } = loadSample(s.name).value as any
    const a = await rig.app.request("menu.choose", { ...req, sessionId: SID })
    assertSameMeaning(a.ok, (loadSample("menu.choose.answer").value as any).ok)
    assert.deepEqual(typist.pressed.pop(), { terminalId: T, showingId: "show-31", press: req.press })
  }
}))

test("nothing is pressed on a menu that has gone, that is another showing, or that can't be read; nor by a choice it doesn't have", { timeout: 60_000 }, () => world(async ({ typist, show, choose }) => {
  const pick = { kind: "pick", index: 1 }
  const gone = answerOf("menu.choose.answer~menu-changed")
  assertSameMeaning(refusal(await choose("show-31", pick)), gone)
  show(CHOICES)
  assertSameMeaning(refusal(await choose("show-30", pick)), gone)
  // It changes between the look and the key.
  typist.next = [{ outcome: "not_done", why: "menu_changed" }]
  assertSameMeaning(refusal(await choose("show-31", pick)), gone)
  typist.next = [{ outcome: "not_done", why: "invalid" }]
  assert.deepEqual([refusal(await choose("show-31", { kind: "pick", index: 9 })).cause], ["invalid"])
  show({ kind: "unreadable", showingId: "unreadable-6b1f" })
  assertSameMeaning(refusal(await choose("unreadable-6b1f", pick)), gone)
  assert.deepEqual(typist.pressed, [])
}))

test("a menu of a session that is only watched, or on a screen that can't be read well enough, is answered at its terminal; a session that isn't there: gone, moved", { timeout: 60_000 }, () => world(async ({ rig, typist, show, choose }) => {
  show(CHOICES)
  typist.next = [{ outcome: "not_done", why: "not_controllable" }]
  assert.ok(refusal(await choose("show-31", { kind: "pick", index: 0 })).howAtTerminal)
  for (const m of [CHOICES, sampleMenu("session_changed~allow-blocked")]) {
    rig.sessions.add("seen", { pid: 7, menu: m })
    const press = "digest" in m ? { kind: "allow", choice: "leave", digest: (m as any).digest } : { kind: "pick", index: 0 }
    const r = refusal(await rig.app.request("menu.choose", { sessionId: "seen", showingId: (m as any).showingId, press }))
    assert.equal(r.cause, "not_controllable")
    assert.ok(r.howAtTerminal)
  }
  assert.equal(refusal(await rig.app.request("menu.choose", { sessionId: "nobody", showingId: "x", press: { kind: "pick", index: 0 } })).cause, "gone")
  rig.sessions.moves.set("old", { to: SID, how: "went_back", old: "gone", at: 1 })
  assert.equal(refusal(await rig.app.request("menu.choose", { sessionId: "old", showingId: "x", press: { kind: "pick", index: 0 } })).cause, "moved")
  assert.deepEqual(typist.pressed, [])
}))

test("TS-25: what was blocked is allowed, for as far as was chosen, or left, by its showing and the digest of the words read", { timeout: 60_000 }, () => world(async ({ rig, typist, show }) => {
  const menu = sampleMenu("session_changed~allow-blocked")
  show(menu)
  for (const name of ["allow-always", "allow-this-session", "leave-blocked"]) {
    const { requestId: _r, ...req } = loadSample(`menu.choose.request~${name}`).value as any
    const a = await rig.app.request("menu.choose", { ...req, sessionId: SID })
    assertSameMeaning(a.ok, (loadSample("menu.choose.answer").value as any).ok)
    assert.deepEqual(typist.pressed.pop(), { terminalId: T, showingId: menu.showingId, press: req.press })
  }
  assert.ok(!rig.log.text().includes("curl"), "what was blocked is in no log")
}))

test("TS-25: another block took the prompt's place, or the digest is another's: refused as the sample says, nothing pressed", { timeout: 60_000 }, () => world(async ({ typist, show, choose }) => {
  const first = sampleMenu("session_changed~allow-blocked")
  const second = digested({ ...first, showingId: "show-91", what: "rm -r build" })
  const allow = (m: { digest: string }, choice = "always") => ({ kind: "allow", choice, digest: m.digest })
  const changed = answerOf("menu.choose.answer~blocked-changed")
  show(second as Menu)
  assertSameMeaning(refusal(await choose(first.showingId, allow(first))), changed)
  assertSameMeaning(refusal(await choose(second.showingId, allow(first))), changed)
  assertSameMeaning(refusal(await choose(first.showingId, allow(second))), changed)
  // Order forced: it changes while the key is on its way.
  show(first)
  typist.during = () => show(second as Menu)
  typist.next = [{ outcome: "not_done", why: "menu_changed" }]
  assertSameMeaning(refusal(await choose(first.showingId, allow(first))), changed)
  typist.during = undefined
  show(undefined)
  assertSameMeaning(refusal(await choose(second.showingId, allow(second))), answerOf("menu.choose.answer~menu-changed"))
  assert.deepEqual(typist.pressed, [])
}))

test("TS-25, TS-48: a choice the prompt doesn't offer, words it hid something in, an ordinary press on it, and an allowing press on an ordinary menu: nothing is pressed", { timeout: 60_000 }, () => world(async ({ typist, show, choose }) => {
  const cleaned = sampleMenu("session_changed~allow-blocked-cleaned")
  show(cleaned)
  assert.deepEqual(cleaned.choices, ["once", "leave"])
  for (const choice of ["always", "this_session"]) assert.equal(refusal(await choose(cleaned.showingId, { kind: "allow", choice, digest: cleaned.digest })).cause, "menu_changed", choice)
  assert.equal(refusal(await choose(cleaned.showingId, { kind: "pick", index: 0 })).cause, "invalid")
  // Without the whole internet only leaving it is offered.
  const leave = { ...sampleMenu("session_changed~allow-blocked"), choices: ["leave"] }
  show(leave as Menu)
  assert.equal(refusal(await choose(leave.showingId, { kind: "allow", choice: "always", digest: leave.digest })).cause, "menu_changed")
  show(CHOICES)
  assert.equal(refusal(await choose("show-31", { kind: "allow", choice: "always", digest: leave.digest })).cause, "invalid")
  assert.deepEqual(typist.pressed, [])
}))

test("TS-26: no way but the opened app's own press allows it: the answers a notification can send are for asks, and reach no prompt", { timeout: 60_000 }, () => world(async ({ rig, typist, show }) => {
  const m = sampleMenu("session_changed~allow-blocked")
  show(m)
  rig.sessions.set(SID, (_k, s) => (s.lastReadableAt = 5))
  for (const via of ["app", "notification", "widget"]) {
    const r = refusal(await rig.app.request("ask.answer", { sessionId: SID, askId: m.showingId, digest: m.digest, reply: { kind: "allow_once" }, via }))
    assert.equal(r.cause, "gone")
  }
  const said = refusal(await rig.app.request("message.send", { sessionId: SID, messageId: "m-1", text: "yes", attachments: [], via: "notification", ifStill: { lastReadableAt: 1 } }))
  assert.equal(said.cause, "moved_on")
  assert.deepEqual([typist.pressed, typist.said], [[], []])
}))

test("AS-31: a question about the model, the effort or a limit is answered as somebody chooses, by its showing; it stays there to be answered until then, and messages wait behind it", { timeout: 60_000 }, () => world(async ({ rig, typist, show, choose }) => {
  const menu = { ...CHOICES, question: { ...(CHOICES as any).question, text: "Switch the model in the middle of the conversation?" }, options: ["Yes, switch", "No, go back"].map((text, i) => ({ label: { text, cut: false, covered: false, cleaned: false }, current: i === 0 })) } as unknown as Menu
  show(menu)
  assert.equal((await rig.app.request("message.send", { sessionId: SID, messageId: "m-1", text: "Now the plums too", attachments: [] })).ok.delivered, "kept")
  assert.deepEqual([typist.pressed, typist.said], [[], []])
  assert.ok((await choose("show-31", { kind: "pick", index: 1 })).ok)
  assert.deepEqual(typist.pressed, [{ terminalId: T, showingId: "show-31", press: { kind: "pick", index: 1 } }])
  show(undefined)
  await until(() => typist.said.length === 1)
}))

test("a prompt that doesn't take its keys isn't said to have been answered", { timeout: 60_000 }, () => world(async ({ typist, show, choose }) => {
  const m = sampleMenu("session_changed~allow-blocked")
  show(m)
  const press = { kind: "allow", choice: "this_session", digest: m.digest }
  typist.next = [{ outcome: "not_known", why: "not_seen" }]
  const r = refusal(await choose(m.showingId, press))
  assert.equal(r.cause, "not_controllable")
  assert.ok(r.howAtTerminal)
  typist.next = [{ outcome: "not_done", why: "not_offered" }, { outcome: "not_done", why: "gone" }]
  assert.deepEqual([refusal(await choose(m.showingId, press)).cause, refusal(await choose(m.showingId, press)).cause], ["invalid", "gone"])
}))

test("TS-25: two devices press at once: each press is looked at anew by the typist, and what the second meets is told", { timeout: 60_000 }, () => world(async ({ rig, typist, show, choose }) => {
  const m = sampleMenu("session_changed~allow-blocked")
  show(m)
  const press = { kind: "allow", choice: "this_session", digest: m.digest }
  // The first press takes the prompt away.
  const really = typist.press.bind(typist)
  let answered = false
  typist.press = async (...a) => {
    if (answered) return { outcome: "not_done", why: "menu_changed" }
    answered = true
    const out = await really(...a)
    show(undefined)
    return out
  }
  const both = await Promise.all([choose(m.showingId, press), choose(m.showingId, { ...press, choice: "always" }, rig.appOn(DEVICES.pixel2))])
  assert.equal(both.filter((a) => a.ok).length, 1)
  assertSameMeaning(refusal(both.find((a) => a.refused)!), answerOf("menu.choose.answer~menu-changed"))
  assert.equal(typist.pressed.length, 1)
}))
