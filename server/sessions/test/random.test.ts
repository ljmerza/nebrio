/**
 * A long random run. Sessions of both agents start, work, end their turns in every way, die, are taken off; their
 * news arrives late, twice, out of order or never; the server restarts; the clock is set back. Once all is quiet,
 * every session's state is what truly happened to it, and nothing is listed twice or lost.
 *
 * The seed is printed; `RANDOM_SEED=<n>` runs one again.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { World, seeded, uuid, type NewsIn } from "./helpers/world.ts"

interface Truth {
  id: string
  agent: "claude_code" | "codex"
  pid: number
  path: string
  folder: string
  alive: boolean
  turn: "done" | "failed" | "none" | "open" | "stopped"
  /** Its process died with the turn open. */
  diedOpen: boolean
  takenOff: boolean
  procStart: string
}

function expected(t: Truth): unknown {
  if (t.takenOff) return "not listed"
  if (t.turn === "open") return t.alive ? { kind: "under_way", because: "main" } : { kind: "at_rest", outcome: "stopped" }
  if (t.turn === "none") return { kind: "at_rest", outcome: "done" }
  if (t.turn === "failed") return { kind: "at_rest", outcome: "failed" }
  return { kind: "at_rest", outcome: t.turn }
}

async function runOnce(seed: number, steps: number): Promise<void> {
  const rnd = seeded(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
  const w = await World.make()
  const truths: Truth[] = []
  let pending: { due: number; news: NewsIn }[] = []
  let nextPid = 7000
  const trace: string[] = []
  const note = (x: string) => trace.push(`${w.time.now - 1797238800000}: ${x}`)
  try {
    await w.start()
    const deliver = (all: boolean) => {
      const now = w.time.now
      const due = pending.filter((p) => all || p.due <= now)
      pending = pending.filter((p) => !due.includes(p))
      // Out of order.
      due.sort(() => rnd() - 0.5)
      for (const p of due) {
        note(`news ${p.news.kind} ${p.news.sessionId} at ${p.news.at! - 1797238800000}`)
        w.news(p.news)
        if (rnd() < 0.2) w.news(p.news) // twice
      }
    }
    const tell = (n: NewsIn) => {
      if (rnd() < 0.25) return // never
      pending.push({ due: w.time.now + Math.floor(rnd() * 20_000), news: { ...n, at: w.time.now } as NewsIn })
    }
    for (let step = 0; step < steps; step++) {
      const r = rnd()
      const live = truths.filter((t) => t.alive)
      if (r < 0.15 || truths.length === 0) {
        // A session starts.
        const agent = rnd() < 0.7 ? "claude_code" : "codex"
        const n = truths.length + 1
        const folder = await w.makeFolder(`p${n}`)
        const id = uuid(n, seed % 1000)
        const pid = nextPid++
        let path: string
        if (agent === "claude_code") {
          await w.claudeRunning(pid, id, folder)
          path = await w.claudeConvo(id, folder)
        } else {
          w.process({ pid, argv: ["codex"], cwd: folder })
          path = await w.codexConvo(id, folder)
        }
        const t: Truth = { id, agent, pid, path, folder, alive: true, turn: "none", diedOpen: false, takenOff: false, procStart: w.computer.procs.get(pid)!.start }
        truths.push(t)
        note(`start ${agent} ${id} pid ${pid}`)
        tell({ agent, sessionId: id, kind: "began", how: "new", pid, path, folder })
      } else if (r < 0.45 && live.length) {
        // A turn begins.
        const t = pick(live)
        if (t.turn === "open") continue
        t.turn = "open"
        note(`open ${t.id}`)
        await w.say(t.path, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
        if (t.agent === "claude_code") await w.processFile(t.pid, { sessionId: t.id, cwd: t.folder, procStart: t.procStart, kind: "interactive", entrypoint: "cli", status: "busy", statusUpdatedAt: w.time.now })
        tell({ agent: t.agent, sessionId: t.id, kind: "turn_began", pid: t.pid })
        if (rnd() < 0.5) tell({ agent: t.agent, sessionId: t.id, kind: "step", tool: "Read", summary: "Reading", pid: t.pid })
      } else if (r < 0.75 && live.length) {
        // A turn ends.
        const t = pick(live)
        if (t.turn !== "open") continue
        const how = pick(["done", "done", "failed", "stopped"] as const)
        t.turn = how
        note(`close ${how} ${t.id}`)
        await w.say(t.path, { turn: { kind: "closed", endedAt: w.time.now, how } })
        if (t.agent === "claude_code") await w.processFile(t.pid, { sessionId: t.id, cwd: t.folder, procStart: t.procStart, kind: "interactive", entrypoint: "cli", status: "idle", statusUpdatedAt: w.time.now })
        tell({ agent: t.agent, sessionId: t.id, kind: "turn_ended", how, pid: t.pid })
      } else if (r < 0.83 && live.length) {
        // A process dies (the process file lingers, as after kill -9).
        const t = pick(live)
        t.alive = false
        note(`die ${t.id}`)
        if (t.turn === "open") t.diedOpen = true
        w.kill(t.pid)
        if (rnd() < 0.5) tell({ agent: t.agent, sessionId: t.id, kind: "left", pid: t.pid })
      } else if (r < 0.86 && truths.length) {
        const t = pick(truths)
        if (!t.alive && !t.takenOff) {
          t.takenOff = true
          note(`takeoff ${t.id}`)
          await w.watcher.takeOff(t.id)
        }
      } else if (r < 0.9) {
        // The server restarts: news not yet delivered is lost with it.
        pending = []
        note("restart")
        await w.restartServer()
      } else if (r < 0.92) {
        // The clock is set back (all news already delivered first).
        deliver(true)
        await w.advance(1_000)
        const back = Math.floor(rnd() * 3_600_000)
        note(`setback ${back}`)
        w.time.setBack(back)
      }
      await w.advance(Math.floor(rnd() * 4_000) + 500)
      deliver(false)
    }
    assert.equal(w.app!.closed, undefined, "the app stayed connected")
    // All quiet.
    deliver(true)
    await w.advance(60_000)
    await w.look()
    const listedIds = w.watcher.list().map((k) => k.id)
    assert.equal(new Set(listedIds).size, listedIds.length, "nothing listed twice")
    for (const t of truths) {
      const s = w.app!.sessions.get(t.id)
      const got = s ? { ...(s.state as object) } : "not listed"
      if (typeof got === "object") delete (got as { failure?: unknown }).failure
      assert.deepEqual(got, expected(t), `seed ${seed}: ${t.agent} ${t.id} alive=${t.alive} turn=${t.turn}\n${trace.filter((x) => x.includes(t.id) || x.includes("restart") || x.includes("setback")).join("\n")}`)
    }
    assert.equal(w.app!.sessions.size, truths.filter((t) => !t.takenOff).length, "nothing lost, nothing extra")
  } finally {
    await w.close()
  }
}

test("a long random run: once quiet, every session is what truly happened; nothing twice, nothing lost", async () => {
  const seeds = process.env.RANDOM_SEED ? [Number(process.env.RANDOM_SEED)] : [Date.now() % 100_000, 1, 2, 3]
  for (const seed of seeds) {
    console.log(`random run seed: ${seed}`)
    await runOnce(seed, 150)
  }
})
