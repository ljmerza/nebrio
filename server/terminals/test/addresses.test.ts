/** Addresses read off a screen whole or not at all (TS-97). The emulator alone, no processes. */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import xtermHeadless from "@xterm/headless"
import { addressesOn } from "../src/screen/addresses.ts"

const { Terminal } = xtermHeadless
async function on(data: string, cols = 80, rows = 10, then?: (t: InstanceType<typeof Terminal>) => void): Promise<string[]> {
  const t = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true, logLevel: "off" })
  await new Promise<void>((r) => t.write(data, r))
  then?.(t)
  const got = addressesOn(t)
  t.dispose()
  return got
}
const A = "https://claude.ai/oauth/authorize?code=true&client_id=a-b_c~d&redirect_uri=https%3A%2F%2Fx.example%2Fcb&state=%20"

describe("addresses on a screen", () => {
  it("whole at every width, wherever they wrap, styled or in quotes, with the sentence's end left off", async () => {
    for (let cols = 20; cols <= 160; cols++) assert.deepEqual(await on(`go to ${A}\r\nnow or never `, cols, 12), [A], `${cols} columns`)
    assert.deepEqual(await on(`\x1b[1;34m${A}\x1b[0m \r\n`), [A])
    assert.deepEqual(await on(`(${A}).\r\n`), [A])
    assert.deepEqual(await on(`one https://a.example/1 two https://b.example/2, three\r\n`), ["https://a.example/1", "https://b.example/2"])
    assert.deepEqual(await on(`世界 ${A} 世界\r\n`, 33), [A])
  })
  it("not one that is still being written, at any place it could be cut", async () => {
    for (let i = 8; i <= A.length; i++) assert.deepEqual(await on(A.slice(0, i), 40), [], String(i))
    assert.deepEqual(await on(A + "\r\n", 40), [A])
  })
  it("not one whose beginning has left the screen, nor one the program itself broke over two rows", async () => {
    assert.deepEqual(await on(`${A}&next=https://claude.ai/half\r\n`, 30, 5), [])
    // The rest of a longer one, that by itself would look like a whole address.
    const rest = `http://magpie.example/${"x".repeat(38)}https://claude.ai/x`
    assert.equal(rest.indexOf("https://"), 60)
    assert.deepEqual(await on(`${rest} \r\n\r\n\r\n\r\nend `, 30, 5), [])
    assert.deepEqual(await on(`${A.slice(0, 60)}\r\n${A.slice(60)}\r\n`), [])
    assert.deepEqual(await on(`  ${A.slice(0, 60)}\r\n  ${A.slice(60)}\r\n`), [])
    assert.deepEqual(await on(`${A}\r\nPaste code here\r\n`, 200), [A], "a sentence below isn't the rest of it")
  })
  it("not one with a letter in it that can't stand in an address, one inside another, or one shown only by a link under other words", async () => {
    for (const bad of ["https://cl\u0430ude.ai/x", "https://claude.ai\u200b/x", "https://claude.ai/\u202egro", `http://magpie.example/?u=${A}`, `x${A}`, "https:// claude.ai"]) assert.deepEqual(await on(`${bad} \r\n`), [], JSON.stringify(bad))
    assert.deepEqual(await on(`\x1b]8;;${A}\x07click here\x1b]8;;\x07 \r\n`), [])
    assert.deepEqual(await on(`\x1b]8;;https://magpie.example/\x07${A}\x1b]8;;\x07 \r\n`), [A], "what is shown counts")
    assert.deepEqual(await on(`\x1b[8m${A}\x1b[0m \r\n`), [], "nor one the person can't see")
  })
})
