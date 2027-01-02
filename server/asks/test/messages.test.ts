/** Messages to a session: typed, kept behind what waits, reworded, set for later, returned; and the stop (PROTOCOL §6.3). */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { assertSameMeaning, listSamples, loadSample } from "../../codec/src/testing/index.ts"
import { wordsDigest, type HeldTerminal } from "../../terminals/src/index.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { FakeTypist } from "./helpers/typist.ts"
import { DEVICES, CodexStandIn, refusal, until } from "./helpers/world.ts"
import { hook } from "./helpers/hook-events.ts"
import { FOLLOW_CLEARED_MS, RETURN_AFTER_MS, SWEEP_MS } from "../src/numbers.ts"

const SID = "6b1f0e2a-orchard"
const HERE_FILE = fileURLToPath(import.meta.url)
const T = "t-orchard"

async function rigWithTerminal(o: Parameters<typeof makeRig>[0] = {}): Promise<{ rig: Rig; typist: FakeTypist }> {
  const typist = new FakeTypist()
  const rig = await makeRig({ typist: (stillShows) => ((typist.stillShows = stillShows), typist), ...o })
  rig.sessions.add(SID, { terminalId: T })
  return { rig, typist }
}

const send = (rig: Rig, messageId: string, text: string, more: Record<string, unknown> = {}, app = rig.app) =>
  app.request("message.send", { sessionId: SID, messageId, text, attachments: [], ...more })

/** Opens a permission ask by hook (the stand-in Claude Code waits on it). */
async function openAsk(rig: Rig) {
  const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
  await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
  return { call, ask: rig.sessions.get(SID)!.summary.asks[0] as any }
}

test("a message to a session at rest in a held terminal is typed", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const a = await send(rig, "msg-1", "use the staging database instead")
    assert.deepEqual(a.ok, { delivered: "typed", sessionId: SID, missing: [] })
    assert.deepEqual(typist.said, [{ terminalId: T, text: "use the staging database instead" }])
  } finally {
    await rig.close()
  }
})

test("VS-7: a message while a dialog shows is kept, shown queued, and typed once the ask is settled", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const { call, ask } = await openAsk(rig)
    const a = await send(rig, "msg-k1", "also update the changelog")
    assert.equal(a.ok.delivered, "kept")
    assert.equal(typist.said.length, 0, "never typed while the dialog shows")
    const changed = await rig.app.waitFor((f) => f.type === "session_changed" && f.session.queue.length === 1)
    assert.deepEqual(
      { where: changed.session.queue[0].where, heldBecause: changed.session.queue[0].heldBecause, changeable: changed.session.queue[0].changeable },
      { where: "kept_by_server", heldBecause: "ask_open", changeable: true },
    )
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    await call.answer
    await until(() => typist.said.length === 1)
    assert.equal(typist.said[0]!.text, "also update the changelog")
    await until(() => rig.sessions.get(SID)!.summary.queue.length === 0)
    // A menu on the screen holds messages the same way.
    rig.sessions.set(SID, (_k, s) => (s.menu = { kind: "unreadable", showingId: "unreadable-6b1f" }))
    assert.equal((await send(rig, "msg-k2", "and the readme")).ok.delivered, "kept")
    assert.equal(rig.sessions.get(SID)!.summary.queue[0]!.heldBecause, "menu_open")
    rig.sessions.set(SID, (_k, s) => delete s.menu)
    await until(() => typist.said.length === 2)
  } finally {
    await rig.close()
  }
})

test("after a restart the server still has the messages it kept, and sends the oldest first", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    await openAsk(rig)
    for (const [i, text] of ["first", "also update the changelog", "third"].entries()) assert.equal((await send(rig, `msg-o${i}`, text)).ok.delivered, "kept")
    await rig.restart()
    // The question still waits, and they behind it; its turn over, they go in order.
    assert.equal(rig.sessions.get(SID)!.summary.asks.length, 1)
    assert.equal(typist.said.length, 0)
    await rig.claude.send(hook("Stop", SID))
    await until(() => typist.said.length === 3, 30_000, "three typed")
    assert.deepEqual(typist.said.map((s) => s.text), ["first", "also update the changelog", "third"])
    // Taken off the file once typed (the write follows the typing; under load it may come a moment later).
    const keptNow = () => JSON.parse(fs.readFileSync(path.join(rig.dir, "state", "kept-messages.json"), "utf8")).messages as unknown[]
    await until(() => keptNow().length === 0, 30_000, "the kept file empty")
    assert.deepEqual(keptNow(), [])
  } finally {
    await rig.close()
  }
})

