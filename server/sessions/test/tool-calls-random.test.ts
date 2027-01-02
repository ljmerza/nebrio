/**
 * TS-100: whatever comes twice, late, in the wrong order or never from the hooks, the number is right a moment later. A small
 * model of an agent's program (calls waited for and in the background, helpers, moves after two minutes, stops, interrupted turns, clears, a
 * restart of the server, a kill) writes a true conversation, and its hooks go through a bad line. Then what forty sessions cost.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import type { OpenToolCall, EndedToolCall } from "../../conversations/src/index.ts"
import { seeded, uuid, World, type CallIn } from "./helpers/world.ts"

const SEC = 1000
const MIN = 60 * SEC
type Json = any
const sentence = (task: string) => `MCP tool "github/search_issues" is still running after 120s. It was moved to the background as task ${task} and keeps running.`

async function run(seed: number, steps: number): Promise<void> {
  const rnd = seeded(seed)
  const w = await World.make()
  const log: string[] = []
  try {
    const f = await w.makeFolder("p")
    let n = 1
    let id = uuid(n)
    let pid = 5001
    let path = ""
    let turnAt = w.time.now
    let busy = true
    let begunHere = 0
    let ids = 0
    let told = true
    const live = new Map<string, OpenToolCall & { file: string }>()
    const overs = new Map<string, EndedToolCall[]>()
    const program = () => w.processFile(pid, { sessionId: id, cwd: f, procStart: String(pid * 7), kind: "interactive", entrypoint: "cli", status: busy ? "busy" : "idle", statusUpdatedAt: w.time.now })
    const converse = async () => {
      path = await w.claudeConvo(id, f, { turn: busy ? { kind: "open", startedAt: turnAt, by: "person" } : { kind: "closed", startedAt: turnAt, endedAt: w.time.now, how: "done" } })
      begunHere = ids
    }
    const write = (p = path) => w.callsOut.set(p, { open: [...live.values()].filter((c) => c.file === p).map(({ file: _f, ...c }) => c), ended: (overs.get(p) ?? []).slice(-20) })
    /** A bad line: a hook comes, or twice, or not at all, or later than the next ones. */
    let late: (() => void)[] = []
    const hook = (o: Json) => {
      const who = { sessionId: id, pid }
      const at = w.time.now // when it was sent, however late it comes
      const send = () => w.call({ ...who, at, ...o } as CallIn)
      const r = rnd()
      if (r < 0.2) return
      if (r < 0.4) return void late.push(send)
      send()
      if (r < 0.6) send()
    }
    const end = (c: OpenToolCall & { file: string }) => {
      live.delete(c.callId)
      // Its end comes into the conversation that is open now; the one before never hears of it.
      overs.set(path, [...(overs.get(path) ?? []), { ...(c.file === path ? { callId: c.callId } : {}), ...(c.taskId ? { taskId: c.taskId } : {}), how: "answered" } as EndedToolCall])
      if (c.where === "turn") hook({ kind: "ended", callId: c.callId, text: "ok" })
    }
    await w.claudeRunning(pid, id, f, { status: "busy" })
    await converse()
    await w.start()
    for (let i = 0; i < steps; i++) {
      const r = rnd()
      const waited = [...live.values()].filter((c) => c.where === "turn")
      const back = [...live.values()].filter((c) => c.where === "background")
      if (r < 0.4 && busy) {
        const callId = `toolu_${++ids}`
        live.set(callId, { callId, server: "github", tool: "search_issues", saidAt: w.time.now, where: "turn", file: path })
        hook({ kind: "begins", callId, name: "mcp__github__search_issues" })
        log.push(`begin ${callId}`)
      } else if (r < 0.55 && waited.length > 0) {
        end(waited[Math.floor(rnd() * waited.length)])
        log.push("end")
      } else if (r < 0.68 && waited.length > 0) {
        const c = waited[Math.floor(rnd() * waited.length)]
        await w.advance(2 * MIN)
        Object.assign(c, { where: "background", taskId: `task${ids}x${i}`, movedAt: w.time.now })
        hook({ kind: "ended", callId: c.callId, text: sentence(c.taskId!) })
        log.push(`move ${c.callId}`)
      } else if (r < 0.75 && back.length > 0) {
        end(back[Math.floor(rnd() * back.length)])
        log.push("end in the background")
      } else if (r < 0.85) {
        if (busy) for (const c of waited) live.delete(c.callId)
        busy = !busy
        if (busy) turnAt = w.time.now
        hook(busy ? { kind: "begins", callId: "none", name: "Read" } : { kind: "tasks", tasks: back.map((c) => ({ taskId: c.taskId, server: c.server, tool: c.tool })) })
        write()
        await program()
        await w.say(path, { turn: busy ? { kind: "open", startedAt: turnAt, by: "person" } : { kind: "closed", startedAt: turnAt, endedAt: w.time.now, how: "stopped" } })
        log.push(busy ? "turn" : "rest")
      } else if (r < 0.9 && !busy && ids > begunHere) {
        write()
        const from = id
        id = uuid(++n)
        await program()
        told = rnd() < 0.7
        if (told) w.news({ agent: "claude_code", sessionId: id, pid, kind: "began", how: "cleared" })
        await w.advance(SEC)
        await converse()
        // Where no hook tells of it, its file is found at the next look for files; till then nothing is said, which isn't wrong.
        await w.advance(2 * SEC)
        log.push(`clear ${from} ${id}`)
      } else if (r < 0.94) {
        write()
        late = []
        await w.restartServer()
        // A clear no hook told of is written nowhere: after a restart only the agent's own list at its next stop names what came along (NOTES).
        if (!told) w.call({ sessionId: id, pid, kind: "tasks", tasks: back.map((c) => ({ taskId: c.taskId!, server: c.server, tool: c.tool })) } as CallIn)
        log.push("restart")
      } else if (r < 0.96) {
        // Killed: all it ran is gone with it, though the file still has it.
        const kept = [...live.values()]
        write()
        live.clear()
        w.kill(pid)
        await w.removeProcessFile(pid)
        await w.advance(1_500)
        pid++
        busy = false
        await w.claudeRunning(pid, id, f, { status: "idle" })
        await w.say(path, { turn: { kind: "closed", startedAt: turnAt, endedAt: w.time.now, how: "stopped" } })
        log.push(`kill ${kept.length}`)
        await w.advance(3 * SEC)
        overs.set(path, [...(overs.get(path) ?? []), ...kept.map((c) => ({ callId: c.callId, ...(c.taskId ? { taskId: c.taskId } : {}), how: "stopped" }) as EndedToolCall)])
      }
      write()
      if (rnd() < 0.5) for (const l of late.splice(0).toSorted(() => rnd() - 0.5)) l()
      await w.advance(5_500)
      const want = { running: live.size, background: [...live.values()].filter((c) => c.where === "background").length }
      const got = w.app!.sessions.get(id)?.callsOut
      assert.deepEqual(got, want, `seed ${seed}, step ${i}: ${log.slice(-14).join(", ")}`)
      for (const s of w.app!.sessions.values()) if (s.id !== id) assert.deepEqual(s.callsOut, { running: 0, background: 0 }, `seed ${seed}, step ${i}, left behind: ${log.slice(-14).join(", ")}`)
    }
  } finally {
    await w.close()
  }
}

