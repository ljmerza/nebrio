/** What a session of the fake Claude Code set going: what runs of it, what is told of it at a stop, how it ends (recorded). */
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { ID, idle, results, setUp, summaries } from "./set-up.ts"
import { until } from "../processes.ts"

const T = { timeout: 60_000 }
const tests = { background: { command: "pytest -x", description: "Long tests", until: "tests" } }
const log = { watch: { command: "tail -f app.log | grep ERROR", description: "Errors in the log", until: "log" } }
const names = (body: any) => body.background_tasks?.map((b: any) => b.description ?? `${b.server}/${b.tool}`)

test("up to 2.1.328 a Monitor is a shell in the list", T, async (t) => {
  const s = await setUp(t, { version: "2.1.328", turns: [{ steps: [log, { say: "It looks." }] }] }, { hooks: ["Stop"] })
  s.window(["go"])
  assert.equal((await s.hooks.next("Stop")).body.background_tasks[0].type, "shell")
})

test("a list can be missing, which is not empty, and leave something out", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [tests, log, { say: "a" }], list: { missing: true } }, { steps: [{ say: "b" }], list: { without: ["Long tests"] } }, { steps: [{ say: "c" }] }] }, { hooks: ["Stop"] })
  const w = s.window()
  await w.until(idle)
  const stops: any[] = []
  for (const words of ["one", "two", "three"]) {
    w.type(`${words}\r`)
    stops.push((await s.hooks.next("Stop")).body)
    await w.until((x) => idle(x) && x.includes(`● ${"abc"[stops.length - 1]}`))
  }
  assert.equal("background_tasks" in stops[0], false)
  assert.deepEqual(names(stops[1]), ["Errors in the log"])
  assert.deepEqual(names(stops[2]), ["Long tests", "Errors in the log"])
})
test("a list that comes late is as old as its stop, and a newer one overtakes it", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [tests, { say: "It runs." }], list: { late: "late" } }, { steps: [{ stops: "Long tests" }, { say: "Stopped." }] }] }, { hooks: ["Stop"] })
  const w = s.window(["go"])
  await s.agent.reached("late")
  await w.until((x) => idle(x) && x.includes("It runs."))
  w.type("stop it\r")
  const newer = await s.hooks.next("Stop")
  assert.deepEqual([newer.body.last_assistant_message, names(newer.body)], ["Stopped.", []])
  s.agent.open("late")
  const older = await s.hooks.next("Stop")
  assert.deepEqual([older.body.last_assistant_message, names(older.body)], ["It runs.", ["Long tests"]])
})

test("one stopped by the agent has only its call's answer; one stopped by the person has a notice; one that ended can't be stopped", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [tests, log, { stops: "Long tests" }, { stops: "Long tests" }, { stops: "Errors in the log", byPerson: true }, { say: "Done." }] }] }, { hooks: ["Stop"] })
  const w = s.window(["go"])
  assert.deepEqual((await s.hooks.next("Stop")).body.background_tasks, [])
  await w.until((x) => idle(x) && x.includes("Done."))
  const [first, second] = results(s.lines(), "TaskStop")
  const id = first.toolUseResult.task_id
  assert.deepEqual(first.toolUseResult, { message: `Successfully stopped task: ${id} (pytest -x)`, task_id: id, task_type: "local_bash", command: "pytest -x" })
  assert.equal(second.message.content[0].content, `Task ${id} is not running (status: completed)`)
  assert.deepEqual(summaries(s.notices()), ['Task "Errors in the log" was stopped by the user'])
  assert.match(s.notices()[0], /<status>killed<\/status>/)
})

