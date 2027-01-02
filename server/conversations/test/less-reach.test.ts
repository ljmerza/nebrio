/**
 * The conversations of isolated sessions that reach less, kept under
 * `less-reach/<sessionId>/agent/`. They are read, followed, searched and listed there, never looked for among the agents'
 * own; and as a container writes in that folder, nothing put into it leads the reader anywhere else.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import * as fs from "node:fs"
import fsp from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import * as path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { Chats, ConversationFiles, findConversation, findHelper, folderWatches, handover, listLessReach, readUse, type Homes, type LessReachRecord, type Said } from "../src/index.ts"
import { INSIDE_LIMITS } from "../src/limits.ts"
import type { ConversationAt } from "../src/said.ts"
import { confinedTo, listFolder } from "../src/inside.ts"
import { claudeSink, codexSink } from "./fixtures.ts"
import { FakeTime, handed, jsonl, readWhole, plain, tempDir, search, realTime as real, until } from "./helpers.ts"
import { Claude, Codex, put, sec, short } from "./work-lines.ts"


interface World {
  dir: string
  state: string
  homes: Homes
  records: Map<string, LessReachRecord>
  files: ConversationFiles
  /** The agent's folder of a session that reaches less. */
  agent(id: string): string
  claude(id: string, lines: unknown[], within?: string): ConversationAt
  codex(id: string, lines: unknown[], within?: string): ConversationAt
  own(id: string, lines: unknown[]): ConversationAt
}

async function world(name: string, f: (w: World) => Promise<void>): Promise<void> {
  const t = await tempDir(name)
  const state = path.join(t.dir, "state", "less-reach")
  fs.mkdirSync(state, { recursive: true, mode: 0o700 })
  const records = new Map<string, LessReachRecord>()
  const homes: Homes = { claude: [path.join(t.dir, "claude")], codex: [path.join(t.dir, "codex")], lessReach: { folder: state, record: (id) => records.get(id) } }
  const files = new ConversationFiles({ clock: real, timer: real, homes })
  const agent = (id: string): string => path.join(state, id, "agent")
  try {
    await f({
      dir: t.dir,
      state,
      homes,
      records,
      files,
      agent,
      claude: (id, lines, within = id) => put(path.join(agent(within), "projects", "-w"), "claude_code", lines, id),
      codex: (id, lines, within = id) => ({ ...put(path.join(agent(within), "sessions/2027/03/04"), "codex", lines, `rollout-2027-03-04T09-00-00-${id}`), sessionId: id }),
      own: (id, lines) => put(path.join(t.dir, "claude/projects/-w"), "claude_code", lines, id),
    })
    files.stop()
    assert.equal(folderWatches.count(), 0, "nothing is left watched")
  } finally {
    files.stop()
    await t.cleanup()
  }
}

const talk = (words: string, s = 0): unknown[] => new Claude().person(words, s).say(`About ${words}.`, s + 1, "end_turn").end(s + 2, 2000).lines
const SECRET = "the person's own private words"
const clock = { now: () => Date.now() }
const names = (list: { at: ConversationAt }[]): string[] => list.map((k) => `${k.at.agent}:${k.at.sessionId}`)

// ---------------------------------------------------------------- there, and none among the agent's own

