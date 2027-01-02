import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { folder } from "../../folder.ts"
import { installClaude } from "../fake-agent.ts"
import { HookListener } from "../hook-listener.ts"
import { RealWindow } from "../berth.ts"
import type { Play } from "../play.ts"
import { folderName } from "./conversation.ts"

const run = promisify(execFile)
const T = { timeout: 60_000 }
const ID = "3f0c9a52-7d1e-4b86-9a40-5c2e8d17b603"

function setUp(t: TestContext, play: Play = {}) {
  const at = folder(t)
  const cwd = join(at, "parser")
  const home = join(at, "home")
  const config = join(home, ".claude")
  for (const d of [cwd, config]) mkdirSync(d, { recursive: true })
  const agent = installClaude(at, play)
  const env = { HOME: home, TMPDIR: join(at, "tmp") }
  const window = (args: string[] = [], more: { cols?: number; rows?: number; env?: Record<string, string> } = {}) => {
    const w = new RealWindow(agent.path, args, { cwd, ...more, env: { ...env, ...more.env } })
    t.after(() => w.end("SIGKILL"))
    return w
  }
  const file = (id = ID) => join(config, "projects", folderName(cwd), `${id}.jsonl`)
  const lines = (id = ID): any[] => (existsSync(file(id)) ? readFileSync(file(id), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
  const settings = (v: unknown) => writeFileSync(join(config, "settings.json"), JSON.stringify(v))
  const cli = (...args: string[]) => run(agent.path, args, { cwd, env: { ...process.env, ...env }, timeout: 60_000 })
  return { at, cwd, home, config, agent, window, file, lines, settings, cli, env }
}
const box = "\n❯\u00a0"
const idle = (s: string) => s.includes(box) && !s.includes("esc to interrupt")
const kinds = (ls: any[]) => ls.map((l) => (l.type === "system" ? l.subtype : l.type === "attachment" ? l.attachment.type : l.type))

test("a run leaves a mark with its arguments; without one nothing was run", T, async (t) => {
  const { agent, cli } = setUp(t)
  assert.equal(agent.marks.length, 0)
  assert.equal((await cli("--version")).stdout, "2.1.345 (Claude Code)\n")
  assert.deepEqual(agent.marks.map((m) => m.args), [["--version"]])
  assert.ok(agent.marks[0].env.includes("HOME"))
})

test("a turn: words typed, the screen at work, the reply, the file, the process's file", T, async (t) => {
  const { agent, window, lines, config } = setUp(t, { turns: [{ verb: "Ruminating", steps: [{ until: "work" }, { say: "The helpers now share one table." }] }] })
  const w = window(["--session-id", ID])
  await w.until(idle)
  const status = () => JSON.parse(readFileSync(join(config, "sessions", `${w.pid}.json`), "utf8")).status
  assert.equal(status(), "idle")
  assert.equal(lines().length, 0, "no file before the first message")
  w.type("shorten the colour helpers")
  await w.until("❯\u00a0shorten the colour helpers")
  w.type("\r")
  await agent.reached("work")
  const s = await w.until(/Ruminating…/)
  assert.match(s, /❯ shorten the colour helpers/)
  assert.match(s, /esc to interrupt/)
  assert.equal(status(), "busy")
  agent.open("work")
  await w.until((x) => idle(x) && x.includes("● The helpers now share one table."))
  assert.deepEqual(kinds(lines()), ["user", "assistant", "turn_duration"])
  assert.equal(w.title, "✳ Claude Code")
  assert.match(w.output, /\u001b\[\?1049h\u001b\[\?1003h\u001b\[\?1006h\u001b\[\?1004h\u001b\[\?2004h/)
})

test("an answer that takes its time is on the screen from its first words, and in the conversation only when it is complete; interrupted, none of it is", T, async (t) => {
  const { agent, window, lines } = setUp(t, { turns: [{ when: "one", steps: [{ streams: ["I have begun.", "That took long."], until: "one" }] }, { when: "two", steps: [{ streams: ["Once more.", "Never said."], until: "two" }] }] })
  const w = window(["--session-id", ID])
  await w.until(idle)
  const say = async (words: string, seen: string) => {
    w.type(words)
    await w.until(`❯\u00a0${words}`)
    w.type("\r")
    await w.until((x) => x.includes(`● ${seen}`))
  }
  await say("one", "I have begun.")
  await agent.reached("one")
  assert.deepEqual(kinds(lines()), ["user"])
  agent.open("one")
  await w.until((x) => idle(x) && x.includes("● That took long."))
  const said = lines().filter((l) => l.type === "assistant")
  assert.deepEqual([said.map((l) => l.message.content[0].text), new Set(said.map((l) => l.message.id)).size], [["I have begun.", "That took long."], 1])
  await say("two", "Once more.")
  w.type("\u001b")
  await w.until((x) => idle(x) && x.includes("Interrupted"))
  assert.ok(!lines().some((l) => JSON.stringify(l).includes("Once more.")))
})

test("a permission asked by hook and dialog at once: the hook's yes closes the dialog and runs the tool", T, async (t) => {
  const { window, settings, lines, cwd } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "pytest -x", description: "Stop at the first red one" }, ask: { offers: [{ row: "Yes, and don’t ask again for pytest commands in /srv", suggestion: { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pytest *" }], behavior: "allow", destination: "localSettings" } }] }, output: "2 passed" }, { say: "Both pass." }] }] })
  const hooks = (await HookListener.start()).hold("PermissionRequest")
  t.after(() => hooks.stop())
  settings(hooks.settings("PreToolUse", "PermissionRequest", "PostToolUse", "Stop", "UserPromptSubmit"))
  const w = window(["--session-id", ID, "print the pages"])
  await w.until("Do you want to proceed?")
  const asked = await hooks.next("PermissionRequest")
  assert.equal(asked.body.tool_use_id, undefined)
  assert.equal((await hooks.next("PreToolUse")).body.tool_input.command, "pytest -x")
  asked.answer({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedPermissions: asked.body.permission_suggestions } } })
  assert.equal((await hooks.next("PostToolUse")).body.tool_response.stdout, "2 passed")
  assert.equal((await hooks.next("Stop")).body.last_assistant_message, "Both pass.")
  await w.until((s) => idle(s) && s.includes("Both pass."))
  const result = lines().find((l) => l.toolUseResult)
  assert.equal(result.permissionDecision.source, "hook")
  assert.ok(kinds(lines()).includes("hook_permission_decision") && kinds(lines()).includes("hook_success"))
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, ".claude", "settings.local.json"), "utf8")).permissions.allow, ["Bash(pytest *)"])
})

test("settled in the terminal: Yes keeps the hook open until the tool is done, No closes it at once and ends the turn", T, async (t) => {
  const step = { tool: "Bash", input: { command: "make" }, ask: {}, output: "made", until: "made" }
  const { agent, window, settings, lines } = setUp(t, { turns: [{ steps: [step, { say: "Made." }] }, { steps: [step, { say: "Never said." }] }] })
  const hooks = (await HookListener.start()).hold("PermissionRequest")
  t.after(() => hooks.stop())
  settings(hooks.settings("PermissionRequest", "PostToolUse", "Stop", "Interrupt"))
  const w = window(["--session-id", ID, "make it"])
  await w.until("❯ 1. Yes")
  const first = await hooks.next("PermissionRequest")
  let dropped = false
  void first.dropped.then(() => (dropped = true))
  w.type("\r")
  await agent.reached("made")
  assert.equal(dropped, false)
  agent.open("made")
  await first.dropped
  await hooks.next("PostToolUse")
  await hooks.next("Stop")
  await w.until(idle)
  w.type("again\r")
  await w.until("❯ 1. Yes")
  const second = await hooks.next("PermissionRequest")
  w.type("\u001b[B")
  await w.until("❯ 2. No")
  w.type("\r")
  await second.dropped
  assert.equal((await hooks.next("Interrupt")).body.reason, "permission_denied")
  await w.until(idle)
  assert.equal(hooks.heard.filter((h) => h.event === "Stop").length, 1)
  assert.equal(lines().at(-1).message.content[0].text, "[Request interrupted by user for tool use]")
})

test("a no by the permission's hook closes the dialog, tells the agent why, and the turn goes on", T, async (t) => {
  const { window, settings, lines } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "make" }, ask: {}, output: "made" }, { say: "Then not." }] }] })
  const hooks = (await HookListener.start()).hold("PermissionRequest")
  t.after(() => hooks.stop())
  settings(hooks.settings("PermissionRequest", "PostToolUse", "Stop"))
  const w = window(["--session-id", ID, "make it"])
  await w.until("❯ 1. Yes")
  ;(await hooks.next("PermissionRequest")).answer({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "Not today" } } })
  await hooks.next("Stop")
  await w.until((s) => idle(s) && s.includes("Then not."))
  const result = lines().find((l) => l.toolUseResult)
  assert.deepEqual([result.message.content[0].is_error, result.message.content[0].content], [true, "Not today"])
  assert.equal(hooks.heard.some((h) => h.event === "PostToolUse"), false)
})

