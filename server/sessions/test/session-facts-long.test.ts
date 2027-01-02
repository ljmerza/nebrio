/**
 * A long random run of starting, telling (early, late, twice, wrongly), clearing, going back, copying
 * and restarting, after which everybody's `startedBy` is what truly happened; and what the new facts cost.
 *
 * The seed is printed; `RANDOM_SEED=<n>` runs one again.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { StartedBy } from "../../codec/src/index.ts"
import { World, seeded, uuid } from "./helpers/world.ts"

async function runOnce(seed: number): Promise<void> {
  const rnd = seeded(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
  const w = await World.make()
  /** Who truly started each; `next`: what it went on as. */
  const by = new Map<string, StartedBy>()
  const next = new Map<string, string>()
  const ids: string[] = []
  const newest = (id: string): string => (next.has(id) ? newest(next.get(id)!) : id)
  const trace: string[] = []
  const begin = async () => {
    const id = uuid(ids.length + 1, seed % 1000)
    ids.push(id)
    await w.claudeConvo(id, await w.makeFolder("p"))
    return id
  }
  try {
    await w.start()
    for (let step = 0; step < 120; step++) {
      const r = rnd()
      const heads = ids.filter((id) => !next.has(id))
      if (r < 0.25 || ids.length < 2) trace.push(`begin ${await begin()}`)
      else if (r < 0.6) {
        const id = pick(ids)
        const who = pick<StartedBy>([
          { kind: "computer" }, { kind: "device", deviceId: `dev-${step}`, deviceName: `Phone ${step}` }, { kind: "schedule", scheduleId: `sch-${step}` },
          { kind: "session", sessionId: pick(ids) }, { kind: "session", sessionId: pick(ids) },
        ])
        const self = who.kind === "session" && newest(who.sessionId) === newest(id)
        const now = (b: StartedBy | undefined) => JSON.stringify(b?.kind === "session" ? newest(b.sessionId) : b)
        trace.push(`tell ${id} ${JSON.stringify(who)}`)
        const took = await w.watcher.startedBy({ sessionId: id }, structuredClone(who))
        assert.equal(took, !self && (!by.has(id) || now(by.get(id)) === now(who)), trace.join("\n"))
        if (rnd() < 0.3) await w.watcher.startedBy({ sessionId: id }, structuredClone(who))
        // Told late, it is true of what it went on as too.
        if (took && !by.has(id)) for (let at: string | undefined = id; at !== undefined; at = next.get(at)) if (!by.has(at)) by.set(at, who)
      } else if (r < 0.85) {
        const from = pick(heads)
        const to = await begin()
        const how = pick(["cleared", "went_back", "copied", "moved_agent"] as const)
        trace.push(`${how} ${from} ${to}`)
        await w.watcher.move(from, { to, how, old: how === "cleared" || how === "copied" ? "still_there" : "gone", at: w.time.now })
        if (how !== "copied") {
          next.set(from, to)
          if (by.has(from)) by.set(to, by.get(from)!)
        }
      } else if (r < 0.92) {
        trace.push("restart")
        await w.restartServer()
      } else if (r < 0.95) w.time.setBack(Math.floor(rnd() * 3_600_000))
      await w.advance(Math.floor(rnd() * 3_000))
    }
    await w.look()
    for (const again of [false, true]) {
      if (again) await w.restartServer()
      for (const [id, s] of w.app!.sessions) {
        let want = by.get(id)
        // Its starter may have become it: then an earlier name is shown, never its own.
        const became = want?.kind === "session" && newest(want.sessionId) === newest(id)
        if (want?.kind === "session" && !became) want = { kind: "session", sessionId: newest(want.sessionId) }
        if (became) assert.notEqual((s.startedBy as { sessionId: string }).sessionId, id)
        else assert.deepEqual(s.startedBy, want, `seed ${seed}, ${id}\n${trace.join("\n")}`)
      }
    }
    assert.ok(w.app!.sessions.size >= 10)
  } finally {
    await w.close()
  }
}

test("a long random run: once quiet, everybody's startedBy is what truly happened, also after one more restart", async () => {
  const seeds = process.env.RANDOM_SEED ? [Number(process.env.RANDOM_SEED)] : [Date.now() % 100_000, 1, 2, 3, 4, 5]
  for (const seed of seeds) {
    console.log(`random startedBy seed: ${seed}`)
    await runOnce(seed)
  }
})

test("what the new facts cost: forty sessions at work and forty at rest, for ten minutes", async () => {
  const w = await World.make()
  try {
    const t0 = w.time.now
    for (let n = 1; n <= 80; n++) {
      const f = await w.makeFolder(`p${n}`)
      await w.claudeRunning(5000 + n, uuid(n), f)
      const working = n <= 40
      const path = await w.claudeConvo(uuid(n), f, { turn: working ? { kind: "open", startedAt: t0, by: "person" } : { kind: "closed", startedAt: t0 - 9000, endedAt: t0, how: "done" } })
      w.times.set(path, { exact: true, startedAt: t0 - 9000, agentSeconds: 9, ...(working ? { turn: { startedAt: t0, waitedMs: 0 } } : {}) })
      w.repo.facts.set(f, { branch: "main", head: "a1b2c3d", isMain: true, worktree: false })
      await w.watcher.startedBy({ sessionId: uuid(n) }, { kind: "computer" })
    }
    await w.start()
    await w.advance(5_000)
    const events = w.app!.events.length
    const asked = w.repo.asked.length
    const cpu = process.cpuUsage()
    await w.advance(10 * 60_000)
    const used = process.cpuUsage(cpu)
    const sent = w.app!.events.slice(events).filter((e) => e.type === "session_changed")
    const looks = w.repo.asked.length - asked
    console.log(`facts cost: ${JSON.stringify({ tenMinutesCpuMs: Math.round((used.user + used.system) / 1000), cardsSent: sent.length, repositoryLooks: looks })}`)
    assert.ok(sent.every((e) => Number.parseInt(e.session.id.slice(0, 8), 16) <= 40), "a session at rest sends nothing")
    assert.ok(sent.length <= 40 * 11, `${sent.length} cards`)
    assert.ok(looks <= 40 * 20 + 40 * 2, `${looks} looks`)
  } finally {
    await w.close()
  }
})