test("T-11.8 (the reader's half): a conversation under less-reach/ and none among the agent's own is found, listed, read, searched, counted and handed over, for both agents", async () => {
  await world("lr-both", async (w) => {
    for (const [agent, at, sink] of [
      ["claude_code", w.claude("e7-less", claudeSink()), claudeSink()],
      ["codex", w.codex("c9-less", codexSink()), codexSink()],
    ] as const) {
      const found = await findConversation(w.homes, agent, at.sessionId)
      assert.deepEqual(found, at)
      // The same entries, words, use and hand-over as the same lines give anywhere else.
      const elsewhere: ConversationAt = { ...at, path: path.join(w.dir, `${at.sessionId}.jsonl`) }
      fs.writeFileSync(elsewhere.path, jsonl(sink))
      const there = await readWhole(found!)
      assert.ok(there.deriver.entries().length > 5)
      assert.deepEqual(plain(there.deriver.entries()), plain((await readWhole(elsewhere)).deriver.entries()))
      const said = (await w.files.look(found!))!
      assert.ok(said.turn.kind !== "none")
      // (`leftFor` is the one thing not believed there: a test of its own.)
      const same = (s: Said): unknown => ({ ...s, at: 0, helpers: 0, leftFor: 0 })
      assert.deepEqual(same(said), same((await w.files.look(elsewhere))!))
      const o = { usesPlanWindows: true, readAt: 1 }
      assert.deepEqual(await readUse(found!, o), await readUse(elsewhere, o))
      const text = await handed(found!)
      assert.ok(text.text.length > 50)
      assert.deepEqual(text, await handover(elsewhere))
    }
    const list = await listLessReach(w.homes.lessReach!)
    assert.deepEqual(names(list).sort(), ["claude_code:e7-less", "codex:c9-less"])
    for (const k of list) {
      const st = fs.statSync(k.at.path)
      assert.equal(k.bytes, st.size)
      assert.equal(k.lastWrittenAt, Math.round(st.mtimeMs))
    }
  })
})

test("listed newest first beside the agent's own, and found by a search among them; what else stands in less-reach/ is no conversation", async () => {
  await world("lr-search", async (w) => {
    const now = Date.now()
    const dated = (at: ConversationAt, ago: number): ConversationAt => (fs.utimesSync(at.path, (now - ago) / 1000, (now - ago) / 1000), at)
    const old = dated(w.claude("old", talk("ferry timetable, old")), 50_000)
    const own = dated(w.own("own", talk("ferry timetable, own")), 40_000)
    const fresh = dated(w.claude("fresh", talk("ferry timetable, fresh")), 30_000)
    for (const f of ["waiting.json", "waiting-2.json"]) fs.writeFileSync(path.join(w.state, f), '{"format":1,"schedules":[],"waiting":[]}')
    fs.mkdirSync(path.join(w.state, "door-only", "door"), { recursive: true })
    fs.mkdirSync(w.agent("nothing-said"), { recursive: true })
    fs.mkdirSync(path.join(w.state, ".hidden", "agent"), { recursive: true })
    const list = await listLessReach(w.homes.lessReach!)
    assert.deepEqual(names(list), ["claude_code:fresh", "claude_code:old"])
    const candidates = [old, own, fresh].map((at) => ({ at, name: at.sessionId, project: "ferry" }))
    const r = await search(candidates, "ferry timetable", { clock })
    assert.deepEqual([r.hits.map((h) => h.sessionId), r.incomplete], [["fresh", "own", "old"], false])
    assert.deepEqual(await listLessReach({ folder: path.join(w.dir, "not-there") }), [])
  })
})

test("it is kept up as it grows, its chat followed, its helpers' chats and work read, all in its own folder", async () => {
  await world("lr-live", async (w) => {
    const c = new Claude().person("go", 0).call("h1", "Agent", { description: "one" }, 1).result("h1", 1, "ok", { isAsync: true, status: "async_launched", agentId: "a1" })
    const at = w.claude("e7", c.lines)
    put(path.join(path.dirname(at.path), "e7", "subagents"), "claude_code", new Claude("h").person("do", 1).edit("x1", "/w/orchard/a", 2, 3).lines, "agent-a1")
    let said: Said | undefined
    const stop = w.files.watch(at, (s) => (said = s))
    await until(() => said !== undefined, "the first word")
    assert.deepEqual(said!.helpers.map((h) => `${h.helperId} ${h.state}`), ["a1 running"])
    const n = c.lines.length
    c.say("Nearly there.", 5)
    fs.appendFileSync(at.path, jsonl(c.lines.slice(n)))
    await until(() => said!.lastWords?.text === "Nearly there.", "what was added")
    stop()
    assert.deepEqual((await w.files.lookWork(at))!.calls.map(short), ["a1/x1 file done 2-3 changed:/w/orchard/a"])
    const time = new FakeTime()
    const chats = new Chats({ clock: time, timer: time, homes: w.homes, locate: async (id) => ((f) => (f ? { at: f } : { refused: "gone" as const }))(await findConversation(w.homes, "claude_code", id)) })
    try {
      const main = await chats.follow({ sessionId: "e7" }, undefined, { send: () => {} })
      assert.ok("ok" in main && main.ok.entries.some((e) => e.kind === "reply" && e.markdown === "Nearly there."))
      const helper = await chats.page({ sessionId: "e7", helperId: "a1" }, 1e9, 10)
      assert.ok("ok" in helper && helper.ok.entries.length > 0)
      assert.ok("refused" in (await chats.page({ sessionId: "e7", helperId: "a2" }, 1e9, 10)))
    } finally {
      chats.stop()
    }
  })
})

