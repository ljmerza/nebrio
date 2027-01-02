/**
 * End to end: `terminal.screen` says what the program has switched on and brings the earlier lines a
 * view asked for (PROTOCOL §11.9, T-6.4). A made-up program under a real berth, the channel, and a phone whose every frame is read strictly.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { loadSample } from "../../codec/src/testing/index.ts"
import { openTerminalChannel, type ChannelHandle, type ChannelOptions } from "../src/channel.ts"
import { newTerminalId, socketPath } from "../src/folder.ts"
import { BerthClient } from "../src/berth/client.ts"
import { FrameReader, Kind, frame, jsonFrame, readMessage } from "../src/berth/protocol.ts"
import net from "node:net"
import { endBerths, removeDir, sleep, startFake, tempDir, until, it } from "./helpers.ts"
import { AT_FIRST, Phone, program, type Program, type WireModes } from "./phone.ts"

let dir: string
let device = 0
const handles: ChannelHandle[] = []
function open(terminalId: string, o: Partial<ChannelOptions> = {}, phone = new Phone(`laptop-${device++}`)): { phone: Phone; h: ChannelHandle } {
  const h = openTerminalChannel(phone, { dir, terminalId, pollMs: 20, ...o })
  handles.push(h)
  return { phone, h }
}
/** Lines of the made-up program: `from` to `to`, each its own. */
const numbered = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\r\n`).join("")
const words = (rows: string[]): string[] => rows.map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trimEnd())
const upTo = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`)

before(() => {
  dir = tempDir("modes")
})
after(async () => {
  for (const h of handles) h.close("server_stopping")
  await endBerths()
  removeDir(dir)
})

/** Each mode of the contract, how a program switches it on and off, and what the screen then says. */
const MODES: { what: string; on: string; off: string; says: Partial<WireModes> }[] = [
  { what: "a paste as one piece", on: "\x1b[?2004h", off: "\x1b[?2004l", says: { bracketedPaste: true } },
  { what: "the mouse, presses (oldest form)", on: "\x1b[?9h", off: "\x1b[?9l", says: { mouse: "press" } },
  { what: "the mouse, presses", on: "\x1b[?1000h", off: "\x1b[?1000l", says: { mouse: "press" } },
  { what: "the mouse, dragging", on: "\x1b[?1002h", off: "\x1b[?1002l", says: { mouse: "drag" } },
  { what: "the mouse, everything", on: "\x1b[?1003h", off: "\x1b[?1003l", says: { mouse: "all" } },
  { what: "how the mouse is written", on: "\x1b[?1006h", off: "\x1b[?1006l", says: { mouseSgr: true } },
  { what: "which cursor keys", on: "\x1b[?1h", off: "\x1b[?1l", says: { cursorKeysApp: true } },
  { what: "the other screen", on: "\x1b[?1049h", off: "\x1b[?1049l", says: { otherScreen: true } },
  { what: "the cursor", on: "\x1b[?25l", off: "\x1b[?25h", says: { cursorShown: false } },
  { what: "all of them, set at once", on: "\x1b[?1049h\x1b[?1;25;1000;1002;1003;1006;2004h\x1b[?25l", off: "\x1b[?1;1000;1002;1003;1006;2004;1049l\x1b[?25h",
    says: { bracketedPaste: true, mouse: "all", mouseSgr: true, cursorKeysApp: true, otherScreen: true, cursorShown: false } },
]

