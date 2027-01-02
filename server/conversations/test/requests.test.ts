/**
 * What is asked about a session, over a made-up connection: where it is, the history, the search, its use, its background commands; each
 * answer against the contract's sample, each refusal in the sample's words.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { inspect } from "node:util"
import { setTimeout as sleep } from "node:timers/promises"
import { loadSample } from "../../codec/src/testing/index.ts"
import type { HistoryItem, SessionMove, SessionSummary } from "../../codec/src/index.ts"
import { Chats, ConversationFiles } from "../src/conversations.ts"
import { Finder } from "../src/finding.ts"
import { glance } from "../src/glance.ts"
import { BoardHelpers } from "../src/board.ts"
import { HelperTypes } from "../src/helper-types.ts"
import { BACKGROUND_COMMANDS, CHAT_AWAITED_MS, CHAT_PAGE, HISTORY_LIMITS, SHORT, USE_FRESH_MS } from "../src/limits.ts"
import { conversationHandlers, movedSays } from "../src/serve.ts"
import { FakeLive, FakeLookUps, FakeSessions, type FakeConnection } from "./fakes.ts"
import type { AccountPlaces } from "../src/ports.ts"
import { FakeTime, jsonl, tempDir } from "./helpers.ts"
import { Claude, Codex, put, sec } from "./work-lines.ts"

type Answer = { ok?: Record<string, unknown>; refused?: { cause: string; says: string; retry: string; moved?: SessionMove } }

interface World {
  dir: string
  time: FakeTime
  sessions: FakeSessions
  lookUps: FakeLookUps
  ask: (message: Record<string, unknown>) => Promise<Answer>
  updates: () => { epoch: string }[]
  /** A conversation in the usual folder of Claude Code, last written at `at`. */
  claude: (id: string, lines: unknown[], at: number, home?: string) => string
  codex: (id: string, lines: unknown[], at: number) => string
}

async function world(name: string, body: (w: World) => Promise<void>, homes: string[] = ["claude"]): Promise<void> {
  const t = await tempDir(name)
  const time = new FakeTime()
  time.t = sec(1000)
  const sessions = new FakeSessions()
  const lookUps = new FakeLookUps()
  const accounts: AccountPlaces = {
    folders: (agent) => (agent === "codex" ? [] : homes.map((h, i) => ({ agent: "claude_code", accountId: `ac-${i}`, name: h, folder: path.join(t.dir, h), usual: i === 0, removed: false }))),
  }
  const at = { claude: [], codex: [path.join(t.dir, "codex")], accounts }
  const finder = new Finder({ homes: at, sessions, lookUps, clock: time, dayOf: (n) => new Date(n).toISOString().slice(0, 10) })
  const files = new ConversationFiles({ clock: time, timer: time })
  const chats = new Chats({ clock: time, timer: time, locate: (id) => finder.locate(id) })
  const live = new FakeLive(conversationHandlers({ chats, files, finder, sessions, clock: time }), time)
  const app: FakeConnection = live.connect()
  let n = 0
  const write = (file: string, lines: unknown[], when: number): string => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, jsonl(lines))
    fs.utimesSync(file, when / 1000, when / 1000)
    return file
  }
  try {
    await body({
      dir: t.dir, time, sessions, lookUps,
      updates: () => app.updates() as unknown as { epoch: string }[],
      ask: async (message) => {
        const requestId = `q-${++n}`
        app.frame({ ...message, requestId })
        for (let i = 0; i < 1500; i++) {
          const a = app.answer(requestId)
          if (a) return a as Answer
          await sleep(2)
        }
        throw new Error("no answer")
      },
      claude: (id, lines, when, home = homes[0]!) => write(path.join(t.dir, home, "projects", "-w-orchard", `${id}.jsonl`), lines, when),
      codex: (id, lines, when) => write(path.join(t.dir, "codex", "sessions", "2027", "03", "04", `rollout-2027-03-04T09-00-00-${id}.jsonl`), lines, when),
    })
    assert.deepEqual(live.problems, [])
  } finally {
    chats.stop()
    files.stop()
    await t.cleanup()
  }
}

