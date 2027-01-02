/**
 * Everything that runs beside a session's turn, as its files say it (DESIGN §10.31): each by the agent's own number, with the call that began it
 * and its end by whatever tells it. What counts, and until when, the sessions say.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { loadSample } from "../../codec/src/testing/index.ts"
import { ConversationFiles, shortText, type BackgroundTask, type TasksSaid } from "../src/index.ts"
import { SHORT, TASK_LIMITS, WORK_LIMITS } from "../src/limits.ts"
import { folderWatches } from "../src/tail.ts"
import { FakeTime, jsonl, readWhole, seeded, tempDir } from "./helpers.ts"
import { iso } from "./fixtures.ts"
import { Claude, Codex, put, sec, T0 } from "./work-lines.ts"

const LIMIT = { timeout: 60_000 }
const HELPER = "a1b2c3d4e5f607182"
const WAITS = 'Agent "Check the dates" is waiting on its own background work'

interface World {
  dir: string
  files: ConversationFiles
  time: FakeTime
  look(main: Claude, helpers?: Record<string, Claude>): Promise<TasksSaid>
}
async function world(name: string, f: (w: World) => Promise<void>): Promise<void> {
  const d = await tempDir(name)
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  const watched = folderWatches.count()
  let n = 0
  try {
    await f({
      dir: d.dir, files, time,
      look: async (main, helpers = {}) => {
        const dir = path.join(d.dir, `look${++n}`)
        for (const [id, c] of Object.entries(helpers)) put(path.join(dir, "s/subagents"), "claude_code", c.lines, `agent-${id}`)
        return (await files.lookTasks(put(dir, "claude_code", main.lines)))!
      },
    })
    files.stop()
    assert.equal(folderWatches.count(), watched, "nothing is left watched")
  } finally {
    files.stop()
    await d.cleanup()
  }
}

const command = (c: Claude, id: string, task: string, s: number, more: Record<string, unknown> = {}): Claude =>
  c.call(id, "Bash", { command: `run ${id}`, description: `Words of ${id}`, run_in_background: true, ...more }, s).result(id, s + 1, "Command running in background", { stdout: "", stderr: "", interrupted: false, backgroundTaskId: task })
const helper = (c: Claude, id: string, task: string, s: number): Claude =>
  c.call(id, "Agent", { description: "Check the dates", prompt: "x", run_in_background: true }, s).result(id, s + 1, "Async agent launched successfully.", { isAsync: true, status: "async_launched", agentId: task })
const watch = (c: Claude, id: string, task: string, s: number, tur: Record<string, unknown> = { timeoutMs: 60_000, persistent: false }): Claude =>
  c.call(id, "Monitor", { description: "Errors in the log", command: "tail -f app.log" }, s).result(id, s + 1, "Monitor started", { taskId: task, ...tur })
const stop = (c: Claude, id: string, task: string, s: number): Claude =>
  c.call(id, "TaskStop", { task_id: task }, s).result(id, s + 1, "stopped", { message: `Successfully stopped task: ${task}`, task_id: task, task_type: "local_bash" })
const block = (task: string, status: string | undefined, summary: string, more = ""): string =>
  `<task-notification>\n<task-id>${task}</task-id>\n${status === undefined ? "" : `<status>${status}</status>\n`}<summary>${summary}</summary>${more}\n</task-notification>`
/** As the task ends, while the notice waits to be given. */
const queued = (c: Claude, content: string, s: number): Claude => c.raw({ type: "queue-operation", operation: "enqueue", timestamp: iso(s), sessionId: "s", content })
const given = (c: Claude, content: string, s: number): Claude => c.add("attachment", s, { attachment: { type: "queued_command", prompt: content, commandMode: "task-notification" } })
const start = (): Claude => new Claude().person("go", 0)