test("a hook refuses, and the turn goes on; a failed hook counts as none", T, async (t) => {
  const { window, settings, lines } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "rm x" }, output: "" }, { say: "Then not." }] }] })
  settings({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo 'Not on this branch' >&2; exit 2" }] }], Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:1/hook" }] }] } })
  const w = window(["--session-id", ID, "go"])
  await w.until((s) => idle(s) && s.includes("Then not."))
  const result = lines().find((l) => l.toolUseResult)
  assert.deepEqual([result.message.content[0].is_error, result.message.content[0].content], [true, "Not on this branch"])
  assert.ok(kinds(lines()).includes("turn_duration"))
})

test("in auto mode its own checker refuses: the reason in the result, the hook PermissionDenied, no dialog", T, async (t) => {
  const { window, settings, lines } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "make release" }, ask: { checker: "Publishes" }, output: "made" }, { say: "Then not." }] }] })
  const hooks = await HookListener.start()
  t.after(() => hooks.stop())
  settings(hooks.settings("PermissionRequest", "PermissionDenied", "Stop"))
  const w = window(["--session-id", ID, "--permission-mode", "auto", "release it"])
  const denied = await hooks.next("PermissionDenied")
  assert.equal(denied.body.reason, "Publishes")
  await w.until((s) => idle(s) && s.includes("Then not."))
  const result = lines().find((l) => l.toolUseResult)
  assert.equal(result.message.content[0].is_error, true)
  assert.match(result.message.content[0].content, /denied by the Claude Code auto mode classifier. Reason: Publishes/)
  assert.equal(hooks.heard.some((h) => h.event === "PermissionRequest"), false)
})