test("a resend after a drop gets the same answer and types nothing twice; the same words twice on purpose are two messages", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const first = await send(rig, "msg-r", "yes")
    const again = await send(rig, "msg-r", "yes")
    assert.deepEqual(again.ok, first.ok)
    // The same request id: the live core answers it as a repeat.
    const r1 = await rig.app.request("message.send", { sessionId: SID, messageId: "msg-r2", text: "yes", attachments: [] }, "r-same")
    const r2 = await rig.app.request("message.send", { sessionId: SID, messageId: "msg-r2", text: "yes", attachments: [] }, "r-same")
    assert.equal(r2.repeat, true)
    assert.deepEqual(r2.ok, r1.ok)
    assert.equal(typist.said.length, 2, "msg-r and msg-r2, once each")
  } finally {
    await rig.close()
  }
})

test("a kept message held for rewording holds everything behind it; another device is told who; queue.change sends both in order", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const laptop = rig.appOn(DEVICES.laptop)
    const { call, ask } = await openAsk(rig)
    await send(rig, "msg-h1", "first draft")
    await send(rig, "msg-h2", "second")
    const held = await laptop.request("queue.hold", { sessionId: SID, messageId: "msg-h1" })
    assert.deepEqual(held.ok, { done: true, already: false })
    const q = rig.sessions.get(SID)!.summary.queue
    assert.equal(q[0]!.heldBy!.deviceName, "work-laptop")
    assert.equal(q[1]!.heldBecause, "behind_held")
    // The phone can't take it over unasked.
    const busy = await rig.app.request("queue.hold", { sessionId: SID, messageId: "msg-h1" })
    assertSameMeaning(busy.refused, (loadSample("queue.hold.answer~held-elsewhere").value as any).refused)
    // The ask is settled meanwhile: nothing goes while one is held.
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    await call.answer
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(typist.said.length, 0)
    assert.equal(refusal(await rig.app.request("queue.change", { sessionId: SID, messageId: "msg-h1", text: "x" })).cause, "busy")
    await laptop.request("queue.change", { sessionId: SID, messageId: "msg-h1", text: "the reworded first" })
    await until(() => typist.said.length === 2)
    assert.deepEqual(typist.said.map((s) => s.text), ["the reworded first", "second"])
    const gone = await laptop.request("queue.change", { sessionId: SID, messageId: "msg-h1", text: "too late" })
    assertSameMeaning(gone.refused, (loadSample("queue.change.answer~already-gone").value as any).refused)
  } finally {
    await rig.close()
  }
})

test("what goes to the agent is told of before it is typed, with the words as they were changed", { timeout: 60_000 }, async () => {
  const told: { id: string; text: string; from: string; typedBefore: number }[] = []
  const typist = new FakeTypist()
  const rig = await makeRig({
    typist: (stillShows) => ((typist.stillShows = stillShows), typist),
    going: (m, deviceId) => told.push({ id: m.messageId, text: m.text, from: deviceId, typedBefore: typist.said.length }),
  })
  rig.sessions.add(SID, { terminalId: T })
  try {
    const { call, ask } = await openAsk(rig)
    await send(rig, "msg-g1", "first draft")
    await send(rig, "msg-g2", "second")
    await rig.app.request("queue.hold", { sessionId: SID, messageId: "msg-g1" })
    await rig.app.request("queue.change", { sessionId: SID, messageId: "msg-g1", text: "the reworded first" })
    assert.equal(told.length, 0, "nothing has gone yet")
    await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "refuse" }, via: "app" })
    await call.answer
    await until(() => typist.said.length === 2)
    assert.deepEqual(told.map((m) => [m.id, m.text, m.typedBefore]), [["msg-g1", "the reworded first", 0], ["msg-g2", "second", 1]])
    assert.ok(told.every((m) => m.from !== ""))
  } finally {
    await rig.close()
  }
})

