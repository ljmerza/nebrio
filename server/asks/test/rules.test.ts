/**
 * `session.rules` (PROTOCOL §6.5, SAFETY VS-21, AS-9): the rules in force, where each comes from and which count, read from the agent's own settings;
 * nothing else of those files goes out. The files here are made up; none of this computer's own is looked at.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { assertSameMeaning, loadSample, workedMs } from "../../codec/src/testing/index.ts"
import { whatIsWrong } from "../src/broken-json.ts"
import { NOT_READ_MAX, RULES_SHOWN_MAX, SETTINGS_FILE_MAX } from "../src/numbers.ts"
import type { RuleFiles } from "../src/ports.ts"
import { hook } from "./helpers/hook-events.ts"
import { makeRig, type Rig } from "./helpers/rig.ts"
import { CodexStandIn, refusal, until } from "./helpers/world.ts"

const SID = "6b1f0e2a-choirbook"
const LIMITS = { timeout: 60_000 }

interface World {
  rig: Rig
  at: { managed: string; user: string; project: string; local: string; handedIn: string }
  write(file: string, content: unknown): void
  rules(sessionId?: string): Promise<{ rules: any[]; managedOnly: boolean; looksAllowedIn: string[]; notRead?: { path: string; from: string; says: string }[] }>
  codex: CodexStandIn
}
async function world(run: (w: World) => Promise<void>, files: (all: Required<RuleFiles>) => RuleFiles = (all) => all): Promise<void> {
  const codex = new CodexStandIn()
  let all!: Required<RuleFiles>
  const rig = await makeRig({ codex, ruleFiles: () => files(all) })
  all = { agentFolder: path.join(rig.dir, "home/.claude"), projectFolder: path.join(rig.dir, "choirbook"), handedIn: path.join(rig.dir, "handed.json") }
  rig.sessions.add(SID, { pid: 7 })
  try {
    await run({
      rig, codex,
      at: {
        managed: path.join(rig.dir, "managed/managed-settings.json"), user: path.join(all.agentFolder, "settings.json"), handedIn: all.handedIn,
        project: path.join(all.projectFolder, ".claude/settings.json"), local: path.join(all.projectFolder, ".claude/settings.local.json"),
      },
      write: (file, content) => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content))
      },
      rules: async (sessionId = SID) => (await rig.app.request("session.rules", { sessionId })).ok,
    })
  } finally {
    await rig.close()
  }
}
const brief = (rules: any[]) => rules.map((r) => [r.list, r.rule.text, r.from, ...(r.ignored ? [r.ignored] : [])])

test("AS-9: the sample's rules, from the files they stand in, with the secret in one of them covered", LIMITS, () => world(async ({ at, write, rules }) => {
  const like = (loadSample("session.rules.answer").value as any).ok
  write(at.managed, { allowManagedPermissionRulesOnly: true })
  write(at.project, { permissions: { allow: ["Bash(npm test *)"] } })
  write(at.user, { permissions: { deny: ["Bash(curl * -H 'Authorization: Bearer made-up-russet' *)"] } })
  const told = await rules()
  const [allow, deny] = [told.rules.find((r) => r.list === "allow"), told.rules.find((r) => r.list === "deny")]
  assertSameMeaning({ ...deny, path: like.rules[1].path }, like.rules[1])
  assertSameMeaning({ ...allow, path: like.rules[0].path }, like.rules[0])
  assert.deepEqual([allow.path, deny.path, told.managedOnly], [at.project, at.user, true])
  assert.ok(!JSON.stringify(told).includes("russet"))
}))

test("in the order in which they decide: never, ask, allow; in each the strongest source first; what doesn't count last", LIMITS, () => world(async ({ at, write, rules }) => {
  const of = (name: string) => ({ permissions: { allow: [`Read(${name})`], ask: [`Edit(${name})`], deny: [`Bash(${name} *)`] } })
  write(at.managed, of("managed"))
  write(path.join(path.dirname(at.managed), "managed-settings.d/20-b.json"), { permissions: { deny: ["Bash(b *)"] } })
  write(path.join(path.dirname(at.managed), "managed-settings.d/10-a.json"), { permissions: { deny: ["Bash(a *)"] } })
  write(path.join(path.dirname(at.managed), "managed-settings.d/.30-c.json"), { permissions: { deny: ["Bash(c *)"] } })
  write(at.user, { permissions: { ...of("user").permissions, allow: ["Bash(rm -rf /*", "Read(user)", 7, "mcp__shed__*"] } })
  write(at.project, of("project"))
  write(at.local, of("local"))
  write(at.handedIn, { permissions: { deny: ["Bash(handed *)"] } })
  const told = await rules()
  assert.deepEqual(brief(told.rules), [
    ["deny", "Bash(managed *)", "managed"], ["deny", "Bash(a *)", "managed"], ["deny", "Bash(b *)", "managed"], ["deny", "Bash(handed *)", "command_line"],
    ["deny", "Bash(local *)", "local"], ["deny", "Bash(project *)", "project"], ["deny", "Bash(user *)", "user"],
    ["ask", "Edit(managed)", "managed"], ["ask", "Edit(local)", "local"], ["ask", "Edit(project)", "project"], ["ask", "Edit(user)", "user"],
    ["allow", "Read(managed)", "managed"], ["allow", "Read(local)", "local"], ["allow", "Read(project)", "project"], ["allow", "Read(user)", "user"], ["allow", "mcp__shed__*", "user"],
    ["allow", "Bash(rm -rf /*", "user", "faulty"], ["allow", "7", "user", "faulty"],
  ])
  assert.equal(told.managedOnly, false)
  // The server's own file is no place to look something up in.
  assert.equal(told.rules.find((r) => r.from === "command_line").path, undefined)
}))

test("VS-21: only rules go out, and nothing of a file that is broken, no file, or too large; the others are told all the same", LIMITS, () => world(async ({ rig, at, write, rules }) => {
  write(at.user, { env: { SHED_KEY: "quincemark" }, hooks: { Stop: "quincemark" }, permissions: { defaultMode: "quincemark", additionalDirectories: ["/quincemark"], allow: ["Read"], deny: "quincemark" } })
  write(at.local, '{ "permissions": { "allow": ["Bash(quincemark)"] ')
  fs.mkdirSync(at.project, { recursive: true })
  write(at.handedIn, { permissions: { allow: ["Bash(quincemark)"] }, more: "x".repeat(SETTINGS_FILE_MAX) })
  // A pipe nobody writes into would never give an answer.
  fs.mkdirSync(path.dirname(at.managed), { recursive: true })
  execFileSync("mkfifo", [at.managed])
  const told = await rules()
  assert.deepEqual(brief(told.rules), [["allow", "Read", "user"]])
  assert.ok(!JSON.stringify(told).includes("quincemark") && !rig.log.text().includes("quincemark"))
  assert.equal(rig.log.lines.filter((l) => l.event === "settings_file_passed_over").length, 4)
  // The server's own file is no place to look something up in: only the log says that it couldn't be read.
  assert.deepEqual(told.notRead, [
    { path: at.managed, from: "managed", says: "This isn't an ordinary file, so its rules aren't shown here." },
    { path: at.local, from: "local", says: "A closing bracket is missing at the end, so nothing in this file counts." },
    { path: at.project, from: "project", says: "This isn't an ordinary file, so its rules aren't shown here." },
  ])
}))

test("the sample of a file that can't be read: named with the line and what is wrong there, the other rules told all the same; nothing is named that isn't there or holds nothing", LIMITS, () => world(async ({ at, write, rules }) => {
  const like = (loadSample("session.rules.answer~a-file-not-read").value as any).ok
  write(at.user, { permissions: { deny: ["Bash(curl * -H 'Authorization: Bearer made-up-russet' *)"] } })
  write(at.project, `{\n  "permissions": {\n    "allow": [\n${Array.from({ length: 11 }, (_, i) => `      "Read(${i})"${i === 10 ? "" : ","}\n`).join("")}      "Edit"\n    ]\n  }\n}\n`)
  write(at.local, " \n")
  const told = await rules()
  assertSameMeaning({ ...told, looksAllowedIn: like.looksAllowedIn, rules: [{ ...told.rules[0], path: like.rules[0].path }], notRead: [{ ...told.notRead![0], path: like.notRead[0].path }] }, like)
  assert.deepEqual([told.rules.length, told.notRead!.length, told.notRead![0]!.path], [1, 1, at.project])
  write(at.project, {})
  assert.ok(!("notRead" in (await rules())))
}))

test("VS-21: what is wrong in a file is said by its line and in words of ours, never in the file's", LIMITS, () => {
  const wrong: [string, string][] = [
    ['{\n"a": "pear" // pear\n}', "There is a comment in line 2"], ['{\n/* pear */ "a": 1}', "There is a comment in line 2"], ['{"a": [1,\n2,\n]}', "There is a comma too many in line 2"],
    ['{"a": 1,\n}', "There is a comma too many in line 1"], ['[1,\n,2]', "There is a comma too many in line 2"], ['{"a": 1\n\n"b": 2}', "A comma is missing in line 1"], ['{"a": [1\r\n{"b": 2}]}', "A comma is missing in line 1"],
    ['{"a"\n1}', "A colon is missing in line 1"], ['{"a":\n"pear\n}', "A quotation mark is missing in line 2"], ['{\npear: 1}', "A quotation mark is missing in line 2"], ['{"a": [1,\n2}', "The wrong bracket stands in line 2"],
    ['{"a": {"b": [1]}', "A closing bracket is missing at the end"], ['{"a": 1}\n}', "Something stands behind the end in line 2"], ['{"a":\npear}', "Something isn't written as it must be in line 2"],
    ['{"a": "\\p"}', "Something isn't written as it must be in line 1"], ["{\n'a': 1}", "Something isn't written as it must be in line 2"], ['{"a": 01}', "Something isn't written as it must be in line 1"],
    ['{"a":\n}', "Something isn't written as it must be in line 2"], ['{"a": "pe\tar"}', "Something isn't written as it must be in line 1"], ["\n\npear", "Something isn't written as it must be in line 3"],
  ]
  for (const [text, says] of wrong) {
    assert.throws(() => JSON.parse(text), text)
    assert.equal(whatIsWrong(text), says, text)
  }
  // However deep or long, it is looked through at once, and something is always said.
  const from = workedMs()
  for (const text of ["[".repeat(SETTINGS_FILE_MAX), '"'.repeat(SETTINGS_FILE_MAX - 1), "\\".repeat(SETTINGS_FILE_MAX), `[${"1,".repeat(SETTINGS_FILE_MAX / 2)}`]) assert.ok(whatIsWrong(text).length < 100)
  assert.ok(workedMs() - from < 1_000)
  // Half of a good file, cut anywhere, is broken in a way that has a name.
  const good = JSON.stringify({ a: [1, -2.5e3, true, null, "p\\\"\u00e9"], b: { c: {} } }, null, 1)
  for (let i = 1; i < good.length; i++) assert.match(whatIsWrong(good.slice(0, i)), /^[A-Z][a-z' ]+( in line \d+)?$/)
})

