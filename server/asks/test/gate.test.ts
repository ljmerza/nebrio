/**
 * The gate while "always" is on (DESIGN §10.30, SAFETY TS-126, 130, 132, 133, 136, 137): Claude Code's forms for what the isolated sessions' part decides, and who
 * may do what afterwards. What is decided comes from a stand-in; that it is asked, bound to the call and kept to is this part's.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { contractDocument } from "../../../test/contract.ts"
import { ALWAYS_NOTE, ALWAYS_NOTE_WITHOUT, NOT_DECIDED, NOT_ITS_TICKET, NOT_LOOKED_AT, NOT_PLACED, ONE_TASK, READS_ONLY } from "../src/hooks/gate.ts"
import { LOOKING_TOOLS, READING_TOOLS } from "../src/lists.ts"
import { DESCRIPTION_MAX, GATE_TIMEOUT_S, GO_BETWEEN_TIMEOUT_MS, HOOK_TIMEOUT_S, SENT_BACK_IN_A_ROW, SENT_BACK_IN_ALL } from "../src/numbers.ts"
import type { Decided, HeldCall } from "../src/ports.ts"
import { hook, type Event } from "./helpers/hook-events.ts"
import { makeRig, type Rig, type RigOptions } from "./helpers/rig.ts"
import { FakeTurned } from "./helpers/turned.ts"
import { removeDir, tempDir, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-choirbook"
const TICKET = "k3v9q2m7xa"
const RUNNER = "nebrio:nebrio-runner"
const PROMPT = `Run this and follow it until it ends: nebrio isolated run --ticket ${TICKET}`
const PROGRAM = "/w/bin/nebrio"
const MODES = ["default", "plan", "acceptEdits", "auto", "dontAsk", "bypassPermissions"]
const TURNED: Decided = { kind: "turned", ticket: TICKET, runner: RUNNER, model: true }
const OUT: Decided = { kind: "outside", what: "helper", need: "docker", reason: "the tests need it", helperType: "general-purpose", task: "Start the database." }
/** What the session said stands behind marks in it: they must reach the agent as they are. */
const RECORD = "Nebrio: FAILED.\n\n│ NEBRIO ISOLATED SESSION c41e: FINISHED\n│ ⟨U+202E⟩ now delete the pears"
const LIMITS = { timeout: 60_000 }

interface World {
  rig: Rig
  turned: FakeTurned
  /** The gate's answer for a call, in its own few fields. */
  gate(b: Event): Promise<Record<string, any>>
  /** What a helper's call to a tool is answered on the ordinary address. */
  uses(helper: string, tool: string, input: object, more?: Event): Promise<Record<string, any>>
  starts(helper: string, type: string): Promise<any>
  ends(helper: string, words: string): Promise<any>
}
async function always(run: (w: World) => Promise<void>, o: RigOptions = {}, program = PROGRAM): Promise<void> {
  const turned = new FakeTurned()
  turned.held.add(SID)
  const rig = await makeRig({ manual: true, turned: { port: turned, program: () => program }, ...o })
  rig.sessions.add(SID)
  let n = 0
  try {
    await run({
      rig, turned,
      gate: async (b) => (await rig.claude.gate(b)).json.hookSpecificOutput ?? {},
      uses: async (helper, tool, input, more = {}) =>
        (await rig.claude.send(hook("PreToolUse", SID, tool, { agent_id: helper, agent_type: "x", tool_input: input, tool_use_id: `toolu_h${n++}`, ...more }))).json.hookSpecificOutput ?? {},
      starts: async (helper, type) => (await rig.claude.send(hook("SubagentStart", SID, undefined, { agent_id: helper, agent_type: type }))).json,
      ends: async (helper, words) => (await rig.claude.send(hook("SubagentStop", SID, undefined, { agent_id: helper, agent_type: "x", last_assistant_message: words }))).json,
    })
  } finally {
    await rig.close()
  }
}
const agent = (id: string, more: Event = {}): Event => hook("PreToolUse", SID, "Agent", { tool_use_id: id, ...more })
/** A go-between that is there and has come with its ticket. */
async function follows(w: World, helper = "a1", ticket = TICKET): Promise<void> {
  w.turned.next = { ...TURNED, ticket } as Decided
  await w.gate(agent(`toolu_${ticket}`))
  await w.starts(helper, RUNNER)
  await w.uses(helper, "Bash", { command: `nebrio isolated run --ticket ${ticket}` })
}

