/**
 * A helper's real parent. The session's own helpers name the session; a helper's helper names the helper that
 * started it, and is told at all, with how it stands, though only its parent's file says so.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { ConversationFiles } from "../src/conversations.ts"
import type { ConversationAt, Said, SaidHelper } from "../src/said.ts"
import { folderWatches } from "../src/tail.ts"
import { FakeTime, jsonl, seeded, tempDir, realTime as real, until } from "./helpers.ts"
import { Claude, Codex, put, sec } from "./work-lines.ts"


const bg = (id: string) => ({ isAsync: true, status: "async_launched", agentId: id })
const over = (id: string) => ({ status: "completed", agentId: id, content: [{ type: "text", text: "done" }], totalTokens: 12 })
const tree = (hs: SaidHelper[]) => hs.map((h) => `${h.helperId}<${h.parent ?? "?"} ${h.state}`)
const one = (hs: SaidHelper[], id: string) => hs.find((h) => h.helperId === id)!

/** Puts a helper's file, and its note beside it when there is one. */
function helper(at: ConversationAt, id: string, c: Claude, meta?: Record<string, unknown> | string, sub = ""): ConversationAt {
  const dir = path.join(path.dirname(at.path), at.sessionId, "subagents", sub)
  fs.mkdirSync(dir, { recursive: true })
  if (meta) fs.writeFileSync(path.join(dir, `agent-${id}.meta.json`), typeof meta === "string" ? meta : JSON.stringify(meta))
  c.extra = { isSidechain: true, agentId: id }
  return put(dir, "claude_code", c.lines.map((l) => ({ ...(l as object), ...c.extra })), `agent-${id}`)
}

async function using(name: string, f: (dir: string, files: ConversationFiles) => Promise<void>, clock: { now(): number; after(ms: number, fn: () => void): () => void } = real): Promise<void> {
  const t = await tempDir(name)
  const files = new ConversationFiles({ clock, timer: clock })
  try {
    await f(t.dir, files)
    files.stop()
    assert.equal(folderWatches.count(), 0, "nothing is left watched")
  } finally {
    files.stop()
    await t.cleanup()
  }
}

/** main → a1 → a2 → a3; main → b1. */
function three(dir: string, note: (id: string, m: Record<string, unknown>) => Record<string, unknown> | undefined): ConversationAt {
  const main = new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("a1")).call("d1", "Agent", { description: "other" }, 2).result("d1", 9, "ok", over("b1"))
  const at = put(dir, "claude_code", main.lines)
  helper(at, "a1", new Claude("a1").person("do", 1).call("c2", "Agent", { description: "two" }, 3).result("c2", 3, "ok", bg("a2")), note("a1", { toolUseId: "c1", spawnDepth: 1, description: "one" }))
  helper(at, "a2", new Claude("a2").person("do", 3).call("c3", "Agent", { description: "three" }, 4).result("c3", 8, "ok", over("a3")), note("a2", { toolUseId: "c2", spawnDepth: 2, description: "two", parentAgentId: "a1" }))
  helper(at, "a3", new Claude("a3").person("do", 4), note("a3", { toolUseId: "c3", spawnDepth: 3, description: "three", parentAgentId: "a2" }))
  helper(at, "b1", new Claude("b1").person("do", 2), note("b1", { toolUseId: "d1", spawnDepth: 1, description: "other" }))
  return at
}

test("Claude Code: a helper's helper names the helper that started it, however much its note says", async () => {
  const notes: Record<string, (id: string, m: Record<string, unknown>) => Record<string, unknown> | undefined> = {
    "the parent named": (_id, m) => m,
    "the call and the depth only": (_id, { parentAgentId: _p, ...m }) => m,
    "the call only": (_id, m) => ({ toolUseId: m.toolUseId }),
    "no note at all": () => undefined,
  }
  for (const [what, note] of Object.entries(notes)) {
    await using("parents", async (dir, files) => {
      const at = three(dir, note)
      const said = (await files.look(at))!
      assert.deepEqual(tree(said.helpers), ["a1<s running", "b1<s succeeded", "a2<a1 running", "a3<a2 succeeded"], what)
      assert.deepEqual(one(said.helpers, "a3"), { helperId: "a3", callId: "c3", purpose: "three", parent: "a2", startedAt: sec(4), endedAt: sec(8), state: "succeeded", tokens: 12 }, what)
    })
  }
})

