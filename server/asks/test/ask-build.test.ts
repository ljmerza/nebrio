import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import {
  answersFit, claudeAction, claudeQuestions, claudeWhy, claudeRuleOffers, codexAsk, digestOf, hookAnswerFor, offered, parseRule, aboutPlan,
  lookedAt, aboutQuestions, ruleText, aboutTool, agentReplyFor, writtenBy, type AskFrame,
} from "../src/ask-build.ts"
import { writeEvent, writeWhole, type ServerEvent, type SessionSummary } from "../../codec/src/index.ts"
import { loadSample } from "../../codec/src/testing/index.ts"
import { shortText } from "../../conversations/src/index.ts"
import { versionAtLeast } from "../src/hooks/settings.ts"
import { SHORT_ACTION, WHOLE_MAX } from "../src/numbers.ts"
import { readPlan } from "../src/hooks/plan.ts"
import { hook } from "./helpers/hook-events.ts"
import { removeDir, tempDir } from "./helpers/world.ts"

const frame = (o: Partial<AskFrame> = {}): AskFrame => ({ id: "ask-pear", sessionId: "s1", openedAt: 1000, announceAt: 1000, silence: { then: "waits" }, ...o })

test("a permission question about a command becomes a run ask with the exact command and folder", () => {
  const e = hook("PermissionRequest", "s", "Bash")
  const a = claudeAction("Bash", e.tool_input, e.cwd)
  assert.deepEqual(a, { kind: "run", command: "rm notes.txt", folder: e.cwd })
  const ask = aboutTool(frame(), "Bash", a, { ruleOffers: claudeRuleOffers("Bash", e.tool_input, e.permission_suggestions), digestOf: { tool: "Bash", input: e.tool_input } })
  assert.equal(ask.whole, true)
  assert.equal(ask.cleaned, false)
  assert.equal("looksIn" in ask, false)
  assert.deepEqual(ask.ruleOffers, [{ rule: "Bash(rm *)", wider: ["Bash"], narrower: ["Bash(rm notes.txt)"], scopes: ["session", "project", "everywhere"] }])
  assert.deepEqual(ask.answers, ["allow_always", "allow_once", "refuse"])
  assert.equal(ask.short.text, "rm notes.txt")
  // Without a rule of the agent's own there is no lasting answer.
  assert.deepEqual(aboutTool(frame(), "Write", { kind: "write", path: "/w/b", content: "x", size: 1 }, { ruleOffers: claudeRuleOffers("Write", {}, [{ type: "setMode", mode: "acceptEdits", destination: "session" }]), digestOf: "x" }).answers, ["allow_once", "refuse"])
  assert.match(ask.digest, /^[0-9a-f]{64}$/)
})

test("edits, writes, fetches and reads become their own actions; others keep their input", () => {
  assert.deepEqual(claudeAction("Write", { file_path: "/w/a.txt", content: "oak\n" }), { kind: "write", path: "/w/a.txt", content: "oak\n", size: 4 })
  const edit = claudeAction("Edit", { file_path: "/w/a.txt", old_string: "oak", new_string: "ash" })
  assert.equal(edit.kind, "edit")
  assert.match((edit as { diff: string }).diff, /-oak\n\+ash/)
  assert.deepEqual(claudeAction("WebFetch", { url: "https://example.com/trees", prompt: "x" }), { kind: "fetch", url: "https://example.com/trees" })
  assert.deepEqual(claudeAction("Read", { file_path: "/w/a.txt" }), { kind: "read", path: "/w/a.txt" })
  const other = claudeAction("mcp__shed__find", { query: "ripe pears" })
  assert.deepEqual(other, { kind: "other", summary: "ripe pears", input: { query: "ripe pears" } })
})

test("VS-2, VS-17: a 900-character command is carried whole; the short line is masked before it is cut", () => {
  const command = `curl -H 'Authorization: Bearer hush-pear-51Hx9abcdefghijklmnop' https://api.example.com/x && ${"echo tree; ".repeat(80)}`
  assert.ok(command.length > 900)
  const ask = aboutTool(frame(), "Bash", { kind: "run", command }, { ruleOffers: [], digestOf: command })
  assert.equal(ask.whole, true)
  assert.equal((ask.action as { command: string }).command, command)
  assert.equal(ask.short.cut, true)
  assert.equal(ask.short.covered, true)
  assert.ok(!ask.short.text.includes("hush-pear"))
  assert.ok(ask.short.text.length <= SHORT_ACTION + 1)
})