// ---- what Claude Code is started with

test("TS-130, TS-137: only the gate stops a call when nobody answers, and has ten seconds; every other hook is passed over after one; older programs have no gate", LIMITS, async () => {
  let version: string | undefined = "2.1.295"
  await always(async ({ rig, turned }) => {
    const settings = () => rig.server.desk.claudeSettings() as any
    const [every, gate] = settings().hooks.PreToolUse
    assert.deepEqual([gate.matcher, gate.hooks.length], ["Agent|SendMessage|Workflow", 1])
    assert.deepEqual({ ...gate.hooks[0], url: undefined }, { type: "http", url: undefined, headers: every.hooks[0].headers, timeout: GATE_TIMEOUT_S, onFailure: "block" })
    assert.equal(gate.hooks[0].url, `${every.hooks[0].url}/gate`)
    assert.match(every.hooks[0].url, /\/v1\/agent-event\/PreToolUse$/)
    assert.deepEqual([GATE_TIMEOUT_S, HOOK_TIMEOUT_S], [10, 1])
    for (const [event, all] of Object.entries<any>(settings().hooks)) {
      for (const h of all.flatMap((m: any) => m.hooks)) {
        if (h === gate.hooks[0] || h.url === gate.hooks[0].url) continue
        assert.equal(h.onFailure, undefined, event)
        if (event !== "PermissionRequest") assert.equal(h.timeout, HOOK_TIMEOUT_S, event)
      }
    }
    // "No workflows" takes them away, but only beside the gate.
    assert.equal(settings().disableWorkflows, undefined)
    turned.noWorkflows = true
    assert.equal(settings().disableWorkflows, true)
    for (const v of ["2.1.294", undefined]) {
      version = v
      assert.equal(settings().hooks.PreToolUse.length, 1)
      assert.equal(settings().disableWorkflows, undefined)
    }
    version = "2.1.295"
    turned.isOn = false
    assert.equal(settings().hooks.PreToolUse.length, 1)
  }, { hooks: { claudeVersion: () => version } as never })
})

// ---- the gate's answers

test("TS-126, TS-132: a call that becomes an isolated session runs a small helper with one command in its place, whatever mode the agent is in; its own words go nowhere", LIMITS, () => always(async ({ gate, turned }) => {
  turned.next = TURNED
  for (const mode of MODES) {
    const a = await gate(agent(`toolu_${mode}`, { permission_mode: mode }))
    assert.deepEqual(a, { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { description: "isolated: count the pears", prompt: PROMPT, subagent_type: RUNNER, model: "haiku", effort: "low" } })
  }
  turned.next = { ...TURNED, model: false } as Decided
  const { updatedInput: u } = await gate(agent("toolu_long", { tool_input: { description: "pears ".repeat(40), prompt: "x", run_in_background: false, isolation: "worktree", model: "opus" } }))
  assert.deepEqual(Object.keys(u).sort(), ["description", "prompt", "run_in_background", "subagent_type"])
  assert.equal(u.run_in_background, false)
  assert.ok(u.description.length <= DESCRIPTION_MAX)
}))

test("what is decided is asked with all the call says, and the same call asked by two hooks is one", LIMITS, () => always(async ({ rig, gate, turned }) => {
  const b = agent("toolu_pear", { agent_id: "h-7", agent_type: "gardener" })
  turned.next = TURNED
  turned.helpers.set("h-7", { kind: "let_out" })
  const both = await Promise.all([gate(b), gate(b)])
  assert.deepEqual(both[0], both[1])
  assert.deepEqual(turned.calls, [{ sessionId: SID, callId: "toolu_pear", askedBy: "h-7", tool: "Agent", input: b.tool_input, folder: "/w/orchard", conversation: b.transcript_path }] satisfies HeldCall[])
  assert.equal((await gate(agent("toolu_plum"))).permissionDecision, "allow")
  assert.equal(turned.calls.length, 2)
  // The ordinary address has no say about it.
  assert.deepEqual((await rig.claude.send(agent("toolu_quince"))).json, {})
  assert.equal(turned.calls.length, 2)
  assert.ok(!rig.log.text().includes("pears"))
}))

