/** `session.rename`: a new name goes to the agent in the session's own terminal; while it can't take one, it waits and says so. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { inWorld, uuid, World } from "./helpers/world.ts"

type Json = any
const MENU = { kind: "menu" as const, which: "other", menu: { kind: "unreadable" as const, showingId: "m1" } }
const BOX = { kind: "box" as const, working: false }

/** A session in a terminal the server holds. */
async function own(w: World, n: number, o: { screen?: object } = {}) {
  const f = await w.makeFolder(`p${n}`)
  await w.claudeRunning(5000 + n, uuid(n), f)
  const path = await w.claudeConvo(uuid(n), f, { turn: { kind: "closed", how: "done", endedAt: w.time.now } })
  w.terminal({ terminalId: `t${n}`, pid: 5000 + n, folder: f, startedFor: uuid(n), screen: BOX, ...(o as object) })
  return { id: uuid(n), f, pid: 5000 + n, path, terminalId: `t${n}` }
}
const rename = (w: World, sessionId: string, name: string): Promise<Json> => w.ask("session.rename", { sessionId, name })
const pending = (w: World, id: string) => w.watcher.get(id)?.summary.pendingName

test("a name is told to the agent in its terminal, on one line, with nothing hidden in it", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    await w.start()
    assert.deepEqual((await rename(w, s.id, " Alto\n parts ")).ok, { taken: "now" })
    assert.deepEqual(w.typing.typed, [{ terminalId: "t1", text: "/rename Alto parts" }])
    assert.equal(pending(w, s.id), undefined)
    await rename(w, s.id, "a\u202Eb")
    const texts = (w.typing.typed as { text: string }[]).map((t) => t.text)
    assert.ok(texts.length === 2 && !texts[1].includes("\u202E"))
  }))

test("session.rename.answer: while a question is open it waits, stands on the card, and is taken once the box is back", () =>
  inWorld(async (w) => {
    const s = await own(w, 1, { screen: MENU })
    await w.start()
    assert.deepEqual((await rename(w, s.id, "Alto parts")).ok, (loadSample("session.rename.answer").value as Json).ok)
    await w.advance(1_100)
    assert.equal(w.app!.sessions.get(s.id)!.pendingName, "Alto parts")
    await w.advance(60_000)
    assert.deepEqual(w.typing.typed, [], "what is typed now would be an answer")
    w.terminal({ terminalId: "t1", folder: s.f, screen: BOX })
    await w.advance(5_000)
    assert.deepEqual([...w.typing.typed as { text: string }[]].map((t) => t.text), ["/rename Alto parts"])
    assert.ok(!("pendingName" in w.app!.sessions.get(s.id)!))
    await w.advance(60_000)
    assert.equal(w.typing.typed.length, 1)
  }))

test("somebody's words stand in the box: it waits and tries again; typed though nobody could see what came of it, it isn't typed twice", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    await w.start()
    w.typing.outcome = { outcome: "not_done" }
    assert.equal((await rename(w, s.id, "Alto parts")).ok.taken, "later")
    w.typing.outcome = { outcome: "not_known" }
    await w.advance(10_000)
    assert.equal(w.typing.typed.length, 1)
    assert.equal(pending(w, s.id), undefined)
  }))

test("V-33: of names asked for while it can't take one only the newest is taken, also over a restart of the server", () =>
  inWorld(async (w) => {
    const s = await own(w, 1, { screen: MENU })
    await w.start()
    for (const n of ["One", "Two", "Three"]) await rename(w, s.id, n)
    await w.restartServer()
    assert.equal(pending(w, s.id), "Three")
    w.terminal({ terminalId: "t1", folder: s.f, screen: BOX })
    await w.advance(5_000)
    assert.deepEqual(w.typing.typed.map((t) => t.text), ["/rename Three"])
  }))

test("a newer name asked for while an older is being typed is typed after it", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    await w.start()
    let second: Promise<Json> | undefined
    w.typing.between = () => {
      w.typing.between = undefined
      second = w.watcher.rename(s.id, "Two")
      return new Promise((r) => setImmediate(r))
    }
    await rename(w, s.id, "One")
    assert.equal(await second, "now")
    assert.deepEqual(w.typing.typed.map((t) => t.text), ["/rename One", "/rename Two"])
  }))

