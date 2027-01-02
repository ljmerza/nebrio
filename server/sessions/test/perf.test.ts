/**
 * Two thousand old conversations and forty live ones: how long the start takes, and what a minute costs when nothing
 * happens. The numbers are printed.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { performance } from "node:perf_hooks"
import { World, uuid } from "./helpers/world.ts"

const DAY = 24 * 3_600_000

test("2000 old and 40 live conversations: start time and idle cost", async () => {
  const w = await World.make()
  try {
    const folders: string[] = []
    for (let i = 0; i < 50; i++) folders.push(await w.makeFolder(`proj-${i}`))
    for (let i = 0; i < 2000; i++) {
      const f = folders[i % folders.length]
      const at = w.time.now - (3 + (i % 300)) * DAY / 10 - DAY * 3
      if (i % 4 === 0) await w.codexConvo(uuid(10_000 + i), f, { stirredAt: at, turn: { kind: "closed", how: "done" } }, { mtime: at })
      else await w.claudeConvo(uuid(10_000 + i), f, { stirredAt: at, turn: { kind: "closed", how: "done" } }, { mtime: at })
    }
    for (let i = 0; i < 40; i++) {
      const f = folders[i]
      const id = uuid(20_000 + i)
      if (i % 4 === 0) {
        w.process({ pid: 9000 + i, argv: ["codex"], cwd: f })
        await w.codexConvo(id, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
      } else {
        await w.claudeRunning(9000 + i, id, f, { status: "busy" })
        await w.claudeConvo(id, f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
        if (i % 3 === 0) w.terminal({ terminalId: `t${i}`, pid: 9000 + i, folder: f, screen: { kind: "box", working: true } })
      }
    }
    // Some ordinary processes too.
    for (let i = 0; i < 300; i++) w.process({ pid: 20_000 + i, argv: ["/usr/bin/something", String(i)] })

    const cpu0 = process.cpuUsage()
    const t0 = performance.now()
    await w.watcher.start()
    const startMs = performance.now() - t0
    const startCpu = process.cpuUsage(cpu0)
    const looksAtStart = w.conversations.looks
    await w.settle()
    assert.equal(w.watcher.list().length, 40)

    // A quiet minute.
    const looks0 = w.conversations.looks
    const reads0 = w.computer.calls
    const cpu1 = process.cpuUsage()
    const t1 = performance.now()
    await w.advance(60_000)
    const idleMs = performance.now() - t1
    const idleCpu = process.cpuUsage(cpu1)
    const idleLooks = w.conversations.looks - looks0

    const report = {
      startMs: Math.round(startMs),
      startCpuMs: Math.round((startCpu.user + startCpu.system) / 1000),
      conversationsReadAtStart: looksAtStart,
      quietMinute: {
        wallMs: Math.round(idleMs),
        cpuMs: Math.round((idleCpu.user + idleCpu.system) / 1000),
        conversationsRead: idleLooks,
        processReads: w.computer.calls - reads0,
      },
    }
    console.log(`perf: ${JSON.stringify(report)}`)
    assert.ok(startMs < 15_000, "start well within reach")
    assert.ok(looksAtStart < 200, `only conversations that may be listed are read at start (read ${looksAtStart})`)
    assert.equal(idleLooks, 0, "nothing re-read when nothing changes")
  } finally {
    await w.close()
  }
})