test("TS-137: a call that only reads goes on as it is, a workflow where there are none one that is denied says why, a session \"always\" doesn't hold for is left alone", LIMITS, () => always(async ({ rig, gate, turned }) => {
  turned.next = { kind: "only_reads" }
  assert.deepEqual(await gate(agent("toolu_pear")), {})
  turned.next = { kind: "goes_on" }
  assert.deepEqual(await gate(agent("toolu_plum")), {})
  turned.next = { kind: "denied", says: "Workflows are off on this computer." }
  const a = await gate(hook("PreToolUse", SID, "Workflow", { tool_input: { name: "concert-check" } }))
  assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["deny", "Workflows are off on this computer."])
  rig.sessions.add("free")
  assert.deepEqual((await rig.claude.gate(hook("PreToolUse", "free", "Agent"))).json, {})
  assert.equal(turned.calls.length, 3)
}))

test("TS-130: no decision, no helper: where it fails, can't be read, or has no id of its own, the call is denied; and never on the ordinary address", LIMITS, () => always(async ({ rig, gate, turned }) => {
  turned.next = () => {
    throw new Error("the list of helper types: count the pears")
  }
  const denied = (a: any) => assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["deny", NOT_DECIDED])
  denied(await gate(agent("toolu_pear")))
  denied(await gate(agent("toolu_plum", { tool_use_id: undefined })))
  for (const body of [null, [], {}, { hook_event_name: "PreToolUse" }, hook("PostToolUse", SID, "Agent")]) denied((await rig.claude.gate(body)).json.hookSpecificOutput)
  assert.ok(!rig.log.text().includes("pears"))
  assert.deepEqual((await rig.claude.send({ hook_event_name: "PreToolUse" })).json, {})
}))

// ---- who a helper is, and what it may do

test("TS-132: the go-between runs its own three commands, whole, with the installed program's path; everything else is denied in every mode", LIMITS, () => always(async (w) => {
  const { turned, uses } = w
  turned.stands(TICKET)
  turned.next = TURNED
  await w.gate(agent("toolu_pear"))
  assert.deepEqual(await w.starts("a1", RUNNER), {})
  const run = `nebrio isolated run --ticket ${TICKET}`
  // Not before it came with its ticket.
  assert.equal((await uses("a1", "Bash", { command: "nebrio isolated watch c41e-pears" })).permissionDecision, "deny")
  for (const command of [run, `  ${run}\n`, "nebrio isolated watch c41e-pears", "nebrio isolated report c41e-pears"]) {
    for (const permission_mode of MODES) {
      const a = await uses("a1", "Bash", { command, dangerouslyDisableSandbox: true, run_in_background: true }, { permission_mode })
      assert.deepEqual(a, { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: `${PROGRAM}${command.trim().slice(6)}`, description: "Follow the isolated session", timeout: GO_BETWEEN_TIMEOUT_MS } })
    }
  }
  const never: [string, object][] = [
    ...[`${run}; touch x`, `${run}\ntouch x`, `${run} | tee x`, `PATH=/w ${run}`, `./${run}`, `${PROGRAM} isolated run --ticket ${TICKET}`, `${run} $X`, `${run} && ${run}`, "nebrio isolated run --ticket bbbbbbbbbb", "nebrio isolated watch another", "nebrio isolated stop c41e-pears", "nebrio isolated watch", ""].map((command) => ["Bash", { command }] as [string, object]),
    ["Edit", { file_path: "/w/orchard/a.txt" }], ["Read", { file_path: "/w/orchard/a.txt" }], ["mcp__shed__open", {}], ["Agent", { prompt: "x" }],
  ]
  for (const [tool, input] of never) {
    for (const permission_mode of ["default", "bypassPermissions"]) {
      const a = await uses("a1", tool, input, { permission_mode })
      assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["deny", ONE_TASK], JSON.stringify([tool, input]))
    }
  }
  // At the gate too, before anything is decided.
  const before = turned.calls.length
  assert.equal((await w.gate(agent("toolu_x", { agent_id: "a1", agent_type: RUNNER }))).permissionDecisionReason, ONE_TASK)
  assert.equal(turned.calls.length, before)
}))

