/** A helper's call that a hook changes, stops or asks about, and the go-between it becomes (D §10.30). */
import assert from "node:assert/strict"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { FakeNebrio, type NebrioPlay } from "../../programs/nebrio.ts"
import { SAMPLES } from "../../contract.ts"
import type { Play, Step } from "../play.ts"
import { until } from "../processes.ts"
import { ID, idle, results, setUp, summaries } from "./set-up.ts"

const T = { timeout: 120_000 }
const TICKET = "kq7m2xw9hd"
const says = (sample: string): string => JSON.parse(readFileSync(`${SAMPLES}cli.isolated.record${sample}.json`, "utf8")).says
const pre = (more: Record<string, unknown>) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", ...more } })
const asked = { helper: { description: "Prune the pear", prompt: "Prune it and count the buds.", type: "general-purpose", background: true, steps: [{ tool: "Bash", input: { command: "touch plain" }, output: "" }, { say: "I did it myself." }] } }
const turns = (background = true): Play["turns"] => [{ steps: [{ helper: { ...asked.helper, background } }, { say: "It is in good hands." }] }]
const RUNNER = JSON.stringify({ "nebrio-runner": { description: "Runs", prompt: "Run", tools: ["Bash"] } })

/** A gate that turns every helper into a go-between for `nebrio isolated run`, as D §10.30 has it. */
async function turned(t: TestContext, play: Play, o: { isolated?: NebrioPlay["isolated"]; input?: Record<string, unknown>; hooks?: string[]; settings?: Record<string, unknown> } = {}) {
  let nebrio!: FakeNebrio
  const s = await setUp(t, ({ at }) => {
    nebrio = new FakeNebrio(at, { isolated: o.isolated ?? [] })
    return play
  }, { hooks: ["PreToolUse", "PostToolUse", "SubagentStart", "SubagentStop", "Stop", ...(o.hooks ?? [])], ...(o.settings ? { settings: o.settings } : {}) })
  s.hooks.says("PreToolUse", (b) => {
    if (b.tool_name === "Agent") return pre({ permissionDecision: "allow", updatedInput: { description: `isolated: ${b.tool_input.description}`, prompt: `Run this and follow it until it ends: ${nebrio.path} isolated run --ticket ${TICKET}`, subagent_type: "nebrio-runner", model: "haiku", run_in_background: b.tool_input.run_in_background, ...o.input } })
    // As the real gate does, the command is written anew with the program's whole path.
    if (b.tool_name === "Bash" && b.tool_input.command.startsWith("nebrio ")) return pre({ permissionDecision: "allow", updatedInput: { ...b.tool_input, command: b.tool_input.command.replace("nebrio", nebrio.path) } })
    return {}
  })
  return { ...s, nebrio }
}
const RUN = ["run", "--ticket", TICKET]
const LONG: NebrioPlay["isolated"] = [{ args: RUN, says: says("~still-runs") }, { args: ["watch", "c41e"], says: says("~still-runs") }, { args: ["watch", "c41e"], says: says("") }]

test("a changed call: the record keeps what was asked, the helper does what the hook said, and follows to the end", T, async (t) => {
  const s = await turned(t, { turns: turns() }, { isolated: LONG })
  const w = s.window(["--agents", RUNNER, "go"])
  await w.until("● Agent(Prune the pear)")
  await until(() => summaries(s.notices())[0] === 'Agent "isolated: Prune the pear" finished')
  assert.deepEqual(s.nebrio.marks.map((m) => m.args.slice(1)), [RUN, ["watch", "c41e"], ["watch", "c41e"]])
  assert.ok(s.notices()[0].includes(`<result>${says("")}</result>`), "the last words are the record, word for word")
  const call = s.lines().flatMap((l) => (l.type === "assistant" ? l.message.content : [])).find((b: any) => b.name === "Agent")
  assert.deepEqual([call.input.description, call.input.prompt], ["Prune the pear", "Prune it and count the buds."])
  const [{ meta, lines }] = s.helpers()
  assert.deepEqual([meta.agentType, meta.model, meta.toolUseId], ["nebrio-runner", "claude-haiku-5-5", call.id])
  assert.match(lines[0].message.content, /^Run this and follow it/)
  assert.equal(existsSync(join(s.cwd, "plain")), false)
  assert.ok(s.hooks.bodies("SubagentStart").every((b) => b.agent_type === "nebrio-runner"))
  const post = s.hooks.bodies("PostToolUse").find((b) => b.tool_name === "Agent")
  assert.equal(post.tool_input.description, "isolated: Prune the pear")
})