test("a file that holds no settings, is too large, or can't be opened is named, too; one that is two sources' once; twenty at most, the strongest first", LIMITS, async () => {
  await world(async ({ at, write, rules }) => {
    write(at.project, "[]")
    write(at.local, { more: "x".repeat(SETTINGS_FILE_MAX) })
    fs.mkdirSync(path.dirname(at.user), { recursive: true })
    fs.symlinkSync("settings.json", at.user)
    assert.deepEqual((await rules()).notRead, [
      { path: at.local, from: "local", says: "This file is larger than the server looks through, so its rules aren't shown here." },
      { path: at.project, from: "project", says: "This file holds no settings, so nothing in it counts." },
      { path: at.user, from: "user", says: "The server couldn't open this file, so its rules aren't shown here." },
    ])
    // A link that leads nowhere is no file.
    fs.rmSync(at.user)
    fs.symlinkSync("nowhere.json", at.user)
    assert.equal((await rules()).notRead!.length, 2)
  })
  await world(async ({ at, write, rules, rig }) => {
    write(at.user, "{")
    for (let i = 10; i < 10 + NOT_READ_MAX; i++) write(path.join(path.dirname(at.managed), `managed-settings.d/${i}.json`), "{")
    const { notRead } = await rules()
    assert.equal(notRead!.length, NOT_READ_MAX)
    assert.ok(notRead!.every((n) => n.from === "managed"))
    assert.deepEqual(rig.log.lines.filter((l) => l.event === "settings_files_not_all_named").map((l) => l.count), [1])
  }, ({ agentFolder }) => ({ agentFolder, projectFolder: path.dirname(agentFolder) }))
})