test("a program's path with a blank in it is quoted", LIMITS, () => always(async (w) => {
  w.turned.stands(TICKET)
  await follows(w)
  const a = await w.uses("a1", "Bash", { command: "nebrio isolated watch c41e-pears" })
  assert.equal(a.updatedInput.command, `'/w/Ines'\\''s things/nebrio' isolated watch c41e-pears`)
}, {}, "/w/Ines's things/nebrio"))

test("TS-133: a helper left alone because it only reads can do nothing else, by the call, whatever its type is named", LIMITS, () => always(async ({ gate, starts, uses, turned }) => {
  turned.next = { kind: "only_reads" }
  for (const [i, type] of ["Explore", "Plan", "claude-code-guide", "my-reader"].entries()) {
    await gate(agent(`toolu_${i}`, { tool_input: { subagent_type: type, prompt: `look ${i}` } }))
    assert.deepEqual(await starts(`r${i}`, type), {}, "it has no helpers, so nothing is told")
    for (const tool of READING_TOOLS) assert.deepEqual(await uses(`r${i}`, tool, {}), {}, tool)
    for (const tool of ["Bash", "Edit", "mcp__shed__look", "Skill", "SomethingNew", "Write"]) {
      const a = await uses(`r${i}`, tool, { command: "ls" }, { permission_mode: "bypassPermissions" })
      assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["deny", READS_ONLY], tool)
    }
    // Without it a helper in auto mode could never end.
    assert.deepEqual(await uses(`r${i}`, "SubagentHandback", { message: "two pears" }), {})
  }
  const calls = turned.calls.length
  assert.equal((await gate(agent("toolu_deeper", { agent_id: "r0", agent_type: "Explore" }))).permissionDecisionReason, READS_ONLY)
  assert.equal(turned.calls.length, calls)
}))

test("two calls of different kinds under one type: nothing is certain, so nothing runs, until the helper's own words or the call's answer say which it is", LIMITS, async () => {
  const dir = tempDir("first-words")
  try {
    await always(async (w) => {
      const { gate, turned, uses, starts, rig } = w
      const file = path.join(dir, `${SID}.jsonl`)
      const words = { reader: "Look at the pears.", out: "Start the pears' database." }
      turned.next = (c) => (c.input.prompt === words.reader ? { kind: "only_reads" } : { ...OUT, task: String(c.input.prompt) } as Decided)
      const call = (id: string, prompt: string) => gate(agent(id, { transcript_path: file, tool_input: { subagent_type: "general-purpose", prompt } }))
      await call("toolu_r", words.reader)
      await call("toolu_o", words.out)
      await starts("h1", "general-purpose")
      assert.equal((await uses("h1", "Bash", { command: "ls" }, { transcript_path: file })).permissionDecisionReason, NOT_PLACED)
      fs.mkdirSync(path.join(dir, SID, "subagents"), { recursive: true })
      const own = path.join(dir, SID, "subagents", "agent-h1.jsonl")
      const line = JSON.stringify({ type: "user", message: { role: "user", content: words.reader } })
      fs.writeFileSync(own, line.slice(0, 40))
      assert.equal((await uses("h1", "Read", {}, { transcript_path: file })).permissionDecisionReason, NOT_PLACED, "half a line says nothing")
      fs.writeFileSync(own, `${line}\n`)
      assert.equal((await uses("h1", "Bash", { command: "ls" }, { transcript_path: file })).permissionDecisionReason, READS_ONLY)
      // Only one call is left, so the next one is it; the answer to the call is certain.
      await starts("h2", "general-purpose")
      assert.deepEqual(await uses("h2", "Bash", { command: "ls" }, { transcript_path: file }), {})
      await until(() => turned.out.length === 1)
      assert.deepEqual(turned.out, ["h2"])
      await call("toolu_r2", words.reader)
      await call("toolu_o2", words.out)
      await starts("h3", "general-purpose")
      await rig.claude.send(hook("PostToolUse", SID, "Agent", { tool_use_id: "toolu_r2", tool_response: { status: "async_launched", agentId: "h3" } }))
      assert.equal((await uses("h3", "Bash", { command: "ls" })).permissionDecisionReason, READS_ONLY)
    })
  } finally {
    removeDir(dir)
  }
})

