/** The picture a berth sends of its screen: drawn on an empty terminal it is that screen, whatever was written and wiped before. The emulator alone. */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import serializeAddon from "@xterm/addon-serialize"
import xtermHeadless from "@xterm/headless"
import type { Terminal as TerminalType } from "@xterm/headless"
import { forSerializing } from "../src/berth/picture.ts"
import { styledRows } from "../src/screen/styled.ts"

const { Terminal } = xtermHeadless
const { SerializeAddon } = serializeAddon
const terminal = (cols: number, rows: number, scrollback = 100): TerminalType => new Terminal({ cols, rows, scrollback, allowProposedApi: true, logLevel: "off" })
const write = (t: TerminalType, s: string): Promise<void> => new Promise((r) => t.write(s, r))

async function same(t: TerminalType, what: string): Promise<void> {
  const serializer = new SerializeAddon()
  serializer.activate(forSerializing(t) as never)
  const drawn = terminal(t.cols, t.rows, 0)
  await write(drawn, serializer.serialize({ scrollback: 0 }))
  assert.deepEqual(styledRows(drawn), styledRows(t), what)
  assert.deepEqual([drawn.buffer.active.cursorX, drawn.buffer.active.cursorY], [t.buffer.active.cursorX, t.buffer.active.cursorY], `${what}: the cursor`)
}
const wipe = (rows: number): string => Array.from({ length: rows }, (_, r) => `\x1b[${r + 1};1H\x1b[2K`).join("")

describe("the picture of a berth's screen", () => {
  for (const [name, begin] of [["the ordinary screen", ""], ["the other screen", "\x1b[?1049h"]] as const) {
    it(`is ${name} after sizes that cut its rows, break them and join them again, and after they were wiped`, async () => {
      const t = terminal(100, 20)
      await write(t, begin)
      for (const [cols, rows] of [[60, 20], [140, 50], [26, 7], [97, 13], [58, 40]] as const) {
        await write(t, wipe(t.rows) + "\x1b[1;1H" + "─".repeat(t.cols) + "\x1b[2;1H緑の門 " + "█".repeat(t.cols))
        t.resize(cols, rows)
        await same(t, `${cols}x${rows}`)
        await write(t, wipe(rows) + `\x1b[${rows};1H❯ words`)
        await same(t, `${cols}x${rows}, wiped`)
      }
    })
  }
})