// ---------------------------------------------------------------- which place counts

test("TS-45 (the reader's half): a session that reaches less is never taken from among the agent's own, not even when it has said nothing yet", async () => {
  await world("lr-which", async (w) => {
    w.own("both", talk("wide"))
    const narrow = w.claude("both", talk("narrow"))
    assert.deepEqual(await findConversation(w.homes, "claude_code", "both"), narrow)
    // Its folder is there and empty.
    w.own("early", talk("wide"))
    fs.mkdirSync(w.agent("early"), { recursive: true })
    assert.equal(await findConversation(w.homes, "claude_code", "early"), null)
    // The record says it reaches less; its folder is gone.
    w.own("lost", talk("wide"))
    w.records.set("lost", {})
    assert.equal(await findConversation(w.homes, "claude_code", "lost"), null)
    // The folder is something else than a folder.
    w.own("odd", talk("wide"))
    fs.mkdirSync(path.join(w.state, "odd"))
    fs.symlinkSync(path.join(w.dir, "claude"), w.agent("odd"))
    assert.equal(await findConversation(w.homes, "claude_code", "odd"), null)
    assert.deepEqual(names(await listLessReach(w.homes.lessReach!)), ["claude_code:both"])
  })
})

test("an ordinary session is found where it always was, also with a door of its own and on a server without less-reach/", async () => {
  await world("lr-ordinary", async (w) => {
    const own = w.own("plain", talk("wide"))
    fs.mkdirSync(path.join(w.state, "plain", "door"), { recursive: true })
    assert.deepEqual(await findConversation(w.homes, "claude_code", "plain"), own)
    fs.rmSync(w.state, { recursive: true })
    assert.deepEqual(await findConversation(w.homes, "claude_code", "plain"), own)
  })
})

test("a server that isn't told of less-reach/ finds none of its conversations", async () => {
  await world("lr-older", async (w) => {
    w.claude("e7", talk("narrow"))
    w.codex("c9", codexSink())
    const older: Homes = { claude: w.homes.claude, codex: w.homes.codex }
    assert.equal(await findConversation(older, "claude_code", "e7"), null)
    assert.equal(await findConversation(older, "codex", "c9"), null)
  })
})

test("a conversation that got a new id in the same folder is found and listed only when its record says so; otherwise nobody speaks for another session", async () => {
  await world("lr-new-id", async (w) => {
    w.claude("first", talk("before /clear"))
    const second = w.claude("second", talk("after /clear"), "first")
    // One session's agent writes a file under another session's id.
    w.claude("victim", talk("not mine"), "first")
    const victim = w.own("victim", talk("mine"))
    w.claude("other", talk("mine too"))
    w.claude("other", talk("not mine"), "first")
    assert.deepEqual(names(await listLessReach(w.homes.lessReach!)).sort(), ["claude_code:first", "claude_code:other"])
    assert.equal(await findConversation(w.homes, "claude_code", "second"), null)
    w.records.set("second", { keptWith: "first" })
    assert.deepEqual(await findConversation(w.homes, "claude_code", "second"), second)
    assert.deepEqual(names(await listLessReach(w.homes.lessReach!)).sort(), ["claude_code:first", "claude_code:other", "claude_code:second"])
    assert.deepEqual(await findConversation(w.homes, "claude_code", "victim"), victim)
    assert.equal((await findConversation(w.homes, "claude_code", "other"))!.path, path.join(w.agent("other"), "projects/-w/other.jsonl"))
    // A record's words are looked at like any other id.
    for (const keptWith of ["", ".", "..", "../..", "a/b"]) {
      w.records.set("second", { keptWith })
      assert.equal(await findConversation(w.homes, "claude_code", "second"), null, keptWith)
    }
    assert.equal(await findConversation(w.homes, "claude_code", "../first"), null)
  })
})