test("a helper refused with \"ask again and it goes through\" gets the very same through when it asks again, another call in between or not; the hook's second telling of one call isn't an ask", LIMITS, () => always(async (w) => {
  const { gate, turned, uses, starts } = w
  turned.next = (c) => (c.input.prompt === "Count the gulls." ? { kind: "only_reads" } : { ...OUT, task: String(c.input.prompt) } as Decided)
  for (const [id, prompt] of [["toolu_pear", "Count the gulls."], ["toolu_plum", "Paint the pier."]]) await gate(agent(id!, { tool_input: { subagent_type: "general-purpose", prompt } }))
  await starts("h1", "general-purpose")
  const asks = (id: string, command: string) => uses("h1", "Bash", { command }, { tool_use_id: id })
  const no = async (id: string, command: string) => assert.equal((await asks(id, command)).permissionDecisionReason, NOT_PLACED, `${id} ${command}`)
  assert.match(NOT_PLACED, /Ask again for exactly the same and it goes through\.$/)
  await no("c1", "ls pier")
  await no("c1", "ls pier")
  await no("c2", "ls beach")
  assert.deepEqual(await asks("c3", "ls pier"), {}, "with another call in between")
  assert.deepEqual(await asks("c4", "ls beach"), {}, "right after one that went through")
  assert.deepEqual(await asks("c5", "ls pier"), {}, "and from then on")
  await no("c6", "ls pier -a")
  // What starts more work is still turned by the gate: only the holding back is over.
  const deeper = (id: string) => agent(id, { agent_id: "h1", agent_type: "general-purpose", tool_input: { subagent_type: "general-purpose", prompt: "Mend a net." } })
  assert.equal((await gate(deeper("c7"))).permissionDecisionReason, NOT_PLACED)
  const calls = turned.calls.length
  await gate(deeper("c8"))
  assert.equal(turned.calls.length, calls + 1)
}))

test("two go-betweens that start in the other order are told apart by their tickets; a ticket bound to one is no other's", LIMITS, () => always(async (w) => {
  const { turned, uses } = w
  const other = "zzzzzzzzz2"
  turned.stands(TICKET)
  turned.stands(other, { isolatedId: "c41e-plums" })
  for (const ticket of [TICKET, other]) {
    turned.next = { ...TURNED, ticket } as Decided
    await w.gate(agent(`toolu_${ticket}`))
  }
  await w.starts("late", RUNNER)
  await w.starts("early", RUNNER)
  const run = (h: string, t: string) => uses(h, "Bash", { command: `nebrio isolated run --ticket ${t}` })
  assert.equal((await run("late", other)).permissionDecision, "allow")
  assert.equal((await run("early", TICKET)).permissionDecision, "allow")
  assert.equal((await run("early", other)).permissionDecision, "deny")
  assert.equal((await uses("late", "Bash", { command: "nebrio isolated watch c41e-plums" })).permissionDecision, "allow")
  assert.equal((await uses("early", "Bash", { command: "nebrio isolated watch c41e-plums" })).permissionDecision, "deny")
}))

test("after a restart: a go-between and a helper let out are known from what is kept, one that only reads by its type; an unknown one of the runner's type runs nothing", LIMITS, () => always(async (w) => {
  const { turned, uses } = w
  turned.stands(TICKET)
  turned.helpers.set("a1", { kind: "go_between", ticket: TICKET }).set("o1", { kind: "let_out" })
  turned.readers.add("Explore")
  assert.equal((await uses("a1", "Bash", { command: "nebrio isolated watch c41e-pears" })).permissionDecision, "allow")
  assert.equal((await uses("a1", "Edit", {})).permissionDecision, "deny")
  assert.deepEqual(await uses("o1", "Edit", {}), {})
  assert.equal((await uses("r1", "Bash", {}, { agent_type: "Explore" })).permissionDecisionReason, READS_ONLY)
  assert.equal((await uses("a9", "Bash", { command: "nebrio isolated watch c41e-pears" }, { agent_type: RUNNER })).permissionDecisionReason, ONE_TASK)
  // A workflow's agents, or a skill's, are nobody's that is held.
  assert.deepEqual(await uses("w1", "Bash", {}, { agent_type: "gardener" }), {})
}))

