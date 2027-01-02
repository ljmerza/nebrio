/**
 * A 300 MB conversation: time to the last page (a new follow's answer) and memory, measured and printed.
 * Also: keeping up with it afterwards costs only the new lines.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { ChatView } from "../src/chat.ts"
import { ConversationFiles } from "../src/conversations.ts"
import { CHAT_PAGE } from "../src/limits.ts"
import { readUse } from "../src/use.ts"
import type { ConversationAt } from "../src/said.ts"
import { FakeTime, tempDir, search, realTime as real } from "./helpers.ts"
import { writeBig } from "./gen.ts"

const TARGET = Number(process.env.BIG_MB ?? 300) * 1024 * 1024

const mb = (n: number) => Math.round(n / 1024 / 1024)

test("a 300 MB conversation: time to the last page and memory, measured", { timeout: 600_000 }, async () => {
  const t = await tempDir("big")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "big", path: path.join(t.dir, "big.jsonl") }
    const w0 = performance.now()
    const { bytes, lines } = writeBig(at.path, TARGET)
    const wrote = performance.now() - w0
    global.gc?.()
    const heap0 = process.memoryUsage().heapUsed
    const rss0 = process.memoryUsage().rss

    // Following: the latest page.
    const t0 = performance.now()
    const view = new ChatView({ at, conversation: { sessionId: "big" }, clock: time, timer: time })
    let peakHeap = 0
    const sampler = setInterval(() => (peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed)), 50)
    const answer = await view.follow(undefined, { send: () => {} })
    const toLastPage = performance.now() - t0
    clearInterval(sampler)
    global.gc?.()
    const heapHeld = process.memoryUsage().heapUsed - heap0
    const rss = process.memoryUsage().rss
    assert.equal(answer.entries.length, CHAT_PAGE)
    assert.equal(answer.reset, true)
    const entries = view.reader.deriver.size

    // A page further up.
    const p0 = performance.now()
    const page = await view.page(answer.entries[0]!.order, 200)
    const pageMs = performance.now() - p0
    assert.equal(page.entries.length, 200)

    // Keeping up afterwards costs only the new lines.
    const k0 = performance.now()
    fs.appendFileSync(at.path, JSON.stringify({ type: "user", uuid: "last", parentUuid: null, message: { role: "user", content: "One more" } }) + "\n")
    await view.reader.readOnce()
    const keepUpMs = performance.now() - k0
    view.stop()

    // The light reader for Said, the use and a search over it.
    const files = new ConversationFiles({ clock: time, timer: time })
    const l0 = performance.now()
    const said = await files.look(at)
    const lookMs = performance.now() - l0
    files.stop()
    const u0 = performance.now()
    const use = await readUse(at, { usesPlanWindows: true, readAt: 0 })
    const useMs = performance.now() - u0
    const s0 = performance.now()
    const found = await search([{ at, name: "big", project: "orchard" }], "One more", { clock: { now: () => Date.now() } })
    const searchMs = performance.now() - s0

    const report = {
      fileMB: mb(bytes),
      lines,
      entries,
      writeMs: Math.round(wrote),
      toLastPageMs: Math.round(toLastPage),
      nextPageMs: Math.round(pageMs * 10) / 10,
      keepUpOneLineMs: Math.round(keepUpMs * 10) / 10,
      heapHeldMB: mb(heapHeld),
      peakHeapMB: mb(peakHeap),
      rssMB: mb(rss),
      rssBeforeMB: mb(rss0),
      lookMs: Math.round(lookMs),
      useMs: Math.round(useMs),
      searchMs: Math.round(searchMs),
      searchIncomplete: found.incomplete,
    }
    console.log(`big conversation: ${JSON.stringify(report)}`)
    assert.ok(said?.turn.kind === "open", "the last line opened a turn")
    assert.ok(use?.tokens && use.tokens.output > 0)
    // Bounds well above what was measured (see NOTES.md), so a slower machine still passes and a leak doesn't.
    assert.ok(toLastPage < 120_000)
    assert.ok(heapHeld < 400 * 1024 * 1024, `heap held ${mb(heapHeld)} MB`)
    assert.ok(keepUpMs < 1000)
  } finally {
    await t.cleanup()
  }
})

test("the same 300 MB watched for its work: how long until the list, how much held, and what one more line costs", { timeout: 600_000 }, async () => {
  const t = await tempDir("big-work")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "big", path: path.join(t.dir, "big.jsonl") }
    writeBig(at.path, TARGET)
    global.gc?.()
    const heap0 = process.memoryUsage().heapUsed
    const t0 = performance.now()
    let told = (_n: number): void => {}
    let news = new Promise<number>((r) => (told = r))
    const stop = files.watchWork(at, (n) => {
      assert.equal(n.there, true)
      told(n.calls.length)
    })
    const calls = await news
    const firstMs = performance.now() - t0
    global.gc?.()
    const held = process.memoryUsage().heapUsed - heap0
    assert.ok(calls > 1000)
    const offset = files.readerOf(at)!.offset
    news = new Promise((r) => (told = r))
    const k0 = performance.now()
    fs.appendFileSync(at.path, JSON.stringify({ type: "assistant", uuid: "last", timestamp: "2027-03-05T00:00:00.000Z", cwd: "/w", message: { id: "z", content: [{ type: "tool_use", id: "zz", name: "Write", input: { file_path: "/w/z", content: "" } }] } }) + "\n")
    assert.equal(await news, 1, "only the new one is told")
    const oneMoreMs = performance.now() - k0
    assert.ok(files.readerOf(at)!.offset - offset < 1000, "nothing was read again")
    stop()
    console.log(`big work: ${JSON.stringify({ calls, firstMs: Math.round(firstMs), heapHeldMB: mb(held), oneMoreMs: Math.round(oneMoreMs) })}`)
    assert.ok(held < 400 * 1024 * 1024)
  } finally {
    files.stop()
    await t.cleanup()
  }
})