test("whose files they are, where both agents' stand in one folder: the record's agent, and the newest of two with one id", async () => {
  await world("lr-agents", async (w) => {
    w.claude("x", talk("made up"))
    const cx = w.codex("x", codexSink())
    assert.deepEqual(names(await listLessReach(w.homes.lessReach!)), ["claude_code:x"])
    w.records.set("x", { agent: "codex" })
    assert.deepEqual((await listLessReach(w.homes.lessReach!)).map((k) => k.at), [cx])
    const older = w.claude("y", talk("one"))
    fs.utimesSync(older.path, 1000, 1000)
    const newer = put(path.join(w.agent("y"), "projects", "-z"), "claude_code", talk("two"), "y")
    assert.deepEqual(await findConversation(w.homes, "claude_code", "y"), newer)
  })
})

// ---------------------------------------------------------------- what the container may put there

test("confinedTo: the first less-reach/<id>/agent counts, so nothing made inside can move the border", () => {
  assert.equal(confinedTo("/s/less-reach/a/agent/projects/p/a.jsonl"), "/s/less-reach/a/agent")
  assert.equal(confinedTo("/s/less-reach/a/agent/projects/less-reach/b/agent/x"), "/s/less-reach/a/agent")
  assert.equal(confinedTo("/s/less-reach/a/agent"), "/s/less-reach/a/agent")
  for (const p of ["/h/.claude/projects/-s-less-reach-a-agent/x.jsonl", "/s/less-reach/a/agent/../../../x", "/s/less-reach/a/door/s", "/s/less-reach/waiting.json"]) assert.equal(confinedTo(p), null, p)
})