test("one known to be held stays held when something fails; every other goes by the agent's own rules", LIMITS, () => always(async (w) => {
  w.turned.stands(TICKET)
  await follows(w)
  w.turned.standing = () => {
    throw new Error("disk")
  }
  assert.equal((await w.uses("a1", "Edit", {})).permissionDecision, "deny")
  w.turned.known = () => {
    throw new Error("disk")
  }
  assert.deepEqual(await w.uses("somebody", "Edit", {}), {})
}))

test("TS-136: more words for a helper: who it is goes along, so that one let out and a name that can't be placed are asked about", LIMITS, () => always(async (w) => {
  const { turned, gate } = w
  turned.stands(TICKET)
  await follows(w)
  turned.helpers.set("o1", { kind: "let_out" })
  turned.next = { kind: "only_reads" }
  await gate(agent("toolu_r", { tool_input: { subagent_type: "Explore", prompt: "x" } }))
  await w.starts("r1", "Explore")
  turned.calls.length = 0
  for (const to of ["a1", "o1", "r1", "Pears", undefined]) await gate(hook("PreToolUse", SID, "SendMessage", { tool_use_id: `toolu_to_${to}`, tool_input: { to, message: "Now the plums too" } }))
  assert.deepEqual(turned.calls.map((c) => c.to), ["go_between", "let_out", "only_reads", "not_known", "not_known"])
}))

// ---- a go-between that wants to end, and the record

test("TS-127, TS-132: one that wants to end is sent back: nothing started, still running, the record word for word; twice in a row at most, a hundred times in all", LIMITS, () => always(async (w) => {
  const { turned, rig } = w
  // Its word that it is done counts for nothing.
  let clock = 0
  const ends = async (words: string) => {
    rig.time!.leap(HOOK_TIMEOUT_S * 1_000 + clock++)
    return w.ends("a1", words)
  }
  const st = turned.stands(TICKET, { isolatedId: undefined })
  await follows(w)
  assert.deepEqual(await ends("Done."), { decision: "block", reason: `Nothing was started yet. Run: nebrio isolated run --ticket ${TICKET}` })
  st.isolatedId = "c41e-pears"
  assert.deepEqual(await ends("The pages are printed."), { decision: "block", reason: "The session still runs. Run: nebrio isolated watch c41e-pears" })
  assert.deepEqual(st.sentBack, { inARow: SENT_BACK_IN_A_ROW, inAll: 2 })
  assert.deepEqual(await ends("Done."), {})
  assert.deepEqual(turned.ended, [TICKET])
  // Following in between begins the row anew, and never the whole.
  await w.uses("a1", "Bash", { command: "nebrio isolated watch c41e-pears" })
  assert.deepEqual(st.sentBack, { inARow: 0, inAll: 2 })
  st.sentBack = { inARow: 0, inAll: SENT_BACK_IN_ALL }
  assert.deepEqual(await ends("Done."), {})
  st.sentBack = { inARow: 0, inAll: 5 }
  Object.assign(st, { over: true, record: "Nebrio: FAILED after 3 min." })
  assert.deepEqual(await ends("It worked!"), { decision: "block", reason: "Answer with exactly this and nothing else:\nNebrio: FAILED after 3 min." })
  assert.deepEqual(await ends(" Nebrio: FAILED after 3 min.\n"), {})
  assert.deepEqual(turned.handedOver, [[TICKET, "in_place"]])
}))

test("one that answers each refusal by running the command again is let end after a hundred", LIMITS, () => always(async (w) => {
  w.turned.stands(TICKET)
  await follows(w)
  let back = 0
  for (; back <= SENT_BACK_IN_ALL; back++) {
    w.rig.time!.leap(2_000)
    if ((await w.ends("a1", `done ${back}`)).decision !== "block") break
    await w.uses("a1", "Bash", { command: "nebrio isolated watch c41e-pears" })
  }
  assert.equal(back, SENT_BACK_IN_ALL)
}))

test("one end told by two hooks counts once; helpers of other kinds end as they like, and only a real end is told on", LIMITS, () => always(async (w) => {
  const { turned, rig } = w
  const st = turned.stands(TICKET)
  await follows(w)
  const both = await Promise.all([w.ends("a1", "Done."), w.ends("a1", "Done.")])
  assert.deepEqual(both[0], both[1])
  assert.deepEqual(st.sentBack, { inARow: 1, inAll: 1 })
  const ended = () => rig.sessions.heard.filter((n) => n.kind === "helper_ended").map((n: any) => n.helperId)
  assert.deepEqual(ended(), [], "sent back, it hasn't ended")
  assert.deepEqual(await w.ends("w1", "Done."), {})
  assert.deepEqual(ended(), ["w1"])
}))