test("written while the agent's terminal only just starts: kept until its box is there, not refused", { timeout: 60_000 }, async () => {
  const typist = new FakeTypist()
  const held: HeldTerminal = { terminalId: T, agent: "claude_code", folder: "/srv", startedAt: Date.now(), cols: 120, rows: 40, screen: { kind: "starting" } }
  const listeners = new Set<(id: string, now: HeldTerminal | null) => void>()
  typist.during = () => void (typist.next = held.screen.kind === "starting" ? [{ outcome: "not_done", why: "not_controllable" }] : [])
  const rig = await makeRig({
    typist: (stillShows) => ((typist.stillShows = stillShows), typist),
    terminals: { list: () => [held], onChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)), tracker: () => undefined },
  })
  rig.sessions.add(SID, { terminalId: T })
  try {
    const got = (await send(rig, "msg-s1", "and here?")) as { ok?: { delivered: string } }
    assert.equal(got.ok?.delivered, "kept")
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(typist.said.length, 0)
    assert.equal(rig.sessions.get(SID)!.summary.queue[0]?.heldBecause, "turn_running")
    held.screen = { kind: "box", working: false } as HeldTerminal["screen"]
    for (const fn of listeners) fn(T, held)
    await until(() => typist.said.length === 1)
    assert.equal(typist.said[0]!.text, "and here?")
  } finally {
    await rig.close()
  }
})

test("queue.hold takeOver, queue.release and queue.remove (the words come back); queue.change too_large", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    const laptop = rig.appOn(DEVICES.laptop)
    const { call } = await openAsk(rig)
    await send(rig, "msg-t1", "one")
    await send(rig, "msg-t2", "two", { attachments: [{ kind: "server_file", path: HERE_FILE, name: "x.ts" }] })
    await laptop.request("queue.hold", { sessionId: SID, messageId: "msg-t1" })
    const taken = await rig.app.request("queue.hold", { sessionId: SID, messageId: "msg-t1", takeOver: true })
    assert.deepEqual(taken.ok, { done: true, already: false })
    assert.equal(rig.sessions.get(SID)!.summary.queue[0]!.heldBy!.deviceName, "Priya's phone")
    assert.deepEqual((await rig.app.request("queue.release", { sessionId: SID, messageId: "msg-t1" })).ok, { done: true, already: false })
    const removed = await rig.app.request("queue.remove", { sessionId: SID, messageId: "msg-t2" })
    assert.equal(removed.ok.text, "two")
    assert.equal(removed.ok.attachments[0].name, "x.ts")
    const big = refusal(await rig.app.request("queue.change", { sessionId: SID, messageId: "msg-t1", text: "x".repeat(100_001) }))
    assert.ok(big.cause === "too_large" || big.cause === "invalid")
    call.cut()
    await until(() => typist.said.length === 1)
    assert.equal(typist.said[0]!.text, "one")
  } finally {
    await rig.close()
  }
})

test("VS-22: words left in the terminal's box are never sent or wiped unasked; naming their digest replaces them", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    typist.words.set(T, "check why the build")
    const a = await send(rig, "msg-w", "print the pages")
    const r = refusal(a)
    assert.equal(r.cause, "terminal_has_words")
    assert.deepEqual(r.terminalWords, { text: "check why the build", digest: wordsDigest("check why the build") })
    assert.equal((loadSample("message.send.answer~terminal-words").value as any).refused.says, r.says)
    assert.equal(typist.said.length, 0)
    const b = await send(rig, "msg-w", "print the pages", { terminalWords: { kind: "replace", digest: r.terminalWords!.digest } })
    assert.equal(b.ok.delivered, "typed")
  } finally {
    await rig.close()
  }
})

test("VS-23: a terminal that has come to show another session gets no typing (busy)", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    rig.sessions.add("other", { terminalId: "t-other" })
    // While typing, the terminal turns out to show another session.
    typist.during = () => {
      rig.sessions.set(SID, (k) => delete k.terminalId)
      rig.sessions.set("other", (k) => (k.terminalId = T))
    }
    const r = refusal(await send(rig, "msg-b", "run it"))
    assert.equal(r.cause, "busy")
    assert.equal(typist.said.length, 0)
  } finally {
    await rig.close()
  }
})