const talk = (words: string, reply = "Done.", s = 0): Claude => new Claude().person(words, s).say(reply, s + 1, "end_turn").end(s + 1, 1000)
const says = (sample: string): string => (loadSample(sample).value as Answer).refused!.says
const days = (a: Answer): [string, string[]][] => (a.ok!.days as { day: string; items: HistoryItem[] }[]).map((d) => [d.day, d.items.map((i) => i.sessionId)])
const DAY = 86_400_000

test("every request about a conversation that isn't there is refused as gone, in the sample's words", async () => {
  await world("gone", async (w) => {
    const conversation = { sessionId: "nowhere" }
    for (const m of [
      { type: "chat.follow", conversation }, { type: "chat.page", conversation, before: 10, limit: 10 },
      { type: "session.use", sessionId: "nowhere" }, { type: "session.background_commands", sessionId: "nowhere" },
    ]) {
      const { refused } = await w.ask(m)
      assert.deepEqual(refused, (loadSample("chat.follow.answer~gone").value as Answer).refused, m.type)
    }
    assert.deepEqual((await w.ask({ type: "session.lookup", sessionId: "nowhere" })).ok, (loadSample("session.lookup.answer~gone").value as Answer).ok)
  })
})

test("V-38: a conversation that moved says where to, in the samples' words for each way", async () => {
  for (const sample of ["moved", "moved-cleared", "moved-copied", "moved-moved-account", "moved-moved-provider", "moved-went-back"]) {
    const { says, moved } = (loadSample(`message.send.answer~${sample}`).value as Answer).refused!
    assert.equal(movedSays(moved!.how, true), says, sample)
  }
  assert.equal(movedSays("cleared"), says("session.tool_calls.answer~moved"))
  assert.equal(movedSays("moved_agent", false), "Claude Code has taken this over. Continue in its session.")
  await world("moved", async (w) => {
    const moved: SessionMove = { to: "new", how: "cleared", old: "gone", at: sec(5) }
    w.sessions.moves.set("old", moved)
    for (const m of [
      { type: "chat.follow", conversation: { sessionId: "old" } }, { type: "chat.page", conversation: { sessionId: "old" }, before: 10, limit: 10 },
      { type: "session.use", sessionId: "old" }, { type: "session.background_commands", sessionId: "old" },
    ]) {
      const { refused } = await w.ask(m)
      assert.deepEqual([refused?.cause, refused?.says, refused?.retry, refused?.moved], ["moved", movedSays("cleared"), "no", moved], m.type)
    }
    assert.deepEqual((await w.ask({ type: "session.lookup", sessionId: "old" })).ok, { kind: "moved", moved })
    // Its own file is still there: it is read like any other.
    w.claude("kept", talk("Still here").lines, sec(10))
    w.sessions.moves.set("kept", { ...moved, old: "still_there" })
    assert.ok((await w.ask({ type: "chat.follow", conversation: { sessionId: "kept" } })).ok)
    // Its file is there, but whoever moved it says that nothing is to be read there any more.
    w.sessions.moves.set("kept", moved)
    assert.equal((await w.ask({ type: "session.use", sessionId: "kept" })).refused?.cause, "moved")
    // To the other agent: its name is said where the session it went to is known.
    w.sessions.rows.set("new", { ...(loadSample("session.lookup.answer~listed").value as { ok: { session: SessionSummary } }).ok.session, id: "new", agent: "codex" })
    w.sessions.moves.set("old", { ...moved, how: "moved_agent" })
    assert.equal((await w.ask({ type: "session.use", sessionId: "old" })).refused?.says, says("message.send.answer~moved"))
    // Not on the list any more: its file still says whose it is.
    w.sessions.rows.delete("new")
    w.claude("new", talk("Going on").lines, sec(20))
    assert.equal((await w.ask({ type: "session.use", sessionId: "old" })).refused?.says, movedSays("moved_agent", false))
    w.sessions.moves.set("old", { ...moved, how: "moved_agent", to: "nowhere" })
    assert.equal((await w.ask({ type: "session.use", sessionId: "old" })).refused?.says, "The other agent has taken this over. Continue in its session.")
  })
})

