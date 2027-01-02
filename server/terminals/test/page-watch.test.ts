/** The one thing the server may know of a sign-in's terminal: the page, whenever it comes. */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { BerthClient } from "../src/berth/client.ts"
import { AGREE_MS } from "../src/numbers.ts"
import { PageWatch } from "../src/signin.ts"

test("an address that comes in just as the screen is about to be looked at is seen, though nothing more comes", async (t) => {
  const outputHandlers: ((data: string) => void)[] = []
  const watch = new PageWatch({ info: { cols: 120, rows: 40 }, screenHandlers: [], outputHandlers, sizeHandlers: [] } as unknown as BerthClient, ["claude.ai"])
  t.after(() => watch.stop())
  const says = (data: string): void => outputHandlers.forEach((h) => h(data))
  const page = "https://claude.ai/oauth/authorize?state=made-up"
  says("To sign in, open a page in the browser.\r\n")
  // As long as the watch's own, set right after it: it goes off in between that one and the look it asked for.
  setTimeout(() => says(`Visit: ${page}\r\n\r\n> `), AGREE_MS)
  const seen = await new Promise((done) => {
    const late = setTimeout(() => done("nothing"), 5_000)
    watch.on((p) => (clearTimeout(late), done(p)))
  })
  assert.equal(seen, page)
})