test("Claude Code: watched, a helper's helper is told while it works, from its start in the foreground to its end", async () => {
  await using("parents-watch", async (dir, files) => {
    const at = put(dir, "claude_code", new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).lines)
    let now: Said | undefined
    files.watch(at, (s) => (now = s))
    await until(() => now !== undefined, "the first word")
    assert.deepEqual(now!.helpers, [], "a call without an answer names no helper")
    // Neither is answered yet: only the notes and the calls say who started whom.
    const a1 = new Claude("a1").person("do", 1).call("c2", "Agent", { description: "two" }, 3)
    const p1 = helper(at, "a1", a1, { toolUseId: "c1", spawnDepth: 1, description: "one" })
    helper(at, "a2", new Claude("a2").person("do", 3), { toolUseId: "c2", spawnDepth: 2, description: "two" })
    await until(() => now!.helpers.length === 2, "both")
    assert.deepEqual(tree(now!.helpers), ["a1<s running", "a2<a1 running"], "the one between is told too: its helper hangs from it")
    assert.equal(one(now!.helpers, "a2").startedAt, sec(3))
    const n = a1.lines.length
    a1.result("c2", 7, "ok", over("a2"))
    fs.appendFileSync(p1.path, jsonl(a1.lines.slice(n)))
    await until(() => one(now!.helpers, "a2").state === "succeeded", "its end")
    // A second one, started long after the session's own file fell silent.
    const m = a1.lines.length
    a1.call("c4", "Agent", { description: "four" }, 20).result("c4", 20, "ok", bg("a4"))
    helper(at, "a4", new Claude("a4").person("do", 20), { toolUseId: "c4", spawnDepth: 2, description: "four" })
    fs.appendFileSync(p1.path, jsonl(a1.lines.slice(m)))
    await until(() => now!.helpers.length === 3, "the other one")
    assert.equal(one(now!.helpers, "a4").parent, "a1")
    const k = a1.lines.length
    a1.notice("a4", "failed", "Agent failed", 30)
    fs.appendFileSync(p1.path, jsonl(a1.lines.slice(k)))
    await until(() => one(now!.helpers, "a4").state === "failed", "its notice")
    assert.deepEqual((await files.look(at))!.helpers, now!.helpers, "a fresh look says the same")
  })
})

test("Claude Code: a forked helper begins with its parent's lines: what those started isn't its own", async () => {
  await using("parents-fork", async (dir, files) => {
    const first = new Claude("f").person("do", 1).call("c2", "Agent", { description: "two" }, 3).result("c2", 3, "ok", bg("a2"))
    const main = new Claude().person("go", 0).call("c0", "Agent", { description: "zero" }, 1).result("c0", 1, "ok", bg("b0")).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("z1")).call("c9", "Agent", { description: "fork" }, 5).result("c9", 5, "ok", bg("a9"))
    const at = put(dir, "claude_code", main.lines)
    helper(at, "z1", first, { toolUseId: "c1", spawnDepth: 1 })
    helper(at, "a2", new Claude("a2").person("do", 3), { toolUseId: "c2", spawnDepth: 2 })
    // Its name comes first among the files, and it holds both the session's calls and the helper's.
    helper(at, "a9", new Claude("m").person("go", 0).call("c0", "Agent", {}, 1).call("c2", "Agent", { description: "two" }, 3).result("c2", 3, "ok", bg("a2")), { toolUseId: "c9", spawnDepth: 1, isFork: true })
    helper(at, "b0", new Claude("b0").person("do", 1), { toolUseId: "c0", spawnDepth: 1 })
    assert.deepEqual(tree((await files.look(at))!.helpers), ["b0<s running", "z1<s running", "a9<s running", "a2<z1 running"])
  })
})