test("each line of a Monitor wakes it and is no end; its end is one", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ watch: { ...log.watch, news: [{ line: "ERROR 1", until: "news" }] } }, { say: "It looks." }] }, { steps: [{ say: "Seen." }] }, { steps: [{ say: "Over." }] }] }, { hooks: ["Stop"] })
  const w = s.window(["go"])
  await s.hooks.next("Stop")
  // The stop is heard before the turn is over; what comes in between belongs to that turn and wakes nobody.
  const rests = (said: string) => w.until((x) => idle(x) && x.includes(`● ${said}`))
  await rests("It looks.")
  s.agent.open("news")
  assert.equal((await s.hooks.next("Stop")).body.background_tasks.length, 1)
  assert.match(s.notices()[0], /<summary>Monitor event: "Errors in the log"<\/summary>\n<event>ERROR 1<\/event>/)
  assert.doesNotMatch(s.notices()[0], /<status>/)
  await rests("Seen.")
  s.agent.open("log")
  assert.deepEqual((await s.hooks.next("Stop")).body.background_tasks, [])
  assert.equal(summaries(s.notices())[1], 'Monitor "Errors in the log" stream ended')
})

test("a call to a tool server moved to the background: it began, the hook has the sentence, the end comes as a notice, after /clear in the new conversation", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ moved: { server: "songs", tool: "split", input: {}, output: "14 songs", until: "call" } }, { say: "It goes on." }] }] }, { hooks: ["Stop", "PostToolUse", "SessionStart"] })
  const w = s.window(["go"])
  const { tool_response, tool_use_id } = (await s.hooks.next("PostToolUse")).body
  assert.match(tool_response, /^MCP tool "songs\/split" is still running after 120s\. It was moved to the background as task (\w+) and keeps running; .* use TaskStop with task_id "\1"/)
  const began = s.lines().find((l) => l.type === "call-started")
  assert.deepEqual([began.toolUseId, began.name], [tool_use_id, "mcp__songs__split"])
  await w.until((x) => idle(x) && x.includes("It goes on."))
  w.type("/clear\r")
  const folder = join(s.main, "..")
  const other = await until(() => readdirSync(folder).find((f) => f.endsWith(".jsonl") && !f.startsWith(ID)))
  await w.until((x) => idle(x) && x.includes("(no content)"))
  s.agent.open("call")
  await until(() => readFileSync(join(folder, other), "utf8").includes("<result>14 songs</result>"))
  assert.deepEqual(s.notices(), [])
})

test("the end of one can be left untold: it is only missing in the next list", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ background: { ...tests.background, untold: true } }, { say: "It runs." }] }, { steps: [{ say: "Well?" }] }] }, { hooks: ["Stop"] })
  const w = s.window(["go"])
  // The file can be caught half written.
  const status = () => /"status":"(\w+)"/.exec(readFileSync(join(s.config, "sessions", `${w.pid}.json`), "utf8"))?.[1]
  assert.equal((await s.hooks.next("Stop")).body.background_tasks.length, 1)
  await until(() => status() === "shell")
  s.agent.open("tests")
  await until(() => status() === "idle")
  w.type("and?\r")
  assert.deepEqual((await s.hooks.next("Stop")).body.background_tasks, [])
  assert.deepEqual(s.notices(), [])
})