test("less reach: a link instead of the conversation, a folder on the way or a helper's file shows nothing of what it leads to", async () => {
  await world("lr-links", async (w) => {
    const own = w.own("mine", talk(SECRET))
    const ownDir = path.dirname(own.path)
    put(path.join(ownDir, "mine", "subagents"), "claude_code", talk(SECRET), "agent-b1")
    fs.writeFileSync(path.join(ownDir, "mine/subagents/agent-b1.meta.json"), JSON.stringify({ description: SECRET, spawnDepth: 2 }))
    const nothing = async (at: ConversationAt, what: string): Promise<void> => {
      assert.equal(await findConversation(w.homes, at.agent, at.sessionId), null, what)
      assert.equal(await w.files.look(at), null, what)
      assert.equal(await w.files.lookWork(at), null, what)
      assert.equal(await readUse(at, { usesPlanWindows: false, readAt: 1 }), null, what)
      assert.equal(await handover(at), null, what)
      assert.deepEqual((await search([{ at, name: "n", project: "p" }], "private words", { clock })).hits, [], what)
      let told: Said | undefined
      const stop = w.files.watch(at, (s) => (told = s))
      await until(() => told !== undefined, what)
      assert.deepEqual(told!.turn, { kind: "none" }, what)
      stop()
    }
    const at = (id: string): ConversationAt => ({ agent: "claude_code", sessionId: id, path: path.join(w.agent(id), "projects/-w", `${id}.jsonl`) })
    // The file itself.
    fs.mkdirSync(path.dirname(at("l1").path), { recursive: true })
    fs.symlinkSync(own.path, at("l1").path)
    await nothing(at("l1"), "the file")
    // The project's folder, then the one above it.
    fs.mkdirSync(path.join(w.agent("mine"), "projects"), { recursive: true })
    fs.symlinkSync(ownDir, path.join(w.agent("mine"), "projects/-w"))
    await nothing(at("mine"), "the project's folder")
    fs.rmSync(path.join(w.agent("mine"), "projects"), { recursive: true })
    fs.symlinkSync(path.join(w.dir, "claude/projects"), path.join(w.agent("mine"), "projects"))
    await nothing(at("mine"), "projects/")
    assert.deepEqual(await listLessReach(w.homes.lessReach!), [])
    // Codex's.
    const cx: ConversationAt = { agent: "codex", sessionId: "cx", path: path.join(w.agent("cx"), "sessions/2027/03/04/rollout-x-cx.jsonl") }
    fs.mkdirSync(path.dirname(cx.path), { recursive: true })
    fs.symlinkSync(own.path, cx.path)
    await nothing(cx, "a rollout")

    // A true conversation whose helpers' folder, helper's file or note is a link.
    const main = w.claude("h", new Claude().person("go", 0).lines)
    const beside = path.join(path.dirname(main.path), "h")
    const noHelper = async (what: string): Promise<void> => {
      assert.equal(await findHelper(main, "b1", w.homes), null, what)
      const said = (await w.files.look(main))!
      assert.deepEqual(said.helpers, [], what)
      assert.deepEqual((await w.files.lookWork(main))!.calls, [], what)
      assert.equal((await readUse(main, { usesPlanWindows: false, readAt: 1 }))!.tokens, undefined, what)
    }
    fs.symlinkSync(path.join(ownDir, "mine"), beside)
    await noHelper("the session's folder")
    fs.rmSync(beside)
    fs.mkdirSync(beside)
    fs.symlinkSync(path.join(ownDir, "mine/subagents"), path.join(beside, "subagents"))
    await noHelper("subagents/")
    fs.rmSync(path.join(beside, "subagents"))
    fs.mkdirSync(path.join(beside, "subagents"))
    fs.symlinkSync(path.join(ownDir, "mine/subagents/agent-b1.jsonl"), path.join(beside, "subagents/agent-b1.jsonl"))
    await noHelper("a helper's file")
    fs.rmSync(path.join(beside, "subagents/agent-b1.jsonl"))
    put(path.join(beside, "subagents"), "claude_code", new Claude("k").person("do", 1).lines, "agent-b1")
    fs.symlinkSync(path.join(ownDir, "mine/subagents/agent-b1.meta.json"), path.join(beside, "subagents/agent-b1.meta.json"))
    assert.ok(!JSON.stringify(await w.files.look(main)).includes(SECRET), "a helper's note")
  })
})

