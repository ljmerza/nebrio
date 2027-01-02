/**
 * A device's answer is pressed on the terminal's dialog, and Claude Code acts on the key before the server has seen the dialog go: a real one (2.1.358)
 * had its helper started, and told it by hook, while the press was still being looked at. Whose answer it was goes by the keys, and what came of it by
 * the agent's word.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { Outcome } from "../../terminals/src/index.ts"
import type { Outside } from "../src/outside.ts"
import { hook, type Event } from "./helpers/hook-events.ts"
import { makeRig, type Rig, type RigOptions } from "./helpers/rig.ts"
import { FakeTurned } from "./helpers/turned.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, refusal, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-choirbook"
const TERMINAL = "t-organ-loft"
const OUT: Outside = { kind: "outside", what: "helper", need: "docker", helperType: "general-purpose", task: "Tune the lending test database." }
/** The dialog as the terminal's reader gives it: it names the call by the tool and its few words. */
const SHOWS = { id: "sh-1", menu: { which: "permission", question: "Agent(count the pears) NOT isolated: this helper would run on your computer.", options: [{ label: "Yes" }, { label: "No" }], identity: "i-1" } }

const STARTED = hook("SubagentStart", SID, undefined, { agent_id: "o1", agent_type: "general-purpose" })
const NOT_RUN = hook("PostToolUseFailure", SID, "Agent", { tool_use_id: "toolu_pear" })
const STOPPED = hook("Interrupt", SID, undefined, { source: "user" })
const DONE: Outcome = { outcome: "done" }
/** Somebody at the keyboard was first: the dialog had gone, and no key went in. */
const NO_KEY: Outcome = { outcome: "not_done", why: "menu_changed" }

/** The gate's question is open, a device answers it, and while the key is under way the agent tells `word`. */
async function answered(reply: "allow_once" | "refuse", word: Event, came: Outcome, how: "ask.answer" | "session.stop" = "ask.answer") {
  const turned = new FakeTurned()
  turned.held.add(SID)
  turned.next = OUT
  const typist = new FakeTypist()
  const terminals = { list: () => [], onChange: () => () => {}, tracker: () => ({ showing: SHOWS }) } as unknown as NonNullable<RigOptions["terminals"]>
  const rig: Rig = await makeRig({ turned: { port: turned, program: () => "/w/bin/nebrio" }, terminals, typist })
  try {
    rig.sessions.add(SID, { terminalId: TERMINAL })
    await rig.claude.gate(hook("PreToolUse", SID, "Agent", { tool_use_id: "toolu_pear" }))
    const ask = rig.sessions.get(SID)!.summary.asks[0] as { id: string; digest: string }
    typist.next = [came]
    typist.during = async () => {
      typist.during = undefined
      await rig.claude.send(word)
    }
    const got = how === "session.stop"
      ? await rig.app.request("session.stop", { sessionId: SID })
      : await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: reply }, via: "app" })
    await until(() => rig.app.events("ask_settled").length > 0)
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 0)
    assert.equal(rig.app.events("ask_settled").length, 1, "settled once, and told once")
    const { settled } = rig.app.events("ask_settled")[0]!
    // Asked by another device it is the same story.
    const later = how === "session.stop" ? undefined : await rig.appOn(DEVICES.laptop).request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: reply }, via: "app" })
    return { got, settled, later, letOut: turned.out }
  } finally {
    await rig.close()
  }
}

test("the helper starts before the press is seen to be done: the yes is the device's, and the helper is known as let out", { timeout: 60_000 }, async () => {
  const { got, settled, later, letOut } = await answered("allow_once", STARTED, DONE)
  assert.equal(got.ok?.settled.outcome, "allowed_once", JSON.stringify(got.refused))
  assert.equal(got.ok.settled.by, "this_device")
  assert.deepEqual([settled.outcome, settled.by, settled.deviceName], ["allowed_once", "other_device", "Priya's phone"])
  assert.equal(refusal(later!).settled!.deviceName, "Priya's phone")
  assert.deepEqual(letOut, ["o1"])
})

test("the call ends, or the turn stops, before the device's no is seen to be done: the no is the device's", { timeout: 60_000 }, async () => {
  for (const word of [NOT_RUN, STOPPED]) {
    const { got, settled, letOut } = await answered("refuse", word, DONE)
    assert.equal(got.ok?.settled.outcome, "refused", JSON.stringify(got.refused))
    assert.deepEqual([settled.outcome, settled.by], ["refused", "other_device"])
    assert.deepEqual(letOut, [])
  }
  const { settled } = await answered("refuse", STOPPED, DONE, "session.stop")
  assert.deepEqual([settled.outcome, settled.by], ["refused", "other_device"], "the no that comes with a stop")
})

test("somebody at the keyboard was first, and no key went in: theirs, with what came of it", { timeout: 60_000 }, async () => {
  const { got, settled } = await answered("allow_once", STARTED, NO_KEY)
  assert.equal(refusal(got).cause, "already_settled")
  assert.deepEqual([settled.outcome, settled.by], ["allowed_once", "computer"])
  const no = await answered("allow_once", NOT_RUN, NO_KEY)
  assert.deepEqual([refusal(no.got).cause, no.settled.outcome, no.settled.by], ["already_settled", "refused", "computer"])
})

test("what the agent did is the other thing than the device said: the device isn't told that its answer held", { timeout: 60_000 }, async () => {
  for (const [reply, word, outcome] of [["refuse", STARTED, "allowed_once"], ["allow_once", NOT_RUN, "refused"]] as const) {
    const { got, settled } = await answered(reply, word, DONE)
    assert.equal(refusal(got).cause, "already_settled")
    assert.deepEqual([settled.outcome, settled.by], [outcome, "computer"])
  }
})

test("the session itself ends meanwhile: its question goes at once and doesn't wait for the press", { timeout: 60_000 }, async () => {
  const { settled } = await answered("allow_once", hook("SessionEnd", SID), DONE)
  assert.deepEqual([settled.outcome, settled.by], ["gone", "computer"])
})