test("session.lookup: on the list, in the history, or nowhere; the answers are the samples'", async () => {
  await world("lookup", async (w) => {
    const listed = (loadSample("session.lookup.answer~listed").value as { ok: { session: SessionSummary } }).ok
    w.sessions.rows.set(listed.session.id, listed.session)
    assert.deepEqual((await w.ask({ type: "session.lookup", sessionId: listed.session.id })).ok, JSON.parse(JSON.stringify(listed)))
    const { item } = (loadSample("session.lookup.answer~history").value as { ok: { item: HistoryItem } }).ok
    const c = new Claude()
    c.cwd = w.dir
    c.raw({ type: "custom-title", customTitle: item.name.text, sessionId: item.sessionId }).person("Fix them", 0).end(1, 1000)
    w.claude(item.sessionId, c.lines, item.endedAt)
    const got = (await w.ask({ type: "session.lookup", sessionId: item.sessionId })).ok
    assert.deepEqual(got, { kind: "history", item: { ...item, project: { folder: w.dir, name: path.basename(w.dir) } } })
  })
})

test("history.page: whole days, the newest first; empty ones are passed over; `beforeDay` goes on; the start is said", async () => {
  await world("history", async (w) => {
    w.claude("a", talk("first").lines, sec(0))
    w.claude("b", talk("second").lines, sec(60))
    w.codex("11111111-2222-3333-4444-555555555555", new Codex().meta().start(0).ev(1, { type: "user_message", message: "third" }).end(2, 1000).lines, sec(0) - 3 * DAY)
    w.claude("d", talk("fourth").lines, sec(0) - 40 * DAY)
    const x = "11111111-2222-3333-4444-555555555555"
    const one = await w.ask({ type: "history.page", days: 2 })
    assert.deepEqual(days(one), [["2027-03-04", ["b", "a"]], ["2027-03-01", [x]]])
    assert.equal(one.ok!.reachedStart, false)
    const two = await w.ask({ type: "history.page", days: 2, beforeDay: "2027-03-01" })
    assert.deepEqual(days(two), [["2027-01-23", ["d"]]])
    assert.equal(two.ok!.reachedStart, true)
    assert.deepEqual((await w.ask({ type: "history.page", days: 2, beforeDay: "2027-01-23" })).ok, { days: [], reachedStart: true })
    // On the list it isn't history; one that went on elsewhere and is gone isn't either.
    w.sessions.rows.set("a", (loadSample("session.lookup.answer~listed").value as { ok: { session: SessionSummary } }).ok.session)
    w.sessions.moves.set("b", { to: "a", how: "cleared", old: "gone", at: 1 })
    assert.deepEqual(days(await w.ask({ type: "history.page", days: 7 })), [["2027-03-01", [x]], ["2027-01-23", ["d"]]])
  })
})

test("a session that runs and has no file yet: an empty chat, and whoever follows it is told when the file comes", async () => {
  await world("not-yet", async (w) => {
    const conversation = { sessionId: "new" }
    w.sessions.rows.set("new", { ...(loadSample("session.lookup.answer~listed").value as { ok: { session: SessionSummary } }).ok.session, id: "new", state: { kind: "at_rest" } } as SessionSummary)
    assert.equal((await w.ask({ type: "chat.follow", conversation })).refused?.cause, "gone", "over, and without a file")
    w.sessions.since.set("new", sec(990))
    const first = (await w.ask({ type: "chat.follow", conversation })).ok as { epoch: string; entries: unknown[]; reachedStart: boolean }
    assert.deepEqual([first.entries, first.reachedStart], [[], true])
    assert.deepEqual((await w.ask({ type: "chat.page", conversation, before: 1, limit: 10 })).ok, { entries: [], reachedStart: true })
    assert.deepEqual((await w.ask({ type: "session.background_commands", sessionId: "new" })).ok, { commands: [] })
    assert.deepEqual(((await w.ask({ type: "session.use", sessionId: "new" })).ok as { memory: unknown }).memory, { kind: "unknown", why: "not_known" })
    w.claude("new", talk("Prune the pear").lines, sec(1000))
    let told: { epoch: string } | undefined
    for (let i = 0; i < 1500 && !told; i++) {
      w.time.advance(CHAT_AWAITED_MS)
      await sleep(2)
      told = w.updates().find((u) => u.epoch !== first.epoch)
    }
    assert.ok(told, "another epoch: the app follows again")
    const again = (await w.ask({ type: "chat.follow", conversation, cursor: { epoch: first.epoch, revision: 0, lastOrder: 0 } })).ok as { epoch: string; reset: boolean; entries: { kind: string }[] }
    assert.deepEqual([again.epoch, again.reset, again.entries.map((e) => e.kind)], [told.epoch, true, ["person", "reply", "turn_end"]])
  })
})

