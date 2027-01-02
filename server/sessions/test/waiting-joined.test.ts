/**
 * What a session waits for with the conversations' reader, its last steps and the storage as they are, on real files. Needs real time: the
 * reader watches its files with the system's timer.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { appendFile, mkdir, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import type { AwaitedThing } from "../../codec/src/index.ts"
import { ConversationFiles, LastSteps } from "../../conversations/src/index.ts"
import { systemTimer } from "../../live/src/index.ts"
import type { StepsSource, TasksSource } from "../src/ports.ts"
import { T0, World, uuid } from "./helpers/world.ts"

const SEC = 1000
type Json = any

async function until(w: World, what: () => boolean, says: () => unknown): Promise<void> {
  for (const end = performance.now() + 15_000; !what(); ) {
    if (performance.now() > end) assert.fail(`it never came: ${JSON.stringify(says())}`)
    await new Promise((r) => setTimeout(r, 10))
    await w.advance(100)
  }
}
let n = 0
const line = (at: number, o: Json) => `${JSON.stringify({ parentUuid: null, isSidechain: false, uuid: `u-${++n}`, timestamp: new Date(at).toISOString(), userType: "external", entrypoint: "cli", version: "2.1.345", ...o })}\n`
const prompt = (at: number, text: string) => line(at, { type: "user", message: { role: "user", content: text }, promptSource: "typed" })
const reply = (at: number, content: Json[], stop = "tool_use") => line(at, { type: "assistant", message: { id: `msg_${++n}`, type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } } })
const run = (at: number, id: string, command: string, description: string) => reply(at, [{ type: "tool_use", id, name: "Bash", input: { command, description, run_in_background: true } }])
const runs = (at: number, id: string, task: string) =>
  line(at, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: `Command running in background with ID: ${task}` }] }, toolUseResult: { stdout: "", stderr: "", interrupted: false, isImage: false, backgroundTaskId: task } })
const over = (at: number, task: string, status = "completed") =>
  line(at, { type: "user", message: { role: "user", content: `<task-notification>\n<task-id>${task}</task-id>\n<status>${status}</status>\n<summary>done</summary>\n</task-notification>` }, origin: { kind: "task-notification" }, promptSource: "system" })

test("TS-143 TS-144: a command and its two agent programs from the files alone, the server away while one ends, the other killed: one finish, and never 'all well'", async () => {
  const time = { now: T0 }
  const reader = new ConversationFiles({ clock: { now: () => time.now }, timer: systemTimer })
  const homes = { claude: [] as string[], codex: [] as string[] }
  const last = new LastSteps({ homes })
  const tasks: TasksSource = reader // both as they are fit the ports
  const steps: StepsSource = last
  const w = await World.make({ tasks, steps, start: T0 })
  homes.claude.push(w.claude)
  homes.codex.push(w.codex)
  const tick = setInterval(() => (time.now = w.time.now), 1)
  try {
    const id = uuid(1)
    const f = await w.makeFolder("p")
    const t = T0
    await w.claudeRunning(5001, id, f)
    const path = await w.claudeConvo(id, f, { turn: { kind: "closed", startedAt: t, endedAt: t + 5, how: "done" } })
    await writeFile(path, prompt(t, "Build it all") + run(t + 1, "toolu_a", "./build-all.sh", "Build all parts") + runs(t + 2, "toolu_a", "b7k2") + reply(t + 5, [{ type: "text", text: "They run." }], "end_turn"))
    w.process({ pid: 100, ppid: 5001, argv: ["/bin/bash", "-c", "./build-all.sh"] })
    const programs = [[201, "organ"], [202, "choir"]] as const
    const files = new Map<number, string>()
    for (const [pid, name] of programs) {
      const sid = uuid(pid)
      w.computer.paths.set(pid, "/home/a/.local/share/claude/versions/2.1.345")
      w.process({ pid, ppid: 100, argv: ["claude", "-p", `Build the ${name} part`, "--session-id", sid] })
      const file = w.claudePath(sid, f)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, line(t, { type: "user", cwd: f, sessionId: sid, entrypoint: "sdk-cli", message: { role: "user", content: `Build the ${name} part` } }) + reply(t + 3, [{ type: "tool_use", id: `toolu_${pid}`, name: "Edit", input: { file_path: `${f}/parts/${name}.ly`, old_string: "a", new_string: "b" } }]))
      files.set(pid, file)
    }
    await w.start()
    const things = async () => ((await w.ask("session.awaited", { sessionId: id })).ok?.things ?? []) as AwaitedThing[]
    const of = (l: AwaitedThing[], name: string) => l.find((x) => x.name.text.includes(name))
    const card = () => w.app!.sessions.get(id)!
    await until(w, () => card()?.awaited?.counted.some((c) => c.kind === "agent_program" && c.count === 2) === true, card)
    let l = await things()
    for (const end = performance.now() + 10_000; !of(l, "organ")?.last && performance.now() < end; l = await things()) await w.advance(SEC)
    assert.match(of(l, "organ")!.last!.text, /organ\.ly/)
    assert.equal(of(l, "Build all parts")!.state, "running")
    const choir = of(l, "choir")!.thingId

    // The server is away while one ends well and the other is killed.
    await w.stopServer()
    await appendFile(files.get(201)!, reply(t + 9, [{ type: "text", text: "The organ part is in." }], "end_turn"))
    w.kill(201)
    await w.openServer()
    await w.start()
    assert.equal((card().state as Json).kind, "under_way", "nothing is told as finished while it is read")
    l = await things()
    assert.deepEqual([of(l, "organ"), of(l, "choir")!.thingId], [undefined, choir], "what ended meanwhile was seen by nobody")
    w.kill(202)
    w.kill(100)
    await appendFile(path, over(w.time.now, "b7k2"))
    await until(w, () => (card().state as Json).kind === "at_rest", card)
    l = await things()
    assert.deepEqual([of(l, "Build all parts")!.state, of(l, "choir")!.state], ["succeeded", "ended_unknown"], "one was killed in the middle of a step")
    assert.equal(card().awaited!.endedBadly, 1)
    w.watcher.stop()
    assert.equal(reader.watching, 0, "nothing left open")
  } finally {
    clearInterval(tick)
    await w.close()
    reader.stop()
  }
})
