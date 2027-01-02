/** What the agents did, day by day (PROTOCOL §6.10): counted from the agents' own conversations and kept for good. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { openServerStorage, realDisk } from "../../storage/src/index.ts"
import { LIMIT, FakeTime, conversationPath, makeWorld, sample, tempDir, until, writeLines, type Frame } from "./kit/world.ts"
import { Activity, WRITES_INTO_FILES, grown, joined, without } from "../src/activity.ts"
import { GO_ON_AFTER_LIMIT } from "../src/says.ts"

const S = 1_000
const MIN = 60 * S
const HOUR = 60 * MIN
/** A Tuesday, noon in London. */
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)

/** One conversation of Claude Code, line by line; `at` counts in seconds from its beginning. */
class Talk {
  readonly lines: Record<string, unknown>[] = []
  readonly id: string
  readonly folder: string
  readonly begun: number
  #n = 0
  constructor(id: string, folder: string, begun: number) {
    this.id = id
    this.folder = folder
    this.begun = begun
  }
  #line(at: number, more: Record<string, unknown>): this {
    this.lines.push({ uuid: `${this.id}-${++this.#n}`, sessionId: this.id, cwd: this.folder, timestamp: new Date(this.begun + at * S).toISOString(), ...more })
    return this
  }
  person(at: number, text = "go"): this {
    return this.#line(at, { type: "user", message: { role: "user", content: text } })
  }
  call(at: number, tool: string, input: Record<string, unknown> = {}): this {
    const n = this.#n
    return this.#line(at, { type: "assistant", message: { id: `${this.id}-m${n}`, model: "claude-opus-5-6", role: "assistant", stop_reason: "tool_use", content: [{ type: "tool_use", id: `${this.id}-t${n}`, name: tool, input }], usage: { input_tokens: 10, output_tokens: 5 } } })
  }
  result(at: number): this {
    const call = this.lines.at(-1)!.message as { content: { id: string }[] }
    return this.#line(at, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: call.content[0]!.id, content: "ok" }] } })
  }
  done(at: number, text = "Done."): this {
    return this.#line(at, { type: "assistant", message: { id: `${this.id}-m${this.#n}`, model: "claude-opus-5-6", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } } })
  }
  limit(at: number, text: string): this {
    return this.#line(at, { type: "assistant", isApiErrorMessage: true, error: "rate_limit", message: { id: `${this.id}-m${this.#n}`, model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] } })
  }
}

interface Desk {
  dir: string
  claude: string
  codex: string
  time: FakeTime
  activity: Activity
  reports: Frame[]
  told: (now: unknown) => void
  yearFile(year: number): string
  put(t: Talk, rel?: string): string
  again(): Promise<Desk>
}

async function desk(o: { zone?: string; hidden?: string[]; dir?: string; time?: FakeTime } = {}): Promise<Desk> {
  const dir = o.dir ?? tempDir("act")
  const time = o.time ?? new FakeTime(NOW)
  const opened = await openServerStorage({ root: path.join(dir, "state"), disk: realDisk, clock: time, notify: () => {}, settings: { projectsFolder: dir, phoneWayIn: true } })
  if (!opened.ok) throw new Error("no storage")
  const claude = path.join(dir, "claude")
  const codex = path.join(dir, "codex")
  const reports: Frame[] = []
  let told: Desk["told"] = () => {}
  let session: unknown
  const activity = new Activity({
    clock: time, timer: time, report: (r) => void reports.push(r as Frame), files: opened.storage.files,
    sessions: {
      list: () => (session === undefined ? [] : [session as never]),
      onChange: (f) => {
        told = (now) => {
          session = now
          f("s", now as never)
        }
        return () => {}
      },
    },
    folders: () => [{ agent: "claude_code", folder: claude }, { agent: "codex", folder: codex }] as never,
    hiddenFolders: o.hidden ?? [], zone: o.zone ?? "Europe/London",
  })
  activity.start()
  return {
    dir, claude, codex, time, activity, reports, told: (now) => told(now),
    yearFile: (year) => path.join(dir, "state", "activity", `${year}.json`),
    put(t, rel) {
      const file = rel === undefined ? conversationPath(claude, t.folder, t.id) : path.join(claude, rel)
      writeLines(file, t.lines)
      return file
    },
    async again() {
      await activity.stop()
      return desk({ ...o, dir, time })
    },
  }
}

