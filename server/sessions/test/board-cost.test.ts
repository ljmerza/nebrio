/**
 * What the board costs: a session with 150 helpers and 60 isolated ones among 40 others, its page open for a minute.
 * The numbers are printed.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { World, uuid } from "./helpers/world.ts"

test("a big board open for a quiet minute reads nothing twice but what is at work", async () => {
  let reads = 0
  const w = await World.make({ uses: { use: async () => (reads++, { tokens: 1 }) } })
  try {
    const t0 = w.time.now
    const f = await w.makeFolder("p")
    const p = uuid(1)
    const turn = { kind: "closed" as const, startedAt: t0 - 1000, endedAt: t0, how: "done" as const }
    await w.claudeRunning(5000, p, f)
    await w.claudeConvo(p, f, { turn, helpers: Array.from({ length: 150 }, (_, i) => ({ helperId: `h${i}`, purpose: "Look", state: "succeeded" as const, startedAt: t0, endedAt: t0, doing: "Read a.ts" })) })
    for (let i = 0; i < 100; i++) {
      const id = uuid(100 + i)
      const works = i < 10
      await w.claudeRunning(6000 + i, id, f, { status: works ? "busy" : "idle" })
      await w.claudeConvo(id, f, { turn: works ? { kind: "open", startedAt: t0, by: "person" } : turn })
      if (i < 60) await w.watcher.startedBy({ sessionId: id }, { kind: "session", sessionId: p })
    }
    await w.start()
    const cpu = process.cpuUsage()
    const once = performance.now()
    const first = await w.ask("session.board", { sessionId: p })
    const firstMs = performance.now() - once
    assert.equal(first.ok.total, 210)
    assert.equal(first.ok.rows.length, 200)
    const atFirst = reads
    for (let i = 0; i < 20; i++) {
      await w.advance(3_000)
      await w.ask("session.board", { sessionId: p })
    }
    const used = process.cpuUsage(cpu)
    console.log(`board cost: ${JSON.stringify({ firstMs: Math.round(firstMs), readsAtFirst: atFirst, readsInMinute: reads - atFirst, cpuMs: Math.round((used.user + used.system) / 1000) })}`)
    assert.equal(atFirst, (first.ok.rows as { kind: string }[]).filter((r) => r.kind === "isolated").length, "the isolated ones listed; helpers' use comes with their rows")
    assert.ok(reads - atFirst <= 10 * 6, `only the ten at work, every ten seconds: ${reads - atFirst}`)
  } finally {
    await w.close()
  }
})