test("a name waiting for a conversation that is cleared, or whose session ends first, is dropped, and whoever writes the chat is told", async () => {
  const dropped: string[][] = []
  await inWorld(async (w) => {
    const s = await own(w, 1, { screen: MENU })
    await w.start()
    await rename(w, s.id, "Alto parts")
    await w.claudeConvo(uuid(2), s.f)
    await w.processFile(s.pid, { sessionId: uuid(2), cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle" })
    w.news({ agent: "claude_code", sessionId: uuid(2), kind: "began", how: "cleared", pid: s.pid, terminalId: "t1" })
    await w.look()
    assert.deepEqual([pending(w, s.id), pending(w, uuid(2)), dropped], [undefined, undefined, [[s.id, "Alto parts"]]])
    await rename(w, uuid(2), "Tenor parts")
    w.kill(s.pid)
    w.terminal({ terminalId: "t1", folder: s.f, ended: { at: w.time.now } })
    await w.look()
    await w.advance(10_000)
    assert.deepEqual([dropped.at(-1), dropped.length], [[uuid(2), "Tenor parts"], 2])
    assert.deepEqual([w.typing.typed, w.storage.kept.store.get().pendingNames], [[], []])
  }, { nameNotTaken: (...a) => void dropped.push(a) })
})

test("VS-23: the terminal shows another session before the first key: nothing is typed, and the name still waits", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    await w.claudeConvo(uuid(2), s.f)
    await w.start()
    w.typing.between = async () => {
      w.typing.between = undefined
      w.time.now += 1_000
      await w.processFile(s.pid, { sessionId: uuid(2), cwd: s.f, procStart: String(s.pid * 7), kind: "interactive", entrypoint: "cli", status: "idle" })
      w.news({ agent: "claude_code", sessionId: uuid(2), kind: "began", how: "picked_up", pid: s.pid, terminalId: "t1" })
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
    }
    await rename(w, s.id, "Alto parts")
    await w.advance(5_000)
    assert.deepEqual(w.typing.typed, [])
  }))

test("a new name is refused with its reason: it is too long or invisible, the session is Codex's or runs in a terminal of somebody else's, it went on elsewhere, or there is none", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    const f = await w.makeFolder("out")
    await w.claudeRunning(6000, uuid(6), f)
    await w.claudeConvo(uuid(6), f)
    await w.codexConvo(uuid(7), f)
    await w.claudeConvo(uuid(3), f)
    await w.start()
    const why = async (id: string, name: string) => {
      const { refused } = await rename(w, id, name)
      return [refused.cause, refused.says, refused.limit, refused.howAtTerminal]
    }
    assert.equal((await why(s.id, "x".repeat(81)))[0], "too_large", "by the messages' own reader")
    assert.deepEqual(await why(s.id, " \n "), ["invalid", "A name needs at least one character that can be seen.", undefined, undefined])
    assert.deepEqual(await why(uuid(7), "X"), ["not_controllable", "Codex can't be given another name from here.", undefined, undefined])
    assert.deepEqual(await why(uuid(6), "X"), ["not_controllable", "The server sees this session's terminal but can't type there.", undefined, "Type /rename and the new name in its terminal."])
    assert.equal((await why(uuid(99), "X"))[0], "gone")
    await w.watcher.move(s.id, { to: uuid(3), how: "went_back", old: "gone", at: w.time.now })
    await w.look()
    const moved = (await rename(w, s.id, "X")).refused
    assert.deepEqual([moved.cause, moved.moved.to], ["moved", uuid(3)])
    assert.deepEqual(w.typing.typed, [])
  }))

test("a typist that breaks: the name isn't said to be taken", () =>
  inWorld(async (w) => {
    const s = await own(w, 1)
    await w.start()
    w.typing.between = () => {
      throw new Error("a secret in the message")
    }
    assert.equal((await rename(w, s.id, "Alto parts")).ok.taken, "later")
    assert.deepEqual(w.problems.at(-1), { kind: "name_failed", errorName: "Error" })
  }))