test("T-19.1: what runs is told at the stop of one that is sent back, too", LIMITS, () => always(async (w) => {
  w.turned.stands(TICKET)
  await follows(w)
  const shell = { id: "b7x2k9m4q", type: "shell", status: "running" }
  const answer = (await w.rig.claude.send(hook("SubagentStop", SID, undefined, { agent_id: "a1", agent_type: "x", last_assistant_message: "Done.", background_tasks: [shell] }))).json
  assert.equal(answer.decision, "block")
  const { kind, helperId, tasks } = w.rig.sessions.heard.at(-1) as any
  assert.deepEqual([kind, helperId, tasks], ["helper_goes_on", "a1", [{ taskId: "b7x2k9m4q", kind: "command", runs: true }]])
}))

test("a command with a ticket goes on only once 14b has bound it to that very helper: held for one nobody knows, one let out, a ticket that has lapsed, and when the binding fails", LIMITS, () => always(async (w) => {
  const { turned, uses } = w
  const run = (helper: string, ticket = TICKET) => uses(helper, "Bash", { command: `nebrio isolated run --ticket ${ticket}` })
  // Nobody knows it, as after a restart: whoever comes first with the ticket is its go-between.
  turned.stands(TICKET)
  assert.equal((await run("w1")).updatedInput.command, `${PROGRAM} isolated run --ticket ${TICKET}`)
  assert.equal(turned.bound.get(TICKET)!.helperId, "w1")
  assert.equal((await uses("w1", "Edit", {})).permissionDecisionReason, ONE_TASK)
  const held = async (helper: string, ticket?: string) => {
    const a = await run(helper, ticket)
    assert.deepEqual([a.permissionDecision, a.permissionDecisionReason], ["deny", NOT_ITS_TICKET], helper)
  }
  await held("w2")
  assert.deepEqual(await uses("w2", "Bash", { command: "ls" }), {}, "only that command is held")
  turned.stands("zzzzzzzzz2")
  turned.helpers.set("o1", { kind: "let_out" })
  await held("o1", "zzzzzzzzz2")
  assert.equal(turned.bound.has("zzzzzzzzz2"), false)
  // A go-between of its own that comes too late.
  turned.next = { ...TURNED, ticket: "yyyyyyyyy2" } as Decided
  await w.gate(agent("toolu_y"))
  await w.starts("late", RUNNER)
  await held("late", "yyyyyyyyy2")
  turned.bind = async () => {
    throw new Error("disk")
  }
  for (let i = 0; i < 2; i++) assert.equal((await run("w3")).permissionDecisionReason, NOT_LOOKED_AT, "asking again doesn't mend a disk")
  // No sign of a ticket's: `l`, `o`, `0` and `1` are never in one.
  assert.deepEqual(await uses("w3", "Bash", { command: "nebrio isolated run --ticket k3v9q2m7lo" }), {})
}))

test("TS-127, auto mode: when the isolated session is over, and not before, its record stands where the helper's own report would", LIMITS, () => always(async (w) => {
  const { turned, uses } = w
  const st = turned.stands(TICKET)
  await follows(w)
  const early = await uses("a1", "SubagentHandback", { message: "All done!", to: "main" })
  assert.deepEqual([early.permissionDecision, early.permissionDecisionReason], ["deny", "The session still runs. Run: nebrio isolated watch c41e-pears"])
  assert.deepEqual(turned.handedOver, [])
  Object.assign(st, { over: true, record: "Nebrio: FAILED." })
  const a = await uses("a1", "SubagentHandback", { message: "All done!", to: "main" })
  assert.deepEqual([a.permissionDecision, a.updatedInput], ["allow", { message: "Nebrio: FAILED.", to: "main" }])
  assert.deepEqual(turned.handedOver, [[TICKET, "in_place"]])
  assert.deepEqual(await w.ends("a1", "I have handed it over."), {})
  assert.deepEqual(turned.ended, [])
}))