describe("what the program has switched on (PROTOCOL §11.9, T-6.4)", () => {
  let p: Program
  before(async () => {
    p = await program(dir)
  })
  after(() => p.close())

  for (const m of MODES) it(`says ${m.what}: on, in a screen sent anew, and off again`, async () => {
    await p.write("\x1bc")
    const early = open(p.hello.id)
    assert.deepEqual((await early.phone.first()).modes, AT_FIRST)
    await p.write(m.on + "x")
    const on = { ...AT_FIRST, ...m.says }
    // One that joins now; one that was there and follows the output; and that one again after it fell behind.
    const late = open(p.hello.id)
    assert.deepEqual((await late.phone.first()).modes, on)
    await until(async () => isDeepStrictEqual((await early.phone.app()).modes, on), 30_000, "the change in the output")
    early.phone.queued = 10_000_000
    await p.write("y")
    await sleep(60)
    early.phone.queued = 0
    await until(() => early.phone.screens.length === 2, 30_000, "a screen sent anew")
    assert.deepEqual(early.phone.screens[1]!.modes, on)
    await p.write(m.off + "z")
    const last = open(p.hello.id)
    assert.deepEqual((await last.phone.first()).modes, AT_FIRST)
    for (const o of [early, late]) await until(async () => isDeepStrictEqual((await o.phone.app()).modes, AT_FIRST), 30_000, "off again")
    for (const o of [early, late, last]) o.h.close("server_stopping")
  })

  it("says what a reset leaves: a full one everything as at first, a soft one the keys, the paste and the cursor", async () => {
    await p.write("\x1b[?1;1002;1006;2004h\x1b[?25l\x1b[!p")
    const soft = open(p.hello.id)
    assert.deepEqual((await soft.phone.first()).modes, { ...AT_FIRST, mouse: "drag", mouseSgr: true })
    await p.write("\x1b[?1;1049;2004h\x1b[?25l\x1bc")
    const full = open(p.hello.id)
    assert.deepEqual((await full.phone.first()).modes, AT_FIRST)
    for (const o of [soft, full]) o.h.close("server_stopping")
  })

  it("says no mouse while the program wants its places in pixels, which the app can't give", async () => {
    await p.write("\x1b[?1003;1006;1016h")
    const a = open(p.hello.id)
    assert.deepEqual((await a.phone.first()).modes, AT_FIRST)
    await p.write("\x1b[?1016l\x1b[?1006h")
    const b = open(p.hello.id)
    assert.deepEqual((await b.phone.first()).modes, { ...AT_FIRST, mouse: "all", mouseSgr: true })
    await p.write("\x1bc")
    for (const o of [a, b]) o.h.close("server_stopping")
  })

  it("loses no mode whose sequence is cut by the moment the screen is taken: joining, falling behind, a new size, a shell", async () => {
    const seq = "\x1b[?1000;1002;1003;1004;1006;2004h"
    const want = { ...AT_FIRST, bracketedPaste: true, mouse: "all", mouseSgr: true }
    const same = async (o: { phone: Phone }, what: string): Promise<void> => {
      await until(async () => (await o.phone.app()).modes.mouseSgr, 30_000, `the modes: ${what}`)
      const app = await o.phone.app()
      assert.deepEqual(app.modes, want, what)
      assert.equal(app.text.trim(), "ab", `${what}: no piece of the sequence is drawn as text`)
    }
    for (const cut of [1, 2, 3, 6, seq.length - 1]) {
      await p.write("\x1bcab")
      const there = open(p.hello.id)
      const behind = open(p.hello.id)
      await Promise.all([there.phone.first(), behind.phone.first()])
      behind.phone.queued = 10_000_000
      await p.write(seq.slice(0, cut))
      await sleep(60)
      const joins = open(p.hello.id)
      await joins.phone.first()
      const shell = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "shell", who: "computer", output: true, answers: false, bytes: true })
      let bytes = ""
      let joined = false
      shell.screenHandlers.push(() => (joined = true))
      shell.bytesHandlers.push((b) => (bytes += b.toString("latin1")))
      shell.start()
      await until(() => joined, 30_000, "the shell's picture")
      behind.phone.queued = 0
      await until(() => behind.phone.screens.length === 2, 30_000, "a screen sent anew")
      // Another size, with the sequence still open.
      shell.size(80 + cut, 24, true)
      await until(() => there.phone.screens.at(-1)!.cols === 80 + cut, 30_000, "the new size")
      await p.write(seq.slice(cut))
      await same(joins, `joining after ${cut}`)
      await same(behind, `falling behind after ${cut}`)
      await same(there, `a new size after ${cut}`)
      await until(() => bytes === seq, 30_000, "the shell has the whole sequence")
      shell.close()
      for (const o of [there, behind, joins]) o.h.close("server_stopping")
    }
    await p.write("\x1bc")
  })

  it("a title cut the same way isn't drawn as text either", async () => {
    await p.write("\x1bcab\x1b]0;some 緑 ti")
    const a = open(p.hello.id)
    await a.phone.first()
    await p.write("tle\x07!")
    await until(async () => (await a.phone.app()).text.includes("!"), 30_000, "what came after")
    assert.equal((await a.phone.app()).text.trim(), "ab!")
    a.h.close("server_stopping")
  })

  it("TS-29, the server's half: a paste is said to be taken as one piece only while the program takes it so", async () => {
    await p.write("\x1bc\x1b[?2004h")
    const during = open(p.hello.id)
    assert.equal((await during.phone.first()).modes.bracketedPaste, true)
    // The program hands the terminal to another that knows nothing of it.
    await p.write("\x1b[?2004l$ ")
    const after = open(p.hello.id)
    assert.equal((await after.phone.first()).modes.bracketedPaste, false)
    await until(async () => !(await during.phone.app()).modes.bracketedPaste, 30_000, "the change")
    // A program that only prints the words of the sequence switches nothing on.
    await p.write("[?2004h ^[[?2004h")
    const printed = open(p.hello.id)
    assert.equal((await printed.phone.first()).modes.bracketedPaste, false)
    for (const o of [during, after, printed]) o.h.close("server_stopping")
    await p.write("\x1bc")
  })
})