test("a helper that waits for its own command: completed, yet not ended; its command in the main list and it not; then its real end", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ helper: { description: "Check the date tests", prompt: "Look.", background: true, steps: [tests, { say: "They run." }], after: [{ say: "Both pass." }] } }, { say: "A helper looks." }] }] }, { hooks: ["Stop", "SubagentStop", "SubagentStart"] })
  const w = s.window(["go"])
  const { agent_id } = (await s.hooks.next("SubagentStart")).body
  const first = (await s.hooks.next("SubagentStop")).body
  assert.deepEqual([first.agent_id, first.last_assistant_message, first.background_tasks.map((b: any) => b.type).sort()], [agent_id, "They run.", ["shell", "subagent"]])
  await until(() => s.notices().length === 1)
  assert.match(s.notices()[0], /<status>completed<\/status>\n<summary>Agent "Check the date tests" is waiting on its own background work<\/summary>\n<note>This agent stopped with background work/)
  // The turn that the notice started, or went into, is the last to stop.
  await w.until(idle)
  await until(() => s.hooks.bodies("Stop").some((b) => b.background_tasks.length === 1 && names(b)[0] === "Long tests"))
  s.agent.open("tests")
  const second = (await s.hooks.next("SubagentStop")).body
  assert.deepEqual([second.agent_id, second.last_assistant_message, second.background_tasks.map((b: any) => b.type)], [agent_id, "Both pass.", ["subagent"]])
  await until(() => s.notices().length === 2)
  assert.equal(summaries(s.notices())[1], 'Agent "Check the date tests" finished')
  const woken = s.helpers()[0].lines.find((l) => l.isMeta)
  assert.match(woken.message.content, /^\[SYSTEM NOTIFICATION - NOT USER INPUT\]\n[\s\S]*Background command "Long tests" completed \(exit code 0\)/)
  assert.equal(s.helpers()[0].meta.finished, true)
})

test("a helper stopped by the agent takes its commands along, without a hook or a notice", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ helper: { description: "Check", prompt: "Look.", background: true, steps: [tests, { until: "here" }, { say: "never" }] } }, { until: "turn" }, { stops: "Check" }, { say: "Stopped." }] }] }, { hooks: ["Stop", "SubagentStop"] })
  s.window(["go"])
  await s.agent.reached("here")
  await s.agent.reached("turn")
  s.agent.open("turn")
  assert.deepEqual((await s.hooks.next("Stop")).body.background_tasks, [])
  assert.equal(results(s.lines(), "TaskStop")[0].toolUseResult.task_type, "local_agent")
  assert.deepEqual([s.hooks.bodies("SubagentStop"), s.notices()], [[], []])
})

test("a helper's helper: the same folder, its parent named, told to its parent", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ helper: { description: "Outer", prompt: "Look.", steps: [{ helper: { description: "Inner", prompt: "Look closer.", background: true, steps: [{ until: "inner" }, { say: "Found it." }] } }, { say: "One looks closer." }], after: [{ say: "It was found." }] } }, { say: "Good." }] }] }, { hooks: ["SubagentStop"] })
  const w = s.window(["go"])
  assert.equal((await s.hooks.next("SubagentStop")).body.last_assistant_message, "One looks closer.")
  s.agent.open("inner")
  await w.until((x) => idle(x) && x.includes("● Good."))
  const [outer, inner] = ["Outer", "Inner"].map((d) => s.helpers().find((h) => h.meta.description === d)!)
  assert.deepEqual([outer.meta.spawnDepth, inner.meta.spawnDepth, inner.meta.parentAgentId], [1, 2, outer.lines[0].agentId])
  assert.ok(outer.lines.some((l) => l.isMeta && l.message.content.includes('Agent "Inner" finished')))
  assert.deepEqual(s.notices(), [])
  assert.equal(results(s.lines(), "Agent")[0].toolUseResult.content[0].text, "It was found.")
})

test("more work for a helper that ended: the same id and file, and a second end", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ helper: { description: "Check", prompt: "Look.", steps: [{ say: "Which port?" }] } }, { more: { to: "Check", message: "ANSWER=80", steps: [{ say: "On 80." }] } }, { say: "Asked again." }] }] }, { hooks: ["SubagentStop", "PreToolUse"] })
  s.window(["go"])
  const [one, two] = [(await s.hooks.next("SubagentStop")).body, (await s.hooks.next("SubagentStop")).body]
  assert.equal(one.agent_id, two.agent_id)
  await until(() => s.notices().length === 1)
  assert.deepEqual(results(s.lines(), "SendMessage")[0].toolUseResult, { resumedAgentId: one.agent_id })
  assert.equal(s.helpers().length, 1)
  assert.ok(s.helpers()[0].lines.some((l) => l.message?.content === "ANSWER=80"))
  assert.deepEqual(s.hooks.bodies("PreToolUse").map((b) => b.tool_name), ["Agent", "SendMessage"])
})

