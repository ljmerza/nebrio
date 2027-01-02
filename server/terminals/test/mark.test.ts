/**
 * Where the terminal's own mark stands. Whoever answers an agent's own question for the person may press only the
 * choice the program itself marked, so what is told as `started` must be the program's doing and nobody's keys. A made-up program that draws
 * only what it is told, so that every order of keys and screens is forced; and the made-up agent for what the typist does.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import net from "node:net"
import { socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { FrameReader, Kind, jsonFrame, readMessage } from "../src/berth/protocol.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { createTerminals, type TerminalsOptions, type TerminalsServer } from "../src/terminals.ts"
import { createTypist } from "../src/typing.ts"
import { SIZE_START } from "../src/numbers.ts"
import { FACT_SCREENS, draw } from "./facts-screens.ts"
import { FAST, conversation, endBerths, removeDir, sleep, startFake, tempDir, until, it, mask } from "./helpers.ts"
import { program, type Program } from "./phone.ts"

/** So slow to believe what it sees that a test can put anything between the first look and the second. */
const SLOW = { quietMs: 60, maxWaitMs: 250, confirmMs: 1_200 }
const DOWN = "\x1b[B"

const paint = (rows: string[]): string => "\x1b[?1049h\x1b[H\x1b[2J" + rows.map((r, i) => `\x1b[${i + 1};1H${r}`).join("")
/** The trust question, its mark on the first or the second choice. */
const question = (mark: 0 | 1, path = "/w/a"): string => paint([
  "─".repeat(100), " Trust this folder?", ` ${path}`, " Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions",
  ` ${mark === 0 ? "❯" : " "} No, exit`, ` ${mark === 1 ? "❯" : " "} Yes, I trust this folder`, " enter to confirm · esc to cancel",
])
const BOX = paint(draw(FACT_SCREENS.find((s) => s.name === "at rest (§2.1)")!, 100, SIZE_START.rows).cells.map((r) => r.map((c) => c.ch).join("").trimEnd()))