test("history.page: a row says how it ended, what was said last (masked, cut) and whether its folder is gone; what the server knows itself wins", async () => {
  await world("history-row", async (w) => {
    const key = `sk-ant-${"Q".repeat(40)}`
    const row = async (id: string): Promise<HistoryItem> => ((await w.ask({ type: "session.lookup", sessionId: id })).ok as { item: HistoryItem }).item
    const c = new Claude()
    c.cwd = w.dir
    w.claude("done", c.person("Go", 0).say(`Done; the key was ${key}`, 1, "end_turn").end(1, 1000).lines, sec(1))
    const done = await row("done")
    assert.deepEqual([done.outcome, done.folderAway, done.name.text, done.endedAt], ["done", false, "Go", sec(1)])
    assert.equal(done.lastWords?.covered, true)
    assert.equal(done.lastWords!.text, "Done; the key was ⟦hidden⟧")
    w.claude("cut", new Claude().person("Go", 0).bash("b", "ls", 1, 2).lines, sec(2))
    w.claude("stopped", new Claude().person("Go", 0).interrupted(1).lines, sec(2))
    w.claude("long", talk("Go", "word ".repeat(200)).lines, sec(2))
    assert.deepEqual([(await row("cut")).outcome, (await row("cut")).folderAway], ["computer_went_down", true])
    assert.equal((await row("stopped")).outcome, "stopped")
    const long = (await row("long")).lastWords!
    assert.ok(long.cut && long.text.length <= SHORT.lastWords)
    w.sessions.keptOf.set("cut", { name: "Mine", outcome: "taken_off", folder: w.dir })
    const kept = await row("cut")
    assert.deepEqual([kept.name.text, kept.outcome, kept.folderAway, kept.project.folder], ["Mine", "taken_off", false, w.dir])
  })
})

test("history.page: of a day with more than 500 the newest 500 come, and `more` says how many others there were", async () => {
  await world("history-more", async (w) => {
    const sample = (loadSample("history.page.answer~more-that-day").value as { ok: { days: object[] } }).ok.days[0]!
    const name = (i: number): string => `m${String(i).padStart(4, "0")}`
    const many = HISTORY_LIMITS.itemsPerDay + 3
    for (let i = 0; i < many; i++) w.claude(name(i), talk("x").lines, sec(i))
    const page = async () => (await w.ask({ type: "history.page", days: 1 })).ok!.days as { items: HistoryItem[]; more?: number }[]
    const [day] = await page()
    assert.deepEqual([day!.items.length, day!.items[0]!.sessionId, day!.more], [HISTORY_LIMITS.itemsPerDay, name(many - 1), 3])
    assert.deepEqual(Object.keys(day!).sort(), Object.keys(sample).sort())
    // Exactly as many as fit: there are no others, and nothing is said of any.
    for (let i = 0; i < 3; i++) fs.rmSync(path.join(w.dir, "claude", "projects", "-w-orchard", `${name(i)}.jsonl`))
    const [full] = await page()
    assert.deepEqual([full!.items.length, "more" in full!], [HISTORY_LIMITS.itemsPerDay, false])
  })
})

test("history.page: an answer stops at a whole day before 1 MiB as it is sent, whatever the letters, and the app goes on from there", async () => {
  await world("history-size", async (w) => {
    // A letter of three bytes: by the number of letters two such days would fit three times over.
    const each = 100
    for (let i = 0; i < 2 * each; i++) {
      const c = new Claude()
      c.cwd = `/w/${"\u8a9e".repeat(2000)}`
      w.claude(`m${i}`, c.person("x", 0).lines, sec(0) - (i % 2) * DAY)
    }
    const one = await w.ask({ type: "history.page", days: 7 })
    const size = Buffer.byteLength(JSON.stringify(one.ok))
    assert.ok(size > HISTORY_LIMITS.maxBytes / 2 && size <= HISTORY_LIMITS.maxBytes, String(size))
    assert.deepEqual([days(one).map(([day, ids]) => [day, ids.length]), one.ok!.reachedStart], [[["2027-03-04", each]], false])
    const two = await w.ask({ type: "history.page", days: 7, beforeDay: "2027-03-04" })
    assert.deepEqual([days(two).map(([day, ids]) => [day, ids.length]), two.ok!.reachedStart], [[["2027-03-03", each]], true])
  })
})