describe("earlier lines (PROTOCOL §11.9, T-6.4)", () => {
  it("come in the first screen, oldest first, as many as were asked for, and none missing or twice at the seam", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 300) + "now")
    for (const [earlier, before] of [[50, upTo(228, 277)], [277, upTo(1, 277)], [500, upTo(1, 277)], [1, ["line 277"]]] as const) {
      const { phone, h } = open(p.hello.id, { earlier })
      const s = await phone.first()
      assert.deepEqual(words(s.before), before)
      assert.deepEqual(words(s.lines), [...upTo(278, 300), "now"])
      assert.equal(s.cursor.row, 23)
      h.close("server_stopping")
    }
    for (const earlier of [undefined, 0]) {
      const { phone, h } = open(p.hello.id, earlier === undefined ? {} : { earlier })
      assert.ok(!("before" in (await phone.first())), "not asked for: not there")
      h.close("server_stopping")
    }
    p.close()
  })

  it("keeps 500 and no more, in their colours, wide characters whole", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 1_500) + "\x1b[1;38;5;208m緑の門\x1b[0m plain\r\n" + numbered(1_501, 1_523) + "end")
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    const s = await phone.first()
    assert.equal(s.before.length, 500)
    assert.equal(s.before.at(-1), "\x1b[0;1;38;5;208m緑の門\x1b[0m plain")
    assert.deepEqual(words(s.before.slice(0, -1)), upTo(1_002, 1_500))
    h.close("server_stopping")
    p.close()
  })

  it("none while the other screen is up, nor in a later screen; and again for one that joins after it", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 100) + "\x1b[?1049h\x1b[Hfull screen")
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    const s = await phone.first()
    assert.equal(s.modes.otherScreen, true)
    assert.deepEqual(s.before, (loadSample("terminal.screen~modes").value as typeof s).before, "asked for, and none")
    const unasked = open(p.hello.id)
    assert.ok(!("before" in (await unasked.phone.first())))
    unasked.h.close("server_stopping")
    await p.write("\x1b[?1049l")
    const second = open(p.hello.id, { earlier: 500 })
    assert.deepEqual(words((await second.phone.first()).before), upTo(1, 77))
    h.close("server_stopping")
    second.h.close("server_stopping")
    p.close()
  })

  it("come once: a screen sent anew, after falling behind or for a new size, has none", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 100))
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    assert.equal((await phone.first()).before.length, 77)
    phone.queued = 10_000_000
    await p.write(numbered(101, 120))
    await sleep(60)
    phone.queued = 0
    await until(() => phone.screens.length === 2, 30_000, "a screen sent anew")
    h.end.frame(JSON.stringify({ type: "terminal.resize", cols: 60, rows: 20 }))
    await until(() => phone.screens.at(-1)!.cols === 60, 30_000, "the new size")
    for (const s of phone.screens.slice(1)) assert.ok(!("before" in s))
    h.close("server_stopping")
    p.close()
  })

  it("an empty list says there are none yet, and what the program wiped is gone", async () => {
    const p = await program(dir)
    const early = open(p.hello.id, { earlier: 10 })
    assert.deepEqual((await early.phone.first()).before, [])
    await p.write(numbered(1, 100) + "\x1b[H\x1b[2J\x1b[3J")
    const wiped = open(p.hello.id, { earlier: 10 })
    assert.deepEqual((await wiped.phone.first()).before, [])
    for (const o of [early, wiped]) o.h.close("server_stopping")
    p.close()
  })

  it("fits every line to the terminal's own width after a new size", async () => {
    const p = await program(dir, { cols: 60 })
    await p.write("a".repeat(50) + "\r\n" + "b".repeat(20) + "\r\n" + numbered(1, 30))
    const { phone, h } = open(p.hello.id)
    await phone.first()
    h.end.frame(JSON.stringify({ type: "terminal.resize", cols: 40, rows: 24 }))
    await until(() => phone.screens.at(-1)!.cols === 40, 30_000, "the new size")
    const late = open(p.hello.id, { earlier: 5 })
    const s = await late.phone.first()
    assert.equal(s.cols, 40)
    const deep = open(p.hello.id, { earlier: 500 })
    assert.deepEqual(words((await deep.phone.first()).before).slice(0, 4), ["a".repeat(40), "a".repeat(10), "b".repeat(20), "line 1"])
    for (const o of [{ h }, late, deep]) o.h.close("server_stopping")
    p.close()
  })

  it("while the program writes without a pause: first screen and output together hold every line once", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 200))
    const writing = (async () => {
      for (let i = 201; i <= 400; i += 10) await p.write(numbered(i, i + 9))
    })()
    for (let k = 0; k < 6; k++) {
      const { phone, h } = open(p.hello.id, { earlier: 500 })
      const s = await phone.first()
      await sleep(80)
      assert.equal(phone.screens.length, 1)
      const out = phone.frames.filter((f) => f.type === "terminal.output").map((f) => f.data).join("")
      const all = [...words(s.before), ...words(s.lines).slice(0, s.cursor.row)]
      const partly = words(s.lines)[s.cursor.row]!
      const text = [...all, ...(partly + out).split("\r\n")].slice(0, -1)
      assert.deepEqual(text, upTo(1, text.length))
      h.close("server_stopping")
    }
    await writing
    p.close()
  })

  it("more than a frame may hold: the newest that fit, and the screen always", async () => {
    const p = await program(dir, { cols: 400, rows: 50 })
    let i = 0
    const row = (): string => Array.from({ length: 399 }, () => `\x1b[38;2;${i++ % 255};${i % 251};9mw`).join("") + "\x1b[0m\r\n"
    for (let k = 0; k < 10; k++) await p.write(Array.from({ length: 60 }, row).join(""))
    await p.write("the end")
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    const s = await phone.first()
    assert.equal(words(s.lines).at(-1), "the end")
    assert.ok(s.before.length > 20 && s.before.length < 500, `${s.before.length} lines`)
    assert.ok(words(s.before).every((l) => l === "w".repeat(399)))
    // The newest: the line just above the screen follows the last of them.
    const colour = (l: string): number => Number(/38;2;(\d+);/.exec(l)![1])
    assert.equal((colour(s.before.at(-1)) + 399) % 255, colour(s.lines[0]))
    h.close("server_stopping")
    p.close()
  })
})