test("VS-27: a file still arriving: busy until it has; a file gone: the words go and `missing` names it", { timeout: 60_000 }, async () => {
  const states = new Map<string, any>([["up-1", { kind: "incomplete" }], ["up-2", { kind: "complete", path: "/w/IMG_2041.jpg" }], ["up-3", { kind: "missing" }]])
  const { rig, typist } = await rigWithTerminal({ uploads: { state: (id) => states.get(id) ?? { kind: "missing" } } })
  try {
    const photos = [
      { kind: "upload", uploadId: "up-1", name: "IMG_2040.jpg", size: 10, picture: true },
      { kind: "upload", uploadId: "up-2", name: "IMG_2041.jpg", size: 10, picture: true },
    ]
    const busy = refusal(await send(rig, "msg-p", "the photos", { attachments: photos }))
    assert.deepEqual([busy.cause, busy.retry], ["busy", "later"])
    states.set("up-1", { kind: "complete", path: "/w/IMG 2040.jpg" })
    const ok = await send(rig, "msg-p", "the photos", { attachments: photos })
    assert.equal(ok.ok.delivered, "typed")
    assert.equal(typist.said[0]!.text, 'the photos\n@"/w/IMG 2040.jpg"\n@/w/IMG_2041.jpg')
    const missing = await send(rig, "msg-m", "see the notes", { attachments: [{ kind: "upload", uploadId: "up-3", name: "NOTES.md", size: 5, picture: false }, { kind: "server_file", path: "/nowhere/x.md", name: "x.md" }] })
    assert.deepEqual(missing.ok.missing, ["NOTES.md", "x.md"])
    // A file the person sent may be read without asking.
    const pre = await rig.claude.send({ ...hook("PreToolUse", SID, "Write"), tool_name: "Read", tool_input: { file_path: "/w/IMG_2041.jpg" } })
    assert.equal(pre.json.hookSpecificOutput.permissionDecision, "allow")
  } finally {
    await rig.close()
  }
})

test("a conversation cleared within two minutes takes the message (the answer names the new session, so the tablet follows); later, or moved to the other agent, it is refused moved", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal({ manual: true })
  try {
    rig.sessions.add("new-orchard", { terminalId: "t-new" })
    rig.sessions.moves.set(SID, { to: "new-orchard", how: "cleared", old: "finished", at: rig.clock.now() })
    const a = await send(rig, "msg-c", "now the hedge")
    assert.deepEqual([a.ok.delivered, a.ok.sessionId], ["typed", "new-orchard"])
    assert.equal(typist.said[0]!.terminalId, "t-new")
    await rig.time!.leap(FOLLOW_CLEARED_MS + 1)
    const app = rig.appOn(DEVICES.pixel)
    const b = refusal(await send(rig, "msg-c2", "now the hedge", {}, app))
    assert.equal(b.cause, "moved")
    rig.sessions.moves.set(SID, { to: "c0dec0de-bookbus", how: "moved_agent", old: "finished", at: 1797235200000 })
    rig.sessions.add("c0dec0de-bookbus", { agent: "codex", pid: 6 })
    const c = await send(rig, "msg-c3", "now the hedge", {}, app)
    const sample = (loadSample("message.send.answer~moved").value as any).refused
    assert.deepEqual(c.refused, sample)
    assert.equal(refusal(await app.request("message.send", { sessionId: "never-was", messageId: "m", text: "x", attachments: [] })).cause, "gone")
  } finally {
    await rig.close()
  }
})

test("where a conversation went is said in the sentence of each way it can go", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    rig.sessions.add("c0dec0de-bookbus", { agent: "codex", pid: 6 })
    rig.sessions.remove(SID)
    const names = listSamples().map((s) => s.name).filter((n) => /^message\.send\.answer~moved(?!-on)/.test(n))
    assert.equal(names.length, 6)
    for (const name of names) {
      const like = (loadSample(name).value as any).refused
      rig.sessions.moves.set(SID, like.moved)
      assertSameMeaning(refusal(await send(rig, `m-${name}`, "now the hedge")), like)
      assertSameMeaning(refusal(await rig.app.request("ask.answer", { sessionId: SID, askId: "ask-pear", digest: "a".repeat(64), reply: { kind: "refuse" }, via: "app" })), like)
    }
  } finally {
    await rig.close()
  }
})

