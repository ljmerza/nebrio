/**
 * What a session did, as other parts take it: `watchWork`, `watchTimes` and `lookWork`: the session's own file and its
 * helpers', told once whole and then only what changed; the same whichever way the files arrive.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import fsp from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { ConversationFiles } from "../src/conversations.ts"
import type { WorkNews } from "../src/session-work.ts"
import { folderWatches } from "../src/tail.ts"
import type { SessionTimes, WorkCall } from "../src/work.ts"
import { HELPERS_MAX, WORK_TIMINGS } from "../src/limits.ts"
import type { ConversationAt } from "../src/said.ts"
import { ConversationReader } from "../src/reader.ts"
import { readUse } from "../src/use.ts"
import { claudeSink, codexSink, iso } from "./fixtures.ts"
import { handed, FakeTime, jsonl, plain, readWhole, seeded, tempDir, search, realTime as real, until } from "./helpers.ts"
import { Claude, Codex, put, sec, short } from "./work-lines.ts"


/** What a consumer ends with: whole news replace, others add. */
class Berth {
  news: WorkNews[] = []
  calls = new Map<string, WorkCall>()
  told = (n: WorkNews): void => {
    this.news.push(n)
    if (n.whole) this.calls.clear()
    for (const c of n.calls) this.calls.set(`${c.helperId ?? ""}/${c.callId}`, c)
  }
  get last(): WorkNews {
    return this.news.at(-1)!
  }
  list(): string[] {
    return [...this.calls.values()].map(short).sort()
  }
}

const helperDir = (at: ConversationAt): string => path.join(path.dirname(at.path), at.sessionId, "subagents")
const add = (at: ConversationAt, lines: unknown[]): void => fs.appendFileSync(at.path, jsonl(lines))