test("a conversation of 2 GB is a row by its beginning and its end, at once", { timeout: 60_000 }, async () => {
  await world("history-big", async (w) => {
    const c = new Claude()
    c.cwd = w.dir
    const file = w.claude("huge", c.person("The first words", 0).lines, sec(0))
    // A hole in the middle: it takes no room on the disk.
    const size = 2 * 1024 ** 3
    fs.truncateSync(file, size)
    fs.appendFileSync(file, `\n${jsonl(new Claude("e").say("The last words", 90, "end_turn").end(91, 1000).lines)}`)
    fs.utimesSync(file, sec(100) / 1000, sec(100) / 1000)
    const before = process.memoryUsage().rss
    const page = await w.ask({ type: "history.page", days: 7 })
    assert.ok(process.memoryUsage().rss - before < 200 * 1024 * 1024, "it isn't held")
    const item = (page.ok!.days as { items: HistoryItem[] }[])[0]!.items[0]!
    assert.deepEqual([item.name.text, item.lastWords?.text, item.outcome], ["The first words", "The last words", "done"])
    // The end's part begins in the middle of a line, or right at one's start: neither costs a whole line.
    const lines = jsonl(talk("a", "The end").lines)
    const at = { agent: "claude_code", sessionId: "p", path: path.join(w.dir, "p.jsonl") } as const
    fs.writeFileSync(at.path, lines)
    const lastTwo = Buffer.byteLength(lines) - Buffer.byteLength(lines.split("\n")[0]!) - 1
    for (const endBytes of [lastTwo, lastTwo + 5]) assert.equal((await glance(at, { wholeBytes: 0, endBytes }))?.lastWords?.text, "The end", String(endBytes))
  })
})

test("T-3.3, T-9.3 (finding): the agents' own conversations are all there, of every account, each once and under an id of its own", async () => {
  await world("history-all", async (w) => {
    w.claude("one", talk("in the usual one").lines, sec(3))
    w.claude("two", talk("in the second").lines, sec(2), "second")
    w.claude("one", talk("a copy with the same id").lines, sec(1), "second")
    const [[, ids]] = days(await w.ask({ type: "history.page", days: 1 })) as [[string, string[]]]
    assert.equal(ids.length, 3)
    assert.equal(new Set(ids).size, 3, "no two rows of one id")
    for (const id of ids) assert.equal(((await w.ask({ type: "session.lookup", sessionId: id })).ok as { item: HistoryItem }).item.sessionId, id)
  }, ["claude", "second"])
})

test("AS-34: a look-up the server made itself is in no list, history or search, and can't be opened", async () => {
  await world("hidden", async (w) => {
    w.claude("mine", talk("about the ferry timetable").lines, sec(1))
    w.claude("look", talk("about the ferry timetable").lines, sec(2))
    w.lookUps.ids.add("look")
    assert.deepEqual(days(await w.ask({ type: "history.page", days: 7 })), [["2027-03-04", ["mine"]]])
    assert.deepEqual(((await w.ask({ type: "search.history", query: "ferry timetable" })).ok!.hits as { sessionId: string }[]).map((h) => h.sessionId), ["mine"])
    // Not even while its agent runs and somebody has it on a list.
    w.sessions.rows.set("look", (loadSample("session.lookup.answer~listed").value as { ok: { session: SessionSummary } }).ok.session)
    assert.deepEqual((await w.ask({ type: "session.lookup", sessionId: "look" })).ok, { kind: "gone" })
    assert.equal((await w.ask({ type: "chat.follow", conversation: { sessionId: "look" } })).refused?.cause, "gone")
  })
})