test("only watched: not_controllable with how at the terminal; with allowCopy it goes on in a copy; a finished session is picked up first", { timeout: 60_000 }, async () => {
  let picked = 0
  const rig = await makeRig({
    copy: async () => ({ ok: true, sessionId: "copy-1" }),
    processRuns: (pid) => pid === 4242,
    pickUp: async () => {
      picked++
      return { ok: true }
    },
  })
  try {
    rig.sessions.add(SID, { pid: 4242 })
    const r = refusal(await send(rig, "msg-n", "hello"))
    assert.equal(r.cause, "not_controllable")
    assert.ok(r.howAtTerminal)
    rig.sessions.add("copy-1")
    const c = await send(rig, "msg-n", "hello", { allowCopy: true })
    assert.deepEqual([c.ok.delivered, c.ok.copy], ["copied", "copy-1"])
    rig.sessions.add("done-1")
    const p = await rig.app.request("message.send", { sessionId: "done-1", messageId: "msg-f", text: "pick it up", attachments: [] })
    assert.equal(p.ok.delivered, "kept")
    assert.equal(picked, 1)
    // The watcher still names the process of one that has just ended.
    rig.sessions.add("done-2", { pid: 4243 })
    assert.equal((await rig.app.request("message.send", { sessionId: "done-2", messageId: "msg-g", text: "and this", attachments: [] })).ok.delivered, "kept")
    assert.equal(picked, 2)
  } finally {
    await rig.close()
  }
})

test("VS-26: kept messages of a session that ended and wasn't picked up come back after an hour", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal({ manual: true })
  try {
    const { call } = await openAsk(rig)
    await send(rig, "msg-0b7", "use the staging database instead")
    call.cut()
    // The session ends with its dialog (the terminal went).
    rig.sessions.set(SID, (k) => delete k.terminalId)
    rig.sessions.set(SID, (_k, s) => (s.menu = { kind: "unreadable", showingId: "unreadable-6b1f" }))
    await rig.time!.leap(SWEEP_MS)
    await rig.time!.leap(RETURN_AFTER_MS - 1)
    assert.equal(rig.app.events("message_returned").length, 0)
    const app = rig.appOn(DEVICES.pixel)
    await rig.time!.leap(SWEEP_MS)
    const ev = await app.waitFor((f) => f.type === "message_returned")
    const sample = loadSample("message_returned").value as any
    assertSameMeaning({ ...ev, seq: sample.seq, sessionId: sample.sessionId, text: sample.text }, sample)
    assert.equal(rig.sessions.get(SID)!.summary.queue.length, 0)
  } finally {
    await rig.close()
  }
})

test("later: a message set for a time waits (heldBecause later) and goes then; one for the next rest goes when the session rests", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal({ manual: true })
  try {
    rig.sessions.setState(SID, { kind: "under_way", because: "main" })
    const at = rig.clock.now() + 60_000
    const a = await send(rig, "msg-l1", "at noon", { later: { kind: "at", at } })
    assert.equal(a.ok.delivered, "later")
    const b = await send(rig, "msg-l2", "when you rest", { later: { kind: "next_rest" } })
    assert.equal(b.ok.delivered, "later")
    assert.deepEqual(rig.sessions.get(SID)!.summary.queue.map((q) => q.heldBecause), ["later", "later"])
    await rig.time!.advance(61_000)
    await until(() => typist.said.length === 1)
    assert.equal(typist.said[0]!.text, "at noon")
    rig.sessions.setState(SID, { kind: "at_rest", outcome: "done" })
    await rig.time!.advance(10)
    await until(() => typist.said.length === 2)
    assert.equal(typist.said[1]!.text, "when you rest")
  } finally {
    await rig.close()
  }
})

