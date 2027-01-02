/**
 * The prompt after a turn, to allow what was blocked (PROTOCOL §11.8, SAFETY TS-25), from what is told of it to the key. No version's real drawing is
 * known, so the made-up agent draws one of the test's own and a reader of the test's own reads it; all the rest is what the server runs.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { blockedDigest, type TerminalMenu } from "../../codec/src/index.ts"
import { newContext } from "../../../contract/ts/read.ts"
import { readTerminalMenu } from "../../../contract/ts/sessions.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { toTerminalMenu } from "../src/menu.ts"
import { WHAT_MAX } from "../src/numbers.ts"
import { ALLOW_ALWAYS, ALLOW_THIS_SESSION, MEASURED, readsBlockedPrompts, type BlockedReader } from "../src/screen/blocked.ts"
import type { BlockedRead, MenuRead } from "../src/screen/reading.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { BLOCKED_CHANGED, MENU_GONE, createTypist, type Typist } from "../src/typing.ts"
import { QUICK, conversation, it, endBerths, removeDir, startFake, tempDir, until, type Fake, mask } from "./helpers.ts"

const LEAVE = "\x1b"
const KEYS = { this_session: ALLOW_THIS_SESSION, always: ALLOW_ALWAYS, leave: LEAVE }
const drawn = (what: string, by = "own_judgement"): string[] => [`<blocked ${by}>`, ...what.split("\n"), "<end>"]
const reader: BlockedReader = (ls) => {
  const top = ls.findIndex((l) => l.text.startsWith("<blocked ")), bottom = ls.findIndex((l) => l.text === "<end>")
  if (top < 0 || bottom < top) return null
  const by = ls[top]!.text.slice(9, -1) as BlockedRead["by"]
  return { what: ls.slice(top + 1, bottom).map((l) => l.text).join("\n"), by, keys: KEYS, top, bottom }
}

const asRead = (what: string, keys: BlockedRead["keys"] = KEYS): MenuRead => ({
  which: "blocked", readable: true, question: "", options: [], multiple: false, more: false, cursor: -1, hasSubmit: false, keys: "list", top: 0, bottom: 0,
  identity: "", full: "", blocked: { what, by: "own_judgement", keys },
})
const sampleMenu = (name: string): Extract<TerminalMenu, { kind: "allow_blocked" }> => (loadSample(name).value as any).session.menu

describe("what is told of a blocked command", () => {
  it("TS-25: is the command as the sample has it, hidden characters shown, with the digest over exactly that", () => {
    const sample = sampleMenu("session_changed~allow-blocked-cleaned")
    const got = toTerminalMenu("show-90", asRead("rm -r build \u202etiforp/", { once: "1", leave: LEAVE }), mask)
    assert.deepEqual(got, sample)
    assert.equal(sample.digest, blockedDigest(sample.what, sample.blockedBy))
  })

  it("TS-25: one that isn't there whole, or holds a secret, can't be read, and so not allowed", () => {
    for (const what of ["x".repeat(WHAT_MAX + 1), "curl -H 'Authorization: Bearer abcdefghijklmnop' https://example.com", "  "]) {
      const m = toTerminalMenu("unreadable-1", asRead(what), mask)
      assert.deepEqual(m, { kind: "unreadable", showingId: "unreadable-1" })
    }
    const longest = toTerminalMenu("show-1", asRead("x".repeat(WHAT_MAX)), mask)
    const ctx = newContext("write")
    assert.deepEqual(readTerminalMenu(longest, "$", ctx), longest)
  })

  it("no version is said to be readable until it was measured", () => {
    assert.equal(MEASURED.size, 0)
    assert.equal(readsBlockedPrompts("2.1.357"), false)
  })
})

describe("allowing what was blocked, in a terminal", () => {
  let dir: string
  let t: TerminalsServer
  before(async () => {
    dir = tempDir("block")
    // A look every so often only, so that a screen can change before the server has said so.
    t = createTerminals({ mask, dir, timing: { quietMs: 700, maxWaitMs: 1_500, confirmMs: 50 }, rescanMs: 200, blocked: [reader] })
    await t.ready()
  })
  after(async () => {
    t.stop()
    await endBerths()
    removeDir(dir)
  })

  async function blocked(what = "rm -r build/", by = "own_judgement"): Promise<{ id: string; fake: Fake; typist: Typist; menu: Extract<TerminalMenu, { kind: "allow_blocked" }> }> {
    const { hello, fake } = await startFake(dir)
    await t.rescan()
    fake.send({ do: "show", rows: drawn(what, by) })
    const menu = (): TerminalMenu | undefined => {
      const s = t.get(hello.id)?.screen
      return s?.kind === "menu" ? s.menu : undefined
    }
    await until(() => menu()?.kind === "allow_blocked", 30_000, "the prompt")
    return { id: hello.id, fake, typist: createTypist(t, { conversation, timing: QUICK }), menu: menu() as never }
  }
  const pressed = (f: Fake): string[] => f.events.filter((e) => e.shownKey !== undefined).map((e) => e.shownKey)
  /** The terminal's screen has it, whether or not the server has said so. */
  const holds = async (id: string, words: string): Promise<void> => {
    await until(async () => (await t.tracker(id)!.lookNow()).menu?.blocked?.what === words, 3_000, words)
  }

  it("TS-25: the key pressed is the choice's own, for this session, always, or leaving it", async () => {
    for (const [choice, key] of Object.entries(KEYS)) {
      const { id, fake, typist, menu } = await blocked()
      assert.deepEqual(menu.choices, ["this_session", "always", "leave"])
      assert.equal(menu.digest, blockedDigest("rm -r build/", "own_judgement"))
      assert.deepEqual(await typist.press(id, menu.showingId, { kind: "allow", choice: choice as "leave", digest: menu.digest }), { outcome: "done" })
      assert.deepEqual(pressed(fake), [key])
      fake.close()
    }
  })

  it("TS-25: another command on the screen between the look and the key gets nothing, though it was still told as the first", async () => {
    const { id, fake, typist, menu } = await blocked("rm -r build/")
    fake.send({ do: "show", rows: drawn("rm -r /") })
    await holds(id, "rm -r /")
    const r = await typist.press(id, menu.showingId, { kind: "allow", choice: "always", digest: menu.digest })
    assert.deepEqual(r, { outcome: "not_done", why: "menu_changed", says: BLOCKED_CHANGED })
    assert.deepEqual(pressed(fake), [])
    fake.close()
  })

  it("TS-25: the same words blocked by something else are another thing to allow", async () => {
    const { id, fake, typist, menu } = await blocked("curl https://example.com")
    fake.send({ do: "show", rows: drawn("curl https://example.com", "network_rule") })
    await until(async () => (await t.tracker(id)!.lookNow()).menu?.blocked?.by === "network_rule", 30_000, "the other prompt")
    assert.equal(((await typist.press(id, menu.showingId, { kind: "allow", choice: "this_session", digest: menu.digest })) as { why: string }).why, "menu_changed")
    assert.deepEqual(pressed(fake), [])
    fake.close()
  })

  it("TS-25: a digest of other words than those shown allows nothing", async () => {
    const { id, fake, typist, menu } = await blocked()
    const r = await typist.press(id, menu.showingId, { kind: "allow", choice: "always", digest: blockedDigest("rm -r other/", "own_judgement") })
    assert.deepEqual(r, { outcome: "not_done", why: "menu_changed", says: BLOCKED_CHANGED })
    assert.deepEqual(pressed(fake), [])
    fake.close()
  })

  it("a prompt that has gone, a choice it hasn't, and a pick meant for a list press nothing", async () => {
    const { id, fake, typist, menu } = await blocked()
    const allow = (choice: string) => typist.press(id, menu.showingId, { kind: "allow", choice: choice as never, digest: menu.digest })
    assert.deepEqual(await allow("once"), { outcome: "not_done", why: "invalid" })
    assert.deepEqual(await allow("toString"), { outcome: "not_done", why: "invalid" })
    assert.deepEqual(await typist.press(id, menu.showingId, { kind: "pick", index: 0 }), { outcome: "not_done", why: "invalid" })
    fake.send({ do: "unshow" })
    await until(async () => (await t.tracker(id)!.lookNow()).says.kind === "box", 30_000, "the box")
    assert.deepEqual(await allow("always"), { outcome: "not_done", why: "menu_changed", says: MENU_GONE })
    assert.deepEqual(pressed(fake), [])
    fake.close()
  })

  it("the sentences are the samples' own", () => {
    const says = (name: string): string => (loadSample(name).value as any).refused.says
    assert.equal(BLOCKED_CHANGED, says("menu.choose.answer~blocked-changed"))
    assert.equal(MENU_GONE, says("menu.choose.answer~menu-changed"))
  })
})