const t = (n: number | undefined): string => (n === undefined ? "?" : String((n - T0) / 1000))
const one = (x: BackgroundTask): string =>
  `${x.helperId ? `${x.helperId}/` : ""}${x.callId} ${x.kind} ${x.taskId} ${t(x.startedAt)}${x.waits ? " waits" : ""}${x.ended ? ` ${x.ended.how} ${t(x.ended.at)}` : ""}`
const brief = (s: TasksSaid): string[] => {
  assert.equal(s.known, true)
  return s.tasks.map(one)
}

test("T-19.1 (the reader's half): each kind by the agent's own number, with the call that began it, its words and since when", LIMIT, async () => {
  await world("bt-kinds", async (w) => {
    const c = start()
    command(c, "c1", "b7x2k9m4q", 1)
    watch(c, "c2", "b1p6v3z8c", 3)
    helper(c, "c3", HELPER, 5)
    c.call("c4", "Workflow", { script: "export const meta = {name: 'date-audit'}" }, 7).result("c4", 8, "Workflow launched in background.", { status: "async_launched", taskId: "w3k8d2p5r", taskType: "local_workflow", workflowName: "date-audit", runId: "wf_5d2c7a1b-93e" })
    c.call("c5", "mcp__alpha__dig", { secret: "GIVEN" }, 9).result("c5", 129, 'MCP tool "alpha/dig" is still running after 120s. It was moved to the background as task mk4z8p2qa and keeps running')
    // Moved there by the person, and by its own time: the same field tells.
    c.call("c6", "Bash", { command: "make all" }, 130).result("c6", 140, "Command was manually backgrounded by user with ID: b333", { stdout: "PRINTED", stderr: "", interrupted: false, backgroundTaskId: "b333", backgroundedByUser: true })
    // What was answered in the turn is none, nor one that never began.
    c.bash("c7", "ls", 141, 142)
    c.call("c8", "Agent", { description: "x", prompt: "x" }, 143).result("c8", 150, "Done.", { status: "completed", agentId: "a9" })
    c.call("c9", "Bash", { command: "rm -r x", run_in_background: true }, 151).result("c9", 152, "The user doesn't want to proceed with this tool use.", "User rejected tool use", { error: true, line: { toolDenialKind: "user-rejected" } })
    const said = await w.look(c)
    assert.deepEqual(said.tasks, [
      { kind: "command", callId: "c1", description: "Words of c1", command: "run c1", startedAt: sec(1), taskId: "b7x2k9m4q" },
      { kind: "watch", callId: "c2", description: "Errors in the log", command: "tail -f app.log", startedAt: sec(3), taskId: "b1p6v3z8c" },
      { kind: "helper", callId: "c3", description: "Check the dates", startedAt: sec(5), taskId: HELPER },
      { kind: "workflow", callId: "c4", description: "date-audit", startedAt: sec(7), taskId: "w3k8d2p5r", runId: "wf_5d2c7a1b-93e" },
      { taskId: "mk4z8p2qa", callId: "c5", server: "alpha", tool: "dig", startedAt: sec(9), kind: "tool_call" },
      { kind: "command", callId: "c6", command: "make all", startedAt: sec(130), taskId: "b333" },
    ])
    assert.deepEqual([said.endedElsewhere, said.helpersNotRead], [[], 2], "the files of its two helpers aren't there")
  })
})

