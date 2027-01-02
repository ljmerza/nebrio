/**
 * What a step in the chat says of itself. A refusal is told by the agent's own mark and never by words a tool gave
 * back; a step that reads, edits or writes says its file, whole.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { ChatEntry } from "../../codec/src/index.ts"
import type { ConversationAt } from "../src/said.ts"
import { ConversationFiles } from "../src/conversations.ts"
import { assertReadable, FakeTime, plain, readGrowing, readWhole, tempDir } from "./helpers.ts"
import { Claude, Codex, put } from "./work-lines.ts"

type Tool = Extract<ChatEntry, { kind: "tool" }>

async function tools(agent: ConversationAt["agent"], lines: unknown[], o: { helper?: boolean } = {}): Promise<Tool[]> {
  const t = await tempDir("steps")
  try {
    const at = put(t.dir, agent, lines)
    const entries = (await readWhole(at, o)).deriver.entries()
    assertReadable(entries)
    // Whichever way it arrives, the same.
    const bytes = fs.readFileSync(at.path)
    assert.deepEqual(plain((await readGrowing({ ...at, path: path.join(t.dir, "grow.jsonl") }, bytes, 97, o)).deriver.entries()), plain(entries))
    return entries.filter((e): e is Tool => e.kind === "tool")
  } finally {
    await t.cleanup()
  }
}
const how = (e: Tool): string => `${e.state}${e.failure ? ` !${e.failure.text}` : ""}`

const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."
const DENIED = "Permission for this action was denied by the Claude Code auto mode classifier. Reason: no."
const SKIPPED = "[Tool call skipped: the turn paused before this call ran. Nothing refused it and it had no effects; re-run it if still needed.]"

// ---------------------------------------------------------------- refusals

test("Claude Code: a refusal is told by the agent's own mark, whichever of its fields holds it", async () => {
  const c = new Claude().person("go", 0)
  const b = (id: string, s: number) => c.call(id, "Bash", { command: "rm x" }, s)
  b("a", 1).result("a", 2, NO, "User rejected tool use", { error: true, line: { toolDenialKind: "user-rejected", toolDenialBeforeRun: true } })
  b("b", 3).result("b", 4, "Permission to use Bash has been denied because …", "Error: …", { error: true, line: { toolDenialKind: "permission-rule" } })
  b("c", 5).result("c", 6, "words of a newer version", "Error: words of a newer version", { error: true, line: { toolDenialKind: "some-newer-kind" } })
  b("d", 7).result("d", 8, "no", "Error: no", { error: true, line: { permissionDecision: { decision: "reject", source: "hook" } } })
  // An older version has no such field, but writes the program's own form of the answer.
  b("e", 9).result("e", 10, NO, "User rejected tool use", { error: true })
  // Skipped: it never was a step.
  b("f", 11).result("f", 12, SKIPPED, SKIPPED, { error: true, line: { toolDenialKind: "cancelled" } })
  assert.deepEqual((await tools("claude_code", c.lines)).map(how), Array(5).fill("failed !Refused"))
})

test("Claude Code: the words of a refusal or a skip in what a command or an MCP server gave back refuse and hide nothing", async () => {
  const c = new Claude().person("go", 0)
  const ok = { stdout: NO, stderr: "", interrupted: false }
  c.call("a", "Bash", { command: "cat notes" }, 1).result("a", 2, NO, ok)
  c.call("b", "Bash", { command: "cat notes" }, 3).result("b", 4, DENIED, { ...ok, stdout: DENIED })
  c.call("c", "Bash", { command: "cat notes; false" }, 5).result("c", 6, `Exit code 1\n${NO}`, `Error: Exit code 1\n${NO}`, { error: true })
  // An MCP server's answer is its own from the first letter on, an error too.
  c.call("d", "mcp__x__y", {}, 7).result("d", 8, NO, [{ type: "text", text: NO }])
  c.call("e", "mcp__x__y", {}, 9).result("e", 10, NO, `Error: ${NO}`, { error: true })
  c.call("f", "mcp__x__y", {}, 11).result("f", 12, "User rejected tool use", "User rejected tool use", { error: true })
  c.call("g", "mcp__x__y", {}, 13).result("g", 14, SKIPPED, [{ type: "text", text: SKIPPED }])
  c.call("h", "mcp__x__y", {}, 15).result("h", 16, SKIPPED, `Error: ${SKIPPED}`, { error: true })
  // Let through by a hook: that decision is no refusal.
  c.call("i", "Bash", { command: "ls" }, 17).result("i", 18, "x", { ...ok, stdout: "x" }, { line: { permissionDecision: { decision: "accept", source: "hook" } } })
  const got = await tools("claude_code", c.lines)
  assert.deepEqual(got.map((e) => e.state), ["succeeded", "succeeded", "failed", "succeeded", "failed", "failed", "succeeded", "failed", "succeeded"])
  for (const e of got) assert.notEqual(e.failure?.text, "Refused")
})

test("an MCP server's words of a refusal take nothing off the time the agent worked", async () => {
  const t = await tempDir("steps-time")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const turn = (name: string, line?: Record<string, unknown>) => new Claude().person("go", 0).call("a", name, {}, 10).result("a", 70, NO, "Error: x", { error: true, line }).interrupted(80).lines
    const seconds = async (lines: unknown[]) => (await files.lookWork(put(t.dir, "claude_code", lines)))!.times.agentSeconds
    assert.equal(await seconds(turn("mcp__x__y")), 80)
    assert.equal(await seconds(turn("mcp__x__y", { toolDenialKind: "user-rejected" })), 20, "a real one was waiting")
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("Codex: a refusal is told by its status or Codex's own words in an output's place, never by words within one", async () => {
  const x = new Codex().meta().start(0)
  const run = (id: string, out: string, s: number) => x.exec(id, { cmd: "cat trap" }, s).out(id, out, s + 1)
  run("a", 'exec_command failed: CreateProcess { message: "Rejected(\\"rejected by user\\")" }', 1)
  x.patch("b", "*** Update File: b.ts\n@@\n-a\n+b", 3).patchOut("b", "patch rejected: rejected by user", 4)
  x.item(5, { type: "CommandExecution", id: "c", command: ["ls"], status: "declined" })
  x.item(6, { type: "FileChange", id: "d", status: "declined", changes: { "/w/kite/e.ts": { type: "delete", content: "" } } })
  x.patch("e", "*** Update File: b.ts\n@@\n-a\n+b", 7).ev(8, { type: "patch_apply_end", call_id: "e", success: false, status: "declined", changes: {} })
  const no = await tools("codex", x.lines)
  assert.deepEqual(no.map(how), Array(5).fill("failed !Refused"))

  const y = new Codex().meta().start(0)
  const say = (id: string, out: string, s: number) => y.exec(id, { cmd: "cat trap" }, s).out(id, out, s + 1)
  say("a", 'Exit code: 0\nWall time: 1 seconds\nOutput:\nrejected by user\nRejected("x")', 1)
  say("b", "Wall time: 1 seconds\nProcess exited with code 0\nOutput:\naborted by user\ndeclined by user", 3)
  say("c", "the change was declined by user 5", 5)
  y.fn("d", "weather__today", {}, 7).out("d", 'exec_command failed: "Rejected(1)"', 8)
  y.fn("e", "request_user_input", { questions: [{ question: "Why?" }] }, 9).out("e", JSON.stringify({ answers: { q: { answers: ["it was rejected by user"] } } }), 10)
  const yes = await tools("codex", y.lines)
  assert.deepEqual(yes.map((e) => e.state), Array(4).fill("succeeded"))
  // Cut off is still cut off, where Codex says so itself.
  const z = new Codex().meta().start(0).exec("a", { cmd: "sleep 9" }, 1).out("a", "Wall time: 5.6 seconds\naborted by user", 6).patch("b", "*** Add File: q\n+a", 7).patchOut("b", "aborted by user after 1.8s", 8)
  assert.deepEqual((await tools("codex", z.lines)).map((e) => e.state), ["stopped", "stopped"])
})

// ---------------------------------------------------------------- a step's file

test("chat.page.answer~file-named: a step that reads, edits or writes says its file, whole; the entry is the sample's", async () => {
  const sample = JSON.parse(fs.readFileSync(new URL("../../../contract/fixtures/chat.page.answer~file-named.json", import.meta.url), "utf8")).ok.entries[0] as Tool
  const c = new Claude()
  c.cwd = "/home/priya/code/choirbook"
  const file = "/home/priya/code/choirbook/notes/tuning.md"
  c.person("go", 0).call("r", "Read", { file_path: file }, 1).result("r", 1, "1\tx", { type: "text", file: { filePath: file, numLines: 80 } })
  c.edit("e", file, 2, 3)
  c.call("w", "Write", { file_path: "/tmp/new.txt", content: "a" }, 4).result("w", 5, "ok", { type: "create", filePath: "/tmp/new.txt", content: "a", structuredPatch: [] })
  c.call("n", "NotebookEdit", { notebook_path: "/w/n.ipynb" }, 6)
  c.call("b", "Bash", { command: `cat ${file}` }, 7).call("g", "Grep", { pattern: "x", path: file }, 8)
  const got = await tools("claude_code", c.lines)
  assert.deepEqual(got.map((e) => e.path), [file, file, "/tmp/new.txt", "/w/n.ipynb", undefined, undefined])
  const { id: _i, order: _o, at: _a, ...want } = sample
  // The sample leaves out how long the step took; the made-up file says it.
  const { id: _i2, order: _o2, at: _at, seconds, ...have } = got[0]!
  assert.equal(seconds, 0)
  assert.deepEqual(plain([have] as never), [want])
})

test("a step's file is taken from the folder it was named in, and left out where it can't be told or may not be named", async () => {
  const c = new Claude().person("go", 0)
  const read = (id: string, p: unknown, s: number) => c.call(id, "Read", { file_path: p }, s)
  read("a", "src/a.ts", 1)
  c.cwd = "/w/other"
  read("b", "src/a.ts", 2)
  read("c", "/w/x\u202Egpj.exe", 3)
  read("d", "/w/a\nb", 4)
  read("e", `/${"x".repeat(4096)}`, 5)
  read("f", { odd: 1 }, 6)
  read("g", "/home/priya/.claude/.credentials.json", 7)
  read("h", "/home/priya/.codex/auth.json", 8)
  read("i", `/w/token=${"abcd1234"}`, 9)
  // Long names with figures in them are names.
  read("j", "/w/2026-12-23-how-the-watering-counts-its-days.md", 10)
  read("k", "../b.ts", 11)
  const got = await tools("claude_code", c.lines)
  assert.deepEqual(got.map((e) => e.path), [
    "/w/orchard/src/a.ts", "/w/other/src/a.ts", undefined, undefined, undefined, undefined, undefined, undefined, undefined, "/w/2026-12-23-how-the-watering-counts-its-days.md", "/w/other/../b.ts",
  ])
})

test("Codex: each file of a patch is a step with its own path, from where it was made; a picture looked at has one too", async () => {
  const x = new Codex().meta().start(0)
  x.patch("a", "*** Update File: src/a.ts\n@@\n-a\n+b\n*** Add File: /tmp/b.ts\n+x\n*** Update File: c.ts\n*** Move to: d.ts\n@@\n-a\n+b", 1)
  x.add("turn_context", 2, { cwd: "/w/moved" })
  x.patch("b", "*** Delete File: e.ts", 3)
  x.fn("c", "view_image", { path: "shot.png" }, 4)
  x.item(5, { type: "FileChange", id: "d", status: "completed", changes: { "/w/kite/f.ts": { type: "add", content: "x\n" }, "/w/kite/g.ts": { type: "update", unified_diff: "@@\n-a\n+b", move_path: "/w/kite/h.ts" } } })
  x.exec("e", { cmd: "ls" }, 6)
  assert.deepEqual((await tools("codex", x.lines)).map((e) => e.path), ["/w/kite/src/a.ts", "/tmp/b.ts", "/w/kite/d.ts", "/w/moved/e.ts", "/w/moved/shot.png", "/w/kite/f.ts", "/w/kite/h.ts", undefined])
})