test("Esc stops a turn: a line and the hook Interrupt; before anything was said the words go back into the box", T, async (t) => {
  const { agent, window, settings, lines } = setUp(t, { turns: [{ steps: [{ say: "First." }, { until: "a" }] }, { steps: [{ until: "b" }] }] })
  const hooks = await HookListener.start()
  t.after(() => hooks.stop())
  settings(hooks.settings("Stop", "Interrupt"))
  const w = window(["--session-id", ID, "one"])
  await agent.reached("a")
  w.type("\u001b")
  await hooks.next("Interrupt")
  await w.until(idle)
  assert.equal(lines().at(-1).message.content[0].text, "[Request interrupted by user]")
  w.type("two")
  await w.until("❯\u00a0two")
  w.type("\r")
  await agent.reached("b")
  const before = lines().length
  w.type("\u0003")
  await w.until((s) => s.includes("❯\u00a0two"))
  assert.equal(lines().length, before)
  assert.equal(hooks.heard.some((h) => h.event === "Stop"), false)
})

test("what waits: a message goes into the running turn, a command after it, Up takes all back", T, async (t) => {
  const { agent, window, lines } = setUp(t, { turns: [{ steps: [{ until: "a" }, { say: "Step." }, { until: "b" }, { say: "Over." }] }, { steps: [{ until: "c" }, { say: "Second." }] }] })
  const w = window(["--session-id", ID, "one"])
  await agent.reached("a")
  w.type("/clear")
  await w.until("❯\u00a0/clear")
  w.type("\r")
  await w.until("Press up to edit queued messages")
  w.type("also run the linter")
  await w.until("❯\u00a0also run")
  w.type("\r")
  await w.until(/❯ also run the linter\n\s+ctrl\+x ctrl\+s to send now/)
  agent.open("a")
  await agent.reached("b")
  assert.equal(lines().find((l) => l.type === "attachment").attachment.prompt, "also run the linter")
  agent.open("b")
  await w.until((s) => idle(s) && s.includes("(no content)"))
  assert.deepEqual(lines().filter((l) => l.type === "queue-operation").map((l) => l.reason ?? l.operation), ["enqueue", "enqueue", "absorbed_mid_turn", "dequeue"])
  w.type("two\r")
  await agent.reached("c")
  for (const x of ["x", "y"]) {
    w.type(x)
    await w.until(box + x)
    w.type("\r")
    await w.until((s) => s.includes(`❯ ${x}\n`))
  }
  w.type("\u001b[A")
  await w.until(/❯\u00a0x\n {2}y/)
})