test("a task has ended by its notice, wherever it stands first, or by a TaskStop that succeeded; an older word brings nothing back", LIMIT, async () => {
  await world("bt-ends", async (w) => {
    const c = start()
    for (const [i, id] of ["b1aa", "b2aa", "b3aa", "b4aa", "b5aa", "b6aa", "b7aa"].entries()) command(c, `c${i + 1}`, id, i)
    queued(c, block("b1aa", "completed", 'Background command "x" completed (exit code 0)'), 20)
    given(c, block("b1aa", "completed", 'Background command "x" completed (exit code 0)'), 30)
    c.notice("b2aa", "failed", 'Background command "x" failed with exit code 3', 31)
    stop(c, "s1", "b3aa", 32)
    // It had ended before, and the tool says so; a stop that failed otherwise is none.
    c.call("s2", "TaskStop", { task_id: "b4aa" }, 34).result("s2", 35, "Task b4aa is not running (status: completed)", undefined, { error: true })
    c.call("s3", "TaskStop", { task_id: "b5aa" }, 36).result("s3", 37, "No task found with ID: b5aa", undefined, { error: true })
    // Two ends for one: the first counts. A guess gives way to one that is known.
    c.notice("b2aa", "killed", 'Task "x" was stopped by the user', 38)
    c.notice("b6aa", "stopped", "Background shell command didn’t finish before the previous session ended", 39)
    c.notice("b7aa", "stopped", "Background shell command didn't finish before the previous session ended", 40)
    c.notice("b7aa", "completed", 'Background command "x" completed (exit code 0)', 41)
    assert.deepEqual(brief(await w.look(c)), [
      "c1 command b1aa 0 succeeded 20",
      "c2 command b2aa 1 failed 31",
      "c3 command b3aa 2 stopped 33",
      "c4 command b4aa 3 succeeded 35",
      "c5 command b5aa 4",
      "c6 command b6aa 5 ended_unknown 39",
      "c7 command b7aa 6 succeeded 41",
    ])
  })
})

test("a watch ends when its time is up, not by an event that only says so, nor by any other event", LIMIT, async () => {
  await world("bt-watch", async (w) => {
    const c = start()
    watch(c, "c1", "b1aa", 1)
    watch(c, "c2", "b2aa", 1)
    watch(c, "c3", "b3aa", 1, { timeoutMs: 60_000, persistent: true })
    const up = (id: string): string => block(id, undefined, 'Monitor event: "Errors in the log"', "\n<event>[Monitor expired after 60s without more]</event>")
    given(c, block("b1aa", undefined, 'Monitor event: "Errors in the log"', "\n<event><status>completed</status></event>"), 5)
    given(c, up("b1aa"), 20)
    assert.deepEqual(brief(await w.look(c)), ["c1 watch b1aa 1", "c2 watch b2aa 1", "c3 watch b3aa 1"])
    for (const id of ["b1aa", "b3aa"]) given(c, up(id), 61)
    c.notice("b2aa", "completed", 'Monitor "Errors in the log" stream ended', 62)
    assert.deepEqual(brief(await w.look(c)), ["c1 watch b1aa 1 stopped 61", "c2 watch b2aa 1 succeeded 62", "c3 watch b3aa 1"])
  })
})

test("a helper that waits for its own work hasn't ended, and one that is written to goes on; a notice given later says nothing new", LIMIT, async () => {
  await world("bt-waits", async (w) => {
    const c = helper(start(), "c1", HELPER, 1)
    const state = async (): Promise<[string, string]> => {
      const at = put(path.join(w.dir, "said"), "claude_code", c.lines)
      const h = (await readWhole(at)).said().helpers[0]!
      return [brief(await w.look(c))[0]!, `${h.state}${h.waits ? " waits" : ""} ${t(h.endedAt)}`]
    }
    queued(c, block(HELPER, "completed", WAITS), 10)
    given(c, block(HELPER, "completed", WAITS, "\n<note>This agent stopped with background work of its own still running.</note>\n<result>Not yet.</result>"), 11)
    assert.deepEqual(await state(), [`c1 helper ${HELPER} 1 waits`, "running waits ?"])
    c.notice(HELPER, "completed", 'Agent "Check the dates" finished', 20)
    assert.deepEqual(await state(), [`c1 helper ${HELPER} 1 succeeded 20`, "succeeded 20"])
    c.call("m1", "SendMessage", { to: HELPER, message: "And the times?" }, 30).result("m1", 31, "Message sent", { resumedAgentId: HELPER })
    assert.deepEqual(await state(), [`c1 helper ${HELPER} 1`, "running ?"])
    c.notice(HELPER, "completed", WAITS, 40)
    assert.deepEqual(await state(), [`c1 helper ${HELPER} 1 waits`, "running waits ?"])
    c.notice(HELPER, "failed", 'Agent "Check the dates" failed', 50)
    assert.deepEqual(await state(), [`c1 helper ${HELPER} 1 failed 50`, "failed 50"])

    // The end is told as it comes; the same notice, given when the helper has been woken already, doesn't end it again.
    const late = helper(start(), "c1", HELPER, 1)
    queued(late, block(HELPER, "completed", 'Agent "Check the dates" finished'), 10)
    late.call("m1", "SendMessage", { to: HELPER, message: "x" }, 11).result("m1", 12, "Message sent", { resumedAgentId: HELPER })
    given(late, block(HELPER, "completed", 'Agent "Check the dates" finished'), 13)
    assert.deepEqual(brief(await w.look(late)), [`c1 helper ${HELPER} 1`])
    // One that was never given doesn't hide another one's words after the program's end.
    const killed = helper(start(), "c1", HELPER, 1)
    queued(killed, block(HELPER, "completed", WAITS), 10)
    given(killed, block(HELPER, "killed", 'Agent "Check the dates" was stopped'), 20)
    assert.deepEqual(brief(await w.look(killed)), [`c1 helper ${HELPER} 1 stopped 20`])
  })
})