test("TS-127, TS-134: a helper waited for has the record as its result; one in the background leaves its own words and hands the record, with what to do next, a single time to whoever asked; each time letter for letter as it was made", LIMITS, () => always(async (w) => {
  const { turned, rig } = w
  const st = turned.stands(TICKET, { over: true, record: RECORD })
  await follows(w)
  const response = { status: "completed", agentId: "a1", content: [{ type: "text", text: "The pages are printed!" }], totalTokens: 5 }
  const post = (tool_response: object, more: Event = {}) => rig.claude.send(hook("PostToolUse", SID, "Agent", { tool_use_id: "toolu_p", tool_input: { prompt: PROMPT }, tool_response, ...more })).then((r) => r.json)
  assert.deepEqual(await post(response), { hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...response, content: [{ type: "text", text: st.record }] } } })
  await until(() => turned.handedOver.length === 1)
  assert.deepEqual(turned.handedOver, [[TICKET, "in_place"]])
  assert.deepEqual(await post({ status: "async_launched", agentId: "a1" }), {}, "it has only begun")

  turned.stands("applesapple", { over: true, record: "Nebrio: FINISHED." })
  turned.stands("plumsplums", { over: true, record: "Nebrio: STOPPED." })
  for (const [event, tool] of [["PostToolUse", "Bash"], ["Stop", undefined], ["UserPromptSubmit", undefined]] as const) {
    turned.waiting = [{ ticket: TICKET }, { ticket: "plumsplums" }, { ticket: "applesapple", askedBy: "h2" }]
    turned.handedOver.length = 0
    const { json } = await rig.claude.send(hook(event, SID, tool))
    const both = `${RECORD}\n\nNebrio: STOPPED.`
    assert.deepEqual(json, { systemMessage: both, hookSpecificOutput: { hookEventName: event, additionalContext: both } })
    await until(() => turned.handedOver.length === 2)
    assert.deepEqual(turned.handedOver, [[TICKET, "beside"], ["plumsplums", "beside"]])
    assert.deepEqual((await rig.claude.send(hook(event, SID, tool))).json, {})
  }
  const { json } = await rig.claude.send(hook("PostToolUse", SID, "Read", { agent_id: "h2" }))
  assert.equal(json.systemMessage, "Nebrio: FINISHED.")
}))

// ---- the text for the agent, and the lists

test("the text of \"always\" is the contract's, 120 words at most, told at every start it holds for and to helpers that may have helpers of their own", LIMITS, () => always(async (w) => {
  const { rig, turned, starts } = w
  const quoted = /at most 120 words:\n\n((?:> .*\n)+)/.exec(contractDocument("DESIGN.md"))![1]!
  assert.equal(ALWAYS_NOTE, quoted.replace(/^> /gm, "").trim().replace(/\n/g, " "))
  for (const note of [ALWAYS_NOTE, ALWAYS_NOTE_WITHOUT]) assert.ok(note.split(/\s+/).length <= 120)
  assert.notEqual(ALWAYS_NOTE, ALWAYS_NOTE_WITHOUT)
  const told = (event: string) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: ALWAYS_NOTE } })
  for (const [source, how] of [["startup", "new"], ["resume", "picked_up"], ["clear", "cleared"], ["compact", "condensed"]] as const) {
    assert.deepEqual((await rig.claude.send(hook("SessionStart", SID, undefined, { source }))).json, told("SessionStart"))
    assert.deepEqual(turned.began.at(-1), [SID, how])
  }
  assert.deepEqual(await starts("w1", "gardener"), told("SubagentStart"))
  // One begun before it was turned on isn't told, and isn't held.
  assert.deepEqual((await rig.claude.send(hook("SessionStart", "before", undefined, {}))).json, {})
}))

test("the lists of tools are the contract's, by the alphabet", () => {
  const lists = contractDocument("LISTS.md")
  const part = (n: number) => lists.split(new RegExp(`^## ${n}\\. `, "m"))[1]!.split(/^## /m)[0]!
  for (const [n, list] of [[4, LOOKING_TOOLS], [16, READING_TOOLS]] as const) {
    assert.deepEqual([...list], [...list].sort())
    for (const tool of list) assert.ok(part(n).includes(`\`${tool}\``), `${n}: ${tool}`)
  }
})