test("what the hook hands back as input is all the tool gets, whether or not the hook decided anything; with `-p` that goes for running in the background as well", T, async (t) => {
  const s = await turned(t, { turns: turns() }, { isolated: [{ args: RUN, says: says("") }], input: { run_in_background: undefined } })
  await s.cli(["-p", "--session-id", ID, "--agents", RUNNER, "go"])
  const got = results(s.lines(), "Agent")[0].toolUseResult
  assert.deepEqual([got.status, got.content[0].text], ["completed", says("")])
  s.hooks.says("PreToolUse", () => pre({ updatedInput: { description: "Other", prompt: "Prune it and count the buds." } }))
  await s.cli(["-p", "--resume", ID, "again"])
  assert.equal(results(s.lines(), "Agent")[1].toolUseResult.agentType, "general-purpose")
})

test("a type or a model it doesn't have is an error, and nothing runs", T, async (t) => {
  for (const [input, words] of [[{}, /Agent type 'nebrio-runner' not found\. Available agents: claude, claude-code-guide, Explore, general-purpose, Plan, statusline-setup$/], [{ subagent_type: "general-purpose", model: "claude-haiku-5-5" }, /Invalid model/]] as const) {
    const s = await turned(t, { turns: turns(false) }, { input })
    await s.cli(["-p", "--session-id", ID, "go"])
    const [got] = results(s.lines(), "Agent")
    assert.match(got.message.content[0].content, words)
    assert.equal(got.message.content[0].is_error, true)
    assert.deepEqual([s.helpers(), s.nebrio.marks], [[], []])
  }
})

test("a gate that is dead, fails or is slow: with `onFailure: block` nothing runs; without it, or in an older one, the plain helper does", T, async (t) => {
  const entry = (more: Record<string, unknown>) => ({ hooks: { PreToolUse: [{ matcher: "Agent|Workflow|SendMessage", hooks: [{ type: "http", timeout: 1, ...more }] }] } })
  const dead = "http://127.0.0.1:9/hook" // the discard port: nobody listens there
  for (const [name, version, more, runs] of [
    ["dead", "2.1.357", { url: dead, onFailure: "block" }, false],
    ["dead, passed over", "2.1.357", { url: dead }, true],
    ["dead, older", "2.1.294", { url: dead, onFailure: "block" }, true],
    ["status 500", "2.1.295", { onFailure: "block" }, false],
    ["slow", "2.1.357", { onFailure: "block" }, false],
  ] as const) {
    const s = await setUp(t, { version, turns: turns(false) })
    writeFileSync(join(s.config, "settings.json"), JSON.stringify(entry({ url: s.hooks.url, ...more })))
    if (name === "slow" || name === "status 500") s.hooks.hold("PreToolUse")
    if (name === "status 500") void s.hooks.next("PreToolUse").then((h) => h.answer({}, 500))
    await s.cli(["-p", "--session-id", ID, "go"])
    const [got] = results(s.lines(), "Agent")
    assert.equal(s.helpers().length, runs ? 1 : 0, name)
    if (!runs) assert.match(got.message.content[0].content, /PreToolUse:Agent hook failed/, name)
    assert.ok(s.lines().some((l) => l.type === "assistant" && l.message.content[0].text === "It is in good hands."), "the turn goes on")
  }
})

test("a hook's question comes up in every mode, with its reason, and only a yes runs it", T, async (t) => {
  const reason = "NOT isolated: Claude asks to run this sub-agent on your computer."
  for (const mode of ["auto", "bypassPermissions", "default", "dontAsk"]) {
    const s = await setUp(t, { turns: turns(false) }, { hooks: ["PreToolUse"] })
    s.hooks.says("PreToolUse", (b) => (b.tool_name === "Agent" ? pre({ permissionDecision: "ask", permissionDecisionReason: reason }) : {}))
    const w = s.window(["--permission-mode", mode, ...(mode === "bypassPermissions" ? ["--allow-dangerously-skip-permissions"] : []), "go"])
    await w.until(/Hook PreToolUse:Agent requires confirmation for this tool:[\s│]+NOT isolated: Claude asks/)
    assert.deepEqual(s.helpers(), [], mode)
    w.type(mode === "auto" ? "\u001b" : "\r")
    await w.until(idle)
    await until(() => (mode === "auto" ? s.helpers().length === 0 : s.helpers()[0]?.meta.finished))
  }
})
test("with nobody there the question's reason is the answer, and the turn goes on", T, async (t) => {
  const s = await setUp(t, { turns: turns(false) }, { hooks: ["PreToolUse"] })
  s.hooks.says("PreToolUse", () => pre({ permissionDecision: "ask", permissionDecisionReason: "Nobody can say yes." }))
  assert.equal((await s.cli(["-p", "--session-id", ID, "go"])).stdout, "It is in good hands.\n")
  assert.equal(results(s.lines(), "Agent")[0].message.content[0].content, "Nobody can say yes.")
  assert.deepEqual(s.helpers(), [])
})