test("less reach: a file swapped for a link while it is kept read, and a folder swapped in the very moment of opening, show nothing", async () => {
  await world("lr-swap", async (w) => {
    const own = w.own("e7", talk(SECRET))
    const at = w.claude("e7", talk("harmless"))
    const seen: string[] = []
    const stop = w.files.watch(at, (s) => seen.push(JSON.stringify(s)))
    await until(() => seen.length > 0, "the first word")
    assert.match(seen[0]!, /harmless/)
    fs.symlinkSync(own.path, `${at.path}.new`)
    fs.renameSync(`${at.path}.new`, at.path)
    await until(() => !seen.at(-1)!.includes("harmless"), "that it is gone")
    // Put back as a file of its own: read again.
    fs.writeFileSync(`${at.path}.new`, jsonl(talk("harmless again")))
    fs.renameSync(`${at.path}.new`, at.path)
    await until(() => seen.at(-1)!.includes("harmless again"), "that it is back")
    stop()
    assert.ok(!seen.join().includes(SECRET))

    // Between looking and opening the folder leads outside, and straight after it is as it was.
    const folder = path.dirname(at.path)
    const { open } = fsp
    let swapped = 0
    const patch = (f: typeof open): void => {
      fsp.open = f
      syncBuiltinESMExports()
    }
    patch((async (p: string, ...rest: unknown[]) => {
      if (p !== at.path) return (open as (...a: unknown[]) => unknown)(p, ...rest)
      swapped++
      fs.renameSync(folder, `${folder}.aside`)
      fs.symlinkSync(path.dirname(own.path), folder)
      try {
        return await (open as (...a: unknown[]) => unknown)(p, ...rest)
      } finally {
        fs.rmSync(folder)
        fs.renameSync(`${folder}.aside`, folder)
      }
    }) as unknown as typeof open)
    try {
      assert.equal(await w.files.look(at), null)
      assert.equal(await handover(at), null)
      assert.ok(swapped >= 2, "the swap was in the way each time")
    } finally {
      patch(open)
    }
    assert.match((await handed(at)).text, /harmless again/)

    // A folder swapped after it was opened: what was opened is listed, not what stands there now.
    fs.writeFileSync(path.join(path.dirname(own.path), "outside.jsonl"), "")
    const { readlink } = fsp
    let after = false
    fsp.readlink = (async (...a: Parameters<typeof readlink>) => {
      const place = await readlink(...a)
      if (!after) {
        after = true
        fs.renameSync(folder, `${folder}.aside`)
        fs.symlinkSync(path.dirname(own.path), folder)
      }
      return place
    }) as typeof readlink
    syncBuiltinESMExports()
    try {
      assert.deepEqual((await listFolder(folder)).map((e) => e.name), ["e7.jsonl"])
      assert.ok(after)
      assert.deepEqual(await listFolder(folder), [], "a link by now")
    } finally {
      fsp.readlink = readlink
      syncBuiltinESMExports()
    }
  })
})

test("less reach: a pipe, a folder or a huge note in a file's place holds nothing up", { timeout: 60_000 }, async () => {
  await world("lr-pipe", async (w) => {
    const dir = path.join(w.agent("p"), "projects/-w")
    fs.mkdirSync(dir, { recursive: true })
    const pipe: ConversationAt = { agent: "claude_code", sessionId: "p", path: path.join(dir, "p.jsonl") }
    execFileSync("mkfifo", [pipe.path])
    const late = <T>(p: Promise<T>): Promise<T | "hung"> => Promise.race([p, sleep(3000, "hung" as const)])
    try {
      assert.equal(await late(findConversation(w.homes, "claude_code", "p")), null)
      assert.equal(await late(w.files.look(pipe)), null)
      assert.equal(await late(handover(pipe)), null)
      assert.deepEqual(await late(search([{ at: pipe, name: "n", project: "p" }], "words", { clock })), { hits: [], incomplete: false })
      assert.deepEqual(await late(listLessReach(w.homes.lessReach!)), [])
    } finally {
      // Whoever still waits at the pipe is let go, so that a failure ends the test instead of hanging it.
      const fd = fs.openSync(pipe.path, fs.constants.O_RDWR | fs.constants.O_NONBLOCK)
      fs.closeSync(fd)
    }
    fs.mkdirSync(path.join(w.agent("d"), "projects/-w/d.jsonl"), { recursive: true })
    assert.equal(await findConversation(w.homes, "claude_code", "d"), null)
    // A helper's note of many megabytes isn't taken into memory: the helper is there, the note says nothing.
    const main = w.claude("n", new Claude().person("go", 0).lines)
    const sub = path.join(path.dirname(main.path), "n/subagents")
    put(sub, "claude_code", new Claude("k").person("do", 1).lines, "agent-a1")
    fs.writeFileSync(path.join(sub, "agent-a1.meta.json"), JSON.stringify({ spawnDepth: 1, description: "x".repeat(300_000) }))
    assert.deepEqual((await w.files.look(main))!.helpers, [])
  })
})