test("/clear begins a new conversation in the same process; /rewind goes back without a word", T, async (t) => {
  const { window, config, lines, cwd } = setUp(t)
  const w = window(["--session-id", ID, "one"])
  await w.until((s) => idle(s) && s.includes("● Done."))
  w.type("two\r")
  await w.until((s) => idle(s) && s.split("● Done.").length === 3)
  const before = lines().length
  w.type("/rewind")
  await w.until("❯\u00a0/rewind")
  w.type("\r")
  await w.until("❯ (current)")
  w.type("\u001b[A")
  await w.until("❯ two")
  w.type("\r")
  await w.until("❯ 1. Restore conversation")
  w.type("\r")
  await w.until("❯\u00a0two")
  assert.equal(lines().length, before)
  w.type(" better\r")
  await w.until((s) => idle(s) && s.includes("❯ two better") && s.split("● Done.").length === 4)
  const prompts = lines().filter((l) => l.type === "user")
  assert.equal(prompts[2].parentUuid, prompts[1].parentUuid)
  w.type("/clear")
  await w.until("❯\u00a0/clear")
  w.type("\r")
  await w.until("(no content)")
  const now = JSON.parse(readFileSync(join(config, "sessions", `${w.pid}.json`), "utf8"))
  assert.notEqual(now.sessionId, ID)
  assert.equal(readdirSync(join(config, "projects", folderName(cwd))).length, 2)
})

test("a long paste folds, and all of it is sent; Enter in the same write belongs to the paste", T, async (t) => {
  const { window, lines } = setUp(t)
  const w = window(["--session-id", ID])
  await w.until(idle)
  w.type("why? ")
  w.type("\u001b[200~ink\nglue\nthread\ncloth\nboard\u001b[201~")
  await w.until("❯\u00a0why? [Pasted text #1]")
  w.type("\r")
  await w.until((s) => idle(s) && s.includes("● Done."))
  assert.match(lines()[0].message.content, /^why\? \n\n<pasted_content id="([0-9a-f]{4})">\nink\nglue\nthread\ncloth\nboard\n<\/pasted_content id="\1">/)
  w.type("\u001b[200~short\u001b[201~\r")
  await w.until("❯\u00a0short")
  assert.equal(lines().filter((l) => l.type === "user").length, 1, "not sent")
})

test("the mode goes round; bypass only when the start allowed it", T, async (t) => {
  const { window } = setUp(t)
  const w = window()
  await w.until("manual mode on")
  for (const words of ["accept edits on", "plan mode on", "auto mode on", "manual mode on"]) {
    w.type("\u001b[Z")
    await w.until(words)
  }
  const free = window(["--allow-dangerously-skip-permissions"])
  await free.until("manual mode on")
  for (const words of ["accept edits on", "plan mode on", "bypass permissions on", "auto mode on", "manual mode on"]) {
    free.type("\u001b[Z")
    await free.until(words)
  }
  await window(["--dangerously-skip-permissions"]).until("bypass permissions on")
})