test("words the agent gave a task can't make its end look like waiting", LIMIT, async () => {
  await world("bt-words", async (w) => {
    const c = helper(command(start(), "c1", "b1aa", 1), "c2", HELPER, 2)
    c.notice("b1aa", "completed", 'Background command "Agent "x" is waiting on its own background work" completed (exit code 0)', 10)
    c.notice(HELPER, "completed", 'Agent "x" is waiting on its own background work" finished', 11)
    assert.deepEqual(brief(await w.look(c)), ["c1 command b1aa 1 succeeded 10", `c2 helper ${HELPER} 2 succeeded 11`])
  })
})

test("a helper's own tasks are named as its, their end counts in either file, and they end when it is stopped", LIMIT, async () => {
  await world("bt-helpers", async (w) => {
    const main = helper(helper(start(), "h1", "a1", 1), "h2", "a2", 1)
    const a1 = new Claude("x").person("do", 2)
    command(a1, "c1", "b1aa", 3)
    command(a1, "c2", "b2aa", 4)
    helper(a1, "c3", "a3", 5)
    const a2 = new Claude("y").person("do", 2)
    command(a2, "c5", "b5aa", 7)
    const a3 = command(new Claude("z").person("do", 6), "c4", "b4aa", 8)
    const all = { a1, a2, a3 }
    a1.add("user", 10, { isMeta: true, origin: { kind: "task-notification" }, message: { role: "user", content: `[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event.\n\n${block("b1aa", "completed", "x")}` } })
    queued(main, block("b5aa", "failed", "x"), 11)
    assert.deepEqual(brief(await w.look(main, all)), [
      "h1 helper a1 1", "h2 helper a2 1", "a1/c1 command b1aa 3 succeeded 10", "a1/c2 command b2aa 4", "a1/c3 helper a3 5", "a2/c5 command b5aa 7 failed 11", "a3/c4 command b4aa 8",
    ])
    // Nothing is written of what goes with it, down to its helper's helper; what it begins when it is woken is new.
    stop(main, "s1", "a1", 20)
    main.call("m1", "SendMessage", { to: "a1", message: "x" }, 30).result("m1", 31, "Message sent", { resumedAgentId: "a1" })
    command(a1, "c6", "b6aa", 32)
    assert.deepEqual(brief(await w.look(main, all)), [
      "h1 helper a1 1", "h2 helper a2 1", "a1/c1 command b1aa 3 succeeded 10", "a1/c2 command b2aa 4 stopped 21", "a1/c3 helper a3 5 stopped 21", "a2/c5 command b5aa 7 failed 11", "a3/c4 command b4aa 8 stopped 21",
      "a1/c6 command b6aa 32",
    ])
  })
})