test("Claude Code: notes that lie, loop or are damaged name no wrong file and stop nothing", async () => {
  await using("parents-notes", async (dir, files) => {
    const at = put(dir, "claude_code", new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("a1")).lines)
    fs.writeFileSync(path.join(dir, "outside.jsonl"), jsonl(new Claude("o").call("x5", "Agent", { description: "outside" }, 1).lines))
    const c = () => new Claude("h").person("do", 1)
    // It says another started it than the session, which holds the call.
    helper(at, "a1", c(), { toolUseId: "c1", spawnDepth: 2, parentAgentId: "a2" })
    helper(at, "a2", c(), { toolUseId: "x2", spawnDepth: 2, parentAgentId: "a3" })
    helper(at, "a3", c(), { toolUseId: "x3", spawnDepth: 2, parentAgentId: "a2" })
    helper(at, "a4", c(), { toolUseId: "x4", spawnDepth: 2, parentAgentId: "a4" })
    helper(at, "a5", c(), { toolUseId: "x5", spawnDepth: 2, parentAgentId: "../../outside" })
    helper(at, "a6", c(), "{ broken")
    helper(at, "a7", c(), { toolUseId: 7, spawnDepth: "2", parentAgentId: ["a1"], description: {} })
    helper(at, "a8", c(), { toolUseId: "x8", spawnDepth: 2, description: "nobody's" })
    const hs = (await files.look(at))!.helpers
    assert.equal(one(hs, "a1").parent, "s", "the session's own call wins")
    for (const id of ["a2", "a3", "a4", "a5", "a8"]) assert.deepEqual([one(hs, id).parent, one(hs, id).state], [undefined, "ended_unknown"], `${id}: not known, and said so`)
    assert.equal(one(hs, "a8").purpose, "nobody's")
    assert.deepEqual(hs.map((h) => h.helperId).filter((id) => id === "a6" || id === "a7"), [], "nothing says they are a helper's helpers")
  })
})

test("Claude Code: a workflow's helpers aren't listed, but one of theirs names them; a file one folder deeper is found", async () => {
  await using("parents-workflow", async (dir, files) => {
    const main = new Claude().person("go", 0).call("w", "Workflow", { name: "w" }, 1).result("w", 1, "ok", { status: "async_launched", taskId: "w1", runId: "wf_1" }).call("c1", "Agent", { description: "one" }, 2).result("c1", 2, "ok", bg("a1"))
    const at = put(dir, "claude_code", main.lines)
    helper(at, "e1", new Claude("e1").person("step", 1).call("c5", "Agent", { description: "five" }, 3).result("c5", 3, "ok", bg("a5")), { agentType: "workflow-subagent" }, "workflows/wf_1")
    helper(at, "a5", new Claude("a5").person("do", 3), { toolUseId: "c5", spawnDepth: 2 })
    helper(at, "a1", new Claude("a1").person("do", 2).call("c6", "Agent", { description: "six" }, 4).result("c6", 4, "ok", bg("a6")), { toolUseId: "c1", spawnDepth: 1 }, "deeper")
    helper(at, "a6", new Claude("a6").person("do", 4), { toolUseId: "c6", spawnDepth: 2 }, "deeper")
    assert.deepEqual(tree((await files.look(at))!.helpers), ["a1<s running", "a5<e1 running", "a6<a1 running"])
  })
})