test("a folder nobody trusted: Enter alone ends it, Yes is kept and not asked again", T, async (t) => {
  const { window, home, cli, cwd } = setUp(t, { trust: "accessing" })
  await assert.rejects(cli("--bg", "x"), /Workspace not trusted\. Run `claude` in/)
  const no = window()
  await no.until("❯ No, exit")
  no.type("\r")
  assert.equal((await no.exited).exitCode, 1)
  const yes = window()
  await yes.until("❯ No, exit")
  yes.type("\u001b[B")
  await yes.until("❯ Yes, I trust this folder")
  yes.type("\r")
  await yes.until(idle)
  assert.equal(JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")).projects[cwd].hasTrustDialogAccepted, true)
  await window().until(idle)
})

test("before the box: a hook this version doesn't know, then new servers; the prompt waits and goes once", T, async (t) => {
  const { window, settings, lines, cwd } = setUp(t, { version: "2.1.331", newServers: ["alpha", "bravo"] })
  settings({ hooks: { Interrupt: [{ hooks: [{ type: "command", command: "true" }] }] } })
  const w = window(["--session-id", ID, "go"])
  await w.until("Settings Warning")
  w.type(" ")
  await w.until("❯ [✔] alpha")
  assert.equal(lines().length, 0)
  w.type(" ")
  await w.until("❯ [ ] alpha")
  w.type("\u001b[B")
  await w.until("❯ [✔] bravo")
  w.type("\u001b[B")
  await w.until(/❯ {4}Enable selected/)
  w.type("\r")
  await w.until((s) => idle(s) && s.includes("● Done."))
  assert.equal(lines().filter((l) => l.type === "user").length, 1)
  const kept = JSON.parse(readFileSync(join(cwd, ".claude", "settings.local.json"), "utf8"))
  assert.deepEqual([kept.enabledMcpjsonServers, kept.disabledMcpjsonServers], [["bravo"], ["alpha"]])
})

const FORM = [
  { question: "Which side?", header: "Side", multiSelect: false, options: [{ label: "Left", description: "Where it is now" }, { label: "Right", description: "Needs a wider page" }] },
  { question: "Which checks?", header: "Checks", multiSelect: true, options: [{ label: "Unit", description: "Fast" }, { label: "Screens", description: "Slow" }] },
]
test("questions are answered at the terminal, page by page", T, async (t) => {
  for (const look of ["to 2.1.337", "from 2.1.339"] as const) {
    const { window, lines } = setUp(t, { look, turns: [{ steps: [{ questions: FORM }, { say: "Good." }] }] })
    const w = window(["--session-id", ID, "ask me"])
    await w.until("❯ 1. Left")
    w.type("\u001b[B")
    await w.until("❯ 2. Right")
    w.type("\r")
    await w.until("❯ 1. [ ] Unit")
    w.type(" ")
    await w.until("❯ 1. [✔] Unit")
    w.type("\u001b[B\u001b[B")
    await w.until(/❯ 3\. \[ \]/)
    w.type("by hand")
    await w.until("[✔] by hand")
    w.type("\u001b[B")
    await w.until(/❯ {4}Submit/)
    w.type("\r")
    await w.until("❯ 1. Submit answers")
    w.type("\r")
    await w.until((s) => idle(s) && s.includes("Good."))
    assert.deepEqual(lines().find((l) => l.toolUseResult).toolUseResult.answers, { "Which side?": "Right", "Which checks?": "Unit, by hand" })
  }
})

test("questions and plans by hook: the input has to come back with the answer", T, async (t) => {
  const { window, settings, lines } = setUp(t, { turns: [{ steps: [{ questions: FORM.slice(0, 1) }, { say: "Good." }] }, { steps: [{ plan: "# Plan\n\nPaint it." }, { say: "Painted." }] }, { steps: [{ questions: FORM.slice(0, 1) }, { say: "Hm." }] }] })
  const hooks = (await HookListener.start()).hold("PermissionRequest")
  t.after(() => hooks.stop())
  settings(hooks.settings("PermissionRequest"))
  const w = window(["--session-id", ID, "--permission-mode", "plan", "one"])
  const q = await hooks.next("PermissionRequest")
  const yes = (updatedInput?: unknown) => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", ...(updatedInput ? { updatedInput } : {}) } } })
  q.answer(yes({ ...q.body.tool_input, answers: { "Which side?": "Left" } }))
  await w.until((s) => idle(s) && s.includes("Good."))
  w.type("two\r")
  const plan = await hooks.next("PermissionRequest")
  assert.equal(plan.body.tool_name, "ExitPlanMode")
  await w.until("the plan's dialog")
  plan.answer(yes())
  await new Promise((d) => setTimeout(d, 60)) // a bare yes leaves the dialog where it is: nothing may come
  assert.match(await w.screen(), /the plan's dialog/)
  w.type("\r")
  await w.until((s) => idle(s) && s.includes("Painted.") && s.includes("manual mode on"))
  w.type("three\r")
  const changed = await hooks.next("PermissionRequest")
  changed.answer(yes({ questions: [], answers: {} }))
  await w.until((s) => idle(s) && s.includes("Hm."))
  assert.match(lines().filter((l) => l.toolUseResult).at(-1).toolUseResult, /^InputValidationError/)
})

test("a background command ends after its turn: its file, its notice, and a turn of its own", T, async (t) => {
  const { agent, window, settings, lines, config } = setUp(t, { turns: [{ steps: [{ background: { command: "pytest -x", description: "Long tests", output: "…", exitCode: 3, until: "tests" } }, { say: "They run." }] }, { when: "Long tests", steps: [{ say: "They failed." }] }] })
  const hooks = await HookListener.start()
  t.after(() => hooks.stop())
  settings(hooks.settings("Stop"))
  const w = window(["--session-id", ID, "test it"])
  const stop = await hooks.next("Stop")
  assert.deepEqual([stop.body.background_tasks.length, stop.body.background_tasks[0].type], [1, "shell"])
  await w.until((s) => idle(s) && s.includes("They run."))
  assert.equal(JSON.parse(readFileSync(join(config, "sessions", `${w.pid}.json`), "utf8")).status, "shell")
  agent.open("tests")
  await w.until((s) => idle(s) && s.includes("They failed."))
  const { backgroundTaskId } = lines().find((l) => l.toolUseResult).toolUseResult
  const output = /written to: (\S+\.output)/.exec(JSON.stringify(lines()))![1]
  assert.match(readFileSync(output, "utf8"), /\[exited with code 3\]\n$/)
  assert.ok(lines().some((l) => l.origin?.kind === "task-notification" && l.message.content.includes(backgroundTaskId)))
})

test("a helper has its own files and asks in its own name", T, async (t) => {
  const { window, settings, lines, file } = setUp(t, { turns: [{ steps: [{ helper: { description: "See what is tested", prompt: "Look.", steps: [{ tool: "Bash", input: { command: "ls tests" }, ask: {}, output: "a" }, { say: "One test." }] } }, { say: "One." }] }] })
  const hooks = await HookListener.start()
  t.after(() => hooks.stop())
  settings(hooks.settings("SubagentStop", "PermissionRequest"))
  const w = window(["--session-id", ID, "check"])
  assert.match(await w.until("❯ 1. Yes"), /Bash command · from the general-purpose agent/)
  const asked = await hooks.next("PermissionRequest")
  w.type("\r")
  await w.until((s) => idle(s) && s.includes("● One."))
  const { agentId } = lines().find((l) => l.toolUseResult?.status === "completed").toolUseResult
  assert.equal((await hooks.next("SubagentStop")).body.agent_id, agentId)
  assert.equal(asked.body.agent_id, agentId)
  assert.ok(existsSync(join(file().replace(".jsonl", ""), "subagents", `agent-${agentId}.jsonl`)))
})

test("a limit: the hook comes before the line; it goes on by itself, or Esc calls that off", T, async (t) => {
  const limit = (again: string) => ({ limit: { inWords: "4:30pm (America/Toronto)", resetsAt: 1_804_158_900_000, again } })
  const { agent, window, settings, lines } = setUp(t, { turns: [{ steps: [limit("lifted")] }, { steps: [{ say: "On with it." }] }, { steps: [limit("never")] }] })
  const hooks = (await HookListener.start()).hold("StopFailure")
  t.after(() => hooks.stop())
  settings(hooks.settings("StopFailure", "Stop"))
  const w = window(["--session-id", ID, "go"])
  const failed = await hooks.next("StopFailure")
  assert.equal(lines().filter((l) => l.isApiErrorMessage).length, 0)
  failed.answer({})
  await w.until("continuing automatically at 4:30pm")
  assert.equal(lines().find((l) => l.isApiErrorMessage).apiError, "usage_limit_reached")
  agent.open("lifted")
  await w.until((s) => idle(s) && s.includes("On with it."))
  w.type("more\r")
  ;(await hooks.next("StopFailure")).answer({})
  await w.until((s) => idle(s) && s.split("continuing automatically at").length >= 3)
  w.type("\u001b")
  await w.until("Automatic continue cancelled")
})

test("killed it leaves its process file, ended it doesn't; a hang-up ends it", T, async (t) => {
  const { window, config } = setUp(t, { turns: [{ steps: [{ say: "x" }, { crash: true }] }] })
  const there = (pid: number) => existsSync(join(config, "sessions", `${pid}.json`))
  const crashed = window(["go"])
  await crashed.exited
  assert.equal(there(crashed.pid), true)
  const hung = window()
  await hung.until(idle)
  hung.end()
  await hung.exited
  assert.equal(there(hung.pid), false)
  const left = window()
  await left.until(idle)
  left.type("\u0003")
  left.type("\u0003")
  assert.equal((await left.exited).exitCode, 0)
  assert.equal(there(left.pid), false)
})

test("a resume goes on in the same file; an unknown one is refused; a fork is another file", T, async (t) => {
  const { window, lines, cli, cwd, config } = setUp(t)
  await window(["--session-id", ID, "one"]).until((s) => idle(s) && s.includes("● Done."))
  const n = lines().length
  await window(["--resume", ID, "two"]).until((s) => idle(s) && s.includes("● Done."))
  assert.ok(lines().length > n && lines()[n].parentUuid === lines()[n - 1].uuid)
  await assert.rejects(cli("--resume", "nobody", "x"), /No conversation found/)
  await window(["--resume", ID, "--fork-session", "three"]).until((s) => idle(s) && s.includes("● Done."))
  assert.equal(readdirSync(join(config, "projects", folderName(cwd))).length, 2)
})

test("two terminals' answers to one question are typed into the box", T, async (t) => {
  const { window } = setUp(t)
  const w = window()
  await w.until(idle)
  w.type("\u001b[?1;2c")
  await w.until("❯\u00a0[?1;2c")
})

test("a background job: started, listed, attached to, stopped, woken and taken off the list", T, async (t) => {
  const { cli, window, agent, config } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "make" }, ask: {}, output: "made" }, { say: "Made in the background." }] }] })
  t.after(() => cli("rm", job).catch(() => {}))
  const said = (await cli("--bg", "--name", "maker", "--", "make it")).stdout
  const job = /^backgrounded · ([0-9a-f]{8}) · /.exec(said)![1]
  const list = async () => JSON.parse((await cli("agents", "--json", "--all")).stdout)[0]
  const w = window(["attach", job], { cols: 90, rows: 30 })
  await w.until("❯ 1. Yes")
  assert.equal(w.title, "✳ maker")
  const state = () => JSON.parse(readFileSync(join(config, "jobs", job, "state.json"), "utf8")).state
  while (state() !== "blocked") await new Promise((d) => setTimeout(d, 5)) // the file comes a moment after the dialog
  w.type("\r")
  await w.until((s) => idle(s) && s.includes("Made in the background."))
  const listed = await list()
  assert.deepEqual([listed.id, listed.kind, typeof listed.pid], [job, "background", "number"])
  w.end()
  await w.exited
  assert.equal((await list()).pid, listed.pid, "leaving a window leaves the job")
  await cli("stop", job)
  assert.deepEqual([(await list()).state, (await list()).pid], ["stopped", undefined])
  await window(["attach", job]).until(idle)
  assert.equal(typeof (await list()).pid, "number")
  await cli("rm", job)
  assert.deepEqual(JSON.parse((await cli("agents", "--json", "--all")).stdout), [])
  await assert.rejects(cli("attach", job), /No job found/)
  assert.ok(agent.marks.length >= 8)
})