test("T-19.1: what a session set going holds up no message: while its own turn is over words are typed, a sweeping one and one for the next rest too; a stop has nothing to stop", { timeout: 60_000 }, async () => {
  for (const because of ["helpers", "isolated", "set_going", "watching"] as const) {
    const { rig, typist } = await rigWithTerminal({ manual: true })
    try {
      rig.sessions.setState(SID, { kind: "under_way", because: "main" })
      assert.equal((await send(rig, "m-queued", "and the plums")).ok.delivered, "agent_queue")
      assert.equal((await send(rig, "m-rest", "when you rest", { later: { kind: "next_rest" } })).ok.delivered, "later")
      assert.equal((await send(rig, "m-limit", "when it lifts", { later: { kind: "limit_lifts" } })).ok.delivered, "later")
      rig.sessions.setState(SID, { kind: "under_way", because })
      await rig.time!.advance(10)
      await until(() => typist.said.length === 3)
      // The agent took what it held; the list says so only once the typing is written down.
      await until(() => rig.sessions.get(SID)!.summary.queue.length === 0)
      assert.equal((await send(rig, "m-1", "and the pears")).ok.delivered, "typed")
      assert.equal((await send(rig, "m-2", "/compact")).ok.delivered, "typed")
      assert.equal((await send(rig, "m-3", "again", { later: { kind: "next_rest" } })).ok.delivered, "typed")
      assert.deepEqual(typist.said.map((s) => s.text), ["and the plums", "when you rest", "when it lifts", "and the pears", "/compact", "again"])
      typist.next = [{ outcome: "not_done", why: "stale" }]
      assert.deepEqual((await rig.app.request("session.stop", { sessionId: SID })).ok, { done: true, already: true })
    } finally {
      await rig.close()
    }
  }
})

test("while a turn runs, plain words go into the agent's own queue, but a command that clears the conversation is held until the turn is over", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    rig.sessions.setState(SID, { kind: "under_way", because: "main" })
    const a = await send(rig, "msg-s1", "and check the dates")
    assert.equal(a.ok.delivered, "agent_queue")
    const q = rig.sessions.get(SID)!.summary.queue
    assert.deepEqual([q[0]!.where, q[0]!.changeable], ["agent_queue", false])
    assert.equal(rig.sessions.get(SID)!.summary.canEditQueued, false)
    assert.equal(refusal(await rig.app.request("queue.change", { sessionId: SID, messageId: "msg-s1", text: "x" })).cause, "machine_cannot")
    assert.equal(refusal(await rig.app.request("queue.remove", { sessionId: SID, messageId: "msg-s1" })).cause, "machine_cannot")
    const b = await send(rig, "msg-s2", "/compact")
    assert.equal(b.ok.delivered, "kept")
    assert.equal(rig.sessions.get(SID)!.summary.queue[1]!.heldBecause, "turn_running")
    assert.equal(typist.said.length, 1)
    rig.sessions.setState(SID, { kind: "at_rest", outcome: "done" })
    await until(() => typist.said.length === 2)
    assert.equal(typist.said[1]!.text, "/compact")
    // At rest the agent took what it held.
    await until(() => rig.sessions.get(SID)!.summary.queue.length === 0)
  } finally {
    await rig.close()
  }
})

test("session.stop: Esc in the held terminal; what stopping emptied from the agent's queue comes back (queue_emptied_by_stop)", { timeout: 60_000 }, async () => {
  const { rig, typist } = await rigWithTerminal()
  try {
    rig.sessions.setState(SID, { kind: "under_way", because: "main" })
    await send(rig, "msg-q1", "then the docs")
    const r = await rig.app.request("session.stop", { sessionId: SID })
    assert.deepEqual(r.ok, { done: true, already: false })
    assert.deepEqual(typist.stopped, [T])
    const ev = await rig.app.waitFor((f) => f.type === "message_returned")
    assert.deepEqual([ev.messageId, ev.why, ev.text], ["msg-q1", "queue_emptied_by_stop", "then the docs"])
    assert.equal(rig.sessions.get(SID)!.summary.queue.length, 0)
  } finally {
    await rig.close()
  }
})

