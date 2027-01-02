/** How long a handler may take, as the app waits (PROTOCOL.md §4.3). The timer is the test's own. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import { createDispatcher, limits, REQUEST_TYPES, type HandlerTable } from "../src/index.ts"
import { loadSample } from "../src/testing/index.ts"
import { fakeTimer, settle } from "./helpers.ts"

const text = contractDocument("PROTOCOL.md")
const part = text.slice(text.indexOf("### 4.3"), text.indexOf("### 4.4"))

test("what the app waits longer for has the longer deadline, as §4.3 lists it; each a little under the app's own", async () => {
  const listed = [...part.slice(part.indexOf("40 s for"), part.indexOf("110 s")).matchAll(/`([a-z_.]+)`/g)].map((m) => m[1])
  assert.deepEqual([...limits.SLOW_REQUESTS].sort(), [...listed].sort())
  const clock = fakeTimer()
  const silent = Object.fromEntries(REQUEST_TYPES.map((t) => [t, () => new Promise(() => {})]))
  const d = createDispatcher(silent as unknown as HandlerTable<null>, { timer: clock.timer })
  const pending = REQUEST_TYPES.map((t) => d.handle(loadSample(`${t}.request`).text, null))
  await settle()
  assert.deepEqual(clock.timers.map((t) => t.ms), REQUEST_TYPES.map((t) => (t === "sealed.work.push" ? 100_000 : listed.includes(t) ? 38_000 : 9_000)))
  clock.fireAll()
  for (const h of await Promise.all(pending)) assert.equal(h.kind === "answer" && h.reply.refused?.cause, "server_broke")
})

test("TS-77: a push isn't cut off as `server_broke, try again` while the branch is on its way", () => {
  const seconds = [...text.matchAll(/^\| A push, a pull request \| (\d+) s, (\d+) s \|/gm)][0]
  assert.ok(seconds)
  assert.ok(limits.PUSH_HANDLER_DEADLINE_MS > (Number(seconds[1]) + Number(seconds[2])) * 1000)
  assert.match(part, /110 s for `sealed\.work\.push`/)
  assert.ok(limits.PUSH_HANDLER_DEADLINE_MS < 110_000)
})