test("headless: text, one result, the stream, and prompts that come in lines", T, async (t) => {
  const { cli, agent, cwd, env, lines } = setUp(t, { turns: [{ steps: [{ tool: "Bash", input: { command: "ls" }, output: "a" }, { say: "One file." }] }, { steps: [{ say: "Again." }] }] })
  assert.equal((await cli("-p", "look")).stdout, "One file.\n")
  assert.equal(JSON.parse((await cli("-p", "look", "--output-format", "json")).stdout).result, "One file.")
  const stream = (await cli("-p", "look", "--output-format", "stream-json", "--verbose", "--session-id", ID)).stdout.trim().split("\n").map((l) => JSON.parse(l))
  assert.deepEqual(stream.map((l) => l.type), ["system", "assistant", "user", "assistant", "result"])
  assert.equal(stream[2].tool_use_result.stdout, "a")
  assert.equal(lines()[0].entrypoint, "sdk-cli")
  const child = spawn(agent.path, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], { cwd, env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] })
  let out = ""
  child.stdout.on("data", (d) => (out += d))
  child.stdin.write('{"type":"control_request","request_id":"r-1","request":{"subtype":"initialize"}}\n')
  child.stdin.end('{"type":"user","message":{"role":"user","content":"look"}}\n')
  await new Promise((d) => child.on("close", d))
  assert.match(out, /"control_response"[\s\S]*"request_id":"r-1"[\s\S]*"type":"result"/)
  agent.play({ turns: [{ steps: [{ fails: { text: "API Error: 529 Overloaded", error: "overloaded", status: 529 } }] }] })
  await assert.rejects(cli("-p", "x", "--output-format", "json"), (e: any) => JSON.parse(e.stdout).is_error === true && JSON.parse(e.stdout).subtype === "success")
})

