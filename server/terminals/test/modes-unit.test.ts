/**
 * `ScreenModes`, `Unfinished` and the earlier rows against the emulator itself, over made-up streams cut everywhere. The random ones
 * print their seed; `SEED=n` runs that one again.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import xtermHeadless from "@xterm/headless"
import serializeAddon from "@xterm/addon-serialize"
import type { Terminal as TerminalType } from "@xterm/headless"
import { limits } from "../../codec/src/index.ts"
import { ScreenModes, Unfinished } from "../src/berth/modes.ts"
import { EARLIER_MAX_BYTES, MAX_FRAME } from "../src/numbers.ts"
import { extraModes } from "../src/berth/sequences.ts"
import { earlierRows, newestThatFit } from "../src/screen/styled.ts"
import { emulatorModes, textOf } from "./phone.ts"

const { Terminal } = xtermHeadless
const make = (scrollback = 0): TerminalType => new Terminal({ cols: 40, rows: 8, scrollback, allowProposedApi: true, logLevel: "off" })
const write = (t: TerminalType, s: string): Promise<void> => new Promise((r) => t.write(s, r))

const SEED = Number(process.env.SEED ?? Math.floor(Math.random() * 1e9))
/** Numbers below `n` that look like chance and are the same for one seed: the nth is the beginning of a SHA-256 (FIPS 180-4) of the seed and n. */
function random(seed: number): (n: number) => number {
  let nth = 0
  return (n) => createHash("sha256").update(`${seed} ${nth++}`).digest().readUInt32BE() % n
}

const SAVES_CURSOR = /\x1b[78]|\?(?:47|1047|1049)[hl]/
const PIECES = [
  ...["1", "9", "25", "1000", "1002", "1003", "1004", "1006", "2004", "1049", "1047", "47", "1;25;1006", "1000;1002;1003;1004;1006;2004;2031;25"].flatMap((p) => [`\x1b[?${p}h`, `\x1b[?${p}l`]),
  "\x1b[!p", "\x1b[>1u", "\x1b[<u", "\x1b[=5u", "\u009b?1006h", "\u009b?25l", "\x1b[?10\n06h", "\x1b[?2004\x18h", "\x1b[?10\x1b[?1002h", "\x1b[1?h", "\x1b[31m", "\x1b[0m",
  "\x1b]0;a title 緑\x07", "\x1b]0;another\x1b\\", "\x1bPq#0~~\x1b\\", "\x1b_Ga=q\x1b\\", "\x1b^x\x1b\\", "\x9d2;c1\x9c", "\x1b(B", "\x1b7", "\x1b8", "\x1b=",
  "words", "緑の門", "\r\n", "?25l", "[?1006h", "\x1b\x1b[?1003h", "\x1b]0;cut off\x18", "\x1b[H", "é",
]

describe("the modes, told by the emulator's parser", () => {
  it(`are what the emulator has, over random streams (seed ${SEED})`, async () => {
    const r = random(SEED)
    for (let run = 0; run < 25; run++) {
      const t = make()
      const m = new ScreenModes(t)
      let all = ""
      for (let i = 0; i < 40; i++) {
        const piece = PIECES[r(PIECES.length)]!
        all += piece
        // In two halves, as a pipe may hand them over.
        const cut = r(piece.length + 1)
        await write(t, piece.slice(0, cut))
        await write(t, piece.slice(cut))
        assert.deepEqual(m.wire(), emulatorModes(t), `run ${run}: ${JSON.stringify(all)}`)
      }
      t.dispose()
    }
  })

  it("a full reset shows the cursor again, as a real terminal does, and forgets the keyboard, the theme and an open drawing", async () => {
    const t = make()
    const m = new ScreenModes(t)
    await write(t, "\x1b[?25l\x1b[>1u\x1b[?2031h\x1b[?2026h\x1b[?1016h")
    assert.equal(extraModes(m.modes), "\x1b[?25l\x1b[?1016h\x1b[?2026h\x1b[?2031h\x1b[>1u")
    await write(t, "\x1bc")
    assert.equal(extraModes(m.modes), "")
    assert.equal(m.wire().cursorShown, true)
  })
})

describe("a screen taken in the middle of a sequence", () => {
  /** As the berth does it: the picture, then the half that isn't in it, then what comes next. */
  async function check(all: string, cut: number, words = !SAVES_CURSOR.test(all)): Promise<void> {
    const first = make()
    const addon = new serializeAddon.SerializeAddon()
    first.loadAddon(addon)
    const m = new ScreenModes(first)
    const u = new Unfinished()
    await write(first, all.slice(0, cut))
    u.feed(all.slice(0, cut))
    const second = make()
    await write(second, addon.serialize({ scrollback: 0 }) + extraModes(m.modes))
    await write(second, u.text + all.slice(cut))
    await write(first, all.slice(cut))
    const says = `cut at ${cut}: ${JSON.stringify(all)}, half ${JSON.stringify(u.text)}`
    // A saved cursor has never been part of a picture (the serialiser leaves it out), so where one is put back only the modes are compared.
    if (words) assert.equal(textOf(second), textOf(first), says)
    assert.deepEqual(emulatorModes(second), emulatorModes(first), says)
    first.dispose()
    second.dispose()
  }

  it("goes on as if it had been there from the start, for every piece, cut at every place", async () => {
    for (const piece of PIECES) for (let cut = 0; cut <= piece.length; cut++) await check(`ab${piece}cd`, 2 + cut, true)
  })

  it(`and in random streams (seed ${SEED + 1})`, async () => {
    const r = random(SEED + 1)
    for (let run = 0; run < 300; run++) {
      const all = Array.from({ length: 1 + r(8) }, () => PIECES[r(PIECES.length)]!).join("") + "end"
      await check(all, r(all.length + 1))
    }
  })

  it("says nothing when nothing is open, and keeps no more than a little of a title without an end", () => {
    const u = new Unfinished()
    for (const p of PIECES) if (!p.endsWith("\x1b")) u.feed(p)
    assert.equal(u.text, "")
    u.feed("\x1b]0;" + "x".repeat(1_000_000))
    assert.equal(u.text.length, 4096)
    u.feed("\x07")
    assert.equal(u.text, "")
  })
})

describe("earlier rows", () => {
  it("the newest that fit, counted as they are sent", async () => {
    const t = make(100)
    await write(t, Array.from({ length: 50 }, (_, i) => `\x1b[31mrow ${i}\x1b[0m\r\n`).join(""))
    const all = earlierRows(t, 1_000, 1e6)
    assert.equal(all.length, 43)
    const size = (rows: string[]): number => Buffer.byteLength(JSON.stringify(rows))
    for (const max of [10, 300, 1_000]) {
      const some = earlierRows(t, 1_000, max)
      assert.ok(size(some) <= max + 1 || some.length === 0)
      assert.deepEqual(some, some.length ? all.slice(-some.length) : [])
      if (some.length < all.length) assert.ok(size(all.slice(-some.length - 1)) > max)
    }
    assert.deepEqual(earlierRows(t, 0, 1e6), [])
    await write(t, "\x1b[?1049h")
    assert.deepEqual(earlierRows(t, 1_000, 1e6), [])
    let asked = 0
    newestThatFit(1_000_000, () => (asked++, "x".repeat(97)), 1_000)
    assert.equal(asked, 11, "no more rows are drawn than are sent")
  })

  it("the berth's own limits are the codec's", () => {
    assert.equal(MAX_FRAME, limits.SERVER_FRAME_MAX_BYTES)
    assert.equal(EARLIER_MAX_BYTES, limits.SERVER_FRAME_MAX_BYTES)
  })
})