test("a very long rule is told by its beginning, no half of a secret at the end of what was looked at; many of them don't hold the server up", LIMITS, () => world(async ({ at, write, rules }) => {
  // Covering what stands before it moves the place where the text is cut up into what is shown.
  const secrets = `ghp_${"madeup".repeat(5)} `.repeat(200)
  write(at.project, { permissions: { allow: Array.from({ length: 7 }, (_, i) => `Bash(${" ".repeat(i * 5)}${secrets})`) } })
  for (const { rule } of (await rules()).rules) {
    assert.ok(rule.cut && rule.covered)
    assert.doesNotMatch(rule.text, /ghp_|made/)
  }
  write(at.project, { permissions: { allow: [`Bash(${"-a".repeat(SETTINGS_FILE_MAX / 2 - 100)})`] } })
  // The processor's time, not the clock's: what else the computer does isn't counted.
  const spent = process.cpuUsage()
  assert.equal((await rules()).rules[0].rule.cut, true)
  write(at.project, { permissions: { allow: Array(20).fill(`Bash(${"-a".repeat(1_900)} ${"b ".repeat(1_000)})`) } })
  await rules()
  const { user, system } = process.cpuUsage(spent)
  assert.ok(user + system < 2_000_000, `${(user + system) / 1e6} s of work`)
}))