test("Claude Code, older versions: a helper's lines in the session's own file: its helper names it, or nobody", async () => {
  await using("parents-older", async (dir, files) => {
    const c = new Claude().person("go", 0).call("c1", "Task", { description: "one" }, 1)
    c.extra = { isSidechain: true, agentId: "a1" }
    c.call("c2", "Task", { description: "two" }, 2).result("c2", 3, "ok", over("a2"))
    c.extra = { isSidechain: true }
    c.call("c3", "Task", { description: "three" }, 4).result("c3", 5, "ok", over("a3"))
    c.extra = {}
    c.result("c1", 6, "ok", over("a1"))
    assert.deepEqual(tree((await files.look(put(dir, "claude_code", c.lines)))!.helpers), ["a2<a1 succeeded", "a3<? succeeded", "a1<s succeeded"])
  })
})

const spawn = (id: string, agentPath: string | undefined, s: number, kind = "started") => ({ type: "sub_agent_activity", occurred_at_ms: sec(s), agent_thread_id: id, ...(agentPath ? { agent_path: agentPath } : {}), kind })
const thread = (id: string, parent: string | undefined, agentPath: string | undefined, s: number) =>
  new Codex().meta(s, { id, ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_path: agentPath } } }, parent_thread_id: parent } : {}), ...(agentPath ? { agent_path: agentPath } : {}) }).start(s)

test("Codex: a helper's own first line names its parent; without its file its path does", async () => {
  await using("parents-codex", async (dir, files) => {
    const day = path.join(dir, "sessions/2027/03/04")
    // The session's file tells of all of them; the threads' own words, or the paths, say who started whom.
    const main = new Codex().meta().start(0).ev(1, spawn("t-1", "/root/reader", 1)).ev(2, spawn("t-2", "/root/reader/writer", 2)).ev(3, spawn("t-3", "/root/lost/one", 3)).ev(4, spawn("t-4", "helper-four", 4)).ev(5, spawn("t-5", "/root/five", 5))
    const p = put(day, "codex", main.lines, "rollout-x-t-0")
    const at: ConversationAt = { agent: "codex", sessionId: "t-0", path: p.path }
    assert.deepEqual(tree((await files.look(at))!.helpers), ["t-1<t-0 running", "t-2<t-1 running", "t-3<? running", "t-4<t-0 running", "t-5<t-0 running"], "from the paths alone")
    put(day, "codex", thread("t-1", "t-0", "/root/reader", 1).lines, "rollout-x-t-1")
    put(day, "codex", thread("t-5", "t-2", "/root/five", 5).lines, "rollout-x-t-5")
    assert.deepEqual(tree((await files.look(at))!.helpers), ["t-1<t-0 running", "t-2<t-1 running", "t-3<? running", "t-4<t-0 running", "t-5<t-2 running"], "its own word wins over the path")
  })
})

test("Codex: a helper told of only in its parent's file is listed, watched to its end; no file twice", async () => {
  await using("parents-codex-watch", async (dir, files) => {
    const day = path.join(dir, "sessions/2027/03/04")
    const p = put(day, "codex", new Codex().meta().start(0).ev(1, spawn("t-1", "/root/reader", 1)).ev(2, spawn("../../x", "/root/x", 2)).lines, "rollout-x-t-0")
    const one1 = thread("t-1", "t-0", "/root/reader", 1)
    const p1 = put(day, "codex", one1.lines, "rollout-x-t-1")
    const at: ConversationAt = { agent: "codex", sessionId: "t-0", path: p.path }
    let now: Said | undefined
    files.watch(at, (s) => (now = s))
    await until(() => now !== undefined, "the first word")
    assert.deepEqual(tree(now!.helpers), ["t-1<t-0 running", "../../x<t-0 running"])
    put(day, "codex", thread("t-2", "t-1", "/root/reader/writer", 5).ev(6, spawn("t-1", "/root/reader", 6)).lines, "rollout-x-t-2")
    fs.appendFileSync(p1.path, jsonl([{ timestamp: "2027-03-04T09:00:05.000Z", type: "event_msg", payload: spawn("t-2", "/root/reader/writer", 5) }]))
    await until(() => now!.helpers.length === 3, "the helper's helper")
    assert.deepEqual(tree(now!.helpers), ["t-1<t-0 running", "../../x<t-0 running", "t-2<t-1 running"])
    fs.appendFileSync(p1.path, jsonl([{ timestamp: "2027-03-04T09:00:09.000Z", type: "event_msg", payload: spawn("t-2", "/root/reader/writer", 9, "completed") }]))
    await until(() => one(now!.helpers, "t-2").state === "succeeded", "its end")
    assert.equal(one(now!.helpers, "t-2").endedAt, sec(9))
  })
})