/** Begun yesterday at noon: 10 minutes of work with an edit. */
const morning = (id = "one", folder = "/srv/jamlabels"): Talk => new Talk(id, folder, NOW - 24 * HOUR).person(0).call(60, "Edit", { file_path: "/srv/jamlabels/a" }).result(300).done(600)

test("a computer on which nothing happened yet: today alone, everything nothing, as the sample has it", LIMIT, async () => {
  const time = new FakeTime(1797238800000)
  const d = await desk({ time })
  assert.deepEqual(await d.activity.report("year"), sample("activity.report.answer~counted-from-today").ok)
})

test("work, sessions, projects, steps, tokens and messages of a day, with every day that was counted listed", LIMIT, async () => {
  const d = await desk()
  d.put(morning())
  d.put(new Talk("two", "/home/priya/code/choirbook", NOW - 24 * HOUR + 5 * MIN).person(0).call(0, "Bash", { command: "ls" }).result(60).call(60, "WebSearch", { query: "x" }).result(120).done(420))
  const r = await d.activity.report("fortnight")
  assert.deepEqual([r.from, r.to, r.countedFrom], ["2026-12-02", "2026-12-15", "2026-12-14"])
  assert.deepEqual(r.worked, { sessions: 2, seconds: 1020 }, "10 minutes of the one and 7 of the other, each its own")
  assert.deepEqual(r.when, [{ from: "2026-12-14", seconds: 1020 }, { from: "2026-12-15", seconds: 0 }])
  assert.deepEqual(r.where.projects.map((p) => [p.name, p.seconds]), [["jamlabels", 600], ["choirbook", 420]])
  assert.deepEqual(r.where.kinds, [{ kind: "changes", steps: 1 }, { kind: "commands", steps: 1 }, { kind: "web", steps: 1 }])
  assert.deepEqual(r.tokens, { read: 50, written: 25 })
  assert.deepEqual(r.you, { messages: 2, waits: 0, waitedSeconds: 0 })
  assert.deepEqual(r.weeksBefore, [], "nothing to compare with")
})

test("what lies between two turns is no work; of a silence five minutes are at the most, and an hour while a step runs", LIMIT, async () => {
  const d = await desk()
  d.put(new Talk("rests", "/a", NOW - 24 * HOUR).person(0).done(60).person(3_000).done(3_060))
  d.put(new Talk("pause", "/b", NOW - 24 * HOUR).person(0).done(3_000))
  d.put(new Talk("build", "/c", NOW - 24 * HOUR).person(0).call(0, "Bash", { command: "make" }).result(3_600).done(3_600))
  d.put(new Talk("slept", "/d", NOW - 24 * HOUR).person(0).call(0, "Bash", { command: "make" }).result(30_000).done(30_000))
  const by = Object.fromEntries((await d.activity.report("fortnight")).where.projects.map((p) => [p.name, p.seconds]))
  assert.deepEqual(by, { a: 120, b: 300, c: 3_600, d: 3_600 })
})

test("the days are those of the server's own time zone, and work across midnight belongs to both", LIMIT, async () => {
  const d = await desk({ zone: "Asia/Tokyo" })
  d.put(new Talk("late", "/a", Date.UTC(2026, 11, 13, 14, 58)).person(0).call(0, "Bash", { command: "x" }).result(240).done(240))
  const r = await d.activity.report("fortnight")
  assert.deepEqual(r.when.slice(0, 2), [{ from: "2026-12-13", seconds: 120 }, { from: "2026-12-14", seconds: 120 }])
  assert.equal(r.timeZone, "Asia/Tokyo")
})

test("a copied conversation counts only what is new in it; what a helper does beside its session isn't more time, and it is no session or message", LIMIT, async () => {
  const d = await desk()
  const one = morning()
  d.put(one)
  const copy = new Talk("copy", "/srv/jamlabels", NOW - 20 * HOUR).person(0, "and now this").done(60)
  copy.lines.unshift(...one.lines.map((l) => ({ ...l, sessionId: "copy", forkedFrom: { sessionId: "one", messageUuid: l.uuid } })))
  d.put(copy)
  // Two at once within the session's ten minutes, and one goes on for a minute after them; a third belongs to no session that is still there.
  const helper = (id: string, begun: number, lasts: number) => new Talk(id, "/elsewhere", NOW - 24 * HOUR + begun * S).person(0).call(0, "Read", { file_path: "a" }).result(lasts - 1).done(lasts)
  d.put(helper("h1", 0, 120), "projects/-srv-jamlabels/one/subagents/agent-1.jsonl")
  d.put(helper("h2", 60, 600), "projects/-srv-jamlabels/one/subagents/agent-2.jsonl")
  d.put(helper("h3", 0, 30), "projects/-srv-jamlabels/gone/subagents/agent-3.jsonl")
  const r = await d.activity.report("fortnight")
  assert.deepEqual(r.where.projects.map((p) => [p.folder, p.seconds]), [["/srv/jamlabels", 660 + 60], ["/elsewhere", 30]])
  assert.deepEqual([r.where.helperSteps, r.where.kinds], [3, [{ kind: "changes", steps: 1 }, { kind: "reading", steps: 3 }]])
  assert.equal(r.worked.sessions, 2)
  assert.equal(r.you.messages, 2)
})