test("TS-100: random: hooks lost, doubled and late, moves, clears, kills and restarts: the number is always what really runs", async () => {
  const first = Number(process.env.SEED ?? Math.floor(Math.random() * 1e6))
  for (let i = 0; i < Number(process.env.RUNS ?? 6); i++) await run(first + i, 60)
})

test("forty sessions with five calls each: what a minute costs", async () => {
  const w = await World.make()
  try {
    for (let i = 0; i < 40; i++) {
      const f = await w.makeFolder(`p${i}`)
      await w.claudeRunning(9000 + i, uuid(i + 1), f, { status: "busy" })
      await w.claudeConvo(uuid(i + 1), f, { turn: { kind: "open", startedAt: w.time.now, by: "person" } })
    }
    for (let i = 0; i < 300; i++) w.process({ pid: 20_000 + i, argv: ["/usr/bin/something", String(i)] })
    await w.start()
    for (let i = 0; i < 40; i++) for (let c = 0; c < 5; c++) w.call({ sessionId: uuid(i + 1), pid: 9000 + i, kind: "begins", callId: `c${c}`, name: "mcp__a__b" } as CallIn)
    await w.advance(5 * SEC)
    assert.ok([...w.app!.sessions.values()].every((s) => s.callsOut?.running === 5))
    const sent = w.app!.events.length
    const reads = w.computer.calls
    const cpu = process.cpuUsage()
    await w.advance(MIN)
    const used = process.cpuUsage(cpu)
    const ms = Math.round((used.user + used.system) / 1000)
    console.log(`tool calls: a minute with 200 calls: ${ms} ms of processor, ${w.computer.calls - reads} looks at the processes`)
    assert.ok(ms < 6_000, `${ms} ms`)
    assert.ok(!w.app!.events.slice(sent).some((e) => e.type === "session_changed"), "nothing is sent when nothing changes")
  } finally {
    await w.close()
  }
})