test("a session without a helper's helper: no helper's file is read, and a quiet one asks for no time", async () => {
  const time = new FakeTime()
  await using(
    "parents-quiet",
    async (dir, files) => {
      const c = new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("a1")).call("c2", "Agent", { description: "two" }, 1).result("c2", 2, "ok", bg("a2"))
      const at = put(dir, "claude_code", c.lines)
      const file = helper(at, "a1", new Claude("a1").person("do", 1), { toolUseId: "c1", spawnDepth: 1 })
      const a2 = helper(at, "a2", new Claude("a2").person("do", 1), { toolUseId: "c2", spawnDepth: 1 })
      // Opening the helper's conversation would be told by its time of last reading; a pipe would hold it for good.
      fs.rmSync(file.path)
      execFileSync("mkfifo", [file.path])
      let told = 0
      const stop = files.watch(at, () => told++)
      await until(() => told > 0, "the first word")
      for (let i = 0; i < 60; i++) {
        time.advance(1000)
        await sleep(1)
      }
      assert.equal(told, 1)
      assert.equal(time.pending, 0, "nothing is waited for")
      fs.appendFileSync(a2.path, jsonl(new Claude("b2").bash("b", "make", 5, 6).lines))
      await sleep(60)
      assert.equal(time.pending, 0, "a helper known already that writes on isn't looked for")
      helper(at, "a7", new Claude("a7").person("do", 1), { toolUseId: "x", spawnDepth: 2 })
      await until(() => time.pending > 0, "a new file is")
      stop()
      assert.equal(files.watching, 0)
    },
    time,
  )
})

test("nobody wants it any more before its helpers were found: the search ends, and no watcher is left", async () => {
  await using("parents-letgo", async (dir, files) => {
    const at = three(dir, (_id, { parentAgentId: _p, ...m }) => m)
    for (let i = 0; i < 20; i++) {
      const stop = files.watch(at, () => {})
      if (i % 3) await sleep(i % 5)
      stop()
      assert.equal(files.watching, 0)
    }
    await sleep(50)
    assert.equal(folderWatches.count(), 0)
  })
})

/** The fork's file (its name comes first) and the real parent's both hold the call; only the notes tell them apart. */
function forked(): { id: string; lines: unknown[]; meta: Record<string, unknown> }[] {
  return [
    { id: "a0", lines: new Claude("m").person("do", 1).call("c2", "Agent", { description: "two" }, 3).result("c2", 3, "ok", bg("a2")).lines, meta: { toolUseId: "c9", spawnDepth: 2, isFork: true } },
    { id: "z1", lines: new Claude("z1").person("do", 1).call("c2", "Agent", { description: "two" }, 3).result("c2", 3, "ok", bg("a2")).call("c9", "Agent", { description: "fork" }, 5).result("c9", 5, "ok", bg("a0")).notice("a2", "completed", "done", 9).lines, meta: { toolUseId: "c1", spawnDepth: 1 } },
    { id: "a2", lines: new Claude("a2").person("do", 3).call("c3", "Agent", { description: "three" }, 4).result("c3", 8, "ok", over("a3")).lines, meta: { toolUseId: "c2", spawnDepth: 2 } },
    { id: "a3", lines: new Claude("a3").person("do", 4).lines, meta: { toolUseId: "c3", spawnDepth: 3 } },
  ]
}
const FORKED = ["z1<s running", "a2<z1 succeeded", "a3<a2 succeeded", "a0<z1 running"]