test("one that has less of its own is told only that; a file that is two sources' is read once; never more than an answer holds", LIMITS, async () => {
  await world(async ({ at, write, rules }) => {
    write(at.managed, { permissions: { deny: ["Edit"] } })
    write(at.user, { permissions: { allow: ["Read"] } })
    write(at.handedIn, { permissions: { deny: ["Bash(git push *)"] } })
    // An isolated one: neither the person's settings nor the computer's managed ones are in its container.
    assert.deepEqual(brief((await rules()).rules), [["deny", "Bash(git push *)", "command_line"]])
  }, ({ handedIn }) => ({ handedIn }))
  await world(async ({ at, write, rules }) => {
    write(at.user, { permissions: { allow: ["Read"] } })
    assert.deepEqual(brief((await rules()).rules), [["allow", "Read", "project"]])
  }, ({ agentFolder }) => ({ agentFolder, projectFolder: path.dirname(agentFolder) }))
  await world(async ({ at, write, rules }) => {
    write(at.user, { permissions: { allow: Array.from({ length: RULES_SHOWN_MAX + 1 }, (_, i) => `Read(${i})`) } })
    const told = await rules()
    assert.equal(told.rules.length, RULES_SHOWN_MAX)
    assert.ok(told.rules.every((r) => r.from === "project"))
  }, ({ agentFolder }) => ({ agentFolder, projectFolder: path.dirname(agentFolder) }))
})

test("a rule agreed to for this session alone is in force until it ends or is begun anew; one the agent wrote into a file is told from there", LIMITS, () => world(async ({ rig, rules }) => {
  const agree = async (scope: string) => {
    const call = rig.claude.call(hook("PermissionRequest", SID, "Bash"))
    await until(() => rig.sessions.get(SID)!.summary.asks.length === 1)
    const [ask] = rig.sessions.get(SID)!.summary.asks as any[]
    assert.ok((await rig.app.request("ask.answer", { sessionId: SID, askId: ask.id, digest: ask.digest, reply: { kind: "allow_always", rule: "Bash(rm *)", scope }, via: "app" })).ok)
    await call.answer
  }
  await agree("project")
  assert.deepEqual((await rules()).rules, [])
  for (const end of [hook("SessionEnd", SID), hook("SessionStart", SID, undefined, { source: "resume" })]) {
    await agree("session")
    await agree("session")
    // Another caution ends the look-ups, not the agent's own rules.
    rig.sessions.set(SID, (_k, s) => (s.caution = s.caution === "plan_first" ? "ask" : "plan_first"))
    assert.deepEqual(brief((await rules()).rules), [["allow", "Bash(rm *)", "session"]])
    await rig.claude.send(end)
    assert.deepEqual((await rules()).rules, [])
  }
}))

test("Codex has no such files: only what was agreed to for the session, while it is driven; a session that isn't there: gone, moved", LIMITS, () => world(async ({ rig, codex, at, write, rules }) => {
  write(at.user, { permissions: { allow: ["Read"] } })
  codex.driven.add("cx")
  rig.sessions.add("cx", { agent: "codex", pid: 5 })
  rig.server.desk.agentAsked({ agent: "codex", sessionId: "cx", callId: "c1", at: rig.clock.now(), kind: "run", command: "cargo test" }, () => {})
  const [ask] = rig.sessions.get("cx")!.summary.asks as any[]
  await rig.app.request("ask.answer", { sessionId: "cx", askId: ask.id, digest: ask.digest, reply: { kind: "allow_always", rule: "cargo test", scope: "session" }, via: "app" })
  assert.deepEqual(brief((await rules("cx")).rules), [["allow", "cargo test", "session"]])
  codex.driven.delete("cx")
  rig.sessions.set("cx", (k) => delete k.pid)
  assert.deepEqual((await rules("cx")).rules, [])
  assert.equal(refusal(await rig.app.request("session.rules", { sessionId: "nobody" })).cause, "gone")
  rig.sessions.moves.set("old", { to: SID, how: "went_back", old: "gone", at: 1 })
  assert.equal(refusal(await rig.app.request("session.rules", { sessionId: "old" })).cause, "moved")
}))

test("this part answers its own requests, each once, and no other part's", LIMITS, () => world(async ({ rig }) => {
  assert.deepEqual(Object.keys(rig.server.handlers).sort(), [
    "ask.allow_many", "ask.answer", "menu.choose", "message.send", "queue.change", "queue.hold", "queue.release", "queue.remove", "refused.dismiss", "refused.let_through", "refused.list",
    "session.rules", "session.stop",
  ])
}))