test("CS-32, VS-17, VS-18: a secret in the middle of a command is covered on the card and in no way broken by the cut there; whoever decides sees the command whole, with it", () => {
  const key = "sk-ant-api03-" + "Zq7Rw2".repeat(14)
  // The cut falls at every place in and around the key.
  for (let before = SHORT_ACTION - key.length - 5; before <= SHORT_ACTION + 5; before += 3) {
    const command = `${"echo pear; ".repeat(40).slice(0, before - 14)} export KEY=${key} && ./deploy --all`
    const ask = aboutTool(frame(), "Bash", { kind: "run", command }, { ruleOffers: [], digestOf: command })
    assert.equal((ask.action as any).command, command)
    assert.equal(ask.whole, true)
    for (let i = 0; i + 8 <= key.length; i++) if (ask.short.text.includes(key.slice(i, i + 8)) && !"sk-ant-api03-".includes(key.slice(i, i + 8))) assert.fail(`a piece of the key on the card at ${before}`)
    assert.equal(ask.short.covered || ask.short.cut, true)
  }
})

test("an action past the limit isn't carried whole, and then only a refusal is offered", () => {
  const content = "x".repeat(WHOLE_MAX + 10)
  const ask = aboutTool(frame(), "Write", { kind: "write", path: "/w/big", content, size: content.length }, { ruleOffers: [{ rule: "Write", wider: [], narrower: [], scopes: ["session"] }], digestOf: content })
  assert.equal(ask.whole, false)
  assert.deepEqual(ask.answers, ["refuse"])
  assert.equal((ask.action as { content: string }).content.length, WHOLE_MAX)
})

test("VS-2: a direction-changing character marks the ask cleaned", () => {
  const ask = aboutTool(frame(), "Bash", { kind: "run", command: "echo safe ‮dm- fr- mr" }, { ruleOffers: [], digestOf: "x" })
  assert.equal(ask.cleaned, true)
  assert.equal(ask.short.cleaned, true)
})

test("VS-17: what stands behind an option that names a secret is covered on the card, after a blank as after =, as the one masker does it", () => {
  const line = (command: string) => aboutTool(frame(), "Bash", { kind: "run", command }, { ruleOffers: [], digestOf: command }).short
  for (const command of ["ship --api-key 'made up' x", "ship --token --all", "ship --token made-up-russet --all", "ship --token=made-up-russet --all"]) assert.deepEqual(line(command), shortText(command, SHORT_ACTION))
  assert.deepEqual([line("ship --token made-up-russet --all").text, line("ship --token made-up-russet --all").covered], ["ship --token ⟦hidden⟧ --all", true])
})

test("VS-4: the digest is of the exact thing decided: same input, same digest; any change, another", () => {
  const a = digestOf({ tool: "Bash", input: { command: "ls", description: "x" }, folder: "/w" })
  const b = digestOf({ folder: "/w", input: { description: "x", command: "ls" }, tool: "Bash" })
  const c = digestOf({ tool: "Bash", input: { command: "ls ", description: "x" }, folder: "/w" })
  assert.equal(a, b)
  assert.notEqual(a, c)
})

