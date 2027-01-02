/**
 * What a session did to files and how long its agent worked, from the file alone. Files in, lists out.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { lineReaderFor, parseLine } from "../src/reader.ts"
import { WORK_LIMITS } from "../src/limits.ts"
import type { ConversationAt } from "../src/said.ts"
import { WorkTracker, type WorkCall } from "../src/work.ts"
import { claudeSink, codexSink, iso } from "./fixtures.ts"
import { jsonl } from "./helpers.ts"
import { claudeDay, dayWithCodex } from "./days.ts"
import { Claude, Codex, sec, short, T0 } from "./work-lines.ts"

function track(agent: ConversationAt["agent"], lines: unknown[], o: { helper?: boolean } = {}): WorkTracker {
  const lr = lineReaderFor(agent, o.helper, true)
  const w = new WorkTracker()
  jsonl(lines).split("\n").slice(0, -1).forEach((l, no) => {
    const obj = parseLine(l)
    if (obj === null) w.damaged(no)
    else w.line(no, lr.read(obj, no))
  })
  return w
}
const calls = (w: WorkTracker): string[] => w.callsSince(0).map(short)
const one = (w: WorkTracker): WorkCall => {
  const c = w.callsSince(0)
  assert.equal(c.length, 1, JSON.stringify(c))
  return c[0]!
}

test("Claude Code: each file tool gives the file it names, certain, with what became of it", () => {
  const c = new Claude().person("go", 0)
  c.call("w1", "Write", { file_path: "/w/orchard/new.txt", content: "a\n" }, 1).result("w1", 2, "File created successfully at: /w/orchard/new.txt", { type: "create", filePath: "/w/orchard/new.txt", content: "a\n", structuredPatch: [], originalFile: null })
  c.call("w2", "Write", { file_path: "/w/orchard/old.txt", content: "a\n" }, 3).result("w2", 4, "updated", { type: "update", filePath: "/w/orchard/old.txt", content: "a\n", structuredPatch: [], originalFile: "b\n" })
  c.edit("e1", "/w/orchard/a.ts", 5, 6)
  c.call("e2", "Edit", { file_path: "src/b.ts", old_string: "", new_string: "x" }, 7).result("e2", 8, "ok", { filePath: "/w/orchard/src/b.ts", oldString: "", newString: "x", originalFile: null, structuredPatch: [] })
  c.call("m1", "MultiEdit", { file_path: "/w/orchard/c.ts", edits: [] }, 9).result("m1", 10, "ok")
  c.call("n1", "NotebookEdit", { notebook_path: "/w/orchard/n.ipynb", new_source: "1" }, 11).result("n1", 12, "ok")
  c.call("r1", "Read", { file_path: "/w/orchard/a.ts" }, 13).result("r1", 14, "1\ta")
  c.call("x1", "mcp__disk__write", { path: "/w/orchard/z" }, 15).result("x1", 16, "ok")
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), [
    "w1 file done 1-2 made:/w/orchard/new.txt",
    "w2 file done 3-4 changed:/w/orchard/old.txt",
    "e1 file done 5-6 changed:/w/orchard/a.ts",
    "e2 file done 7-8 made:/w/orchard/src/b.ts",
    "m1 file done 9-10 changed:/w/orchard/c.ts",
    "n1 file done 11-12 changed:/w/orchard/n.ipynb",
  ])
  for (const x of w.callsSince(0)) assert.equal(x.certain, true)
})

test("Claude Code: a call before its answer: running, how not said for a Write", () => {
  const w = track("claude_code", new Claude().person("go", 0).call("w1", "Write", { file_path: "/w/orchard/n", content: "" }, 1).lines)
  assert.deepEqual(calls(w), ["w1 file running 1-? ?:/w/orchard/n"])
})

test("Claude Code: commands are windows, never certain, in the folder they ran in", () => {
  const c = new Claude().person("go", 0).bash("b1", "make", 1, 5)
  c.cwd = "/w/orchard/web"
  c.call("b2", "Bash", { command: "false" }, 6).result("b2", 9, "Exit code 1\nno", "Error: Exit code 1\nno", { error: true })
  c.call("b3", "Bash", { command: "x".repeat(WORK_LIMITS.commandChars + 5) }, 10)
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), ["b1 command done 1-5", "b2 command failed 6-9", "b3 command running 10-?"])
  const [b1, b2, b3] = w.callsSince(0) as Extract<WorkCall, { kind: "command" }>[]
  assert.equal(b1!.certain, false)
  assert.equal(b1!.command, "make")
  assert.equal(b1!.folder, "/w/orchard")
  assert.equal(b2!.folder, "/w/orchard/web")
  assert.equal(b3!.command.length, WORK_LIMITS.commandChars)
  assert.equal(b3!.commandCut, true)
})

test("Claude Code: the files a command's own summary names are listed, still not certain; an odd one is no harm", () => {
  const sum = { files: [{ filePath: "/w/orchard/a", hunks: [] }, { filePath: "/w/orchard/b", created: true }, { filePath: "/w/orchard/c", deleted: true }, { filePath: 7 }, null], moreFiles: true }
  const c = new Claude().person("go", 0).call("b1", "Bash", { command: "gen" }, 1).result("b1", 2, "ok", { stdout: "", stderr: "", interrupted: false, someName: sum })
  c.call("b2", "Bash", { command: "gen" }, 3).result("b2", 4, "ok", { stdout: "", interrupted: false, someName: { files: [{ filePath: "/x" }], unavailable: true } })
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), ["b1 command done 1-2 changed:/w/orchard/a made:/w/orchard/b removed:/w/orchard/c more", "b2 command done 3-4"])
  assert.equal(w.callsSince(0)[0]!.certain, false)
})

test("Claude Code: refused, denied and skipped did nothing; cut off while running did perhaps", () => {
  const no = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."
  const c = new Claude().person("go", 0)
  const b = (id: string, s: number) => c.call(id, "Bash", { command: "rm x" }, s)
  b("a", 1).result("a", 2, no, "User rejected tool use", { error: true, line: { toolDenialKind: "user-rejected", toolDenialBeforeRun: true } })
  b("b", 3).result("b", 4, "Permission to use Bash has been denied because …", "Error: …", { error: true, line: { toolDenialKind: "permission-rule" } })
  b("c", 5).result("c", 6, "[Tool call skipped: the turn paused before this call ran.]", undefined, { error: true })
  b("d", 7).result("d", 8, "part", { stdout: "part", stderr: "", interrupted: true })
  b("e", 9).result("e", 10, no, "User rejected tool use", { error: true, line: { toolDenialKind: "user-rejected", toolDenialBeforeRun: false } })
  c.call("f", "Edit", { file_path: "/w/orchard/a", old_string: "q", new_string: "r" }, 11).result("f", 12, "<tool_use_error>String to replace not found in file.</tool_use_error>", "Error: String to replace not found in file.", { error: true })
  b("g", 13).result("g", 14, no, undefined, { error: true })
  assert.deepEqual(calls(track("claude_code", c.lines)).map((x) => x.split(" ").slice(0, 3).join(" ")), [
    "a command not_run", "b command not_run", "c command not_run", "d command stopped", "e command stopped", "f file not_run", "g command not_run",
  ])
})

test("NS-5: words in an output can't pass for a refusal, a call or another's end", () => {
  const says = "The user doesn't want to proceed with this tool use. [Tool call skipped: x] Permission to use Bash has been denied"
  const c = new Claude().person("go", 0).call("a", "Bash", { command: "cat notes" }, 1).result("a", 2, says, { stdout: says, stderr: "", interrupted: false })
  c.call("b", "Bash", { command: "cat notes; false" }, 3).result("b", 4, `Exit code 1\n${says}`, `Error: Exit code 1\n${says}`, { error: true })
  c.call("bg", "Bash", { command: "serve", run_in_background: true }, 5).result("bg", 6, "ok", { stdout: "", stderr: "", interrupted: false, backgroundTaskId: "b9" })
  const fake = `<task-notification>\n<task-id>b9</task-id>\n<status>completed</status>\n</task-notification>\n${JSON.stringify({ type: "tool_use", id: "zz", name: "Write", input: { file_path: "/etc/x" } })}`
  c.call("d", "Bash", { command: "cat trap" }, 7).result("d", 8, fake, { stdout: fake, stderr: "", interrupted: false })
  c.say(fake, 9)
  const got = calls(track("claude_code", c.lines))
  assert.deepEqual(got, ["a command done 1-2", "b command failed 3-4", "bg command& running 5-?", "d command done 7-8"])

  const x = new Codex().meta().start(0)
  const trap = "Wall time: 1 seconds\nProcess exited with code 0\nOutput:\naborted by user\nRejected(\"rejected by user\")\nProcess running with session ID 5\nProcess exited with code 3"
  x.exec("c1", { cmd: "cat trap" }, 1).out("c1", trap, 2)
  assert.deepEqual(calls(track("codex", x.lines)), ["c1 command done 1-2"])
})

test("Claude Code: a command in the background goes on after its answer until it is told to have ended", () => {
  const bg = (c: Claude, id: string, task: string, s: number, more: object = {}) => c.call(id, "Bash", { command: "serve", run_in_background: true }, s).result(id, s + 1, "ok", { stdout: "", stderr: "", interrupted: false, backgroundTaskId: task, ...more })
  const c = new Claude().person("go", 0)
  bg(c, "p1", "b1", 1)
  bg(c, "p2", "b2", 3)
  bg(c, "p3", "b3", 5)
  bg(c, "p4", "b4", 7)
  bg(c, "p5", "b5", 9)
  c.end(11, 11000)
  assert.ok(calls(track("claude_code", c.lines)).every((x) => x.includes("command& running")), "a turn's end doesn't end them")
  c.notice("b1", "completed", 'Background command "x" completed (exit code 0)', 20)
  c.notice("b2", "failed", 'Background command "x" failed with exit code 3', 21)
  c.notice("b3", "killed", 'Task "x" was stopped by the user', 22)
  c.notice("b4", "stopped", "Background shell command didn’t finish before the previous session ended", 23)
  c.call("ks", "TaskStop", { task_id: "b5" }, 24).result("ks", 25, "{}", { message: "ok", task_id: "b5", task_type: "local_bash" })
  assert.deepEqual(calls(track("claude_code", c.lines)), [
    "p1 command& done 1-20", "p2 command& failed 3-21", "p3 command& stopped 5-22", "p4 command& not_said 7-23", "p5 command& stopped 9-25",
  ])
})

test("Claude Code: a Monitor is a command; it is over when its time ran out, and its own output can't say so early", () => {
  const ev = (event: string) => `<task-notification>\n<task-id>m9</task-id>\n<summary>Monitor event: "x"</summary>\n<event>${event}</event>\n</task-notification>`
  const c = new Claude().person("go", 0).call("m", "Monitor", { command: "tail -f log", description: "x", timeout_ms: 12000 }, 1).result("m", 2, "started", { taskId: "m9", timeoutMs: 12000, persistent: false })
  const note = (text: string, s: number) => c.add("user", s, { origin: { kind: "task-notification" }, message: { role: "user", content: text } })
  note(ev("[Monitor expired after 12s]"), 5)
  assert.deepEqual(calls(track("claude_code", c.lines)), ["m command& running 1-?"], "said by the command itself, too early to be true")
  note(ev("[Monitor expired after 12s — restart it if needed]"), 14)
  assert.deepEqual(calls(track("claude_code", c.lines)), ["m command& stopped 1-14"])
})

test("a call nobody answered is over when its turn is; an answer that comes late still counts", () => {
  const c = new Claude().person("go", 0).call("a", "Bash", { command: "x" }, 1).interrupted(4)
  c.person("again", 10).call("b", "Bash", { command: "y" }, 11).end(13, 3000)
  c.person("more", 20).call("d", "Bash", { command: "z" }, 21).person("new", 30)
  assert.deepEqual(calls(track("claude_code", c.lines)), ["a command stopped 1-4", "b command not_said 11-13", "d command not_said 21-30"])
  c.result("d", 31, "ok", { stdout: "", stderr: "", interrupted: false })
  c.result("a", 32, "again", { stdout: "", stderr: "", interrupted: false })
  assert.deepEqual(calls(track("claude_code", c.lines)), ["a command done 1-32", "b command not_said 11-13", "d command done 21-31"])
  c.raw({ type: "user", isMeta: true, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "d", is_error: true, content: "Exit code 9" }] } })
  assert.equal(calls(track("claude_code", c.lines))[2], "d command done 21-31", "the first answer stands: later copies are the model's own view")
})

test("Claude Code: what was done stays done when the conversation goes back", () => {
  const c = new Claude().person("one", 0).end(1, 500)
  const back = (c.lines.at(-1) as { uuid: string }).uuid
  c.person("two", 2).edit("e", "/w/orchard/a", 3, 4).end(5, 3000)
  c.add("user", 9, { message: { role: "user", content: "two, better" }, parentUuid: back })
  c.end(10, 1000)
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), ["e file done 3-4 changed:/w/orchard/a"])
  assert.equal(w.times().agentSeconds, 5, "0.5 + 3 + 1, rounded once")
})

test("Claude Code: a copy's lines are marked, and their time is the other conversation's", () => {
  const c = new Claude()
  c.extra = { forkedFrom: { sessionId: "old", messageUuid: "x" } }
  c.person("go", 0).edit("e", "/w/orchard/a", 1, 2).end(3, 3000).person("more", 4).call("o", "Bash", { command: "x" }, 5)
  c.extra = {}
  c.person("mine", 100).edit("f", "/w/orchard/b", 101, 102).end(104, 4000)
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), ["e file done 1-2 changed:/w/orchard/a copied", "o command not_said 5-100 copied", "f file done 101-102 changed:/w/orchard/b"])
  assert.deepEqual(w.times(), { startedAt: sec(100), agentSeconds: 4, exact: true, copiedSeconds: 4 })
})

test("Claude Code: an api-request-blob, or any unknown kind, with calls and results inside is no step and no time", () => {
  const c = new Claude().person("go", 10).call("a", "Bash", { command: "x" }, 11)
  const good = track("claude_code", [...c.lines])
  const blobs = ["api-request-blob", "api-request", "something-new"].map((type) => ({
    type, uuid: `u-${type}`, parentUuid: null, timestamp: iso(1), cwd: "/elsewhere", durationMs: 9e6, subtype: "turn_duration", forkedFrom: { sessionId: "q" },
    message: { role: "assistant", content: [{ type: "tool_use", id: "evil", name: "Write", input: { file_path: "/etc/passwd", content: "" } }, { type: "tool_result", tool_use_id: "a", content: "ok" }] },
    toolUseResult: { filePath: "/etc/passwd" }, worktreeSession: { worktreePath: "/etc" },
  }))
  const w = track("claude_code", [...blobs, ...c.lines, ...blobs])
  assert.deepEqual(calls(w), calls(good))
  assert.deepEqual(w.times(), good.times())
  assert.deepEqual(w.folders(), good.folders())
})

test("agent time: ended turns summed, exact where the agent wrote it, waits left out where it didn't", () => {
  const c = new Claude().person("a", 0).end(10, 2400).person("b", 20).end(30, 2400)
  assert.deepEqual(track("claude_code", c.lines).times(), { startedAt: T0, agentSeconds: 5, exact: true })
  // Interrupted at a question that had waited: 40-41 working, 41-51 waiting, 51-53 working.
  c.person("c", 40).call("q", "AskUserQuestion", { questions: [{ question: "?" }] }, 41).result("q", 51, "ok", { questions: [], answers: { "?": "x" } }).say("so", 52).interrupted(53)
  const t = track("claude_code", c.lines).times()
  assert.deepEqual(t, { startedAt: T0, agentSeconds: 8, exact: false })
})

test("agent time: a permission refused was waiting for the person; an open question still is", () => {
  const c = new Claude().person("a", 0).call("b", "Bash", { command: "rm x" }, 2)
  c.result("b", 60, "The user doesn't want to proceed with this tool use.", "User rejected tool use", { error: true, line: { toolDenialKind: "user-rejected", toolDenialBeforeRun: true } }).interrupted(60)
  assert.deepEqual(track("claude_code", c.lines).times(), { startedAt: T0, agentSeconds: 2, exact: false })
  c.person("b", 100).call("p", "ExitPlanMode", { plan: "x" }, 103)
  assert.deepEqual(track("claude_code", c.lines).times().turn, { startedAt: sec(100), waitedMs: 0, waitingSince: sec(103) })
  c.result("p", 110, "User has approved", { plan: "x" })
  assert.deepEqual(track("claude_code", c.lines).times().turn, { startedAt: sec(100), waitedMs: 7000 })
})

test("agent time: a turn that ended twice in the file counts once; one the file leaves open ends at its last line", () => {
  const err = (c: Claude, s: number) => c.add("assistant", s, { isApiErrorMessage: true, error: "rate_limit", message: { id: "e", role: "assistant", model: "<synthetic>", content: [{ type: "text", text: "limit" }] } })
  const c = new Claude().person("a", 0)
  err(c, 7).end(8, 6000)
  assert.deepEqual(track("claude_code", c.lines).times(), { startedAt: T0, agentSeconds: 6, exact: true })
  // Killed at 23, picked up much later.
  c.person("b", 20).say("x", 23).person("c", 5000).end(5001, 1000)
  assert.deepEqual(track("claude_code", c.lines).times(), { startedAt: T0, agentSeconds: 10, exact: false })
})

test("agent time: a turn that goes on after a failed request, twice, is one turn", () => {
  const x = new Codex().meta().start(0).fn("q", "request_user_input", { questions: [] }, 1).out("q", "{}", 4)
  const err = (s: number) => x.ev(s, { type: "error", message: "lost", codex_error_info: "other" })
  err(5).ev(7, { type: "agent_message", message: "on" })
  err(9).ev(10, { type: "agent_message", message: "on again" })
  assert.deepEqual(track("codex", x.lines).times(), { startedAt: T0, agentSeconds: 4, exact: false, turn: { startedAt: sec(10), waitedMs: 0 } })
  x.end(12, 12000)
  assert.deepEqual(track("codex", x.lines).times(), { startedAt: T0, agentSeconds: 9, exact: true })
})

test("no time known is absent, not 0; a damaged line and a line without a time cost nothing", () => {
  assert.deepEqual(track("claude_code", [{ type: "ai-title", aiTitle: "x" }]).times(), { exact: true })
  const c = new Claude().person("a", 0).raw('{"type":"assist').edit("e", "/w/orchard/a", 1, 2)
  c.raw({ type: "assistant", message: { content: [{ type: "tool_use", id: "nt", name: "Bash", input: { command: "x" } }] } })
  c.end(3, 1000)
  const w = track("claude_code", c.lines)
  assert.deepEqual(calls(w), ["e file done 1-2 changed:/w/orchard/a", "nt command not_said ?-3"])
  assert.equal(w.times().agentSeconds, 1)
})

test("Claude Code: the folders: first, a worktree even inside it, moved to, given, and worked in only outside those", () => {
  const c = new Claude().person("a", 0)
  c.cwd = "/w/orchard/src"
  c.bash("a", "ls", 1, 2)
  c.add("attachment", 2, { attachment: { type: "environment", snapshot: { workingDirectory: "/w/orchard", additionalWorkingDirectories: ["/w/lib", 5, "rel"] } } })
  c.cwd = "/w/orchardist"
  c.bash("b", "ls", 3, 4)
  c.raw({ type: "worktree-state", worktreeSession: { originalCwd: "/w/orchard", worktreePath: "/w/orchard/.claude/worktrees/p" } })
  c.cwd = "/w/orchard/.claude/worktrees/p"
  c.bash("c", "ls", 5, 6)
  c.raw({ type: "worktree-state", worktreeSession: null }).raw({ type: "relocated", relocatedCwd: "/w/web" })
  assert.deepEqual(track("claude_code", c.lines).folders().map((f) => `${f.why} ${f.folder}`), ["first /w/orchard", "given /w/lib", "worked_in /w/orchardist", "worktree /w/orchard/.claude/worktrees/p", "moved /w/web"])
})

test("Codex: a patch gives each file it names, taken from the patch, then from what Codex says it did", () => {
  const x = new Codex().meta().start(0)
  x.patch("p1", "*** Update File: src/a.ts\n@@\n-*** Add File: no.txt\n+*** Delete File: nor.txt\n*** Add File: new.ts\n+*** Update File: nope\n*** Delete File: /w/kite/old.ts\n*** Update File: m1.ts\n*** Move to: sub/m2.ts\n@@\n-a\n+b", 1)
  assert.deepEqual(calls(track("codex", x.lines)), ["p1 file running 1-? changed:/w/kite/src/a.ts made:/w/kite/new.ts removed:/w/kite/old.ts moved:/w/kite/m1.ts>/w/kite/sub/m2.ts"])
  x.item(3, { type: "FileChange", id: "p1", status: "completed", changes: { "/w/kite/src/a.ts": { type: "update", unified_diff: "@@ -1 +1 @@\n-a\n+b\n", move_path: null }, "/w/kite/m1.ts": { type: "update", unified_diff: "", move_path: "/w/kite/sub/m2.ts" }, "/w/kite/new.ts": { type: "add", content: "x\n" } } })
  x.patchOut("p1", "Exit code: 0\nOutput:\nok", 4)
  x.patch("p2", "*** Update File: b.ts\n@@\n-a\n+b", 5).patchOut("p2", 'patch rejected: rejected by user', 6)
  x.patch("p3", "*** Update File: b.ts\n@@\n-a\n+b", 7).patchOut("p3", "Exit code: 1\nWall time: 0 seconds\nOutput:\nno such context", 8)
  x.patch("p4", "*** Add File: c.ts\n+a", 9).ev(10, { type: "patch_apply_end", call_id: "p4", success: true, changes: { "/w/kite/c.ts": { type: "add", content: "a\n" } } })
  x.patch("p5", "*** Add File: d.ts\n+a", 11).patchOut("p5", "aborted by user after 1.8s", 12)
  x.item(13, { type: "FileChange", id: "p6", status: "declined", changes: { "/w/kite/e.ts": { type: "delete", content: "" } } })
  assert.deepEqual(calls(track("codex", x.lines)), [
    "p1 file done 1-3 changed:/w/kite/src/a.ts moved:/w/kite/m1.ts>/w/kite/sub/m2.ts made:/w/kite/new.ts",
    "p2 file not_run 5-6 changed:/w/kite/b.ts",
    "p3 file failed 7-8 changed:/w/kite/b.ts",
    "p4 file done 9-10 made:/w/kite/c.ts",
    "p5 file stopped 11-12 made:/w/kite/d.ts",
    "p6 file not_run ?-13 removed:/w/kite/e.ts",
  ])
})

test("Codex: commands: how they ended, from their item or their output's own head; where they ran", () => {
  const x = new Codex().meta().start(0)
  x.exec("c1", { cmd: "make count", workdir: "web" }, 1).item(3, { type: "CommandExecution", id: "c1", command: ["/bin/bash", "-lc", "make count"], cwd: "file:///w/kite/my%20web", status: "failed", exit_code: 1, duration: { secs: 1, nanos: 0 } })
  x.exec("c2", { cmd: "ls" }, 4).out("c2", "Chunk ID: 1\nWall time: 0.1 seconds\nProcess exited with code 2\nOutput:\nx", 5)
  x.exec("c3", { cmd: "rm a", sandbox_permissions: "require_escalated" }, 6).out("c3", 'exec_command failed: CreateProcess { message: "Rejected(\\"rejected by user\\")" }', 9)
  x.exec("c4", { cmd: "sleep 9" }, 10).out("c4", "Wall time: 5.6 seconds\naborted by user", 16)
  x.fn("c5", "shell", { command: ["bash", "-lc", "make"], workdir: "/w/other" }, 17).out("c5", "rejected by user is what it printed", 18)
  x.fn("c6", "shell", { command: ["ls"] }, 19).out("c6", JSON.stringify({ output: "x", metadata: { exit_code: 3, duration_seconds: 0.1 } }), 20)
  const w = track("codex", x.lines)
  assert.deepEqual(calls(w), ["c1 command failed 1-3", "c2 command failed 4-5", "c3 command not_run 6-9", "c4 command stopped 10-16", "c5 command done 17-18", "c6 command failed 19-20"])
  assert.deepEqual(w.callsSince(0).map((c) => c.folder), ["/w/kite/my web", "/w/kite", "/w/kite", "/w/kite", "/w/other", "/w/kite"])
  assert.equal((w.callsSince(0)[4] as { command: string }).command, "make")
})

test("Codex: a command that outlives its answer runs on until its item or a later look says it ended", () => {
  const head = (id: number) => `Chunk ID: a\nWall time: 10.0 seconds\nProcess running with session ID ${id}\nOutput:\n`
  const x = new Codex().meta().start(0).exec("c1", { cmd: "serve" }, 1).out("c1", head(7), 11).exec("c2", { cmd: "watch" }, 12).out("c2", head(8), 22)
  x.fn("s0", "write_stdin", { session_id: 7, chars: "" }, 23).out("s0", head(7), 24).end(25, 25000)
  assert.deepEqual(calls(track("codex", x.lines)), ["c1 command& running 1-?", "c2 command& running 12-?"])
  x.start(30).fn("s1", "write_stdin", { session_id: 7, chars: "q" }, 31).out("s1", "Chunk ID: b\nWall time: 0.1 seconds\nProcess exited with code 0\nOutput:\nbye", 32)
  x.item(33, { type: "CommandExecution", id: "c2", command: ["watch"], status: "completed", exit_code: 0, duration: { secs: 20, nanos: 0 } })
  assert.deepEqual(calls(track("codex", x.lines)), ["c1 command& done 1-32", "c2 command& done 12-33"])
})

test("Codex: agent time leaves out every wait for the person, also in a turn that was stopped", () => {
  const x = new Codex().meta().start(0)
  x.fn("q", "request_user_input", { questions: [{ question: "?" }] }, 5).out("q", '{"answers":{"a":{"answers":["x"]}}}', 25)
  x.exec("e", { cmd: "rm a", sandbox_permissions: "require_escalated" }, 26).item(40, { type: "CommandExecution", id: "e", command: ["rm"], status: "completed", exit_code: 0, duration: { secs: 2, nanos: 0 } }, { completed_at_ms: sec(40) })
  x.patch("p", "*** Add File: a\n+a", 41).patchOut("p", "Exit code: 0\nOutput:\nok", 51).end(52, 52000)
  assert.deepEqual(track("codex", x.lines).times(), { startedAt: T0, agentSeconds: 10, exact: true })
  // Stopped while it asked: 60-62 working, then waiting to the end.
  x.start(60).exec("w", { cmd: "rm b", sandbox_permissions: "require_escalated" }, 62)
  assert.deepEqual(track("codex", x.lines).times().turn, { startedAt: sec(60), waitedMs: 0, waitingSince: sec(62) })
  x.ev(90, { type: "turn_aborted", reason: "interrupted", duration_ms: 30000 })
  assert.deepEqual(track("codex", x.lines).times(), { startedAt: T0, agentSeconds: 12, exact: true })
})

test("Codex: an older file without turn lines: each turn runs from the person's words to its last line, not exact", () => {
  const x = new Codex().meta().ev(1, { type: "user_message", message: "a" }).exec("c", { cmd: "ls" }, 3).out("c", "x", 6).ev(100, { type: "user_message", message: "b" }).ev(104, { type: "agent_message", message: "ok" })
  const t = track("codex", x.lines).times()
  assert.equal(t.agentSeconds, 5)
  assert.equal(t.exact, false)
  assert.deepEqual(t.turn, { startedAt: sec(100), waitedMs: 0 })
})

test("Codex: a fork's lines from before it began are the other conversation's", () => {
  const x = new Codex().add("session_meta", 100, { id: "y", timestamp: iso(100), cwd: "/w/kite", forked_from_id: "x" })
  x.start(1).patch("p", "*** Add File: a\n+a", 2).patchOut("p", "Exit code: 0\nOutput:\nok", 2).end(5, 4000)
  x.start(101).patch("r", "*** Add File: b\n+a", 102).patchOut("r", "Exit code: 0\nOutput:\nok", 102).end(105, 4000)
  const w = track("codex", x.lines)
  assert.deepEqual(calls(w), ["p file done 2-2 made:/w/kite/a copied", "r file done 102-102 made:/w/kite/b"])
  assert.deepEqual(w.times(), { startedAt: sec(100), agentSeconds: 4, exact: true, copiedSeconds: 4 })
})

test("Codex: the folders: first, given roots, moved to", () => {
  const x = new Codex().meta().add("turn_context", 0, { cwd: "/w/kite", sandbox_policy: { type: "workspace-write", writable_roots: ["/w/lib"] } })
  x.add("turn_context", 5, { cwd: "/w/two", sandbox_policy: { mode: "workspace-write" } }).exec("c", { cmd: "ls", workdir: "/w/three" }, 6)
  const w = track("codex", x.lines)
  assert.deepEqual(w.folders().map((f) => `${f.why} ${f.folder}`), ["first /w/kite", "given /w/lib", "moved /w/two", "worked_in /w/three"])
})

test("paths: joined to the folder, never tidied past a '..'; too long or not a path is left out and said; a huge list is cut", () => {
  const c = new Claude().person("a", 0)
  c.call("a", "Write", { file_path: "./x//y.txt" }, 1).call("b", "Write", { file_path: "../z" }, 2).call("d", "Write", { file_path: "/" + "p".repeat(WORK_LIMITS.pathChars) }, 3)
  c.call("e", "Write", { file_path: { a: 1 } }, 4).call("f", "Write", { file_path: "/w/a\0b" }, 5).call("g", "Write", undefined, 6)
  assert.deepEqual(calls(track("claude_code", c.lines)), [
    "a file running 1-? ?:/w/orchard/x/y.txt", "b file running 2-? ?:/w/orchard/../z", "d file running 3-? more", "e file running 4-? more", "f file running 5-? more", "g file running 6-? more",
  ])
  const x = new Codex().meta().start(0).patch("p", Array.from({ length: WORK_LIMITS.filesPerCall + 3 }, (_, i) => `*** Delete File: f${i}`).join("\n"), 1)
  const p = one(track("codex", x.lines))
  assert.equal(p.files.length, WORK_LIMITS.filesPerCall)
  assert.equal(p.moreFiles, true)
})

test("only what is new or changed is told after a point; ids named like an object's own parts are ordinary", () => {
  const lr = lineReaderFor("claude_code", false, true)
  const w = new WorkTracker()
  const c = new Claude().person("a", 0).bash("constructor", "ls", 1, 2).call("__proto__", "Bash", { command: "x" }, 3)
  c.lines.forEach((l, no) => w.line(no, lr.read(l, no)))
  const rev = w.rev
  assert.equal(w.callsSince(0).length, 2)
  assert.deepEqual(w.callsSince(rev), [])
  c.result("__proto__", 4, "ok", { stdout: "", interrupted: false })
  w.line(9, lr.read(c.lines.at(-1), 9))
  assert.deepEqual(w.callsSince(rev).map(short), ["__proto__ command done 3-4"])
  assert.equal(w.has("constructor"), true)
  assert.equal(w.has("toString"), false)
})

test("whoever did it has ended: what ran in the foreground is over, what runs behind goes on", () => {
  const w = track("claude_code", new Claude().person("a", 0).call("a", "Bash", { command: "x" }, 1).call("b", "Bash", { command: "y", run_in_background: true }, 2).result("b", 3, "ok", { stdout: "", interrupted: false, backgroundTaskId: "b1" }).lines)
  w.over(sec(9))
  assert.deepEqual(calls(w), ["a command not_said 1-9", "b command& running 2-?"])
})

test("nothing given is shared: changing what was told changes nothing kept", () => {
  const w = track("claude_code", new Claude().person("a", 0).edit("e", "/w/orchard/a", 1, 2).lines)
  const c = w.callsSince(0)[0]!
  c.files[0]!.path = "/etc"
  c.files.length = 0
  assert.deepEqual(calls(w), ["e file done 1-2 changed:/w/orchard/a"])
})

test("the sinks and a day of each agent: the lists they must give", () => {
  assert.deepEqual(calls(track("claude_code", claudeSink())), [
    "t2 command failed 6-9", "t3 file done 10-11 changed:/w/orchard/src/rows.ts", "t5 command& running 32-?", "t10 command stopped 76-80",
  ])
  assert.deepEqual(calls(track("codex", codexSink())), ["c1 command failed 3-5", "c2 file done 6-6 changed:/w/kite/src/a.ts made:/w/kite/src/b.ts", "c6 command stopped 61-66"])
  // A day of each at the terminal: a refusal never ran, and waiting for the person isn't working time.
  const day = (agent: ConversationAt["agent"], lines: unknown[]) => {
    const w = track(agent, lines)
    const time = w.times()
    return [...calls(w), `${time.agentSeconds}s ${time.exact}`]
  }
  assert.deepEqual(day("claude_code", claudeDay()), [
    "d1 command not_run 11-18", "d2 file done 31-32 made:/w/orchard/notes.txt", "d3 command done 33-34", "d4 command& running 41-?", "11s false",
  ])
  assert.deepEqual(day("codex", dayWithCodex()), ["k1 command done 1-7", "k3 file done 30-30 changed:/w/kite/shed.txt", "k4 command stopped 41-46", "11s false"])
})