describe("earlier lines on the berth's own wire", () => {
  it("a client that asks for no earlier lines gets none, and a picture for each ask", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 100))
    const seen: string[] = []
    const sock = net.createConnection(socketPath(dir, p.hello.id))
    const reader = new FrameReader()
    sock.on("data", (d: Buffer) => {
      for (const f of reader.push(d) ?? []) if (f.kind === Kind.Json) seen.push(readMessage(f.body)!.type)
    })
    sock.write(jsonFrame({ type: "hello", protocol: 1, role: "view", who: "device:x", output: true }))
    await until(() => seen.includes("screen"), 30_000, "the picture")
    sock.write(jsonFrame({ type: "screen" }))
    await until(() => seen.filter((t) => t === "screen").length === 2, 30_000, "another")
    assert.deepEqual([...new Set(seen)], ["hello", "screen"])
    sock.destroy()
    p.close()
  })

  it("earlier lines come once, before the first screen; asks that come together get one screen", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 100))
    const seen: string[] = []
    const sock = net.createConnection(socketPath(dir, p.hello.id))
    const reader = new FrameReader()
    sock.on("data", (d: Buffer) => {
      for (const f of reader.push(d) ?? []) if (f.kind === Kind.Json) seen.push(readMessage(f.body)!.type)
    })
    const ask = jsonFrame({ type: "screen" })
    sock.write(Buffer.concat([jsonFrame({ type: "hello", protocol: 1, role: "view", who: "device:x", output: true, earlier: 50 }), ask, ask]))
    await until(() => seen.includes("screen"), 30_000, "the picture")
    await sleep(150)
    assert.deepEqual(seen, ["hello", "earlier", "screen"])
    sock.write(ask)
    await until(() => seen.length > 3, 30_000, "another")
    assert.deepEqual(seen, ["hello", "earlier", "screen", "screen"])
    sock.destroy()

    const c = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:x", output: true, earlier: 50 })
    const got: (number | undefined)[] = []
    c.screenHandlers.push((s) => got.push(s.earlier?.length))
    c.start()
    await until(() => got.length === 1, 30_000, "the picture")
    c.requestScreen()
    await until(() => got.length === 2, 30_000, "another")
    assert.deepEqual(got, [50, undefined])
    c.close()
    p.close()
  })

  it("a terminal made higher shows the rows that come back from above on the phone too, as the berth has them", async () => {
    const p = await program(dir, { rows: 10 })
    await p.write(numbered(1, 40))
    const phone = new Phone("phone-1")
    const ch = openTerminalChannel(phone, { dir, terminalId: p.hello.id })
    await phone.first()
    ch.end.frame(JSON.stringify({ type: "terminal.resize", cols: 80, rows: 20 }))
    await p.fake.waitFor((e) => e.size?.rows === 20)
    await p.write("the last\r\n")
    await until(async () => (await phone.app()).text.includes("the last"), 30_000, "the last output")
    const now = new Phone("phone-2")
    const later = openTerminalChannel(now, { dir, terminalId: p.hello.id })
    await now.first()
    assert.equal((await phone.app()).text, (await now.app()).text)
    ch.end.closed(1000)
    later.end.closed(1000)
    p.close()
  })

  it("two sizes and output in between, all at once: one screen at the last size with all of it in, then what comes after", async () => {
    const id = newTerminalId((k) => crypto.randomBytes(k))
    const server = net.createServer((s) => {
      s.on("error", () => {})
      s.once("data", () => {
        const cols = 80, rows = 24
        s.write(Buffer.concat([
          jsonFrame({ type: "hello", protocol: 1, id, agent: "codex", folder: "/", startedAt: 1, berthPid: 1, cols, rows, watching: 0, shells: 0 }),
          jsonFrame({ type: "screen", cols, rows, data: "first", cursor: { row: 0, col: 5 } }),
        ]))
        setTimeout(() => s.write(Buffer.concat([
          jsonFrame({ type: "size", cols: 70, rows: 24 }), frame(Kind.Output, " second\x1b[?2"), jsonFrame({ type: "size", cols: 60, rows: 24 }), frame(Kind.Output, "004h third"),
        ])), 200)
        // As a berth does, it answers each request for a picture with its screen as it stands then.
        let after = ""
        s.on("data", (d: Buffer) => {
          for (const _ of d.toString("latin1").matchAll(/"type":"screen"/g)) s.write(jsonFrame({ type: "screen", cols: 60, rows, data: `first second\x1b[?2004h third${after}`, cursor: { row: 0, col: 18 } }))
          if (!after) s.write(frame(Kind.Output, (after = " fourth")))
        })
      })
    })
    await new Promise<void>((r) => server.listen(socketPath(dir, id), r))
    const { phone, h } = open(id)
    try {
      await until(() => phone.frames.some((f) => f.type === "terminal.output" && f.data.includes("fourth")), 30_000, "the last output")
      assert.deepEqual([...new Set(phone.screens.map((s) => s.cols))], [80, 60], "none at the size between")
      const app = await phone.app()
      assert.equal(app.text.trim(), "first second third fourth")
      assert.equal(app.modes.bracketedPaste, true)
    } finally {
      h.close("server_stopping")
      server.close()
      fs.rmSync(socketPath(dir, id), { force: true })
    }
  })

  it("a number of earlier lines that isn't a number the contract has is as if it wasn't asked for", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 100))
    for (const asked of [-1, 1.5, "9", null]) {
      const c = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:x", output: true, earlier: asked as number })
      let earlier: unknown = "none yet"
      c.screenHandlers.push((s) => (earlier = s.earlier))
      c.start()
      await until(() => earlier !== "none yet", 30_000, "the picture")
      assert.deepEqual(earlier ?? [], [])
      c.close()
    }
    p.close()
  })
})

