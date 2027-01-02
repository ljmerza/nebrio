/**
 * Following a conversation: pages, cursors, epochs, revisions, changes joined to at most ten a second, text appended
 * to an entry being written, catch-up after a gap — and a made-up app that follows, drops, comes back with its cursor
 * and pages up while the file grows, always ending equal to a fresh reader (long random runs; the seed is printed).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import type { ChatEntry } from "../../codec/src/index.ts"
import { ChatView, type ChatUpdate, type Follower } from "../src/chat.ts"
import { CHAT_LIMITS, CHAT_PAGE } from "../src/limits.ts"
import type { ConversationAt } from "../src/said.ts"
import { claudeGenerator, codexGenerator } from "./gen.ts"
import { assertReadable, FakeTime, jsonl, plain, readWhole, seeded, tempDir } from "./helpers.ts"
import { App } from "./app.ts"
import { Claude } from "./work-lines.ts"
import { LEFT_OUT } from "../src/passing.ts"

function newView(at: ConversationAt, time: FakeTime): ChatView {
  return new ChatView({ at, conversation: { sessionId: at.sessionId }, clock: time, timer: time, reader: {} })
}

async function pageAll(view: ChatView, app: App): Promise<void> {
  while (!app.reachedStart) app.paged(await view.page(app.entries.size ? app.lowest() : Infinity, 200))
}

test("following: the latest page first, pages up to the start, then changes joined to at most ten a second", async () => {
  const t = await tempDir("follow")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "f", path: path.join(t.dir, "f.jsonl") }
    const { rand } = seeded("follow-basic")
    const gen = claudeGenerator(rand)
    fs.writeFileSync(at.path, jsonl(Array.from({ length: 900 }, gen)))
    const view = newView(at, time)
    const app = new App()
    const sent: { at: number; u: ChatUpdate }[] = []
    const follower: Follower = { send: (u) => (sent.push({ at: time.now(), u }), app.update(u)) }
    const a = await view.follow(undefined, follower)
    assert.equal(a.reset, true)
    assert.ok(a.entries.length <= CHAT_PAGE)
    app.followed(a)
    await pageAll(view, app)
    const fresh = await readWhole(at)
    assert.deepEqual(plain(app.sorted()), plain(fresh.deriver.entries()))

    // Lots of lines in a burst: told in updates no closer than 100 ms.
    for (let i = 0; i < 40; i++) {
      fs.appendFileSync(at.path, jsonl([gen()]))
      await view.reader.readOnce()
      time.advance(7)
    }
    time.advance(500)
    assert.ok(sent.length >= 1)
    for (let i = 1; i < sent.length; i++) {
      const same = sent[i]!.at === sent[i - 1]!.at // one big change split over several updates goes at once
      assert.ok(same || sent[i]!.at - sent[i - 1]!.at >= 100, `updates ${sent[i]!.at - sent[i - 1]!.at} ms apart`)
    }
    assert.equal(app.stale, false)
    const fresh2 = await readWhole(at)
    assert.deepEqual(plain(app.sorted()), plain(fresh2.deriver.entries()))
    assertReadable(sent.flatMap((s) => s.u.upserts))
    view.stop()
  } finally {
    await t.cleanup()
  }
})

test("V-19: a reply being written grows by appends while the app reads further up", async () => {
  const t = await tempDir("appends")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "a", path: path.join(t.dir, "a.jsonl") }
    const part = (uuid: string, parent: string, text: string, stop: string | null = null) => ({
      type: "assistant",
      uuid,
      parentUuid: parent,
      timestamp: "2027-03-04T09:00:01.000Z",
      message: { id: "m1", model: "claude-opus-5-5", content: [{ type: "text", text }], stop_reason: stop },
    })
    const lines: unknown[] = []
    for (let i = 0; i < 300; i++) lines.push({ type: "user", uuid: `p${i}`, parentUuid: i ? `p${i - 1}` : null, timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: `prompt ${i}` } })
    lines.push({ type: "user", uuid: "u", parentUuid: "p299", timestamp: "2027-03-04T09:00:00.000Z", message: { role: "user", content: "Write" } })
    fs.writeFileSync(at.path, jsonl(lines))
    const view = newView(at, time)
    const app = new App()
    const got: ChatUpdate[] = []
    app.followed(await view.follow(undefined, { send: (u) => (got.push(u), app.update(u)) }))
    // The person scrolls up while the reply arrives.
    app.paged(await view.page(app.lowest(), 50))
    fs.appendFileSync(at.path, jsonl([part("a1", "u", "Ink")]))
    await view.reader.readOnce()
    time.advance(200)
    fs.appendFileSync(at.path, jsonl([part("a2", "a1", "Glue")]))
    await view.reader.readOnce()
    time.advance(200)
    fs.appendFileSync(at.path, jsonl([part("a3", "a2", "Thread", "end_turn")]))
    await view.reader.readOnce()
    time.advance(200)
    const reply = [...app.entries.values()].find((e) => e.kind === "reply")
    assert.ok(reply && reply.kind === "reply")
    assert.equal(reply.markdown, "Ink\n\nGlue\n\nThread")
    assert.deepEqual(got[1]?.appends, [{ id: reply.id, from: 3, text: "\n\nGlue" }])
    assert.equal(got[0]?.upserts[0]?.id, reply.id)
    assert.equal(app.stale, false)
    view.stop()
  } finally {
    await t.cleanup()
  }
})

test("catch-up: back with its cursor the app gets only what changed; too old a cursor or another epoch gets the latest page", async () => {
  const t = await tempDir("catchup")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "codex", sessionId: "c", path: path.join(t.dir, "c.jsonl") }
    const { rand } = seeded("catch-up")
    const gen = codexGenerator(rand)
    fs.writeFileSync(at.path, jsonl(Array.from({ length: 300 }, gen)))
    const view = newView(at, time)
    const app = new App()
    const f1: Follower = { send: (u) => app.update(u) }
    app.followed(await view.follow(undefined, f1))
    await pageAll(view, app)
    view.unfollow(f1) // the connection dropped
    for (let i = 0; i < 30; i++) {
      fs.appendFileSync(at.path, jsonl([gen()]))
      await view.reader.readOnce()
      time.advance(150)
    }
    const back = await view.follow(app.cursor!, { send: (u) => app.update(u) })
    assert.equal(back.reset, false)
    assert.ok(back.entries.length < 60)
    app.followed(back)
    assert.deepEqual(plain(app.sorted()), plain((await readWhole(at)).deriver.entries()))

    // Another epoch: the latest page again.
    const other = await view.follow({ epoch: "someone-else", revision: 1, lastOrder: 0 }, { send: () => {} })
    assert.equal(other.reset, true)
    // A cursor from the future: the latest page again.
    assert.equal((await view.follow({ ...app.cursor!, revision: app.cursor!.revision + 5 }, { send: () => {} })).reset, true)
    view.stop()
  } finally {
    await t.cleanup()
  }
})

test("only the last thousand revisions are kept for catch-up", async () => {
  const t = await tempDir("old")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "o", path: path.join(t.dir, "o.jsonl") }
    const { rand } = seeded("old-cursor")
    const gen = claudeGenerator(rand)
    fs.writeFileSync(at.path, jsonl(Array.from({ length: 5 }, gen)))
    const view = newView(at, time)
    const app = new App()
    const f: Follower = { send: (u) => app.update(u) }
    app.followed(await view.follow(undefined, f))
    view.unfollow(f)
    const old = app.cursor!
    let n = 0
    while (view.revision < old.revision + CHAT_LIMITS.keptRevisions + 2) {
      fs.appendFileSync(at.path, jsonl([gen()]))
      await view.reader.readOnce()
      time.advance(100)
      if (++n > 20000) throw new Error("no revisions")
    }
    const a = await view.follow(old, { send: () => {} })
    assert.equal(a.reset, true)
    view.stop()
  } finally {
    await t.cleanup()
  }
})

test("a file rewritten is read again under a new epoch; followers are told and follow again", async () => {
  const t = await tempDir("epoch")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "e", path: path.join(t.dir, "e.jsonl") }
    const { rand } = seeded("epoch")
    const gen = claudeGenerator(rand)
    fs.writeFileSync(at.path, jsonl(Array.from({ length: 50 }, gen)))
    const view = newView(at, time)
    const app = new App()
    const f: Follower = { send: (u) => app.update(u) }
    app.followed(await view.follow(undefined, f))
    const epoch = view.epoch
    fs.writeFileSync(at.path + ".new", jsonl(Array.from({ length: 20 }, gen)))
    fs.renameSync(at.path + ".new", at.path)
    await view.reader.readOnce()
    time.advance(200)
    assert.notEqual(view.epoch, epoch)
    assert.equal(app.stale, true, "an update with the new epoch tells the app to follow again")
    app.followed(await view.follow(app.cursor!, f))
    await pageAll(view, app)
    assert.deepEqual(plain(app.sorted()), plain((await readWhole(at)).deriver.entries()))
    view.stop()
  } finally {
    await t.cleanup()
  }
})

const totals = { updates: 0, catchUps: 0, resets: 0, gaps: 0 }

async function randomRun(agent: ConversationAt["agent"], steps: number): Promise<void> {
  const { rand, seed } = seeded(`random-app-${agent}`)
  const t = await tempDir(`random-${agent}`)
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent, sessionId: "r", path: path.join(t.dir, "r.jsonl") }
    const gen = agent === "codex" ? codexGenerator(rand) : claudeGenerator(rand)
    fs.writeFileSync(at.path, jsonl(Array.from({ length: Math.floor(rand() * 400) }, gen)))
    const view = newView(at, time)
    const app = new App()
    let connected: Follower | null = null
    const connect = async (withCursor: boolean) => {
      const f: Follower = { send: (u) => app.update(u) }
      app.followed(await view.follow(withCursor && app.cursor ? app.cursor : undefined, f))
      connected = f
    }
    await connect(false)
    let carry = ""
    for (let step = 0; step < steps; step++) {
      const r = rand()
      if (r < 0.45) {
        // The agent writes: whole lines, sometimes half of one.
        let text = carry + jsonl(Array.from({ length: 1 + Math.floor(rand() * 6) }, gen))
        carry = ""
        if (rand() < 0.3) {
          const cut = Math.floor(rand() * text.length)
          carry = text.slice(cut)
          text = text.slice(0, cut)
        }
        fs.appendFileSync(at.path, text)
        if (rand() < 0.7) await view.reader.readOnce()
      } else if (r < 0.6) {
        time.advance(Math.floor(rand() * 300))
      } else if (r < 0.7 && connected) {
        view.unfollow(connected) // dropped
        connected = null
      } else if (r < 0.8 && !connected) {
        await connect(rand() < 0.85)
      } else if (r < 0.9) {
        if (!app.reachedStart && app.entries.size) app.paged(await view.page(app.lowest(), 1 + Math.floor(rand() * 200)))
      } else if (r < 0.92 && connected && app.stale) {
        await connect(true)
      } else if (r < 0.925) {
        // Rarely, the file is rewritten (cut back to an earlier length).
        const size = fs.statSync(at.path).size
        fs.truncateSync(at.path, Math.floor(rand() * size))
        carry = ""
        fs.appendFileSync(at.path, "\n")
        await view.reader.readOnce()
      }
    }
    // Settle: the rest of the file read, everything told, the app back, paged to the start.
    if (carry) fs.appendFileSync(at.path, carry)
    fs.appendFileSync(at.path, "\n")
    await view.reader.readOnce()
    time.advance(1000)
    if (!connected || app.stale) await connect(true)
    time.advance(1000)
    if (app.stale) await connect(true)
    await pageAll(view, app)
    const fresh = await readWhole(at)
    assert.deepEqual(plain(app.sorted()), plain(fresh.deriver.entries()), `seed ${seed}`)
    totals.updates += app.updates
    totals.catchUps += app.catchUps
    totals.resets += app.resets
    totals.gaps += app.gaps
    view.stop()
  } finally {
    await t.cleanup()
  }
}

test("V-19: a made-up app follows, drops, returns with its cursor and pages up while the file grows, ending equal to a fresh reader (Claude Code)", async () => {
  for (let i = 0; i < 4; i++) await randomRun("claude_code", 600)
})

test("V-19: the same for Codex", async () => {
  for (let i = 0; i < 4; i++) await randomRun("codex", 600)
  // The runs went through every way of keeping up.
  assert.ok(totals.updates > 100 && totals.catchUps > 5 && totals.resets > 5, JSON.stringify(totals))
})

test("TS-151: an entry the phone's reader wouldn't take keeps no other back: a field of it goes, or a line says that something was left out; at a page, a change and a return", async () => {
  const t = await tempDir("passing")
  const time = new FakeTime()
  try {
    const at: ConversationAt = { agent: "claude_code", sessionId: "p", path: path.join(t.dir, "p.jsonl") }
    let deep: unknown = 1
    for (let i = 0; i < 200; i++) deep = [deep]
    const lines = (k: string): unknown[] => {
      const c = new Claude(k).person("go", 0)
      c.call(`${k}a`, "mcp__drawing__chart", { title: "Deep", spec: deep }, 1).result(`${k}a`, 1, "ok")
      c.call(`${k}b`, "Bash", { command: "false" }, 2).result(`${k}b`, 2, "Exit code 99999999999999999999", undefined, { error: true })
      c.call(`${k}c`, "Write", { file_path: `/w/${"long/".repeat(1000)}caf\udcff`, content: "x" }, 3).result(`${k}c`, 3, "ok")
      return c.person("still there", 4).lines
    }
    fs.writeFileSync(at.path, jsonl(lines("x")))
    const holds = (entries: ChatEntry[], from: number): void => {
      assertReadable(entries)
      const [chart, run, wrote, last] = entries.slice(from)
      assert.deepEqual([chart?.kind, chart?.kind === "event" && [chart.what, chart.says]], ["event", ["not_sent", LEFT_OUT]])
      assert.deepEqual([run?.kind, run?.kind === "tool" && [run.state, run.exitCode]], ["tool", ["failed", undefined]])
      assert.equal(wrote?.kind, "tool")
      assert.deepEqual([last?.kind, last?.kind === "person" && last.text], ["person", "still there"])
    }
    const view = newView(at, time)
    const app = new App()
    app.followed(await view.follow(undefined, { send: (u) => (assertReadable(u.upserts), app.update(u)) }))
    holds(app.sorted(), 1)
    holds((await view.page(Infinity, 60)).entries, 1)
    const left = app.cursor!
    fs.appendFileSync(at.path, jsonl(lines("y")))
    await view.reader.readOnce()
    time.advance(500)
    assert.equal(view.followers, 1)
    holds(app.sorted(), 6)
    holds(view.answerFor(left).entries, 1)
    view.stop()
  } finally {
    await t.cleanup()
  }
})