test("search.history answers with the sample's fields and names a hit as the list does", async () => {
  await world("search", async (w) => {
    const sample = (loadSample("search.history.answer").value as { ok: { hits: Record<string, unknown>[] } }).ok.hits[0]!
    const c = new Claude()
    c.cwd = "/home/priya/code/bookbus"
    w.claude("ab12", c.person("I think the return slip lost its barcode, so the scanner has to guess", 0).lines, sec(5))
    w.sessions.keptOf.set("ab12", { name: "Scanner service" })
    const { ok } = await w.ask({ type: "search.history", query: "return slip" })
    const [hit] = ok!.hits as Record<string, unknown>[]
    assert.deepEqual(Object.keys(hit!).sort(), Object.keys(sample).sort())
    assert.deepEqual([hit!.name, hit!.project, hit!.speaker, hit!.at, ok!.incomplete], [sample.name, sample.project, sample.speaker, sec(0), false])
    const [[from, length]] = hit!.marks as [[number, number]]
    assert.equal((hit!.extract as string).slice(from, from + length), "return slip")
  })
})

test("CS-42 (the reader's half): the search is in what was said, never in what a file held that the agent read or wrote", async () => {
  await world("search-locked", async (w) => {
    const c = new Claude().person("Look at the settings", 0)
    c.call("r", "Read", { file_path: "/w/orchard/.env" }, 1).result("r", 1, "HARBOUR_CODE=blue-anchor", { type: "text", file: { filePath: "/w/orchard/.env", content: "HARBOUR_CODE=blue-anchor", numLines: 1 } })
    c.call("w", "Write", { file_path: "/w/orchard/.env", content: "HARBOUR_CODE=blue-anchor" }, 2).result("w", 2, "ok", { type: "create", filePath: "/w/orchard/.env", content: "HARBOUR_CODE=blue-anchor", structuredPatch: [] })
    c.call("b", "Bash", { command: "cat .env" }, 2).result("b", 2, "HARBOUR_CODE=blue-anchor", { stdout: "HARBOUR_CODE=blue-anchor", stderr: "" })
    w.claude("s", c.say("The harbour is set.", 3, "end_turn").lines, sec(3))
    assert.deepEqual((await w.ask({ type: "search.history", query: "blue-anchor" })).ok, { hits: [], incomplete: false })
    assert.equal(((await w.ask({ type: "search.history", query: "harbour is set" })).ok!.hits as unknown[]).length, 1)
  })
})

test("session.use: read afresh at most every half minute, and again after it", async () => {
  await world("use", async (w) => {
    const reply = (id: string, output: number) => ({ type: "assistant", uuid: id, timestamp: new Date(sec(1)).toISOString(), message: { id, model: "claude-opus-5-6", content: [{ type: "text", text: "x" }], usage: { input_tokens: 10, output_tokens: output } } })
    const file = w.claude("s", [reply("m1", 5)], sec(1))
    w.sessions.windows.add("s")
    const use = async () => (await w.ask({ type: "session.use", sessionId: "s" })).ok as { tokens: { output: number }; readAt: number; usesPlanWindows: boolean }
    const first = await use()
    assert.deepEqual([first.tokens.output, first.readAt, first.usesPlanWindows], [5, w.time.now(), true])
    fs.appendFileSync(file, jsonl([reply("m2", 7)]))
    w.time.advance(USE_FRESH_MS - 1)
    assert.deepEqual(await use(), first)
    w.time.advance(1)
    const next = await use()
    assert.deepEqual([next.tokens.output, next.readAt], [12, w.time.now()])
  })
})