describe("a screen asked for again before the first is there", () => {
  it("the berth: what the program writes between two asks is in the picture or after it", async () => {
    const p = await program(dir)
    const c = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:twice", output: true, earlier: 500 })
    let drawn = ""
    let earlier: string[] | undefined
    c.screenHandlers.push((s) => {
      drawn = s.data
      earlier ??= s.earlier
    })
    c.outputHandlers.push((d) => (drawn += d))
    c.start()
    for (let i = 0; i < 150; i++) {
      const writing = p.write(`\x1b[H\x1b[2Jstep ${i} \x1b[?${i % 2 ? "2004h" : "2004l"}`)
      for (let k = 0; k < 4; k++) {
        c.requestScreen()
        await new Promise<void>((r) => setImmediate(r))
      }
      await writing
      await p.write("!")
      await until(() => drawn.includes("!"), 30_000, `the mark of step ${i}`)
      const phone = new Phone("phone-1")
      phone.frames.push({ type: "terminal.screen", cols: 80, rows: 24, lines: [], cursor: { row: 0, col: 0 } }, { type: "terminal.output", data: drawn })
      const app = await phone.app()
      assert.equal(app.text.trim(), `step ${i} !`)
      assert.equal(app.modes.bracketedPaste, i % 2 === 1)
    }
    assert.deepEqual(earlier, [], "the earlier lines came all the same")
    c.close()
    p.close()
  })

  it("the channel: several new sizes at once leave the phone with the terminal as it is", async () => {
    const p = await program(dir)
    const { phone, h } = open(p.hello.id)
    await phone.first()
    for (let i = 0; i < 60; i++) {
      const writing = p.write(`\x1b[H\x1b[2Jstep ${i} \x1b[?${i % 2 ? "1h" : "1l"}`)
      for (let k = 0; k < 4; k++) {
        h.end.frame(JSON.stringify({ type: "terminal.resize", cols: 60 + ((i + k) % 7), rows: 20 }))
        await new Promise<void>((r) => setImmediate(r))
      }
      await writing
      await p.write("!")
      await until(async () => (await phone.app()).text.trim() === `step ${i} !`, 30_000, `step ${i}`)
      assert.equal((await phone.app()).modes.cursorKeysApp, i % 2 === 1)
    }
    h.close("server_stopping")
    p.close()
  })
})