test("less reach: a Codex helper is looked for in the session's own folder only, whatever thread a file names", async () => {
  await world("lr-codex-helper", async (w) => {
    const spawn = (id: string) => ({ type: "sub_agent_activity", occurred_at_ms: sec(2), agent_thread_id: id, agent_path: "/root/x", kind: "started" })
    const lines = new Codex().meta().start(0).ev(2, spawn("t-own")).ev(3, spawn("t-mine")).lines
    const main = w.codex("t-0", lines)
    const mine = w.codex("t-mine", new Codex().meta(2).start(2).lines, "t-0")
    // The person's own thread, in Codex's own home.
    put(path.join(w.dir, "codex/sessions/2027/03/04"), "codex", new Codex().meta(2).start(2).exec("c", { cmd: SECRET }, 3).lines, "rollout-x-t-own")
    assert.deepEqual(await findHelper(main, "t-mine", w.homes), mine)
    assert.equal(await findHelper(main, "t-own", w.homes), null)
    const work = (await w.files.lookWork(main))!
    assert.ok(!JSON.stringify(work).includes(SECRET))
    assert.equal(work.helpersNotRead, 1, "said to be missing")
  })
})

test("less reach: a file that says it went on as another session isn't believed; an ordinary one is", async () => {
  await world("lr-left", async (w) => {
    const lines = [...talk("hello"), { type: "continued-in", continuedInSessionId: "somebody-else", sessionId: "e7" }]
    const own = w.own("o", lines)
    assert.deepEqual((await w.files.look(own))!.leftFor, { sessionId: "somebody-else", how: "copied" })
    const at = w.claude("e7", lines)
    assert.equal((await w.files.look(at))!.leftFor, undefined)
    let said: Said | undefined
    const stop = w.files.watch(at, (s) => (said = s))
    await until(() => said !== undefined, "the first word")
    stop()
    assert.equal(said!.leftFor, undefined)
  })
})

test("less reach: a folder filled with thousands of folders is looked at only so far, and the others' conversations are listed all the same", async () => {
  await world("lr-many", async (w) => {
    const kept = { ...INSIDE_LIMITS }
    Object.assign(INSIDE_LIMITS, { entries: 50, folders: 20 })
    try {
      for (let i = 0; i < 200; i++) {
        fs.mkdirSync(path.join(w.agent("flood"), "projects", `p${i}`), { recursive: true })
        fs.mkdirSync(path.join(w.agent("flood"), "sessions", String(9000 + i), "01"), { recursive: true })
      }
      const good = w.claude("good", talk("hello"))
      let opened = 0
      const { open } = fsp
      fsp.open = (async (...a: Parameters<typeof open>) => (opened++, open(...a))) as typeof open
      syncBuiltinESMExports()
      try {
        assert.deepEqual((await listLessReach(w.homes.lessReach!)).map((k) => k.at), [good])
      } finally {
        fsp.open = open
        syncBuiltinESMExports()
      }
      assert.ok(opened < 60, `${opened} opened`)
    } finally {
      Object.assign(INSIDE_LIMITS, kept)
    }
  })
})

test("VS-19, VS-24: reading what is kept under less-reach/ writes, renames and logs nothing", async () => {
  await world("lr-readonly", async (w) => {
    const at = w.claude("e7", claudeSink())
    const snap = (): string => execFileSync("find", [w.state, "-printf", "%p %s %T@ %C@ %m\n"], { encoding: "utf8" })
    const before = snap()
    const said: unknown[] = []
    const { log, error, warn } = console
    Object.assign(console, { log: (...a: unknown[]) => said.push(a), error: (...a: unknown[]) => said.push(a), warn: (...a: unknown[]) => said.push(a) })
    try {
      await listLessReach(w.homes.lessReach!)
      await w.files.look(at)
      await search([{ at, name: "n", project: "p" }], "tests", { clock })
      await readUse(at, { usesPlanWindows: false, readAt: 1 })
    } finally {
      Object.assign(console, { log, error, warn })
    }
    assert.deepEqual(said, [])
    assert.equal(snap(), before)
  })
})