test("AS-32: what a session cost is marked as an estimate or as the agent's word; what isn't known is said to be, and is never nought", async () => {
  await world("use-cost", async (w) => {
    const reply = (id: string, model: string, tokens = 1000) => ({ type: "assistant", uuid: id, timestamp: new Date(sec(1)).toISOString(), message: { id, model, content: [{ type: "text", text: "x" }], usage: { input_tokens: tokens, output_tokens: 0 } } })
    const use = async (id: string, lines: unknown[]) => {
      w.claude(id, lines, sec(1))
      const { cost, costUnsaid, tokens, memory } = (await w.ask({ type: "session.use", sessionId: id })).ok as Record<string, unknown>
      return { cost, costUnsaid, tokens, memory }
    }
    assert.deepEqual((await use("list", [reply("m", "claude-opus-5-6")])).cost, { amount: { microUsd: 4000 }, saidByAgent: false, partlyUnpriced: false })
    assert.deepEqual((await use("part", [reply("m", "claude-opus-5-6"), reply("n", "claude-opus-9-9")])).cost, { amount: { microUsd: 4000 }, saidByAgent: false, partlyUnpriced: true })
    // The program's own line for a limit is no reply of a model's: it used nothing, and nothing is missing.
    assert.deepEqual((await use("wall", [reply("m", "claude-opus-5-6"), reply("n", "<synthetic>", 0)])).cost, { amount: { microUsd: 4000 }, saidByAgent: false, partlyUnpriced: false })
    const { cost, costUnsaid } = await use("new", [reply("m", "claude-opus-9-9")])
    assert.deepEqual([cost, costUnsaid], [undefined, "no_price"])
    assert.deepEqual((await use("said", [reply("m", "claude-opus-9-9"), { type: "cost-state", totalCostUSD: 1.5 }])).cost, { amount: { microUsd: 1_500_000 }, saidByAgent: true, partlyUnpriced: false })
    w.sessions.others.add("other")
    assert.equal((await use("other", [reply("m", "claude-opus-5-6")])).costUnsaid, "other_provider")
    // Nobody counted anything: no tokens, not none.
    assert.deepEqual(await use("empty", talk("x").lines), { cost: undefined, costUnsaid: "no_price", tokens: undefined, memory: { kind: "unknown", why: "not_known" } })
  })
})

test("VS-20, V-20: background commands: running, ended, or not to be told, with their words masked and their output never read", async () => {
  await world("background", async (w) => {
    const sample = (loadSample("session.background_commands.answer").value as { ok: { commands: { state: unknown }[] } }).ok.commands
    const c = new Claude().person("go", 0)
    const start = (id: string, command: string, s: number) => c.call(`c-${id}`, "Bash", { command, run_in_background: true }, s).result(`c-${id}`, s, `Command running in background with ID: ${id}. Output is being written to: ${w.dir}/${id}.output`, { stdout: "", stderr: "", interrupted: false, backgroundTaskId: id })
    start("old", "tail -f build.log", 1)
    start("over", "pytest -x", 20)
    start("runs", `npm run stall --token=sk-ant-${"Q".repeat(40)}`, 30)
    c.notice("over", "completed", "Background command \"pytest -x\" completed (exit code 0)", 40)
    fs.writeFileSync(path.join(w.dir, "runs.output"), "PLANTED-OUTPUT")
    w.claude("s", c.lines, sec(40))
    type Row = { id: string; command: { text: string; covered: boolean }; startedAt?: number; state: unknown }
    const list = async (id = "s") => (await w.ask({ type: "session.background_commands", sessionId: id })).ok!.commands as Row[]
    // The agent's program was started anew after the first of them.
    w.sessions.since.set("s", sec(10))
    const got = await list()
    assert.deepEqual(got.map((r) => [r.id, r.state]), [["runs", sample[0]!.state], ["over", sample[1]!.state], ["old", sample[2]!.state]])
    assert.ok(got[0]!.command.covered && !JSON.stringify(got).includes("QQQQ") && !JSON.stringify(got).includes("PLANTED"))
    // No program runs any more: of none it is said that it runs.
    w.sessions.since.delete("s")
    assert.deepEqual((await list()).map((r) => (r.state as { kind: string }).kind), ["cant_tell", "ended", "cant_tell"])
    w.claude("none", talk("x").lines, sec(1))
    assert.deepEqual(await list("none"), [])
    const many = new Claude().person("go", 0)
    for (let i = 0; i <= BACKGROUND_COMMANDS; i++) many.call(`m${i}`, "Bash", { command: `sleep ${i}`, run_in_background: true }, i).result(`m${i}`, i, "ok", { backgroundTaskId: `m${i}` })
    w.claude("many", many.lines, sec(1))
    const newest = await list("many")
    assert.deepEqual([newest.length, newest[0]!.id], [BACKGROUND_COMMANDS, `m${BACKGROUND_COMMANDS}`])
  })
})

