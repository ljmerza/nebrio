/** Since when a session stands still for the person (PROTOCOL §6.3, VS-1): the same moment for thirty days, through a restart, and from an ask to the terminal's menu. */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { Ask, TerminalMenu } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { inWorld, open, text, uuid, type World } from "./helpers/world.ts"

const DAY = 86_400_000
const LIMIT = { timeout: 60_000 }
const S = uuid(1)
const asked = (id: string, openedAt: number): Ask => ({ ...structuredClone((loadSample("session_changed~tool-call-waits-for-yes").value as any).session.asks[0]), sessionId: S, id, openedAt })
const MENU: TerminalMenu = { kind: "choices", showingId: "s1", question: text("Which fruit should the page show?"), options: [{ label: text("Pears"), current: true }, { label: text("Quinces"), current: false }], multiple: false, more: false }
const card = (w: World) => w.watcher.get(S)!.summary
const shows = (w: World, screen: object) => w.terminal({ terminalId: "t1", folder: w.folder("orchard"), startedFor: S, screen: screen as never })

/** The clock goes on by days; each day has a few rounds. */
async function days(w: World, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    w.time.setBack(-DAY)
    await w.advance(20_000)
  }
}
async function begin(w: World): Promise<void> {
  const f = await w.makeFolder("orchard")
  await w.claudeRunning(5001, S, f, { status: "busy" })
  await w.claudeConvo(S, f, { turn: open(w.time.now) })
  shows(w, { kind: "box", working: true })
  await w.start()
}

test("VS-1: a menu nobody chooses from stands for thirty days with the moment it was first seen, and a restart of the server changes nothing in it", LIMIT, () =>
  inWorld(async (w) => {
    await begin(w)
    assert.equal(card(w).waitsSince, undefined)
    await w.advance(60_000)
    shows(w, { kind: "menu", which: "question", menu: MENU })
    await w.look()
    const since = card(w).waitsSince!
    assert.ok(Math.abs(w.time.now - since) < 5_000)
    await days(w, 30)
    assert.deepEqual([card(w).state, card(w).waitsSince, card(w).turn?.waitingSince !== undefined], [{ kind: "asks_you", by: "menu" }, since, true])

    // While the server starts, the terminal isn't read yet: nothing is forgotten by that.
    shows(w, { kind: "starting" })
    await w.restartServer()
    assert.equal(card(w).waitsSince, undefined)
    shows(w, { kind: "menu", which: "question", menu: MENU })
    await w.look()
    assert.deepEqual([card(w).waitsSince, card(w).turn?.waitingSince], [since, since])

    // Answered: it waits no more, and the next time is another.
    shows(w, { kind: "box", working: true })
    await w.look()
    assert.equal(card(w).waitsSince, undefined)
    await w.settle()
    assert.deepEqual(w.storage.waiting.store.get().since, [])
    shows(w, { kind: "menu", which: "question", menu: { ...MENU, showingId: "s2" } })
    await w.look()
    assert.ok(card(w).waitsSince! > since + 30 * DAY)
  }))

test("VS-1: an ask says itself when it was asked, the oldest counts; gone to the terminal's own menu it waits since then, not since now", LIMIT, () =>
  inWorld(async (w) => {
    await begin(w)
    await w.advance(60_000)
    const at = w.time.now
    const asks = [asked("a2", at + 5_000), asked("a1", at)]
    await w.advance(6_000)
    w.watcher.part(S, "asks", asks)
    shows(w, { kind: "menu", which: "question", menu: MENU })
    await w.look()
    assert.equal(card(w).waitsSince, at)
    await days(w, 30)
    assert.equal(card(w).waitsSince, at)
    // Its hook is gone, and the dialog still stands.
    w.watcher.part(S, "asks", null)
    await w.look()
    await w.advance(5_000)
    assert.deepEqual([card(w).state, card(w).waitsSince], [{ kind: "asks_you", by: "menu" }, at])
  }))

test("one that went on, or ended, while the server was away isn't said to wait; what was kept of it goes", LIMIT, () =>
  inWorld(async (w) => {
    await begin(w)
    shows(w, { kind: "menu", which: "question", menu: MENU })
    await w.look()
    assert.ok(card(w).waitsSince)
    await w.stopServer()
    shows(w, { kind: "box", working: true })
    await w.restartServer()
    assert.equal(card(w).waitsSince, undefined)
    await w.advance(90_000)
    assert.deepEqual(w.storage.waiting.store.get().since, [])
  }))