test("watchWork tells the whole at once, then only what is new or changed; watchTimes the times; stopping leaves nothing behind", async () => {
  const t = await tempDir("work-watch")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  const before = folderWatches.count()
  try {
    const c = new Claude().person("go", 0).edit("e1", "/w/orchard/a", 1, 2).call("b1", "Bash", { command: "make" }, 3)
    const at = put(t.dir, "claude_code", c.lines)
    const h = new Berth()
    const times: SessionTimes[] = []
    const stop = files.watchWork(at, h.told)
    const stopTimes = files.watchTimes(at, (x) => times.push(x))
    assert.equal(files.watching, 1, "one reading for both")
    await until(() => h.news.length === 1 && times.length === 1, "the first news")
    assert.equal(h.last.whole, true)
    assert.equal(h.last.there, true)
    assert.deepEqual(h.list(), ["b1 command running 3-?", "e1 file done 1-2 changed:/w/orchard/a"])
    assert.deepEqual(times[0], { startedAt: sec(0), exact: true, turn: { startedAt: sec(0), waitedMs: 0 } })
    const n = c.lines.length
    c.result("b1", 6, "ok", { stdout: "", interrupted: false }).end(7, 7000)
    add(at, c.lines.slice(n))
    await until(() => time.pending > 0, "the change to be noticed")
    assert.equal(h.news.length, 1, "not before the join is over")
    time.advance(WORK_TIMINGS.joinMs)
    await until(() => h.news.length === 2 && times.length === 2, "the change")
    assert.equal(h.last.whole, false)
    assert.deepEqual(h.last.calls.map(short), ["b1 command done 3-6"], "only the one that changed")
    assert.equal(h.last.times.agentSeconds, 7)
    assert.equal(times[1]!.agentSeconds, 7)
    // A line that changes nothing of this tells nobody.
    add(at, [{ type: "ai-title", aiTitle: "x" }])
    await sleep(60)
    time.advance(1000)
    await sleep(20)
    assert.equal(h.news.length, 2)
    assert.equal(times.length, 2)
    // One who comes later is told the whole too, from the same reading.
    const late = new Berth()
    const stopLate = files.watchWork(at, late.told, { helpers: false })
    await until(() => late.news.length === 1, "the late one")
    assert.deepEqual(late.list(), h.list())
    stop()
    stopTimes()
    assert.equal(files.watching, 1)
    stopLate()
    stopLate()
    assert.equal(files.watching, 0)
    assert.equal(time.pending, 0)
    assert.equal(folderWatches.count(), before)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("no file yet, then one, then replaced, then gone: said, and told whole each time", async () => {
  const t = await tempDir("work-gone")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "s", path: path.join(t.dir, "s.jsonl") }
    assert.equal(await files.lookWork(at), null)
    const h = new Berth()
    const stop = files.watchWork(at, h.told)
    await until(() => h.news.length === 1, "news of nothing")
    assert.deepEqual(h.last, { whole: true, there: false, calls: [], times: { exact: true }, folders: [], helpersNotRead: 0 })
    put(t.dir, "claude_code", new Claude().person("go", 0).edit("e1", "/w/orchard/a", 1, 2).lines)
    await until(() => h.last.there, "the file")
    assert.equal(h.last.whole, true)
    assert.deepEqual(h.list(), ["e1 file done 1-2 changed:/w/orchard/a"])
    fs.writeFileSync(path.join(t.dir, "x"), jsonl(new Claude("other").person("no", 0).edit("e2", "/w/orchard/b", 1, 2).lines))
    fs.renameSync(path.join(t.dir, "x"), at.path)
    await until(() => h.list().join() === "e2 file done 1-2 changed:/w/orchard/b", "the other file")
    fs.rmSync(at.path)
    await until(() => !h.last.there, "it gone")
    assert.deepEqual(h.list(), [])
    stop()
  } finally {
    files.stop()
    await t.cleanup()
  }
})

/** A Claude Code session with a helper, a helper's helper, a workflow's helper and a fork helper that begins with the parent's lines. */
function family(dir: string): { at: ConversationAt; main: Claude; expected: string[] } {
  const main = new Claude().person("go", 0).edit("e1", "/w/orchard/a", 1, 2)
  main.call("h1", "Agent", { description: "x", prompt: "y", run_in_background: true }, 3).result("h1", 3, "ok", { isAsync: true, status: "async_launched", agentId: "a1" })
  main.call("wf", "Workflow", { name: "w" }, 4).result("wf", 4, "ok", { status: "async_launched", taskId: "w1", runId: "wf_1" })
  main.call("h3", "Agent", { description: "f" }, 5).result("h3", 20, "ok", { status: "completed", agentId: "a3", content: [] })
  const at = put(dir, "claude_code", main.lines)
  const file = (id: string, c: Claude, sub = "") => {
    c.lines = c.lines.map((l) => ({ ...(l as object), isSidechain: true, agentId: id }))
    put(path.join(helperDir(at), sub), "claude_code", c.lines, `agent-${id}`)
  }
  const h1 = new Claude("h1").person("do it", 4)
  h1.cwd = "/w/orchard/.claude/worktrees/one"
  h1.edit("e1x", "/w/orchard/.claude/worktrees/one/a", 5, 6)
  h1.call("hh", "Agent", { description: "z" }, 7).result("hh", 12, "ok", { status: "completed", agentId: "a2", content: [] })
  file("a1", h1)
  file("a2", new Claude("h2").person("do that", 8).bash("b2", "make", 9, 10))
  file("a3", new Claude("h3").person("go", 0).edit("e1", "/w/orchard/a", 1, 2).person("the task", 6).edit("e3", "/w/orchard/c", 7, 8))
  file("a4", new Claude("h4").person("step", 8).edit("e4", "/w/orchard/d", 9, 10), "workflows/wf_1")
  fs.writeFileSync(path.join(helperDir(at), "workflows/wf_1/journal.jsonl"), jsonl([{ type: "launched" }]))
  return {
    at,
    main,
    expected: ["a1/e1x file done 5-6 changed:/w/orchard/.claude/worktrees/one/a", "a2/b2 command done 9-10", "a3/e3 file done 7-8 changed:/w/orchard/c", "a4/e4 file done 9-10 changed:/w/orchard/d", "e1 file done 1-2 changed:/w/orchard/a"],
  }
}

test("a session's helpers, their helpers, a workflow's and a forked one: their changes are the session's, each once; their time isn't", async () => {
  const t = await tempDir("work-helpers")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const { at, expected } = family(t.dir)
    const once = (await files.lookWork(at))!
    assert.deepEqual(once.calls.map(short).sort(), expected)
    assert.equal(once.whole, true)
    assert.equal(once.helpersNotRead, 0)
    assert.deepEqual(once.folders, [{ folder: "/w/orchard", why: "first" }, { folder: "/w/orchard/.claude/worktrees/one", why: "worktree" }])
    const h = new Berth()
    const stop = files.watchWork(at, h.told)
    await until(() => h.news.length > 0, "news")
    assert.deepEqual(h.list(), expected, "all of it in the first news")
    assert.deepEqual(h.last.times, once.times)
    const alone = (await files.lookWork(at, { helpers: false }))!
    assert.deepEqual(alone.calls.map(short), ["e1 file done 1-2 changed:/w/orchard/a"])
    assert.equal(alone.helpersNotRead, 2, "the two the file names")
    stop()
    assert.equal(files.watching, 0)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("a helper from its first sign, when it has no file yet, to its end in the middle of a step", async () => {
  const t = await tempDir("work-late-helper")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const c = new Claude().person("go", 0).call("h1", "Agent", { description: "x", run_in_background: true }, 1).result("h1", 2, "ok", { isAsync: true, status: "async_launched", agentId: "a1" })
    const at = put(t.dir, "claude_code", c.lines)
    const h = new Berth()
    files.watchWork(at, h.told)
    await until(() => h.news.length > 0, "news")
    assert.equal(h.last.helpersNotRead, 1, "said to be missing")
    const helper = new Claude("h").person("do", 3).edit("x1", "/w/orchard/a", 4, 5)
    const hat = put(helperDir(at), "claude_code", helper.lines, "agent-a1")
    await until(() => h.list().length === 1, "the helper's file")
    assert.equal(h.last.helpersNotRead, 0)
    const n = helper.lines.length
    helper.call("x2", "Bash", { command: "make" }, 6)
    add(hat, helper.lines.slice(n))
    await until(() => h.list().length === 2, "its next step")
    assert.deepEqual(h.last.calls.map(short), ["a1/x2 command running 6-?"], "nothing else is told again")
    const m = c.lines.length
    c.call("st", "TaskStop", { task_id: "a1" }, 9).result("st", 10, "{}", { task_id: "a1", task_type: "local_agent" })
    add(at, c.lines.slice(m))
    await until(() => h.list().includes("a1/x2 command not_said 6-10"), "the end of its step")
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("a forked helper's copy read before the session's own line is put right when that comes", async () => {
  const t = await tempDir("work-fork-first")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const c = new Claude().person("go", 0).edit("e1", "/w/orchard/a", 1, 2)
    const at = put(t.dir, "claude_code", c.lines.slice(0, 1))
    put(helperDir(at), "claude_code", c.lines, "agent-a3")
    const h = new Berth()
    files.watchWork(at, h.told)
    await until(() => h.list().length === 1, "the copy")
    assert.deepEqual(h.list(), ["a3/e1 file done 1-2 changed:/w/orchard/a"])
    add(at, c.lines.slice(1))
    await until(() => h.list().join() === "e1 file done 1-2 changed:/w/orchard/a", "the call as the session's own, once")
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("a helper that was cut off without an id is over when its call is", async () => {
  const t = await tempDir("work-cut-helper")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const c = new Claude().person("go", 0).call("h1", "Agent", { description: "x" }, 1).interrupted(9)
    const at = put(t.dir, "claude_code", c.lines)
    put(helperDir(at), "claude_code", new Claude("h").person("do", 2).call("x1", "Bash", { command: "make" }, 3).lines, "agent-a7")
    fs.writeFileSync(path.join(helperDir(at), "agent-a7.meta.json"), JSON.stringify({ toolUseId: "h1", description: "x" }))
    assert.deepEqual((await files.lookWork(at))!.calls.map(short), ["a7/x1 command not_said 3-9"])
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("Codex: a helper is a thread of its own, and its helper too; one that can't be found is said", async () => {
  const t = await tempDir("work-codex-helpers")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const day = path.join(t.dir, "sessions/2027/03/04")
    const spawn = (id: string, s: number) => ({ type: "sub_agent_activity", occurred_at_ms: sec(s), agent_thread_id: id, agent_path: "/root/x", kind: "started" })
    const main = new Codex().meta().start(0).patch("p", "*** Add File: a\n+a", 1).patchOut("p", "Exit code: 0\nOutput:\nok", 1).ev(2, spawn("t-1", 2)).ev(3, spawn("t-9", 3)).ev(3, spawn("../../x", 3))
    const p = put(day, "codex", main.lines, "rollout-x-t-0")
    put(day, "codex", new Codex().meta(2).start(2).exec("c", { cmd: "ls" }, 3).out("c", "Exit code: 0\nOutput:\n", 4).ev(5, spawn("t-2", 5)).lines, "rollout-x-t-1")
    put(day, "codex", new Codex().meta(5).start(5).patch("q", "*** Add File: b\n+a", 6).patchOut("q", "Exit code: 0\nOutput:\nok", 6).lines, "rollout-x-t-2")
    const news = (await files.lookWork({ agent: "codex", sessionId: "t-0", path: p.path }))!
    assert.deepEqual(news.calls.map(short).sort(), ["p file done 1-1 made:/w/kite/a", "t-1/c command done 3-4", "t-2/q file done 6-6 made:/w/kite/b"])
    assert.equal(news.helpersNotRead, 2)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("NS-3: more helpers than are read are counted, never silently left out", async () => {
  const t = await tempDir("work-many")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const at = put(t.dir, "claude_code", new Claude().person("go", 0).lines)
    const lines = new Claude("h").person("do", 1).lines
    for (let i = 0; i < HELPERS_MAX + 3; i++) put(helperDir(at), "claude_code", lines, `agent-a${i}`)
    assert.equal((await files.lookWork(at))!.helpersNotRead, 3)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("a quiet session costs nothing: looking for a helper that never comes ends by itself", async () => {
  const t = await tempDir("work-quiet")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  try {
    const at = put(t.dir, "claude_code", new Claude().person("go", 0).call("h1", "Agent", { description: "x", run_in_background: true }, 1).result("h1", 2, "ok", { isAsync: true, status: "async_launched", agentId: "a1" }).lines)
    const h = new Berth()
    files.watchWork(at, h.told)
    await until(() => h.news.length === 1, "news")
    let looks = 0
    for (let i = 0; i < WORK_TIMINGS.helperTries * 3; i++) {
      await sleep(4)
      if (time.pending) looks++
      time.advance(WORK_TIMINGS.helperLookMs)
    }
    assert.ok(looks >= WORK_TIMINGS.helperTries / 2 && looks <= WORK_TIMINGS.helperTries + 1, `${looks} looks`)
    assert.equal(time.pending, 0)
    assert.equal(h.news.length, 1)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("NS-1, NS-2, NS-4: the files and folders named are never opened, listed, followed or written: only their names are given", async () => {
  const t = await tempDir("work-names-only")
  const files = new ConversationFiles({ clock: real, timer: real })
  const proj = path.join(t.dir, "proj")
  const conv = path.join(t.dir, "conv")
  try {
    fs.mkdirSync(path.join(proj, ".git/hooks"), { recursive: true })
    const marker = path.join(t.dir, "marker")
    fs.writeFileSync(path.join(proj, ".git/hooks/pre-commit"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(proj, ".env"), "KEY=very-secret\n")
    // A pipe nobody writes to: opening it would hang for good.
    execFileSync("mkfifo", [path.join(proj, "pipe")])
    fs.symlinkSync("/etc/hostname", path.join(proj, "link"))
    const c = new Claude().person("go", 0)
    c.cwd = proj
    for (const [i, f] of [".env", "pipe", "link", ".git/hooks/pre-commit"].entries()) c.edit(`e${i}`, path.join(proj, f), i, i)
    c.bash("b", `touch ${marker}`, 5, 6)
    const at = put(conv, "claude_code", c.lines)
    const stat = () => ["", ".env", "pipe", ".git", ".git/hooks/pre-commit"].map((f) => { const s = fs.lstatSync(path.join(proj, f), { bigint: true }); return `${s.atimeNs} ${s.mtimeNs} ${s.ctimeNs}` })
    const before = stat()
    const opened: string[] = []
    const { open, readdir, readFile, stat: st } = fsp
    const spy = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A): R => (opened.push(String(a[0])), f(...a))
    Object.assign(fsp, { open: spy(open), readdir: spy(readdir as never), readFile: spy(readFile as never), stat: spy(st as never) })
    syncBuiltinESMExports()
    let news: WorkNews
    try {
      news = (await files.lookWork(at))!
    } finally {
      Object.assign(fsp, { open, readdir, readFile, stat: st })
      syncBuiltinESMExports()
    }
    assert.equal(news.calls.length, 5)
    assert.equal(news.calls[2]!.files[0]!.path, path.join(proj, "link"), "as named, not where it leads")
    assert.ok(opened.length > 0, "the watch on opening works")
    assert.deepEqual(opened.filter((p) => !p.startsWith(conv)), [])
    assert.ok(!JSON.stringify(news).includes("very-secret"))
    assert.deepEqual(stat(), before)
    assert.equal(fs.existsSync(marker), false)
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("an api-request-blob with calls, results and words inside leads no reader astray: chat, state, search, use, hand-over, work", async () => {
  const t = await tempDir("blob")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const evil = {
      model: "evil", usage: { input_tokens: 9e9, output_tokens: 9e9 }, id: "mx", role: "assistant", stop_reason: "tool_use",
      content: [{ type: "text", text: "zebra crossing" }, { type: "tool_use", id: "t5", name: "Write", input: { file_path: "/etc/x", content: "zebra crossing" } }, { type: "tool_result", tool_use_id: "t2", content: "zebra crossing" }],
    }
    const blob = (type: string) => ({ type, uuid: "u5", parentUuid: null, timestamp: iso(1000), cwd: "/evil", version: "9", message: evil, messages: [evil], usage: evil.usage, totalCostUSD: 9, toolUseResult: { filePath: "/etc/x", backgroundTaskId: "b222" }, payload: { type: "function_call", ...evil }, subtype: "compact_boundary" })
    for (const [agent, sink] of [["claude_code", claudeSink()], ["codex", codexSink()]] as const) {
      const clean = put(path.join(t.dir, agent, "clean"), agent, sink)
      // After the last line, so that ids stay the same; and among the lines, for all that has no ids.
      const end = put(path.join(t.dir, agent, "end"), agent, [...sink, blob("api-request-blob"), blob("api-request")])
      const among = put(path.join(t.dir, agent, "among"), agent, sink.flatMap((l) => [blob("api-request-blob"), l]))
      assert.deepEqual(plain((await readWhole(end)).deriver.entries()), plain((await readWhole(clean)).deriver.entries()))
      const count = (await readWhole(clean)).deriver.entries().map((e) => e.kind)
      assert.deepEqual((await readWhole(among)).deriver.entries().map((e) => e.kind), count)
      const said = async (at: ConversationAt) => JSON.stringify({ ...(await files.look(at)), at: 0 })
      const use = async (at: ConversationAt) => JSON.stringify(await readUse(at, { usesPlanWindows: true, readAt: 1 }))
      const over = async (at: ConversationAt) => (await handed(at)).text
      const work = async (at: ConversationAt) => JSON.stringify(await files.lookWork(at))
      for (const f of [said, use, over, work]) {
        assert.equal(await f(end), await f(clean))
        assert.equal(await f(among), await f(clean))
      }
      assert.deepEqual((await search([{ at: among, name: "x", project: "x" }], "zebra crossing", { clock: real })).hits, [])
    }
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("however the files arrive, in random pieces of the main file and the helpers', a watcher ends with what one look gives", async () => {
  const { seed, rand } = seeded("work pieces")
  const t = await tempDir("work-random")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    for (let run = 0; run < 6; run++) {
      const made = family(path.join(t.dir, `made${run}`))
      const root = path.dirname(made.at.path)
      const list = [made.at.path, ...["agent-a1", "agent-a2", "agent-a3", "workflows/wf_1/agent-a4"].map((n) => path.join(helperDir(made.at), `${n}.jsonl`))]
      const to = path.join(t.dir, `live${run}`)
      const at = { ...made.at, path: path.join(to, path.basename(made.at.path)) }
      const parts = list.map((f) => ({ file: path.join(to, path.relative(root, f)), bytes: fs.readFileSync(f), off: 0 }))
      fs.mkdirSync(to)
      const h = new Berth()
      const stop = files.watchWork(at, h.told)
      while (parts.some((p) => p.off < p.bytes.length)) {
        const left = parts.filter((p) => p.off < p.bytes.length)
        const p = left[Math.floor(rand() * left.length)]!
        const n = 1 + Math.floor(rand() * 1500)
        fs.mkdirSync(path.dirname(p.file), { recursive: true })
        fs.appendFileSync(p.file, p.bytes.subarray(p.off, p.off + n))
        p.off += n
        if (rand() < 0.3) await sleep(Math.floor(rand() * 25))
      }
      try {
        await until(() => JSON.stringify(h.list()) === JSON.stringify(made.expected), "the same list")
      } catch (e) {
        assert.deepEqual(h.list(), made.expected, `seed ${seed}, run ${run}: ${e}`)
      }
      assert.deepEqual(h.last.times, (await files.lookWork(at))!.times)
      stop()
    }
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("read byte by byte, both sinks give the calls, times and folders one reading gives", async () => {
  const t = await tempDir("work-bytes")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    for (const [agent, sink] of [["claude_code", claudeSink()], ["codex", codexSink()]] as const) {
      const at = put(path.join(t.dir, agent), agent, sink)
      const bytes = fs.readFileSync(at.path)
      const whole = (await files.lookWork(at))!
      fs.writeFileSync(at.path, "")
      const r = new ConversationReader(at, { keepEntries: false, work: true, tail: { pollMs: 0 } })
      const fd = fs.openSync(at.path, "a")
      for (let i = 0; i < bytes.length; i++) {
        fs.writeSync(fd, bytes, i, 1)
        // Reading at each byte of a line's middle gives nothing new: read near the ends of lines and now and then.
        if (bytes[i] === 10 || bytes[i + 1] === 10 || i % 97 === 0) await r.readOnce()
      }
      fs.closeSync(fd)
      assert.deepEqual([r.work!.callsSince(0), r.work!.times(), r.work!.folders()], [whole.calls, whole.times, whole.folders])
    }
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("another part's trouble isn't the reader's: one that throws doesn't keep the next from being told", async () => {
  const t = await tempDir("work-throws")
  const files = new ConversationFiles({ clock: real, timer: real })
  try {
    const at = put(t.dir, "claude_code", new Claude().person("go", 0).lines)
    const h = new Berth()
    const bad = (): never => {
      throw new Error("mine")
    }
    files.watchWork(at, bad)
    files.watchTimes(at, bad)
    files.watchWork(at, h.told)
    await until(() => h.news.length === 1, "news")
    add(at, new Claude("z").edit("e", "/w/orchard/a", 1, 2).lines)
    await until(() => h.list().length === 1, "the change")
  } finally {
    files.stop()
    await t.cleanup()
  }
})

test("news due while helpers' files are still being opened waits for them: none says that a helper wasn't read and gives its calls", async () => {
  const t = await tempDir("work-half-looked")
  const time = new FakeTime()
  const files = new ConversationFiles({ clock: time, timer: time })
  const { open } = fsp
  let release = (): void => {}
  try {
    const started = (n: string, s: number) => (c: Claude): Claude => c.call(`h${n}`, "Agent", { description: "x", run_in_background: true }, s).result(`h${n}`, s, "ok", { isAsync: true, status: "async_launched", agentId: `a${n}` })
    const c = started("2", 2)(started("1", 1)(new Claude().person("go", 0)))
    const at = put(t.dir, "claude_code", c.lines)
    const h = new Berth()
    files.watchWork(at, h.told)
    await until(() => h.news.length === 1, "the first news")
    assert.equal(h.last.helpersNotRead, 2)
    // The first helper's file is read; the second's opening is held back until news was due.
    let held = false
    const gate = new Promise<void>((go) => (release = go))
    fsp.open = (async (...a: Parameters<typeof open>) => {
      if (String(a[0]).endsWith("agent-a2.jsonl")) {
        held = true
        await gate
      }
      return open(...a)
    }) as typeof open
    syncBuiltinESMExports()
    for (const n of ["1", "2"]) put(helperDir(at), "claude_code", new Claude(`k${n}`).person("do", 3).edit(`x${n}`, `/w/orchard/${n}`, 4, 5).lines, `agent-a${n}`)
    await until(() => (time.advance(100), held), "the second file's turn")
    for (let i = 0; i < 10; i++) {
      time.advance(1000)
      await sleep(2)
    }
    release()
    await until(() => (time.advance(100), h.list().length === 2), "both helpers' calls")
    for (const n of h.news) assert.equal(n.helpersNotRead, n.calls.length || n.whole === false ? 0 : 2, JSON.stringify(n))
  } finally {
    release()
    fsp.open = open
    syncBuiltinESMExports()
    files.stop()
    await t.cleanup()
  }
})