test("a conversation that goes on after it was copied, or was written in the same moment, keeps all that was done in it", LIMIT, async () => {
  for (const originalLater of [60, 0]) {
    const d = await desk()
    const one = morning()
    const copy = new Talk("copy", "/srv/jamlabels", NOW - 20 * HOUR).person(0, "and now this").done(60)
    copy.lines.unshift(...one.lines.map((l) => ({ ...l, sessionId: "copy", forkedFrom: { sessionId: "one", messageUuid: l.uuid } })))
    const at = NOW / S
    fs.utimesSync(d.put(copy), at, at)
    fs.utimesSync(d.put(one), at + originalLater, at + originalLater)
    const r = await d.activity.report("fortnight")
    assert.deepEqual([r.worked, r.where.kinds, r.you.messages, r.tokens], [{ sessions: 2, seconds: 660 }, [{ kind: "changes", steps: 1 }], 2, { read: 30, written: 15 }])
  }
})

test("AS-34: the server's own look-ups are nobody's work", LIMIT, async () => {
  const d = await desk({ hidden: ["/state/look-ups"] })
  d.put(new Talk("hidden", "/state/look-ups", NOW - HOUR).person(0).done(60))
  assert.equal((await d.activity.report("fortnight")).worked.sessions, 0)
})

test("what the server types so that a session goes on is no message of the person", LIMIT, async () => {
  const d = await desk()
  d.put(new Talk("a", "/a", NOW - 2 * HOUR).person(0).done(60).person(120, GO_ON_AFTER_LIMIT).done(180))
  const r = await d.activity.report("fortnight")
  assert.equal(r.you.messages, 1)
  assert.equal(r.worked.seconds, 120)
})

test("a limit several sessions meet is one limit; its time ends when the first goes on, and never lies in the future", LIMIT, async () => {
  const d = await desk()
  const says = "You've hit your session limit · resets 3pm (Europe/London)"
  d.put(new Talk("a", "/a", NOW - HOUR).person(0).limit(60, says))
  d.put(new Talk("b", "/b", NOW - HOUR).person(0).limit(90, says))
  const { agents } = await d.activity.report("fortnight")
  assert.deepEqual(agents, [{ agent: "claude_code", seconds: 150, limitTimes: 1, limitSeconds: 3_540 }])
})

test("Codex's conversations are counted by its own lines: turns, commands, patches, and totals that say the whole again each time", LIMIT, async () => {
  const d = await desk()
  const at = (s: number) => new Date(NOW - 24 * HOUR + s * S).toISOString()
  const line = (s: number, type: string, payload: Record<string, unknown>) => ({ timestamp: at(s), type, payload })
  const total = (s: number, input: number, cached: number, output: number) => line(s, "event_msg", { type: "token_count", info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } })
  writeLines(path.join(d.codex, "sessions/2026/12/14/rollout-2026-12-14T12-00-00-0199.jsonl"), [
    line(0, "session_meta", { id: "0199", cwd: "/srv/jamlabels" }),
    line(0, "event_msg", { type: "task_started" }),
    line(1, "event_msg", { type: "user_message", message: "go" }),
    line(10, "response_item", { type: "custom_tool_call", call_id: "c1", name: "apply_patch", input: "*** Begin Patch\n*** Add File: a\n+x\n*** End Patch" }),
    line(20, "response_item", { type: "custom_tool_call_output", call_id: "c1", output: "ok" }),
    total(30, 100, 40, 10),
    total(40, 250, 140, 30),
    line(60, "event_msg", { type: "task_complete", duration_ms: 58_400 }),
  ])
  const r = await d.activity.report("fortnight")
  assert.deepEqual(r.agents, [{ agent: "codex", seconds: 50, limitTimes: 0, limitSeconds: 0 }])
  assert.deepEqual([r.you.waits, r.you.waitedSeconds], [1, 10], "Codex applies a patch at once: what passes before its answer is the person's")
  assert.deepEqual(r.where.kinds, [{ kind: "changes", steps: 1 }])
  assert.deepEqual(r.tokens, { read: 250, written: 30 })
  assert.equal(r.you.messages, 1)
})