test("a workflow: its helpers begin without asking, its folder tells of them, the summary comes with the end", T, async (t) => {
  const helpers = [{ label: "measure:cold", phase: "Measure", prompt: "Read.", result: "The fonts take longest.", until: "measured" }, { label: "trim:fonts", phase: "Trim", prompt: "Mend.", result: "stopped", fails: true }]
  const s = await setUp(t, { turns: [{ steps: [{ workflow: { name: "slow-start", summary: "Find what makes the first page slow", helpers } }, { say: "It runs." }] }] }, { hooks: ["PreToolUse", "SubagentStart", "Stop"] })
  s.window(["go"])
  await s.hooks.next("Stop")
  await s.agent.reached("measured")
  const { runId, taskId } = results(s.lines(), "Workflow")[0].toolUseResult
  assert.match(`${taskId} ${runId}`, /^w[0-9a-f]{8} wf_[0-9a-f]{8}-[0-9a-f]{3}$/)
  const folder = join(s.beside, "subagents", "workflows", runId)
  const summary = join(s.beside, "workflows", `${runId}.json`)
  assert.deepEqual(s.jsonLines(join(folder, "journal.jsonl")).map((l) => l.type), ["launched", "started"])
  assert.equal(existsSync(summary), false)
  s.agent.open("measured")
  await until(() => s.notices().length === 1)
  const journal = s.jsonLines(join(folder, "journal.jsonl"))
  assert.deepEqual(journal.map((l) => l.type), ["launched", "started", "result", "started", "failed"])
  const shapes = (ls: any[]) => new Map(ls.map((l) => [l.type, Object.keys(l).sort().join()]))
  const recorded = new Map([["launched", "type"], ["started", "agentId,key,label,phase,type"], ["result", "agentId,key,remoteControlDeviceReport,result,sessionId,toolsUsed,type"], ["failed", "agentId,error,key,type"]])
  assert.deepEqual(shapes(journal), recorded)
  const written = JSON.parse(readFileSync(summary, "utf8"))
  assert.deepEqual([Object.keys(written).sort(), written.status], [["agentCount", "durationMs", "phases", "runId", "startTime", "status", "summary", "taskId", "totalTokens", "totalToolCalls", "workflowName", "workflowProgress"].sort(), "failed"])
  assert.match(s.notices()[0], /<agent_count>2<\/agent_count><agents_done>1<\/agents_done><agents_error>1<\/agents_error>/)
  assert.deepEqual(s.hooks.bodies("PreToolUse").map((b) => b.tool_name), ["Workflow"])
  assert.deepEqual(s.hooks.bodies("SubagentStart").map((b) => b.agent_type), ["workflow-subagent", "workflow-subagent"])
})
test("with workflows turned off the tool isn't there", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ workflow: { name: "a", summary: "b", helpers: [] } }, { say: "No." }] }] }, { hooks: ["PreToolUse"], settings: { disableWorkflows: true } })
  await s.cli(["-p", "--session-id", ID, "go"])
  assert.match(results(s.lines(), "Workflow")[0].message.content[0].content, /No such tool available/)
  assert.deepEqual(s.hooks.heard, [])
})

test("what runs is stopped and told before the session's end", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [tests, { say: "It runs." }] }] }, { hooks: ["SessionEnd", "Stop"] })
  const w = s.window(["go"])
  await w.until((x) => idle(x) && x.includes("It runs."))
  s.hooks.hold("SessionEnd")
  w.type("/exit\r")
  const end = await s.hooks.next("SessionEnd")
  assert.match(s.notices()[0], /<status>killed<\/status>\n<summary>Background command "Long tests" was stopped<\/summary>/)
  end.answer({})
})