test("Claude Code: the notes come after the files: a parent taken from a fork's copied lines is put right", async () => {
  await using("parents-late-notes", async (dir, files) => {
    const at = put(dir, "claude_code", new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("z1")).lines)
    const all = forked()
    for (const f of all) helper(at, f.id, Object.assign(new Claude(f.id), { lines: f.lines }))
    let now: Said | undefined
    files.watch(at, (s) => (now = s))
    await until(() => now !== undefined && now.helpers.length > 1, "a first guess without notes")
    for (const f of all) fs.writeFileSync(path.join(dir, "s", "subagents", `agent-${f.id}.meta.json`), JSON.stringify(f.meta))
    await until(() => tree(now!.helpers).join() === FORKED.join(), "the parents put right")
  })
})

test("in whatever order the files, notes and lines come, a watcher ends with what a fresh look says", async () => {
  const { rand } = seeded("parents")
  const pick = (n: number) => Math.floor(rand() * n)
  for (let run = 0; run < 12; run++) {
    const codex = run % 3 === 2
    await using("parents-random", async (dir, files) => {
      const queues: { file: string; parts: string[] }[] = []
      const day = path.join(dir, "sessions/2027/03/04")
      const at: ConversationAt = codex ? { agent: "codex", sessionId: "t-0", path: path.join(day, "rollout-x-t-0.jsonl") } : { agent: "claude_code", sessionId: "s", path: path.join(dir, "s.jsonl") }
      const add = (file: string, lines: unknown[]) => queues.push({ file, parts: lines.map((l) => jsonl([l])) })
      if (codex) {
        add(at.path, new Codex().meta().start(0).ev(1, spawn("t-1", "/root/a", 1)).ev(9, spawn("t-1", "/root/a", 9, "completed")).lines)
        add(path.join(day, "rollout-x-t-1.jsonl"), thread("t-1", "t-0", "/root/a", 1).ev(2, spawn("t-2", "/root/a/b", 2)).ev(6, spawn("t-2", "/root/a/b", 6, "completed")).lines)
        add(path.join(day, "rollout-x-t-2.jsonl"), thread("t-2", "t-1", "/root/a/b", 2).ev(3, spawn("t-3", "/root/a/b/c", 3)).lines)
      } else {
        add(at.path, new Claude().person("go", 0).call("c1", "Agent", { description: "one" }, 1).result("c1", 1, "ok", bg("z1")).say("ok", 2, "end_turn").lines)
        for (const f of forked()) {
          const file = path.join(dir, "s", "subagents", `agent-${f.id}`)
          add(`${file}.jsonl`, f.lines.map((l) => ({ ...(l as object), isSidechain: true, agentId: f.id })))
          queues.push({ file: `${file}.meta.json`, parts: [JSON.stringify(f.meta)] })
        }
      }
      fs.mkdirSync(path.dirname(at.path), { recursive: true })
      let now: Said | undefined
      files.watch(at, (s) => (now = s))
      while (queues.length) {
        const i = pick(queues.length)
        const q = queues[i]!
        fs.mkdirSync(path.dirname(q.file), { recursive: true })
        fs.appendFileSync(q.file, q.parts.shift()!)
        if (!q.parts.length) queues.splice(i, 1)
        if (rand() < 0.4) await sleep(pick(120))
      }
      const want = codex ? ["t-1<t-0 succeeded", "t-2<t-1 succeeded", "t-3<t-2 running"] : FORKED
      const look = (await files.look(at))!
      assert.deepEqual(tree(look.helpers), want)
      await until(() => isDeepStrictEqual(now?.helpers, look.helpers), `run ${run}`, 8000).catch(() => assert.deepEqual(now?.helpers, look.helpers))
    })
  }
})