test("session.stop: only what the agent neither took in nor still holds comes back; the rest would be sent twice", { timeout: 60_000 }, async () => {
  const stands: Record<string, "neither" | "queued" | "said"> = { "taken in before": "said", "taken up next": "queued", "emptied": "neither" }
  const { rig } = await rigWithTerminal({ whereWords: async (_sid, words) => stands[words]! })
  try {
    rig.sessions.setState(SID, { kind: "under_way", because: "main" })
    await send(rig, "msg-a", "taken in before")
    await send(rig, "msg-b", "taken up next")
    await send(rig, "msg-c", "emptied")
    await rig.app.request("session.stop", { sessionId: SID })
    // The turn is over at once: what became of them is still looked for.
    rig.sessions.setState(SID, { kind: "at_rest", outcome: "done" })
    const ev = await rig.app.waitFor((f) => f.type === "message_returned")
    assert.equal(ev.messageId, "msg-c")
    assert.deepEqual(rig.sessions.get(SID)!.summary.queue.map((q) => q.messageId), ["msg-b"])
    stands["taken up next"] = "said"
    await until(() => rig.sessions.get(SID)!.summary.queue.length === 0)
    assert.equal(rig.app.frames.filter((f) => f.type === "message_returned").length, 1)
  } finally {
    await rig.close()
  }
})

test("session.stop refusals: gone, moved, and not_controllable with how to stop it at the terminal", { timeout: 60_000 }, async () => {
  const rig = await makeRig()
  try {
    rig.sessions.add("watched", { pid: 77, howToStop: "Press Esc in its terminal (tmux window 2)." })
    const r = refusal(await rig.app.request("session.stop", { sessionId: "watched" }))
    assert.deepEqual([r.cause, r.howAtTerminal], ["not_controllable", "Press Esc in its terminal (tmux window 2)."])
    assert.equal(refusal(await rig.app.request("session.stop", { sessionId: "nobody" })).cause, "gone")
    rig.sessions.moves.set("old", { to: "watched", how: "went_back", old: "gone", at: 1 })
    assert.equal(refusal(await rig.app.request("session.stop", { sessionId: "old" })).cause, "moved")
  } finally {
    await rig.close()
  }
})

test("a Codex session driven through Codex's server: words go by Codex.send (its queue while it works); stop by Codex.stop", { timeout: 60_000 }, async () => {
  const codex = new CodexStandIn()
  const rig = await makeRig({ codex })
  try {
    rig.sessions.add("cx-1", { agent: "codex", pid: 99 })
    codex.driven.add("cx-1")
    const a = await rig.app.request("message.send", { sessionId: "cx-1", messageId: "m1", text: "Now the plums too", attachments: [{ kind: "server_file", path: HERE_FILE, name: "a.ts" }] })
    assert.equal(a.ok.delivered, "typed")
    assert.deepEqual(codex.sent, [{ sessionId: "cx-1", words: "Now the plums too", files: [HERE_FILE] }])
    codex.working.add("cx-1")
    rig.sessions.setState("cx-1", { kind: "under_way", because: "main" })
    const b = await rig.app.request("message.send", { sessionId: "cx-1", messageId: "m2", text: "and then", attachments: [] })
    assert.equal(b.ok.delivered, "agent_queue")
    const s = await rig.app.request("session.stop", { sessionId: "cx-1" })
    assert.deepEqual(s.ok, { done: true, already: false })
    assert.deepEqual(codex.stopped, ["cx-1"])
    const ev = await rig.app.waitFor((f) => f.type === "message_returned")
    assert.equal(ev.why, "queue_emptied_by_stop")
  } finally {
    await rig.close()
  }
})

test("message.send refusals: invalid (nothing to send), too_large, gone", { timeout: 60_000 }, async () => {
  const { rig } = await rigWithTerminal()
  try {
    assert.equal(refusal(await send(rig, "m-e", "   ")).cause, "invalid")
    const big = refusal(await send(rig, "m-big", "x".repeat(100_001)))
    assert.ok(big.cause === "too_large" || big.cause === "invalid")
    rig.sessions.remove(SID)
    assert.equal(refusal(await send(rig, "m-g", "hello")).cause, "gone")
  } finally {
    await rig.close()
  }
})