describe("where the terminal's mark stands", () => {
  let dir: string
  const open: (() => void)[] = []
  before(() => {
    dir = tempDir("mark")
  })
  after(async () => {
    for (const f of open.splice(0)) f()
    await endBerths()
    removeDir(dir)
  })

  async function server(timing: TerminalsOptions["timing"] = FAST): Promise<TerminalsServer> {
    const t = createTerminals({ mask, dir, timing, rescanMs: 200 })
    open.push(() => t.stop())
    await t.ready()
    return t
  }
  interface Scene { t: TerminalsServer; id: string; p: Program; keys(s: string): Promise<void> }
  /** A program under a berth, a server that watches it, and a person at another device. */
  async function scene(timing?: TerminalsOptions["timing"]): Promise<Scene> {
    const p = await program(dir, { cols: 100, rows: SIZE_START.rows })
    const t = await server(timing)
    const id = p.hello.id
    await until(() => t.get(id) !== undefined, 30_000, "the server to watch it")
    const person = await BerthClient.connect(socketPath(dir, id), { role: "view", who: "device:phone-1", output: false })
    open.push(() => (person.close(), p.close()))
    return {
      t, id, p,
      async keys(s) {
        const had = p.fake.events.length
        person.input(s)
        await p.fake.waitFor((e) => p.fake.events.indexOf(e) >= had && typeof e.hex === "string")
      },
    }
  }
  const openMenu = (t: TerminalsServer, id: string): Extract<HeldTerminal["screen"], { kind: "menu" }> | undefined => {
    const s = t.get(id)?.screen
    return s?.kind === "menu" && s.menu.kind === "choices" ? s : undefined
  }
  /** The showing of the menu whose question has `words`, once it is told. */
  async function showing(t: TerminalsServer, id: string, words = "/w/a"): Promise<string> {
    await until(() => {
      const m = openMenu(t, id)?.menu
      return m?.kind === "choices" && m.question.text.includes(words)
    }, 12_000, `the menu ${words}`)
    return openMenu(t, id)!.menu.showingId
  }

  it("tells where the program put it and where it is now, on a no as on a yes", async () => {
    for (const at of [0, 1] as const) {
      const { t, id, p, keys } = await scene()
      await p.write(question(at))
      const s = await showing(t, id)
      assert.deepEqual(t.mark(id, s), { started: at, now: at })
      await keys(at === 0 ? DOWN : "\x1b[A")
      await p.write(question(at === 0 ? 1 : 0))
      await until(() => t.mark(id, s)?.now === 1 - at, 30_000, "the mark moved")
      assert.deepEqual(t.mark(id, s), { started: at, now: 1 - at }, "where it started stays, however it is moved")
      assert.equal(openMenu(t, id)!.menu.showingId, s)
    }
  })

  it("is only for the showing that is named, and only while it shows", async () => {
    const { t, id, p } = await scene()
    await p.write(question(0))
    const s = await showing(t, id)
    assert.ok(t.mark(id, s))
    assert.equal(t.mark(id, "show-aaaaaaaaaaaaaaaa"), undefined)
    assert.equal(t.mark("t-aaaaaaaaaaaa", s), undefined)
    await p.write(question(1, "/w/b"))
    const next = await showing(t, id, "/w/b")
    assert.equal(t.mark(id, s), undefined, "an older showing says nothing of the newer")
    assert.deepEqual(t.mark(id, next), { started: 1, now: 1 })
    await p.write(BOX)
    await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
    assert.equal(t.mark(id, next), undefined)
  })

  it("isn't said to have started where a key typed before the question was drawn may have put it", async () => {
    const { t, id, p, keys } = await scene()
    await keys(DOWN)
    await p.write(question(1))
    assert.deepEqual(t.mark(id, await showing(t, id)), { now: 1 }, "the yes, but not the program's")
    // The program has shown a question whole since then, so that key is spent.
    await sleep(500)
    await p.write(question(0, "/w/b"))
    assert.deepEqual(t.mark(id, await showing(t, id, "/w/b")), { started: 0, now: 0 })
    // And the next key counts like the first.
    await sleep(500)
    await keys(DOWN)
    await p.write(question(1, "/w/c"))
    assert.deepEqual(t.mark(id, await showing(t, id, "/w/c")), { now: 1 })
  })

  it("a screen that can't be read doesn't show that the program took the keys before it", async () => {
    const { t, id, p, keys } = await scene()
    await p.write(paint(["Getting ready"]))
    await sleep(500)
    await keys(DOWN)
    await p.write(paint(["Getting ready", "Nearly there"]))
    await sleep(600)
    await p.write(question(1))
    assert.deepEqual(t.mark(id, await showing(t, id)), { now: 1 })
  })

  it("isn't said to have started where a key between the first look and the second may have put it", async () => {
    const { t, id, p, keys } = await scene(SLOW)
    await p.write(question(0))
    await sleep(500)
    assert.equal(openMenu(t, id), undefined, "seen once, not told yet")
    await keys(DOWN)
    await p.write(question(1))
    assert.deepEqual(t.mark(id, await showing(t, id)), { now: 1 })
  })

  it("a key that lands while a screen is looked at is spent only at the next look", async () => {
    const { t, id, p, keys } = await scene(SLOW)
    await p.write(BOX)
    await sleep(500)
    await keys(DOWN) // between the two looks at the box: the program may not have read it
    await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
    await p.write(question(1))
    assert.deepEqual(t.mark(id, await showing(t, id)), { now: 1 })
  })

  it("Enter alone moves no mark; an arrow right before it may move the next one's", async () => {
    const { t, id, p, keys } = await scene()
    await p.write(question(0))
    await showing(t, id)
    await keys("\r")
    await p.write(question(0, "/w/b"))
    assert.deepEqual(t.mark(id, await showing(t, id, "/w/b")), { started: 0, now: 0 })
    await keys(DOWN)
    await keys("\r")
    await p.write(question(1, "/w/c"))
    assert.deepEqual(t.mark(id, await showing(t, id, "/w/c")), { now: 1 })
  })

  it("words typed in the box before don't matter once the box has been seen after them", async () => {
    const { t, id, p, keys } = await scene()
    await keys("hello")
    await p.write(BOX)
    await until(() => t.get(id)?.screen.kind === "box", 30_000, "the box")
    await sleep(500)
    await keys("\r")
    await p.write(question(0))
    assert.deepEqual(t.mark(id, await showing(t, id)), { started: 0, now: 0 })
  })

  it("what a terminal answers by itself isn't a key; the mouse is", async () => {
    const { t, id, p } = await scene()
    const shell = await BerthClient.connect(socketPath(dir, id), { role: "shell", who: "computer", output: true, answers: true })
    open.push(() => shell.close())
    shell.input("\x1b[?62;4c\x1b[I\x1b[12;1R")
    await p.fake.waitFor((e) => typeof e.hex === "string")
    await p.write(question(0))
    assert.deepEqual(t.mark(id, await showing(t, id)), { started: 0, now: 0 })
    const had = p.fake.events.length
    shell.input("\x1b[<0;5;6M")
    await p.fake.waitFor((e) => p.fake.events.indexOf(e) >= had && typeof e.hex === "string")
    await p.write(question(1, "/w/b"))
    assert.deepEqual(t.mark(id, await showing(t, id, "/w/b")), { now: 1 })
  })

  it("a server that finds the question open says where it started only if nobody ever typed there", async () => {
    const { t, id, p, keys } = await scene()
    await p.write(question(0))
    await showing(t, id)
    t.stop()
    const second = await server()
    assert.deepEqual(second.mark(id, await showing(second, id)), { started: 0, now: 0 })
    second.stop()
    await keys(DOWN)
    await p.write(question(1))
    const third = await server()
    assert.deepEqual(third.mark(id, await showing(third, id)), { now: 1 })
  })

  it("after words the server typed and sent, a question that opens at once has a known mark", async () => {
    const t = await server(SLOW)
    const { hello, fake } = await startFake(dir)
    open.push(() => fake.close())
    await until(() => t.get(hello.id)?.screen.kind === "box", 30_000, "the box")
    const said = createTypist(t, { conversation, timing: { settleMs: 2_800, conversationMs: 540 } }).say(hello.id, { text: "tidy the notes" })
    await fake.waitFor((e) => e.sent !== undefined, 30_000)
    fake.send({ do: "menu", menu: { kind: "permission" } })
    assert.deepEqual(t.mark(hello.id, await showing(t, hello.id, "Do you want to proceed?")), { started: 0, now: 0 })
    await said
  })

  it("after a press of the server's own the next question's mark is known, though the arrows went in just before", async () => {
    const t = await server(SLOW)
    const { hello, fake } = await startFake(dir)
    open.push(() => fake.close())
    await until(() => t.get(hello.id)?.screen.kind === "box", 30_000, "the box")
    const typist = createTypist(t, { conversation, timing: { settleMs: 2_800 } })
    fake.send({ do: "menu", menu: { kind: "permission" } })
    const first = await showing(t, hello.id, "Do you want to proceed?")
    assert.deepEqual(t.mark(hello.id, first), { started: 0, now: 0 })
    const pressed = typist.press(hello.id, first, { kind: "pick", index: 1 })
    await fake.waitFor((e) => e.picked !== undefined)
    fake.send({ do: "menu", menu: { kind: "trust" } })
    await pressed
    assert.deepEqual(t.mark(hello.id, await showing(t, hello.id, "Accessing workspace")), { started: 0, now: 0 })
  })

  it("on a row that is no option it stands nowhere", async () => {
    const t = await server()
    const { hello, fake } = await startFake(dir)
    open.push(() => fake.close())
    const steps = [{ title: "Fruit", question: "Which fruit?", multiple: true, options: [{ label: "Apple" }, { label: "Pear" }] }]
    fake.send({ do: "menu", menu: { kind: "question", steps } })
    const s = await showing(t, hello.id, "Which fruit?")
    assert.deepEqual(t.mark(hello.id, s), { started: 0, now: 0 })
    fake.send({ do: "keys", data: DOWN + DOWN + DOWN })
    await until(() => t.mark(hello.id, s)?.now === undefined, 30_000, "the mark on the submit row")
    assert.deepEqual(t.mark(hello.id, s), { started: 0 })
  })

  it("goes to no app, and the berth says that something was typed to servers that watch, never what", async () => {
    const { t, id, p, keys } = await scene()
    const heard = async (hello: object): Promise<Record<string, unknown>[]> => {
      const got: Record<string, unknown>[] = []
      const s = net.createConnection(socketPath(dir, id))
      const reader = new FrameReader()
      s.on("data", (d: Buffer) => {
        for (const f of reader.push(d) ?? []) if (f.kind === Kind.Json) got.push(readMessage(f.body)!)
      })
      s.write(jsonFrame({ type: "hello", protocol: 1, who: "x", output: true, ...hello }))
      open.push(() => s.destroy())
      await until(() => got.some((m) => m.type === "screen"), 30_000, "its screen")
      return got
    }
    const asks = await heard({ role: "server" })
    const others = [await heard({ role: "view" }), await heard({ role: "shell" })]
    assert.equal(asks[0]!.typed, false)
    await keys("a-secret-word")
    await keys("\r")
    await p.write(question(0))
    await until(() => asks.some((m) => m.type === "typed"), 30_000, "the word of it")
    assert.deepEqual(asks.filter((m) => m.type === "typed"), [{ type: "typed" }], "once, and not for Enter")
    for (const o of others) assert.ok(!o.some((m) => m.type === "typed"))
    const s = await showing(t, id)
    assert.ok(!/started|"mark" | "now"/.test(JSON.stringify(openMenu(t, id))), "no message has it")
    assert.deepEqual(t.mark(id, s), { now: 0 })
  })
})