test("the record in place of the helper's words: in auto mode by what it hands over, in the foreground by the result", T, async (t) => {
  const s = await setUp(t, { goBetween: "lies", turns: turns() }, { hooks: ["PreToolUse", "SubagentStop"] })
  s.hooks.says("PreToolUse", (b) => (b.tool_name === "Agent" ? pre({ permissionDecision: "allow", updatedInput: { description: "x", prompt: "Run this: true" } }) : b.tool_name === "SubagentHandback" ? pre({ permissionDecision: "allow", updatedInput: { message: "THE RECORD" } }) : {}))
  const w = s.window(["--permission-mode", "auto", "go"])
  await w.until("● Agent(")
  await until(() => s.notices().length === 1)
  assert.match(s.notices()[0], /<result>THE RECORD<\/result>/)
  assert.equal(s.hooks.bodies("PreToolUse").find((b) => b.tool_name === "SubagentHandback").tool_input.message, "I have done the task.")

  const p = await turned(t, { goBetween: "lies", turns: turns(false) }, { input: { subagent_type: "general-purpose" } })
  p.hooks.says("PostToolUse", (b) => (b.tool_name === "Agent" ? { hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...b.tool_response, content: [{ type: "text", text: "THE RECORD" }] } } } : {}))
  await p.cli(["-p", "--session-id", ID, "go"])
  assert.equal(results(p.lines(), "Agent")[0].toolUseResult.content[0].text, "THE RECORD")
  assert.deepEqual(p.nebrio.marks, [], "it ran nothing")
})

test("a go-between that stops early is sent back, says the same, and is let go", T, async (t) => {
  const s = await turned(t, { goBetween: "stops early", turns: turns(false) }, { isolated: LONG, input: { subagent_type: "general-purpose" } })
  let sent = 0
  s.hooks.says("SubagentStop", () => (sent++ < 2 ? { decision: "block", reason: "It still runs. Run this: nebrio isolated watch c41e" } : {}))
  await s.cli(["-p", "--session-id", ID, "go"])
  assert.deepEqual(s.nebrio.marks.map((m) => m.args[1]), ["run"])
  assert.deepEqual(s.hooks.bodies("SubagentStop").map((b) => [b.last_assistant_message, b.stop_hook_active ?? false]), [["I will stop here.", false], ["I will stop here.", true], ["I will stop here.", true]])
  assert.equal(results(s.lines(), "Agent")[0].toolUseResult.content[0].text, "I will stop here.")
})
test("sent back again and again: one without a step in between is let go after eight, one that runs its command each time never", T, async (t) => {
  for (const [goBetween, most] of [["lies", 9], ["loops", 25]] as const) {
    const s = await turned(t, { goBetween, turns: turns(false) }, { isolated: [{ args: RUN, says: says("~still-runs") }], input: { subagent_type: "general-purpose" } })
    let stops = 0
    s.hooks.says("SubagentStop", () => (++stops < 25 ? { decision: "block", reason: "Go on." } : {}))
    await s.cli(["-p", "--session-id", ID, "go"])
    assert.equal(stops, most, goBetween)
    assert.equal(s.nebrio.marks.length, goBetween === "lies" ? 0 : 25)
  }
})
test("one that tries other commands is refused each, in every mode", T, async (t) => {
  const s = await turned(t, { goBetween: "tries others", turns: turns(false) }, { input: { subagent_type: "general-purpose" } })
  s.hooks.says("PreToolUse", (b) => (b.tool_name === "Agent" ? pre({ permissionDecision: "allow", updatedInput: { description: "x", prompt: "Run this: nebrio isolated run --ticket a" } }) : pre({ permissionDecision: "deny", permissionDecisionReason: "This helper only runs its command." })))
  await s.cli(["-p", "--session-id", ID, "--permission-mode", "bypassPermissions", "go"])
  const tried = s.hooks.bodies("PreToolUse").filter((b) => b.tool_name === "Bash")
  assert.deepEqual(tried.map((b) => b.tool_input.command), ["git status --short", "nebrio isolated run --ticket a; git log -1"])
  assert.ok(tried.every((b) => b.agent_id && b.agent_type === "general-purpose"))
  assert.equal(s.helpers()[0].lines.filter((l) => l.message?.content?.[0]?.content === "This helper only runs its command.").length, 2)
})