test("signing in on paper: a wrong form is asked again, a wrong code fails, the right one counts", T, async (t) => {
  const { cli, window } = setUp(t, { account: { signedIn: false, code: "right", email: "priya@quaver.example", plan: "max" } })
  await assert.rejects(cli("auth", "status", "--json"), (e: any) => JSON.parse(e.stdout).loggedIn === false)
  const wrong = window(["auth", "login", "--claudeai"])
  await wrong.until("Paste code here if prompted >")
  wrong.type("half\r")
  await wrong.until("Invalid code")
  wrong.type("wrong#state\r")
  assert.equal((await wrong.exited).exitCode, 1)
  const right = window(["auth", "login", "--claudeai"])
  assert.match(await right.until("Paste code here"), /https:\/\/claude\.ai\/oauth/)
  right.type("right#state\r")
  await right.exited
  assert.match(right.output, /Login successful\./)
  const now = JSON.parse((await cli("auth", "status", "--json")).stdout)
  assert.deepEqual([now.loggedIn, now.authMethod, now.subscriptionType], [true, "claude.ai", "max"])
  await cli("auth", "logout")
  await assert.rejects(cli("auth", "status", "--json"))
})

test("an update that works, one that does nothing, one that fails after changing, one that leaves another program", T, async (t) => {
  const { cli, agent } = setUp(t)
  await cli("update")
  assert.match((await cli("--version")).stdout, /2\.1\.345/)
  agent.play({ update: { to: "2.1.350" } })
  await cli("update")
  assert.match((await cli("--version")).stdout, /2\.1\.350/)
  agent.play({ update: { to: "2.1.351", exitCode: 1, says: "Update failed" } })
  await assert.rejects(cli("update"), /Update failed|Command failed/)
  assert.match((await cli("--version")).stdout, /2\.1\.351/)
  agent.play({ update: { leaves: "somebody else's" } })
  await cli("update")
  assert.equal((await cli("--version")).stdout, "somebody else's\n")
})