test("VS-9: rule offers come from the agent's own suggestions, with wider and narrower forms, and go back as its own rule", () => {
  const input = { command: "pytest -x", description: "Stop at the first red one" }
  const offers = claudeRuleOffers("Bash", input, [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pytest *" }], behavior: "allow", destination: "localSettings" }])
  assert.deepEqual(offers, [{ rule: "Bash(pytest *)", wider: ["Bash"], narrower: ["Bash(pytest -x)"], scopes: ["session", "project", "everywhere"] }])
  assert.ok(offered(offers, "Bash(pytest -x)", "project"))
  assert.ok(!offered(offers, "Bash(rm *)", "project"))
  const ask = aboutTool(frame(), "Bash", { kind: "run", command: "pytest -x" }, { ruleOffers: offers, digestOf: input })
  assert.deepEqual(ask.answers, ["allow_always", "allow_once", "refuse"])
  const out = hookAnswerFor(ask, input, { kind: "allow_always", rule: "Bash(pytest *)", scope: "project" })
  assert.deepEqual(out, {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pytest *" }], behavior: "allow", destination: "localSettings" }] },
    },
  })
  assert.deepEqual(parseRule(ruleText("Bash", "echo (a) \\ b")), { toolName: "Bash", ruleContent: "echo (a) \\ b" })
})

test("VS-9: where the agent writes a standing rule: this session, this project for this person alone, or everywhere for them", () => {
  assert.deepEqual((["session", "project", "everywhere"] as const).map(writtenBy), ["session", "localSettings", "userSettings"])
})

test("VS-10: what a look-up looks at is read from its own words; a pattern that climbs out of its folder isn't told", () => {
  assert.deepEqual(lookedAt("Read", { file_path: "/w/orchard/ledger.txt" }, "/w/orchard"), ["/w/orchard/ledger.txt"])
  assert.deepEqual(lookedAt("Glob", { pattern: "**/*.txt" }, "/w/orchard"), ["/w/orchard"])
  assert.deepEqual(lookedAt("Glob", { pattern: "/w/shed/*.txt" }, "/w/orchard"), ["/w/orchard", "/w/shed"])
  assert.deepEqual(lookedAt("Glob", { pattern: "/*" }, "/w/orchard"), ["/w/orchard", "/"])
  assert.deepEqual(lookedAt("Grep", { pattern: "../..", glob: "notes/*.md", path: "/w/orchard" }, "/w"), ["/w/orchard", "/w/orchard/notes"])
  assert.equal(lookedAt("Glob", { pattern: "../shed/*" }, "/w/orchard"), null)
  assert.equal(lookedAt("Glob", { pattern: "*" }), null, "its folder isn't known")
})

test("questions: answered by allowing with the questions untouched and the answers keyed by their words", () => {
  const input = { questions: [
    { question: "Which fruit should the page show?", header: "Fruit", multiSelect: false, options: [{ label: "Pears" }, { label: "Quinces" }] },
    { question: "Which rows get water?", header: "Rows", multiSelect: true, options: [{ label: "North" }, { label: "South" }, { label: "East" }] },
  ] }
  const qs = claudeQuestions(input)!
  assert.equal(qs.length, 2)
  assert.equal(qs[1]!.multiple, true)
  const ask = aboutQuestions(frame(), qs, input)
  assert.deepEqual(ask.answers, ["answer", "decline"])
  const reply = { kind: "answer" as const, answers: [{ questionId: "q0", chosen: [0] }, { questionId: "q1", chosen: [0, 1] }] }
  assert.ok(answersFit(qs, reply))
  assert.ok(!answersFit(qs, { kind: "answer", answers: [{ questionId: "q0", chosen: [0, 1] }] }))
  assert.ok(!answersFit(qs, { kind: "answer", answers: [{ questionId: "q0", chosen: [7] }] }))
  const out = hookAnswerFor(ask, input, reply) as any
  assert.equal(out.hookSpecificOutput.decision.behavior, "allow")
  assert.deepEqual(out.hookSpecificOutput.decision.updatedInput.questions, input.questions)
  assert.deepEqual(out.hookSpecificOutput.decision.updatedInput.answers, { "Which fruit should the page show?": "Pears", "Which rows get water?": "North, South" })
})

test("plans: approving repeats the input; a plan that couldn't be read can only be sent back", () => {
  const ask = aboutPlan(frame(), "# Gate\n\nPaint it green.")
  assert.deepEqual(ask.answers, ["approve_plan", "keep_planning"])
  assert.equal(ask.short.text, "Plan: Gate")
  const shortOf = (plan: string | undefined) => aboutPlan(frame(), plan).short.text
  assert.equal(shortOf("## Plan\n\n1. Oil the hinges\n2. Paint"), "First in the plan: Oil the hinges")
  assert.equal(shortOf("The plan:\n- Oil the hinges"), "First in the plan: Oil the hinges")
  assert.deepEqual([shortOf("# Plan\n"), shortOf(""), shortOf(undefined)], Array(3).fill("What the agent means to do"))
  const input = { plan: "# Gate\n\nPaint it green." }
  assert.deepEqual((hookAnswerFor(ask, input, { kind: "approve_plan" }) as any).hookSpecificOutput.decision, { behavior: "allow", updatedInput: input })
  assert.equal((hookAnswerFor(ask, input, { kind: "keep_planning", note: "smaller" }) as any).hookSpecificOutput.decision.behavior, "deny")
  assert.deepEqual(aboutPlan(frame(), undefined).answers, ["keep_planning"])
})

test("a plan that didn't come with its question is looked for in the conversation: the newest first, then one that was repeated, then the file it names; else there is none", { timeout: 60_000 }, async () => {
  const dir = tempDir("plans")
  try {
    const file = path.join(dir, "t.jsonl")
    const planFile = path.join(dir, "plan.md")
    const of = async (...lines: unknown[]) => {
      fs.writeFileSync(file, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"))
      return readPlan(file)
    }
    const call = (plan: unknown) => ({ message: { content: [{ type: "text" }, { type: "tool_use", name: "ExitPlanMode", input: { plan } }] } })
    const names = { attachment: { type: "plan_mode_exit", planFilePath: planFile } }
    assert.equal(await of(names, call("old"), call("new"), '{"half ExitPlanMode'), "new")
    assert.equal(await of(names, { attachment: { type: "plan_file_reference", planContent: "repeated" } }, call(" ")), "repeated")
    assert.equal(await of(names, "words about a plan"), undefined, "the file isn't there")
    fs.writeFileSync(planFile, "in the file")
    assert.equal(await of(names), "in the file")
    fs.writeFileSync(planFile, " ")
    assert.equal(await of(names), undefined)
    assert.equal(await of("nothing"), undefined)
    assert.equal(await readPlan(path.join(dir, "none")), undefined)
    assert.equal(await readPlan(undefined), undefined)
  } finally {
    removeDir(dir)
  }
})

test("Codex's asks: a command, a question by ids, and the replies Codex is told", () => {
  const run = codexAsk(frame({ silence: { then: "refused", at: 10_801_000 } }), { agent: "codex", sessionId: "s1", callId: "c1", at: 1000, kind: "run", command: "cargo test", folder: "/w", reason: "to check" })
  assert.equal(run.kind, "tool")
  assert.deepEqual((run as any).action, { kind: "run", command: "cargo test", folder: "/w" })
  assert.deepEqual((run as any).why, { text: "to check", source: "agent" })
  assert.deepEqual(agentReplyFor(run, { kind: "allow_always", rule: "cargo test", scope: "session" }), { kind: "allow_always" })
  assert.deepEqual(agentReplyFor(run, { kind: "refuse", note: "no" }), { kind: "refuse", words: "no" })
  const q = codexAsk(frame(), { agent: "codex", sessionId: "s1", callId: "c2", at: 1000, kind: "question", questions: [{ id: "colour", question: "Which colour?", options: [{ label: "Green" }, { label: "Red" }] }] })
  assert.equal(q.kind, "question")
  assert.deepEqual(agentReplyFor(q, { kind: "answer", answers: [{ questionId: "colour", chosen: [1], freeWords: "dark" }] }), { kind: "answers", answers: { colour: ["Red", "dark"] } })
})

test("what Codex marks as a secret stays one: the question says so, and one that isn't marked says nothing", () => {
  const q = codexAsk(frame(), {
    agent: "codex", sessionId: "s1", callId: "c3", at: 1000, kind: "question",
    questions: [{ id: "scanner", header: "Scanner", question: "What is the scanner's password?", freeWords: true, secret: true }, { id: "tray", question: "Which tray?", options: [{ label: "Upper" }], secret: false }],
  }) as any
  assert.deepEqual(q.questions.map((x: any) => x.secret), [true, undefined])
  assert.deepEqual(q.questions, (loadSample("session_changed~secret-answer").value as any).session.asks[0].questions.concat(q.questions[1]))
  assert.deepEqual(agentReplyFor(q, { kind: "answer", answers: [{ questionId: "scanner", chosen: [], freeWords: "medlar" }] }), { kind: "answers", answers: { scanner: ["medlar"] } })
})

test("versions: Interrupt only from 2.1.335", () => {
  assert.ok(versionAtLeast("2.1.335", "2.1.335"))
  assert.ok(versionAtLeast("2.1.346 (Claude Code)", "2.1.335"))
  assert.ok(!versionAtLeast("2.1.334", "2.1.335"))
  assert.ok(!versionAtLeast(undefined, "2.1.335"))
  assert.ok(!versionAtLeast("not a version", "2.1.335"))
})

test("VS-8: a lasting yes never carries a mode: a suggestion to switch to skip-asking (or any mode) is never offered, and no answer sets one", () => {
  const input = { command: "pytest -x", description: "Stop at the first red one" }
  const suggestions = [
    { type: "setMode", mode: "bypassPermissions", destination: "session" },
    { type: "setMode", mode: "acceptEdits", destination: "session" },
    { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pytest *" }], behavior: "allow", destination: "localSettings" },
  ]
  const offers = claudeRuleOffers("Bash", input, suggestions as any)
  assert.equal(offers.length, 1)
  assert.ok(!JSON.stringify(offers).includes("bypass"))
  const onlyModes = claudeRuleOffers("Bash", input, suggestions.slice(0, 2) as any)
  assert.equal(onlyModes.length, 0)
  assert.deepEqual(aboutTool(frame(), "Bash", { kind: "run", command: "pytest -x" }, { ruleOffers: onlyModes, digestOf: input }).answers, ["allow_once", "refuse"])
  const ask = aboutTool(frame(), "Bash", { kind: "run", command: "pytest -x" }, { ruleOffers: offers, digestOf: input })
  for (const reply of [{ kind: "allow_once" }, { kind: "allow_always", rule: "Bash(pytest *)", scope: "everywhere" }, { kind: "refuse" }] as const) {
    const out = JSON.stringify(hookAnswerFor(ask, input, reply as any))
    assert.ok(!/setMode|bypassPermissions|acceptEdits/.test(out), out)
  }
})

test("the reason an agent had to ask: only a directory outside the working folder and every added folder is a reason; inside, unknown folder or none says nothing", () => {
  const dirs = (...d: string[]) => [{ type: "addDirectories", directories: d, destination: "session" }]
  // The working folder or inside it, with or without a trailing slash or a relative path: no reason.
  assert.equal(claudeWhy(dirs("/w/orchard/"), "/w/orchard"), undefined)
  assert.equal(claudeWhy(dirs("/w/orchard/trees/old"), "/w/orchard"), undefined)
  assert.equal(claudeWhy(dirs("trees"), "/w/orchard"), undefined)
  // A sibling whose name only starts the same is outside.
  assert.deepEqual(claudeWhy(dirs("/w/orchard-old"), "/w/orchard")?.text, "It reaches outside the folders it may use (/w/orchard-old).")
  // A folder already added to the session (or inside one) is not outside.
  assert.equal(claudeWhy(dirs("/w/shed/tools"), "/w/orchard", ["/w/shed"]), undefined)
  // The first directory that is really outside is the one named.
  assert.equal(claudeWhy(dirs("/w/orchard", "/w/shed", "/w/barn"), "/w/orchard", ["/w/shed"])?.text, "It reaches outside the folders it may use (/w/barn).")
  // The working folder not known: nothing is known to be outside.
  assert.equal(claudeWhy(dirs("/w/shed"), undefined), undefined)
  // No suggestions, or none of addDirectories.
  assert.equal(claudeWhy(undefined, "/w/orchard"), undefined)
  assert.equal(claudeWhy([], "/w/orchard"), undefined)
  assert.equal(claudeWhy([{ type: "setMode", mode: "acceptEdits", destination: "session" }], "/w/orchard"), undefined)
})

test("TS-151: a command about a file whose name is no UTF-8 is still asked about, said to be shown another way than it is, and gives no lasting rule", () => {
  const command = "rm caf\udcff.txt"
  const offers = [{ rule: `Bash(${command})`, wider: [], narrower: [], scopes: ["session" as const] }, { rule: "Bash(rm *)", wider: [], narrower: [], scopes: ["session" as const] }]
  const ask = aboutTool(frame(), "Bash", { kind: "run", command }, { ruleOffers: offers, digestOf: { command } })
  assert.deepEqual([ask.cleaned, ask.short.text, ask.ruleOffers.map((r) => r.rule), ask.digest], [true, "rm caf⟨U+DCFF⟩.txt", ["Bash(rm *)"], digestOf({ command })])
  const session = (JSON.parse(JSON.stringify(loadSample("session_changed").value)) as { session: SessionSummary }).session
  const sent = JSON.parse(writeWhole({ type: "session_changed", seq: 1, session: { ...session, id: "s1", state: { kind: "asks_you", by: "ask" }, asks: [ask] } } as unknown as ServerEvent, writeEvent))
  assert.equal(sent.session.asks[0].action.command, "rm caf\ufffd.txt")
})