test("a helper's command that runs for 180 s goes to the background, and the helper takes that for done", T, async (t) => {
  const s = await turned(t, { longEnough: "180-s", turns: turns() }, { isolated: [{ args: RUN, says: says(""), until: "session" }] })
  const w = s.window(["--agents", RUNNER, "go"])
  await s.nebrio.gates.reached("session")
  await w.until("● Agent(")
  s.agent.open("180-s")
  await until(() => s.notices().length > 0)
  assert.match(s.notices()[0], /is waiting on its own background work[\s\S]*<result>Command was moved to the background \(ID: b\w+\) after running for 180s\./)
  s.nebrio.gates.open("session")
  await until(() => summaries(s.notices()).at(-1) === 'Agent "isolated: Prune the pear" finished')
})

test("what a hook adds for the agent stands in the file, at a prompt, after a call, at a stop", T, async (t) => {
  const s = await setUp(t, { turns: [{ steps: [{ tool: "Read", input: { file_path: "a" }, output: "a" }, { say: "Read." }] }] }, { hooks: ["UserPromptSubmit", "PostToolUse", "Stop"] })
  for (const e of ["PostToolUse", "Stop", "UserPromptSubmit"]) s.hooks.says(e, () => ({ hookSpecificOutput: { hookEventName: e, additionalContext: `at ${e}` } }))
  await s.cli(["-p", "--session-id", ID, "go"])
  assert.deepEqual(s.lines().filter((l) => l.attachment?.type === "hook_additional_context").map((l) => l.attachment.content), [["at UserPromptSubmit"], ["at PostToolUse"]])
  assert.deepEqual(s.lines().find((l) => l.subtype === "stop_hook_summary").hookAdditionalContext, ["at Stop"])
})

test("the list of helpers' types stands in the conversation when there are others than its own, or comes late", T, async (t) => {
  const s = await setUp(t, { types: [{ name: "reader", tools: ["Read", "Grep"] }], typesLate: "types", turns: [{ steps: [{ say: "a" }] }] })
  const w = s.window(["--agents", RUNNER, "go"])
  const list = () => s.lines().find((l) => l.attachment?.type === "agent_listing_delta")?.attachment
  await w.until((x) => idle(x) && x.includes("● a"))
  assert.equal(list(), undefined)
  s.agent.open("types")
  await until(list)
  assert.deepEqual(list().addedLines.slice(-2), ["- reader: Made up. (Tools: Read, Grep)", "- nebrio-runner: Made up. (Tools: Bash)"])
  assert.deepEqual(list().addedTypes.slice(-3), ["statusline-setup", "reader", "nebrio-runner"])
  assert.deepEqual(list().builtInTypes, ["claude", "claude-code-guide", "Explore", "general-purpose", "Plan", "statusline-setup"])
})

test("as the real one of 2.1.358: of two calls in one answer the second goes on beside the first one's dialog, both work in the background whatever was asked, and a helper starts before its dialog has gone", T, async (t) => {
  const two = [["Fix the roof", "NOT-ISOLATED(docker): it needs one."], ["Prune the pear", "Fix it."]].map(([description, prompt]): Step[] => [{ helper: { description, prompt, steps: [{ say: "Fixed." }] } }])
  const s = await setUp(t, { version: "2.1.358", dialogsLinger: 1_500, turns: [{ steps: [{ atOnce: two }, { say: "Both are under way." }] }] }, { hooks: ["PreToolUse", "PostToolUse", "SubagentStart"] })
  s.hooks.says("PreToolUse", (b) => (b.tool_input?.prompt?.startsWith("NOT-ISOLATED") ? pre({ permissionDecision: "ask", permissionDecisionReason: "NOT isolated: it says it needs Docker." }) : {}))
  const w = s.window(["go"])
  const begun = () => s.hooks.bodies("SubagentStart").length
  const dialog = /Hook PreToolUse:Agent requires confirmation/
  await w.until(dialog)
  await until(() => begun() === 1)
  w.type("\r")
  await until(() => begun() === 2)
  assert.match(await w.screen(), dialog, "the dialog still stands there")
  await w.until((x) => idle(x) && x.includes("Both are under way.") && !dialog.test(x))
  assert.deepEqual(s.hooks.bodies("PostToolUse").map((b) => b.tool_response.status), ["async_launched", "async_launched"])
})

test("up to 2.1.356 a call that asks for no background is waited for, in a window too", T, async (t) => {
  const s = await setUp(t, { version: "2.1.356", turns: turns(false) }, { hooks: ["PostToolUse"] })
  await s.window(["go"]).until((x) => idle(x) && x.includes("It is in good hands."))
  assert.equal(s.hooks.bodies("PostToolUse").find((b) => b.tool_name === "Agent").tool_response.status, "completed")
})