test("after a clear the ends of the old conversation's tasks come here, by their number alone; what was copied is the other conversation's", LIMIT, async () => {
  await world("bt-clear", async (w) => {
    const c = start()
    c.extra = { forkedFrom: { sessionId: "old", messageUuid: "u" } }
    command(c, "c1", "b1aa", 1)
    c.extra = {}
    c.notice("b9zz", "completed", "x", 5)
    stop(c, "s1", "b8zz", 6)
    const said = await w.look(c)
    assert.deepEqual([said.tasks, said.endedElsewhere], [[], [{ taskId: "b9zz", how: "succeeded", at: sec(5) }, { taskId: "b8zz", how: "stopped", at: sec(7) }]])
  })
})

test("VS-20, TS-145 (the reader's half): nothing a task printed or gave back is in the news of it; a command's words are held only so far, and so many tasks", LIMIT, async () => {
  await world("bt-quiet", async (w) => {
    const c = command(start(), "c0", "b0", 0, { command: "x".repeat(WORK_LIMITS.commandChars + 9), description: "y".repeat(WORK_LIMITS.commandChars + 9) })
    helper(c, "h", HELPER, 1)
    c.notice(HELPER, "completed", "SUMMED</summary>\n<result>GAVE BACK</result>", 2)
    watch(c, "m", "bw", 3)
    given(c, block("bw", undefined, "SUMMED", "\n<event>PRINTED</event>"), 4)
    const said = await w.look(c)
    assert.doesNotMatch(JSON.stringify(said), /GAVE BACK|PRINTED|SUMMED/)
    assert.deepEqual([said.tasks[0]!.command!.length, said.tasks[0]!.description!.length], [WORK_LIMITS.commandChars, WORK_LIMITS.commandChars])

    const many = start()
    for (let i = 0; i < TASK_LIMITS.open + 20; i++) command(many, `r${i}`, `r${i}`, i)
    for (let i = 0; i < TASK_LIMITS.ended + 20; i++) command(many, `e${i}`, `e${i}`, 5000 + i).notice(`e${i}`, "completed", "x", 9000 + i)
    for (let i = 0; i < TASK_LIMITS.ended + 20; i++) many.notice(`n${i}`, "completed", "x", 9500 + i)
    const got = await w.look(many)
    const on = got.tasks.filter((x) => !x.ended)
    const over = got.tasks.filter((x) => x.ended)
    assert.deepEqual([on.length, on[0]!.taskId, over.length, over[0]!.taskId, got.endedElsewhere.length], [TASK_LIMITS.open, "r20", TASK_LIMITS.ended, "e20", TASK_LIMITS.ended])
  })
})

test("not known isn't none: no file, and Codex, whose record doesn't tell; a watcher hears at once, then of each change, and leaves nothing behind", LIMIT, async () => {
  await world("bt-watcher", async (w) => {
    const none = { known: false, tasks: [], endedElsewhere: [], helpersNotRead: 0 }
    const turn = (): Promise<void> => new Promise((done) => setTimeout(done, 5))
    const until = async (f: () => boolean): Promise<void> => {
      for (let i = 0; !f(); i++) {
        assert.ok(i < 1000, "waited too long")
        await turn()
        w.time.advance(300)
      }
    }
    const cx = put(w.dir, "codex", new Codex().meta().start(0).lines, "x")
    assert.deepEqual(await w.files.lookTasks(cx), none)
    assert.equal(await w.files.lookTasks({ ...cx, path: path.join(w.dir, "nowhere.jsonl") }), null)
    const codex: TasksSaid[] = []
    w.files.watchTasks(cx, (s) => codex.push(s))()
    const stopCodex = w.files.watchTasks(cx, (s) => codex.push(s))
    await turn()
    assert.deepEqual(codex, [none], "the one that stopped at once heard nothing")
    stopCodex()

    const at = { agent: "claude_code" as const, sessionId: "s", path: path.join(w.dir, "s.jsonl") }
    const news: TasksSaid[] = []
    const stopIt = w.files.watchTasks(at, (s) => news.push(s))
    await until(() => news.length === 1)
    assert.deepEqual(news[0], none)
    const c = command(start(), "c1", "b1aa", 1)
    put(w.dir, "claude_code", c.lines)
    await until(() => news.at(-1)!.tasks.length === 1)
    // The end is heard of as it is written, before the notice is given.
    fs.appendFileSync(at.path, jsonl([{ type: "queue-operation", operation: "enqueue", timestamp: iso(9), content: block("b1aa", "completed", "x") }]))
    await until(() => news.at(-1)!.tasks[0]?.ended !== undefined)
    assert.deepEqual(brief(news.at(-1)!), ["c1 command b1aa 1 succeeded 9"])
    stopIt()
    assert.deepEqual([w.files.watching, w.time.pending], [0, 0])
  })
})