test("the tools that change files are the makers' own, by the alphabet", LIMIT, () => {
  for (const tools of Object.values(WRITES_INTO_FILES)) assert.deepEqual([...tools], [...tools].sort())
  assert.deepEqual(WRITES_INTO_FILES, { claude_code: ["Edit", "NotebookEdit", "Write"], codex: ["apply_patch"] })
})

test("a day stays as it was when the agent deletes its conversations, also after a restart", LIMIT, async () => {
  const d = await desk()
  const file = d.put(morning())
  const before = await d.activity.report("fortnight")
  fs.rmSync(file)
  assert.deepEqual((await d.activity.report("fortnight")).worked, before.worked)
  const again = await d.again()
  assert.deepEqual((await again.activity.report("fortnight")).worked, before.worked)
})

test("a damaged year is set aside and counted anew from what is there: the report says from when", LIMIT, async () => {
  const d = await desk()
  d.put(morning())
  const older = d.put(new Talk("old", "/a", NOW - 10 * 24 * HOUR).person(0).done(60))
  assert.equal((await d.activity.report("fortnight")).countedFrom, "2026-12-05")
  await d.activity.stop()
  fs.rmSync(older)
  fs.writeFileSync(d.yearFile(2026), "{ broken")
  const again = await d.again()
  const r = await again.activity.report("fortnight")
  assert.deepEqual([r.worked.seconds, r.countedFrom], [600, "2026-12-14"])
  assert.equal(fs.readdirSync(path.dirname(d.yearFile(2026))).length, 2, "the damaged file is kept")
  assert.ok(again.reports.some((x) => x.what === "set_aside"))
  const kept = () => JSON.parse(fs.readFileSync(d.yearFile(2026), "utf8"))
  assert.equal(kept().partial, true, "the mark is in the file")
  // Older years that are whole don't hide it, and it outlives the server.
  const later = await again.again()
  fs.writeFileSync(d.yearFile(2025), JSON.stringify({ ...kept(), partial: undefined, year: 2025, days: [{ ...kept().days[0], day: "2025-11-03" }] }))
  const after = await later.activity.report("fortnight")
  assert.deepEqual(after.countedFrom, "2026-12-14")
  assert.equal(kept().partial, true)
  assert.ok(!later.reports.some((x) => x.what === "set_aside"), "told once")
})

test("a damaged year of which nothing is left counts from the day it was made anew, also after a restart", LIMIT, async () => {
  const d = await desk()
  const file = d.put(morning())
  await d.activity.report("fortnight")
  await d.activity.stop()
  fs.rmSync(file)
  fs.writeFileSync(d.yearFile(2026), "{ broken")
  fs.writeFileSync(d.yearFile(2024), "{ broken")
  const again = await d.again()
  const r = await again.activity.report("fortnight")
  assert.deepEqual(r.countedFrom, "2026-12-15")
  d.time.jump(3 * 24 * HOUR)
  const later = await (await again.again()).activity.report("fortnight")
  assert.deepEqual([later.countedFrom, later.when.length], ["2026-12-15", 4])
})

test("a year that was never damaged has no mark", LIMIT, async () => {
  const d = await desk()
  d.put(morning())
  await d.activity.report("fortnight")
  assert.equal("partial" in JSON.parse(fs.readFileSync(d.yearFile(2026), "utf8")), false)
})

test("a fortnight comes with the whole weeks before it, those counted from end to end alone; a year is told by the week", LIMIT, async () => {
  const d = await desk()
  // 13 days ago the fortnight begins; the first day counted lies 25 days back, so one whole week lies between.
  d.put(new Talk("first", "/a", NOW - 25 * 24 * HOUR).person(0).done(60))
  d.put(new Talk("week", "/a", NOW - 15 * 24 * HOUR).person(0).done(120))
  assert.deepEqual((await d.activity.report("fortnight")).weeksBefore, [120])
  const year = await d.activity.report("year")
  assert.deepEqual(year.weeksBefore, [])
  assert.deepEqual([year.from, year.countedFrom], ["2025-12-17", "2026-11-20"])
  assert.deepEqual(year.when, [
    { from: "2026-11-20", seconds: 60 }, { from: "2026-11-25", seconds: 120 }, { from: "2026-12-02", seconds: 0 }, { from: "2026-12-09", seconds: 0 },
  ])
})