test("T-2.5: a helper's page opens at its newest message, every time it is opened anew", async () => {
  await world("helper-newest", async (w) => {
    const file = w.claude("s", new Claude().person("go", 0).lines, sec(0))
    const h = new Claude("h")
    h.extra = { isSidechain: true, agentId: "a1" }
    h.person("do", 0)
    const said = CHAT_PAGE + 20
    for (let i = 1; i <= said; i++) h.add("assistant", i, { message: { id: `r${i}`, model: "claude-opus-5-6", content: [{ type: "text", text: `Step ${i}` }], stop_reason: "end_turn" } })
    put(path.join(path.dirname(file), "s", "subagents"), "claude_code", h.lines, "agent-a1")
    for (let i = 0; i < 2; i++) {
      const { ok } = await w.ask({ type: "chat.follow", conversation: { sessionId: "s", helperId: "a1" } })
      const texts = (ok!.entries as { kind: string; markdown?: string }[]).map((e) => e.markdown)
      assert.deepEqual([ok!.reset, texts.length, texts[0], texts.at(-1)], [true, CHAT_PAGE, `Step ${said - CHAT_PAGE + 1}`, `Step ${said}`])
    }
  })
})

test("VS-19 (the reader's half): words planted in everything that is read are in no log, whatever is asked and whatever is broken", async () => {
  const PLANTED = "PLANTED-heron-4417"
  const logged: string[] = []
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug }
  const out = process.stdout.write
  const err = process.stderr.write
  let answers = ""
  await world(`logs-${PLANTED}`, async (w) => {
    const c = new Claude().person(PLANTED, 0).call("b", "Bash", { command: PLANTED }, 1).result("b", 2, PLANTED, { stdout: PLANTED, stderr: PLANTED }).call("h", "Agent", { description: PLANTED }, 3)
    c.result("h", 3, PLANTED, { status: "async_launched", agentId: "a1" }).call("m", `mcp__${PLANTED}__${PLANTED}`, { x: PLANTED }, 4)
    c.add("attachment", 4, { attachment: { type: "agent_listing_delta", addedTypes: [PLANTED], addedLines: [PLANTED], builtInTypes: [], removedTypes: [], isInitial: true } })
    const file = w.claude("s", [...c.lines, `{"broken": "${PLANTED}`, { type: PLANTED, message: PLANTED }], sec(4))
    const at = { agent: "claude_code", sessionId: "s", path: file } as const
    put(path.join(path.dirname(file), "s", "subagents"), "claude_code", new Claude("h").person(PLANTED, 3).say(PLANTED, 4).lines, "agent-a1")
    const files = new ConversationFiles({ clock: w.time, timer: w.time })
    const types = new HelperTypes({ timer: w.time })
    const catchAll = (...a: unknown[]): void => void logged.push(a.map((x) => inspect(x, { depth: 9 })).join(" "))
    Object.assign(console, { log: catchAll, error: catchAll, warn: catchAll, info: catchAll, debug: catchAll })
    process.stdout.write = ((t: unknown) => (logged.push(String(t)), true)) as typeof out
    process.stderr.write = ((t: unknown) => (logged.push(String(t)), true)) as typeof err
    try {
      const conversation = { sessionId: "s" }
      for (const m of [
        { type: "chat.follow", conversation }, { type: "chat.page", conversation, before: 1e9, limit: 50 }, { type: "session.lookup", sessionId: "s" }, { type: "history.page", days: 7 },
        { type: "search.history", query: PLANTED }, { type: "session.use", sessionId: "s" }, { type: "session.background_commands", sessionId: PLANTED },
        { type: "session.background_commands", sessionId: "s" },
      ]) answers += JSON.stringify(await w.ask(m))
      answers += JSON.stringify([await files.lookWork(at), await files.lookToolCalls(at), await new BoardHelpers().rows(at, (await files.look(at))!.helpers), await types.of(at)])
    } finally {
      Object.assign(console, saved)
      process.stdout.write = out
      process.stderr.write = err
      files.stop()
      types.stop()
    }
  })
  assert.ok(answers.includes(PLANTED), "the words were read")
  assert.deepEqual(logged.filter((l) => l.includes(PLANTED) || l.includes("heron")), [])
})