test("twelve tasks that end in any order, told once, twice or late, are never taken for ended before their end, nor for running after it", LIMIT, async () => {
  const { rand } = seeded("twelve tasks")
  await world("bt-twelve", async (w) => {
    for (let round = 0; round < 10; round++) {
      const c = start()
      const ids = Array.from({ length: 12 }, (_, i) => `b${round}x${i}`)
      for (const [i, id] of ids.entries()) command(c, `c${i}`, id, i)
      const left = [...ids].sort(() => rand() - 0.5)
      const late: string[] = []
      for (let s = 20; left.length || late.length; s++) {
        if (left.length && (rand() < 0.6 || !late.length)) {
          const id = left.pop()!
          const how = rand()
          if (how < 0.2) stop(c, `s${id}`, id, s)
          else if (how < 0.5) c.notice(id, "completed", "x", s)
          else {
            queued(c, block(id, "completed", "x"), s)
            late.push(id)
          }
        } else given(c, block(late.shift()!, "completed", "x"), s)
        if (rand() < 0.3) assert.deepEqual((await w.look(c)).tasks.filter((x) => !x.ended).map((x) => x.taskId).sort(), [...left].sort())
      }
      assert.equal((await w.look(c)).tasks.filter((x) => !x.ended).length, 0)
    }
  })
})

test("T-19.2 (the reader's half): what session.awaited.answer says of a command, a watch and a helper comes from the conversation", LIMIT, async () => {
  interface Row { kind: string; name: unknown; state: string; startedAt: number; alike?: { text: string }; helperId?: string; callId?: string }
  const things = (loadSample("session.awaited.answer").value as { ok: { things: Row[] } }).ok.things
  await world("bt-sample", async (w) => {
    const want = things.filter((x) => ["command", "helper", "watch"].includes(x.kind))
    assert.ok(want.length >= 3)
    const c = start()
    for (const [i, x] of want.entries()) {
      const s = (x.startedAt - T0) / 1000
      const words = { description: (x.name as { text: string }).text }
      if (x.kind === "helper") c.call(`c${i}`, "Agent", words, s).result(`c${i}`, s + 1, "ok", { status: "async_launched", agentId: x.helperId })
      else if (x.kind === "watch") c.call(`c${i}`, "Monitor", { ...words, command: x.alike!.text }, s).result(`c${i}`, s + 1, "ok", { taskId: `b${i}xx`, persistent: true })
      else c.call(`c${i}`, "Bash", { ...words, command: x.alike!.text }, s).result(`c${i}`, s + 1, "ok", { backgroundTaskId: `b${i}xx` })
    }
    const rows = (await w.look(c)).tasks.map((x) => ({ kind: x.kind, name: shortText(x.description!, SHORT.purpose), state: "running", startedAt: x.startedAt, ...(x.kind === "helper" ? { helperId: x.taskId } : { command: x.command }) }))
    assert.deepEqual(rows, want.map((x) => ({ kind: x.kind, name: x.name, state: x.state, startedAt: x.startedAt, ...(x.kind === "helper" ? { helperId: x.helperId } : { command: x.alike!.text }) })))
  })
})