test("while an agent waits for the person it doesn't work: the wait the server saw is taken out and shown as the person's", LIMIT, async () => {
  const d = await desk()
  const file = d.put(new Talk("a", "/a", NOW).person(0).call(0, "Bash", { command: "rm x" }).result(600).done(660))
  const now = (kind: string) => ({ id: "s", at: { path: file }, summary: { state: { kind } } })
  d.time.jump(60 * S)
  d.told(now("asks_you"))
  d.time.jump(300 * S)
  d.told(now("under_way"))
  d.time.jump(300 * S)
  const r = await d.activity.report("fortnight")
  assert.deepEqual([r.worked.seconds, r.you.waits, r.you.waitedSeconds], [360, 1, 300])
})

test("unasked it counts a quarter of an hour after the last agent came to rest, and once a day where none does", LIMIT, async () => {
  const d = await desk()
  const state = (kind: string) => d.told({ id: "s", at: null, summary: { state: { kind } } })
  const written = () => (fs.existsSync(d.yearFile(2026)) ? fs.readFileSync(d.yearFile(2026), "utf8") : "")
  const counted = async (what: string) => {
    const had = written()
    d.put(morning(what))
    return { not: () => assert.equal(written(), had), now: () => until(() => written() !== had, 3000, what) }
  }
  const first = await counted("after the start")
  await d.time.advance(14 * MIN)
  first.not()
  await d.time.advance(MIN)
  await first.now()
  const work = await counted("work")
  state("under_way")
  await d.time.advance(40 * MIN)
  state("at_rest")
  await d.time.advance(10 * MIN)
  state("under_way")
  await d.time.advance(20 * MIN)
  state("at_rest")
  work.not()
  await d.time.advance(15 * MIN)
  await work.now()
  const long = await counted("never at rest")
  for (let h = 0; h < 49; h++) {
    state(h % 2 === 0 ? "under_way" : "at_rest")
    await d.time.advance(h % 2 === 0 ? 50 * MIN : 10 * MIN)
  }
  await long.now()
})

test("the figures of a day never shrink; its times grow only with new lines", LIMIT, () => {
  const day = (seconds: number, messages: number): Parameters<typeof grown>[1] => ({
    day: "2026-12-14", sessions: 1, seconds, projects: [{ folder: "/a", name: "a", seconds }], kinds: [], helperSteps: 0, agents: [], tokens: { read: 1, written: 1 },
    you: { messages, waits: 0, waitedSeconds: 0 },
  })
  assert.equal(grown(day(100, 2), day(50, 1)).seconds, 100)
  assert.equal(grown(day(100, 2), day(500, 2)).seconds, 100, "the same lines: only the waits are unknown now")
  assert.equal(grown(day(100, 2), day(500, 3)).projects[0]!.seconds, 500)
})

test("stretches of time: joined where they touch, without what lies in a hole", LIMIT, () => {
  assert.deepEqual(joined([[5, 8], [0, 3], [2, 4]]), [[0, 4], [5, 8]])
  assert.deepEqual(joined([[0, 3], [5, 8]], 2), [[0, 8]])
  assert.deepEqual(without([[0, 10], [20, 30]], [[2, 4], [8, 25]]), [[0, 2], [4, 8], [25, 30]])
})

test("activity.report is a message of the contract, asked twice at once and answered from one counting", LIMIT, async () => {
  const w = await makeWorld()
  try {
    const now = w.time.now()
    writeLines(conversationPath(w.configDir, "/srv/jamlabels", "one"), new Talk("one", "/srv/jamlabels", now - HOUR).person(0).done(60).lines)
    const other = await w.device(1)
    const [a, b] = await Promise.all([w.app.ask("activity.report", { period: "fortnight" }), other.ask("activity.report", { period: "year" })])
    assert.equal(a.ok.worked.seconds, 60)
    assert.equal(b.ok.worked.seconds, 60)
    w.app.assertValid()
    await until(() => fs.existsSync(path.join(w.dir, "state", "activity")), 1_000, "it is written down")
  } finally {
    await w.close()
  }
})