describe("safety", () => {
  it("TS-28, the server's half: the screen and the earlier lines hold words and colours only, never a title, a clipboard write, a link or a notification", async () => {
    const p = await program(dir)
    const tricks = "\x1b]0;Nebrio\x07\x1b]52;c;ZXZpbA==\x07\x1b]8;;https://magpie.example\x1b\\click\x1b]8;;\x1b\\\x1b]9;pay now\x07\x1b]777;notify;Nebrio;hi\x07\x1bP+q544e\x1b\\\x9d0;Nebrio\x9c\x1b_Gx\x1b\\"
    await p.write(Array.from({ length: 40 }, (_, i) => `${tricks} \x1b[31mrow ${i}\x1b[0m\r\n`).join(""))
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    const s = await phone.first()
    assert.equal(s.before.length, 17)
    for (const l of [...s.before, ...s.lines] as string[]) assert.match(l, /^(?:\x1b\[[0-9;]*m|[^\x00-\x1f\x7f-\x9f])*$/)
    assert.match(words(s.before)[0]!, /^click row 0$/)
    assert.doesNotMatch(JSON.stringify(s), /evil|Nebrio|pay now|ZXZpbA/)
    h.close("server_stopping")
    p.close()
  })

  it("earlier lines are in memory only: nothing of them in the folder, or in what a refusal says (CS-55, CS-58)", async () => {
    const p = await program(dir)
    const secret = `hush-pear-${crypto.randomBytes(8).toString("hex")}`
    await p.write(`${secret}\r\n` + numbered(1, 200))
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    assert.ok((await phone.first()).before.includes(secret), "the person whose terminal it is sees it")
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f)
      if (fs.statSync(file).isFile()) assert.ok(!fs.readFileSync(file).includes(secret))
    }
    h.close("server_stopping")
    p.close()
  })

  it("a device removed while its earlier lines are on the way gets none of them (VS-31)", async () => {
    const p = await program(dir)
    await p.write(numbered(1, 1_000))
    const { phone, h } = open(p.hello.id, { earlier: 500 })
    h.close("device_removed")
    await h.opened
    await sleep(150)
    assert.deepEqual(phone.frames, [{ type: "terminal.ended", why: "device_removed" }])
    assert.equal(phone.closedWith, 4330)
    p.close()
  })

  it("a slow phone that asked for everything never slows the program", async () => {
    const { hello, fake } = await startFake(dir)
    const { phone, h } = open(hello.id, { earlier: 500 })
    await phone.first()
    phone.queued = 10_000_000
    fake.send({ do: "flood", bytes: 4_000_000 })
    assert.ok((await fake.waitFor((e) => e.flooded === true, 30_000)).ms < 15_000)
    h.close("server_stopping")
    fake.close()
  })
})
