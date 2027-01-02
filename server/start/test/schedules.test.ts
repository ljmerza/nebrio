import assert from "node:assert/strict"
import fs from "node:fs"
import { test } from "node:test"
import { newContext } from "../../../contract/ts/read.ts"
import { readSchedule } from "../../../contract/ts/schedules.ts"
import { ENDED_SCHEDULE_FOR, SETTER_REMOVED_SAYS } from "../../storage/src/index.ts"
import { SAYS } from "../src/says.ts"
import { DAY, FAILURES_MOST, FIND_MOST, LATE_MOST, MINUTE, SCHEDULES_MOST } from "../src/values.ts"
import { at, bench, daily, isolatedStart, message, start } from "./kit/bench.ts"
import { refused, sample } from "./kit/samples.ts"

const LIMIT = { timeout: 60_000 }
const A = "sch-a"
const why = (s: any): unknown[] => [s.state.kind, s.state.why]
const no = (r: any): unknown[] => [r.refused?.cause, r.refused?.says, r.refused?.retry]
const like = (name: string): unknown[] => no({ refused: refused(name) })

// ---- at its time

test("a daily message goes at its time in the computer's zone, across summer time, once each day, and says it was sent", LIMIT, async (t) => {
  const b = await bench(t, "2026-03-27T12:00Z", "Europe/London")
  const r = await b.put(A, message(), daily())
  assert.deepEqual([r.ok.schedule.nextAt, r.ok.schedule.setBy], [at("2026-03-28T08:30Z"), { deviceId: "d-phone", deviceName: "Priya's phone" }])
  await b.to("2026-03-31T00:00Z")
  assert.deepEqual(b.does.sent.map((x) => x.at), ["2026-03-28T08:30Z", "2026-03-29T07:30Z", "2026-03-30T07:30Z"].map(at))
  assert.equal(new Set(b.does.sent.map((x) => x.messageId)).size, 3)
  const s = b.one(A)
  assert.deepEqual([s.last.result, s.last.messageId, s.state], ["sent", b.does.sent[2]!.messageId, { kind: "waiting" }])
  readSchedule(s, "$", newContext("write"))
})

test("the night of summer time: 01:30 goes once at 02:30 where it is skipped, and once at the first of the two where it comes twice", LIMIT, async (t) => {
  for (const [from, to, goes] of [["2026-03-28T12:00Z", "2026-03-29T12:00Z", "2026-03-29T01:30Z"], ["2026-10-24T12:00Z", "2026-10-25T12:00Z", "2026-10-25T00:30Z"]] as const) {
    const b = await bench(t, from, "Europe/London")
    await b.put(A, message(), daily("01:30"))
    await b.to(to)
    assert.deepEqual(b.does.sent.map((x) => x.at), [at(goes)])
  }
})

test("a message waits in its session's queue, says for what, and isn't put there twice while the last one waits", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.sessions.set("s-1", { free: false, waitingFor: "words_in_terminal" })
  await b.put(A, message(), daily())
  await b.to("2026-12-18T09:00Z")
  assert.deepEqual(b.one(A).state, { kind: "due", since: at("2026-12-18T08:30Z"), waitingFor: "words_in_terminal" })
  assert.deepEqual([b.one(A).nextAt, b.does.queue[0]!.scheduleId, b.onDisk().schedules[0].pendingMessageId], [undefined, A, b.does.queue[0]!.messageId])
  await b.to("2026-12-19T09:00Z")
  assert.deepEqual([b.does.queue.length, b.last(A)!.result, b.last(A)!.says], [1, "skipped_previous_waiting", SAYS.ranWaits])
  b.does.sessions.get("s-1")!.free = true
  b.does.pump()
  await b.to("2026-12-19T09:05Z")
  assert.deepEqual([b.does.sent.length, b.last(A)!.result, b.one(A).nextAt], [1, "sent", at("2026-12-20T08:30Z")])
})

test("a message given back failed, with its words; one a person took out of the queue isn't counted against the schedule", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.sessions.set("s-1", { free: false })
  await b.put(A, message(), daily())
  await b.to("2026-12-18T09:00Z")
  const { messageId } = b.does.queue.pop()!
  b.s.heard({ type: "message_returned", sessionId: "s-1", messageId, text: "x", attachments: [], why: "session_ended", says: "The session ended." } as never)
  await b.idle()
  assert.deepEqual([b.last(A)!.result, b.last(A)!.says, b.one(A).failuresInRow], ["failed", "The session ended.", 1])
  await b.to("2026-12-19T09:00Z")
  b.does.queue.pop()
  await b.to("2026-12-19T09:05Z")
  assert.deepEqual([b.last(A)!.result, b.last(A)!.says, b.one(A).failuresInRow], ["failed", SAYS.ranTakenOut, 1])
  await b.to("2026-12-20T09:00Z")
  b.s.heard({ type: "message_returned", sessionId: "s-1", messageId: b.does.queue.pop()!.messageId, text: "x", attachments: [], why: "session_ended" } as never)
  await b.idle()
  assert.equal(b.last(A)!.says, SAYS.ranReturned)
})

test("a start at one moment goes once with everything it was set with, is over, and is listed for its days", LIMIT, async (t) => {
  const b = await bench(t)
  const what = start({ model: "opus", effort: "high", providerId: "subscription", firstMessage: { text: "Go.", attachments: [{ kind: "server_file", path: "/w/a.md", name: "a.md" }] } })
  await b.put(A, what, { kind: "at", at: at("2026-12-18T02:15Z") })
  await b.to("2026-12-18T03:00Z")
  assert.deepEqual(b.does.started.map((s) => [s.what, s.deviceId, s.scheduleId, s.at]), [[what, "d-phone", A, at("2026-12-18T02:15Z")]])
  assert.deepEqual([b.last(A)!.result, b.last(A)!.sessionId, ...why(b.one(A))], ["started", "new-1", "ended", "done"])
  b.time.jump(at("2026-12-18T02:15Z") + ENDED_SCHEDULE_FOR - MINUTE)
  await b.look()
  assert.equal(b.shown.length, 1)
  b.time.jump(b.time.t + 2 * MINUTE)
  await b.look()
  assert.deepEqual([b.shown.length, b.onDisk().schedules.length], [0, 0])
})

test("when the limit lifts: it waits as due while the limit stands or isn't known, then starts once (TS-20)", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.limited = true
  await b.put(A, start(), { kind: "limit_lifts", agent: "claude_code" })
  assert.equal(b.one(A).state.kind, "waiting")
  b.does.limited = undefined
  await b.to("2026-12-18T02:00Z")
  assert.equal(b.does.started.length, 0, "not known isn't lifted")
  b.does.limited = false
  await b.look()
  assert.deepEqual([b.does.started.length, ...why(b.one(A))], [1, "ended", "done"])
  assert.equal((await b.put("sch-b", start(), { kind: "limit_lifts", agent: "codex" })).refused.says, SAYS.scheduleLimitAgent)
})

const inside = (id: string, less?: object) => isolatedStart({ folder: `/w/${id}`, sealed: { network: less ? "less" : "internet_only", ...(less ? { less } : {}), readFolders: [] } })

test("TS-154: the internet turned off stops what needs it at once, says why, and runs nothing for a day; on again it goes on by itself, once", LIMIT, async (t) => {
  const b = await bench(t)
  for (const [id, what, when] of [["sch-net", inside("a"), daily("02:00")], ["sch-none", inside("b", { network: "maker_only", clean: "no" }), daily("02:00")], ["sch-paused", inside("c"), daily("02:00")], ["sch-message", message(), daily("02:00")]] as const) {
    assert.ok((await b.put(id, what, when, ...(id === "sch-paused" ? [{ paused: true }] : []) as [])).ok, id)
  }
  b.does.internet = false
  await b.look()
  const stopped = sample("schedules_changed~internet-off-and-memory").schedules.find((s: any) => s.state.why === "internet_off")
  assert.deepEqual(why(b.one("sch-net")), ["stopped", "internet_off"])
  assert.deepEqual([b.one("sch-net").state.says, b.one("sch-net").nextAt], [stopped.state.says, undefined])
  readSchedule(b.one("sch-net"), "$", newContext("write"))
  assert.deepEqual([b.one("sch-none").state.kind, b.one("sch-message").state.kind], ["waiting", "waiting"])
  await b.to("2026-12-19T04:30Z")
  assert.deepEqual(b.does.started.map((s) => s.what.folder), ["/w/b", "/w/b"], "with less than it was set with it never runs")
  assert.deepEqual([b.does.sent.length, b.one("sch-net").failuresInRow ?? 0, b.one("sch-net").last], [2, 0, undefined])
  // The server is started again meanwhile.
  await b.restart("2026-12-19T04:40Z")
  assert.deepEqual(why(b.one("sch-net")), ["stopped", "internet_off"])
  b.does.internet = true
  await b.look()
  assert.deepEqual([b.one("sch-net").state.kind, b.one("sch-net").nextAt], ["waiting", at("2026-12-20T02:00Z")])
  await b.to("2026-12-20T03:00Z")
  assert.equal(b.does.started.filter((s) => s.what.folder === "/w/a").length, 1)
  assert.equal(b.one("sch-paused").paused, true)
})

test("TS-154: turned off between the looking and the start of it, it isn't made, isn't a failure, and stops with that reason", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, inside("a"), daily("02:00"))
  b.does.refuses = { cause: "internet_off", says: "x", field: "sealed.network" }
  b.does.onJudge = () => void (b.does.internet = false)
  await b.to("2026-12-18T02:10Z")
  assert.deepEqual([b.does.started.length, ...why(b.one(A)), b.one(A).failuresInRow ?? 0], [0, "stopped", "internet_off", 0])
  b.does.refuses = undefined
  b.does.onJudge = () => {}
  b.does.internet = true
  await b.look()
  assert.equal(b.does.started.length, 1, "it was due a moment ago, so it still goes")
})

test("one for which memory is short stays due and says so, for as long as that takes, and then runs once", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, inside("a"), daily("02:00"))
  b.does.waits = { for: "memory", says: SAYS.noMemory }
  await b.to("2026-12-18T02:01Z")
  assert.deepEqual(b.one(A).state, { kind: "due", since: at("2026-12-18T02:00Z"), waitingFor: "memory" })
  readSchedule(b.one(A), "$", newContext("write"))
  // There was some, and another took it first.
  b.does.waits = null
  b.does.noMemory = true
  await b.to("2026-12-18T09:00Z")
  assert.deepEqual([b.one(A).state.waitingFor, b.does.started.length, b.one(A).failuresInRow ?? 0], ["memory", 0, 0])
  // Each try writes to the disk twice, so they come ever further apart, up to a minute: 7 hours are 420 tries and not 5,040.
  assert.ok(b.does.tries > 300 && b.does.tries < 450, String(b.does.tries))
  b.does.noMemory = false
  await b.to("2026-12-18T09:01Z")
  assert.deepEqual([b.does.started.length, b.last(A)!.result, b.one(A).state.kind], [1, "started", "waiting"])
})

test("a daily start waits at the limit of the account in use for as long as it stands, and never changes the account (TS-20)", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.waits = { for: "limit", says: SAYS.scheduleLimit }
  await b.put(A, start(), daily("02:00"))
  await b.to("2026-12-18T07:00Z")
  assert.deepEqual(b.one(A).state, { kind: "due", since: at("2026-12-18T02:00Z"), waitingFor: "limit" })
  b.does.waits = null
  await b.look()
  assert.deepEqual([b.does.started.length, b.last(A)!.result], [1, "started"])
})

test("an agent that isn't there is waited for as long as a missed time still goes, then it failed, and says why", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.waits = { for: "agent_not_ready", says: "The sign-in ran out at noon." }
  await b.put(A, start(), daily("02:00"))
  await b.to("2026-12-18T03:50Z")
  assert.equal(b.one(A).state.waitingFor, "agent_not_ready")
  await b.to("2026-12-18T04:15Z")
  assert.deepEqual([b.last(A)!.result, b.last(A)!.says, b.does.started.length], ["failed", "The sign-in ran out at noon.", 0])
  b.does.waits = null
  await b.to("2026-12-19T02:01Z")
  assert.deepEqual([b.does.started.length, b.one(A).failuresInRow], [1, 0])
})

test("starts go one after the other, however many are due at one moment", LIMIT, async (t) => {
  const b = await bench(t)
  for (const id of ["sch-1", "sch-2", "sch-3"]) await b.put(id, start(), daily("02:00"))
  let go = (): void => {}
  b.does.holds = new Promise<void>((r) => (go = r))
  let most = 0
  const orig = b.does.start.bind(b.does)
  let now = 0
  b.does.start = async (...a) => {
    most = Math.max(most, ++now)
    const r = await orig(...a)
    now--
    return r
  }
  b.time.jump("2026-12-18T02:00Z")
  b.s.poke()
  go()
  await b.idle()
  assert.deepEqual([b.does.started.length, most], [3, 1])
})

// ---- the computer was off, slept, or its clock was set

test("off at its time: back within two hours it goes once and says it was late; later it is left out and says so", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  await b.restart("2026-12-18T10:30Z")
  assert.deepEqual([b.does.sent.length, b.last(A)!.result, b.last(A)!.at], [1, "sent_late", at("2026-12-18T08:30Z")])
  await b.restart("2026-12-19T10:30:01Z")
  assert.deepEqual([b.does.sent.length, b.last(A)!.result, b.last(A)!.says], [1, "skipped_missed", SAYS.ranMissed])
  assert.deepEqual([b.one(A).nextAt, b.one(A).failuresInRow], [at("2026-12-20T08:30Z"), 0])
  assert.equal(LATE_MOST, 120 * MINUTE)
})

test("off for days: at most the last time goes, never all of them; a single one that was missed is over", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  await b.put("sch-once", start(), { kind: "at", at: at("2026-12-18T10:00Z") })
  await b.restart("2026-12-21T08:50Z")
  assert.equal(b.does.sent.length, 1)
  assert.deepEqual([b.does.started.length, b.last("sch-once")!.result, ...why(b.one("sch-once"))], [0, "skipped_missed", "ended", "done"])
})

test("a computer that slept while the server ran is as one that was off", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  b.time.jump("2026-12-18T11:00Z")
  await b.look()
  assert.deepEqual([b.does.sent.length, b.last(A)!.result], [0, "skipped_missed"])
})

test("another zone, or a clock set back or far ahead and put right again: never twice for one time, and the next day it goes", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  b.time.zone = "America/New_York"
  await b.look()
  await b.to("2026-12-18T13:31Z")
  assert.equal(b.does.sent.length, 1)
  assert.equal(b.one(A).nextAt, at("2026-12-19T13:30Z"))
  b.time.jump("2026-12-18T12:00Z")
  await b.look()
  await b.to("2026-12-18T14:00Z")
  assert.equal(b.does.sent.length, 1)
  b.time.jump("2031-01-01T00:00Z")
  await b.look()
  b.time.jump("2026-12-19T12:00Z")
  await b.look()
  await b.to("2026-12-19T14:00Z")
  assert.equal(b.does.sent.length, 2)
})

// ---- failures

test("one that fails says so, and the next is still tried; after three in a row it stops until somebody starts it again", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  b.does.fails = { says: "Claude Code wants you to sign in." }
  await b.to("2026-12-19T09:00Z")
  assert.deepEqual([b.last(A)!.says, b.one(A).failuresInRow], ["Claude Code wants you to sign in.", 2])
  b.does.fails = undefined
  await b.to("2026-12-20T09:00Z")
  assert.equal(b.one(A).failuresInRow, 0, "one that goes begins the count anew")
  b.does.fails = { says: "No." }
  await b.to("2026-12-25T09:00Z")
  assert.deepEqual([...why(b.one(A)), b.one(A).state.says, b.one(A).failuresInRow, b.one(A).nextAt], ["stopped", "failures", SAYS.ranFailures(FAILURES_MOST), 3, undefined])
  assert.deepEqual(no(await b.now(A)), ["busy", SAYS.runNowPaused, "no"])
  b.does.fails = undefined
  await b.to("2026-12-26T09:00Z")
  assert.equal(b.does.sent.length, 1, "nothing goes while it is stopped")
  assert.deepEqual((await b.pause(A, false, { by: "d-tablet" })).ok, { done: true, already: false })
  assert.deepEqual([b.one(A).failuresInRow, b.one(A).setBy.deviceId], [0, "d-tablet"])
  await b.to("2026-12-27T09:00Z")
  assert.equal(b.does.sent.length, 2)
})

test("files that are gone stop it: nothing is sent or started without them (VS-27)", LIMIT, async (t) => {
  const b = await bench(t)
  const file = { kind: "server_file" as const, path: "/w/a.md", name: "a.md" }
  await b.put("sch-start", start({ firstMessage: { text: "Go.", attachments: [file] } }), daily())
  await b.put("sch-message", message({ attachments: [file] }), daily())
  b.does.gone = ["a.md"]
  await b.to("2026-12-18T09:00Z")
  for (const id of ["sch-start", "sch-message"]) assert.deepEqual([...why(b.one(id)), b.one(id).state.says, b.last(id)!.result], ["stopped", "files_gone", SAYS.scheduleFiles(["a.md"]), "failed"])
  assert.equal(b.does.started.length + b.does.sent.length, 0)
  const r = await b.put("sch-new", message({ attachments: [file] }), daily())
  assert.deepEqual([r.refused.cause, r.refused.file, r.refused.field], ["file_refused", { why: "in_words" }, "what.attachments"])
})

test("a schedule goes with its session to wherever that goes on, and ends when the session or the folder is no more", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.sessions.set("s-2", { free: true })
  for (const [id, what] of [[A, message()], ["sch-b", message({ sessionId: "s-2" })], ["sch-c", start()]] as const) await b.put(id, what, daily())
  b.does.sessions.set("s-1", { free: true, movedTo: "s-9" }).set("s-9", { free: true }).delete("s-2")
  b.does.refuses = { cause: "folder_gone", says: "x" }
  await b.to("2026-12-18T09:00Z")
  assert.equal(b.does.sent[0]!.sessionId, "s-9")
  assert.deepEqual([...why(b.one("sch-b")), b.last("sch-b")!.says], ["ended", "session_gone", SAYS.ranGone])
  assert.deepEqual([...why(b.one("sch-c")), b.last("sch-c")!.says], ["ended", "folder_gone", SAYS.ranFolderGone])
})

// ---- the server ends in between

test("a message in the queue when the server restarts isn't sent again, and is followed to its end", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.sessions.set("s-1", { free: false })
  await b.put(A, message(), daily())
  await b.to("2026-12-18T08:31Z")
  await b.restart("2026-12-18T08:40Z")
  assert.deepEqual([b.does.queue.length, b.one(A).state.kind], [1, "due"])
  b.does.sessions.get("s-1")!.free = true
  b.does.pump()
  await b.to("2026-12-18T08:45Z")
  assert.deepEqual([b.does.sent.length, b.last(A)!.result], [1, "sent"])
})

test("the server dies during a run: afterwards the message has gone once or not at all, and where that can't be told, it says so (TS-114)", LIMIT, async (t) => {
  // The message was in the queue, and the schedule hadn't written that down.
  const b = await bench(t)
  await b.put(A, message(), daily())
  b.does.onHand = () => b.s.stop()
  await b.to("2026-12-18T08:31Z")
  b.does.onHand = () => {}
  await b.restart("2026-12-18T08:35Z")
  assert.deepEqual([b.does.sent.length, b.last(A)!.result], [1, "sent"])
  // The agent was being started: found where it did start, never started again where it isn't.
  for (const did of [true, false]) {
    const c = await bench(t)
    await c.put(A, start(), daily())
    let go = (): void => {}
    c.does.holds = new Promise<void>((r) => (go = r))
    c.time.jump("2026-12-18T08:30Z")
    c.s.poke()
    while (!c.onDisk().schedules[0].run?.messageId) await new Promise((r) => setTimeout(r, 5))
    c.s.stop()
    go()
    await c.idle()
    if (did) c.does.started.push({ what: start() as never, deviceId: "d-phone", scheduleId: A, messageId: "m", at: c.time.t, sessionId: "new-x" })
    c.time.jump("2026-12-18T08:35Z")
    await c.open()
    await c.time.on(FIND_MOST + MINUTE, c.idle)
    assert.deepEqual([c.last(A)!.result, c.last(A)!.sessionId, c.does.started.length], did ? ["started", "new-x", 1] : ["failed", undefined, 0])
    if (!did) assert.equal(c.last(A)!.says, SAYS.ranUnknown)
  }
})

test("the server ends right as a run is written down as begun: it isn't lost, and what isn't known is said", LIMIT, async (t) => {
  for (const what of [start(), message()]) {
    const b = await bench(t)
    await b.put(A, what, daily())
    const { schedules } = b.storage
    const update = schedules.update.bind(schedules)
    schedules.update = async (fn) => {
      const r = await update(fn)
      if (b.onDisk().schedules[0].run?.messageId) b.s.stop()
      return r
    }
    b.time.jump("2026-12-18T08:30Z")
    await b.look()
    assert.ok(b.onDisk().schedules[0].run?.messageId, what.kind)
    b.time.jump("2026-12-18T08:35Z")
    await b.open()
    await b.time.on(FIND_MOST + MINUTE, b.idle)
    assert.deepEqual([b.last(A)?.result, b.last(A)?.says, b.does.started.length + b.does.sent.length], ["failed", SAYS.ranUnknown, 0], what.kind)
  }
})

test("the file: for its owner only, in the contract's form; a damaged one is put aside, nothing goes, and how many were lost is said", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  await b.put("sch-b", isolatedStart(), daily())
  assert.equal(fs.statSync(b.file).mode & 0o777, 0o600)
  const d = b.onDisk()
  assert.deepEqual([Object.keys(d)[0], typeof d.lastTickAt], ["format", "number"])
  for (const e of d.schedules) readSchedule(e.schedule, "$", newContext("write"))
  await b.stop()
  b.edit((x) => void (x.schedules[1].agreed = "yes"))
  await b.restart("2026-12-18T08:29Z")
  await b.to("2026-12-19T00:00Z")
  assert.deepEqual([b.does.sent.length, b.shown, b.lost], [0, [], [2]])
  assert.ok(fs.readdirSync(b.dir).some((x) => x.startsWith("schedules.json.damaged-")))
  await b.put(A, message(), daily())
  await b.stop()
  fs.writeFileSync(b.file, fs.readFileSync(b.file, "utf8").slice(0, -20))
  await b.restart("2026-12-19T01:00Z")
  assert.deepEqual(b.lost, [2, 0], "0: it can't be told how many")
})

test("what a run is, stands in the file as the contract has it: begun before anything is done, with its message once something is, and in the queue once it is there", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.waits = { for: "limit", says: SAYS.scheduleLimit }
  await b.put(A, start(), daily("02:00"))
  await b.restart("2026-12-18T02:10Z")
  const [waits] = b.onDisk().schedules
  assert.deepEqual([waits.run, waits.schedule.state.waitingFor, waits.pendingMessageId], [{ moment: at("2026-12-18T02:00Z"), begunAt: at("2026-12-18T02:10Z") }, "limit", undefined])
  // Another stop while it waits: nothing was done for it, so it still goes, once, and is as late as it was.
  await b.restart("2026-12-18T02:20Z")
  b.does.waits = null
  await b.look()
  assert.deepEqual([b.does.started.length, b.last(A)!.result, b.onDisk().schedules[0].run], [1, "sent_late", undefined])
  b.does.sessions.set("s-1", { free: false })
  await b.put("sch-b", message(), daily("03:00"))
  await b.to("2026-12-18T03:01Z")
  const queued = b.onDisk().schedules[1]
  const { messageId } = b.does.queue[0]!
  assert.deepEqual([queued.run, queued.pendingMessageId], [{ moment: at("2026-12-18T03:00Z"), begunAt: at("2026-12-18T03:00Z"), messageId, sessionId: "s-1" }, messageId])
})

test("what stands in the file beside the schedule itself: up to when it was dealt with, and what its yes was for, one sentence for each thing", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, isolatedStart(), daily())
  await b.to("2026-12-18T08:31Z")
  const [e] = b.onDisk().schedules
  assert.deepEqual([e.doneUntil, e.facts.includes('It starts in "/w/orchard".'), e.agreed.map((x: any) => [x.kind, x.deviceId])], [at("2026-12-18T08:30Z"), true, [["sealed_start", "d-phone"]]])
  // Without them `lastTickAt` counts, so nothing goes again, and what needs its yes doesn't start.
  await b.stop()
  b.edit((d) => { for (const x of d.schedules) { delete x.doneUntil; delete x.facts } })
  await b.restart("2026-12-18T08:32Z")
  assert.equal(b.does.started.length, 1)
  await b.to("2026-12-19T08:31Z")
  assert.deepEqual([b.does.started.length, b.last(A)!.says], [1, SAYS.ranChanged])
})

test("a kind of time a newer server knows is shown and never goes; it can be paused and removed", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  await b.stop()
  b.edit((d) => {
    const other = structuredClone(d.schedules[0])
    other.schedule = { ...other.schedule, id: "sch-monthly", when: { kind: "monthly", day: 1, time: "09:00" }, nextAt: at("2026-12-18T09:00Z") }
    d.schedules.push(other)
  })
  await b.restart("2026-12-18T01:00Z")
  await b.to("2026-12-18T12:00Z")
  assert.deepEqual([b.does.sent.length, b.shown.map((x) => x.id).sort()], [1, [A, "sch-monthly"]])
  assert.equal(b.onDisk().schedules.find((x: any) => x.schedule.id === "sch-monthly").schedule.when.day, 1)
  assert.deepEqual(no(await b.now("sch-monthly")), ["busy", SAYS.scheduleNewer, "no"])
  assert.ok((await b.pause("sch-monthly", true)).ok)
  assert.ok((await b.remove("sch-monthly")).ok)
})

test("while the disk takes nothing, nothing goes that isn't written as begun, and setting one says it couldn't be kept", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  const { schedules } = b.storage
  const update = schedules.update.bind(schedules)
  schedules.update = () => Promise.reject(new Error("disk full"))
  await b.to("2026-12-18T08:32Z")
  assert.equal(b.does.sent.length, 0)
  assert.deepEqual(no(await b.put("sch-b", message(), daily())), ["server_broke", SAYS.scheduleSaves, "later"])
  assert.ok(b.log.some((p) => p.kind === "store_failed"))
  schedules.update = update
  await b.to("2026-12-18T08:40Z")
  assert.equal(b.does.sent.length, 1)
})

test("where judging it breaks, it is tried for as long as a missed time still goes and then failed: never due for good", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, start(), daily("02:00"))
  b.does.judge = () => Promise.reject(new Error("made up"))
  await b.to("2026-12-18T03:50Z")
  assert.equal(b.one(A).state.kind, "due")
  await b.to("2026-12-18T04:15Z")
  assert.deepEqual([b.last(A)?.result, b.last(A)?.says, b.does.started.length], ["failed", SAYS.ranBroke, 0])
  assert.ok(b.log.some((p) => p.kind === "schedule_failed"))
})

// ---- setting, pausing, removing, going now

test("schedule.put: every no that needs nobody but the schedule itself, and nothing is kept", LIMIT, async (t) => {
  const b = await bench(t)
  const field = async (what: object, when: object): Promise<unknown[]> => {
    const { refused: r } = await b.put(A, what, when)
    return [r.cause, r.says, r.field]
  }
  assert.deepEqual(await field(message(), { kind: "at", at: at("2026-12-17T00:00Z") }), ["invalid", SAYS.timePast, "when.at"])
  assert.deepEqual(await field(message(), { kind: "at", at: b.time.t + 367 * DAY }), ["invalid", SAYS.timeFar, "when.at"])
  assert.deepEqual(await field(message(), { kind: "limit_lifts", agent: "claude_code" }), ["invalid", SAYS.scheduleLimitAgent, "when.agent"])
  assert.deepEqual(await field(message(), { kind: "days", days: [], time: "08:00" }), ["invalid", SAYS.noDay, "when.days"])
  assert.deepEqual(await field(message(), daily("24:00")), ["invalid", SAYS.notATime, "when.time"])
  assert.deepEqual(await field(message(), { kind: "apple_harvest" }), ["invalid", SAYS.scheduleNewer, "when"])
  assert.deepEqual(await field({ kind: "rehearsal" }, daily()), ["invalid", SAYS.scheduleNewer, "what"])
  const gone = refused("schedule.put.answer~session-gone")
  assert.deepEqual(await field(message({ sessionId: "nobody" }), daily()), [gone.cause, gone.says, gone.field])
  b.devices = ["d-tablet"]
  assert.equal((await b.put(A, message(), daily())).refused.cause, "server_broke", "its device was removed meanwhile")
  assert.equal(b.shown.length, 0)
})

test("schedule.put: the same set twice is one; one changed elsewhere since isn't written over; one removed elsewhere isn't made anew", LIMIT, async (t) => {
  const b = await bench(t)
  const a = await b.put(A, message({ text: "one" }), daily())
  assert.equal((await b.put(A, message({ text: "one" }), daily())).ok.schedule.revision, a.ok.schedule.revision)
  assert.deepEqual(no(await b.put(A, message({ text: "two" }), daily())), like("schedule.put.answer~stale"))
  const two = await b.put(A, message({ text: "two" }), daily(), { basedOn: a.ok.schedule.revision, by: "d-tablet" })
  assert.notEqual(two.ok.schedule.revision, a.ok.schedule.revision)
  assert.equal(two.ok.schedule.setBy.deviceId, "d-tablet")
  assert.deepEqual(no(await b.put(A, message({ text: "three" }), daily(), { basedOn: a.ok.schedule.revision })), like("schedule.put.answer~stale"))
  assert.deepEqual(no(await b.put("sch-gone", message(), daily(), { basedOn: "sr-x" })), ["stale", SAYS.scheduleGone, "now"])
  assert.equal(b.one(A).what.text, "two")
})

test("schedule.put: thirty at most, and one of them can still be changed", LIMIT, async (t) => {
  const b = await bench(t)
  const first = await b.put(A, message(), daily())
  for (let i = 1; i < SCHEDULES_MOST; i++) assert.ok((await b.put(`sch-${i}`, message(), daily())).ok)
  const full = (await b.put("sch-more", message(), daily())).refused
  assert.deepEqual(full, refused("schedule.put.answer~too-many"))
  assert.ok((await b.put(A, message({ text: "x" }), daily(), { basedOn: first.ok.schedule.revision })).ok)
})

test("the list: due first, then by the next time, then paused, stopped, ended; pausing, starting again, removing", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.sessions.set("s-busy", { free: false })
  await b.put("ended", message(), { kind: "at", at: at("2026-12-18T00:30Z") })
  await b.put("due", message({ sessionId: "s-busy" }), daily("00:45"))
  await b.put("late", message(), daily("23:00"))
  await b.put("early", message(), daily("12:00"))
  await b.put("paused", message(), daily("06:00"), { paused: true })
  await b.put("stopped", message(), daily("07:00"), { by: "d-tablet" })
  await b.to("2026-12-18T01:00Z")
  b.devices = ["d-phone"]
  await b.look()
  assert.deepEqual(b.shown.map((x) => x.id), ["due", "early", "late", "paused", "stopped", "ended"])
  await b.to("2026-12-18T10:00Z")
  assert.equal(b.does.sent.length, 1, "nothing goes while it is paused")
  assert.deepEqual((await b.pause("paused", true)).ok, { done: true, already: true })
  assert.deepEqual((await b.pause("paused", false)).ok, { done: true, already: false })
  assert.equal(b.one("paused").nextAt, at("2026-12-19T06:00Z"), "a time that went by meanwhile doesn't go now")
  assert.deepEqual([(await b.remove("due")).ok, (await b.remove("due")).ok], [{ done: true, already: false }, { done: true, already: true }])
  assert.equal(b.does.queue.length, 1, "what is in a queue stays there")
  assert.deepEqual(no(await b.pause("due", true)), like("schedule.pause.answer~gone"))
  assert.deepEqual(no(await b.now("due")), like("schedule.run_now.answer~gone"))
})

test("a single time that went by while it was stopped or paused is over once it is started again", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), { kind: "at", at: at("2026-12-18T02:00Z") }, { paused: true })
  await b.to("2026-12-18T03:00Z")
  assert.ok((await b.pause(A, false)).ok)
  assert.deepEqual([...why(b.one(A)), b.one(A).state.says, b.does.sent.length], ["ended", "done", SAYS.ranPaused, 0])
})

test("schedule.run_now: once for each press, its own time stays; no second message beside one that waits (VS-11)", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  const r = await b.now(A, "r-1")
  assert.deepEqual([r.ok.run.result, r.ok.run.messageId, b.does.sent.length], ["sent", b.does.sent[0]!.messageId, 1])
  assert.deepEqual((await b.now(A, "r-1")).ok.run.messageId, r.ok.run.messageId, "the same press again finds what it began")
  assert.deepEqual([b.does.sent.length, b.one(A).nextAt], [1, at("2026-12-18T08:30Z")])
  b.does.sessions.get("s-1")!.free = false
  assert.equal((await b.now(A, "r-2")).ok.run.says, SAYS.runNowQueued)
  assert.deepEqual(no(await b.now(A, "r-3")), like("schedule.run_now.answer~busy"))
  assert.equal(b.does.queue.length, 1)
  // A start pressed twice while it starts.
  await b.put("sch-start", start(), { kind: "at", at: at("2026-12-19T00:00Z") })
  let go = (): void => {}
  b.does.holds = new Promise<void>((x) => (go = x))
  const one = b.now("sch-start", "r-4")
  assert.deepEqual(no(await b.now("sch-start", "r-5")), ["busy", SAYS.scheduleGoing, "later"])
  go()
  assert.equal((await one).ok.run.result, "started")
  assert.deepEqual([b.does.started.length, b.one("sch-start").nextAt], [1, at("2026-12-19T00:00Z")])
})

test("the uploads a schedule needs are named for as long as it may go", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message({ attachments: [{ kind: "upload", uploadId: "up-1", name: "a.png" }] }), { kind: "at", at: at("2026-12-18T02:00Z") })
  await b.put("sch-b", start({ firstMessage: { text: "x", attachments: [{ kind: "upload", uploadId: "up-2", name: "b.png" }] } }), daily())
  assert.deepEqual(b.s.uploadsInUse().sort(), ["up-1", "up-2"])
  await b.to("2026-12-18T03:00Z")
  assert.deepEqual(b.s.uploadsInUse(), ["up-2"])
})

test("schedule.pause: one that was only paused goes on with its yeses, and asks for them where they don't hold any more; whoever gives them has set it", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, isolatedStart(), daily(), { paused: true })
  assert.deepEqual((await b.pause(A, false, { by: "d-tablet", yes: false })).ok, { done: true, already: false }, "nothing is asked: what was agreed holds")
  assert.equal(b.one(A).setBy.deviceId, "d-phone")
  await b.pause(A, true)
  b.does.facts = { minutes: 200 }
  assert.equal((await b.pause(A, false, { by: "d-tablet", yes: false })).refused.confirmation.kind, "sealed_start")
  assert.equal(b.one(A).paused, true)
  assert.ok((await b.pause(A, false, { by: "d-tablet" })).ok)
  assert.equal(b.one(A).setBy.deviceId, "d-tablet")
  await b.to("2026-12-18T08:31Z")
  assert.deepEqual([b.does.started.length, b.does.started[0]!.deviceId], [1, "d-tablet"])
})

test("changed elsewhere while it is looked at for starting again: not now, and nothing is changed", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, start(), daily(), { paused: true })
  const judge = b.does.judge.bind(b.does)
  b.does.judge = async (...a) => {
    await b.storage.schedules.update((f) => void (f.schedules[0]!.schedule.revision = "sr-other"))
    return judge(...a)
  }
  assert.deepEqual(no(await b.pause(A, false)), ["busy", SAYS.scheduleStale, "now"])
  assert.equal(b.onDisk().schedules[0].schedule.paused, true)
})

// ---- the yeses

test("NS-15: its device removed, a schedule sends and starts nothing and says why; who starts it again gives yeses of their own", LIMIT, async (t) => {
  const b = await bench(t)
  assert.equal((await b.put(A, isolatedStart(), daily(), { yes: false })).refused.confirmation.kind, "sealed_start")
  assert.equal(b.shown.length, 0)
  await b.put(A, isolatedStart(), daily())
  await b.put("sch-b", message(), daily())
  b.devices = ["d-tablet"]
  await b.to("2026-12-19T00:00Z")
  assert.equal(b.does.started.length + b.does.sent.length, 0)
  for (const s of b.shown) assert.deepEqual([...why(s), s.state.says], ["stopped", "setter_removed", SETTER_REMOVED_SAYS])
  assert.deepEqual(b.onDisk().schedules.map((e: any) => e.agreed), [[], []])
  assert.equal((await b.pause(A, false, { by: "d-tablet", yes: false })).refused.confirmation.kind, "sealed_start")
  assert.equal(b.one(A).state.kind, "stopped")
  assert.ok((await b.pause(A, false, { by: "d-tablet" })).ok)
  await b.to("2026-12-19T09:00Z")
  assert.deepEqual(b.does.started.map((s) => s.deviceId), ["d-tablet"])
})

test("NS-15, TS-114: removed while the server was off, while it waits, or right before the agent starts: nothing starts", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, message(), daily())
  b.devices = ["d-tablet"]
  await b.restart("2026-12-18T08:31Z")
  assert.deepEqual([b.does.sent.length, ...why(b.one(A))], [0, "stopped", "setter_removed"])
  const c = await bench(t)
  await c.put(A, start(), daily())
  let go = (): void => {}
  c.does.holds = new Promise<void>((r) => (go = r))
  const running = c.now(A)
  while (!c.onDisk().schedules[0].run?.messageId) await new Promise((r) => setTimeout(r, 5))
  c.devices = ["d-tablet"]
  go()
  await running
  await c.look()
  assert.deepEqual([c.does.started.length, ...why(c.one(A))], [0, "stopped", "setter_removed"])
})

test("NS-16, NS-19: a yes is for exactly what was shown, folder by folder: whatever is another by its moment starts nothing", LIMIT, async (t) => {
  const write = (ino: number) => [{ asked: "/w/b", folder: "/w/b", dev: 1, ino }]
  const shown = { writeFolders: write(12), network: "less", less: { network: "places", clean: "no", places: { lists: ["packages"], names: [] } }, mayReach: ["a.example.org", "b.example.org"] } as const
  for (const [which, change, n] of [
    ["the same", {}, 1], ["another folder under the same name", { writeFolders: write(99) }, 0], ["another folder to read", { readFolders: ["/w/r"] }, 0], ["the original instead of a copy", { onCopy: true }, 0],
    ["a wider reach", { less: undefined, mayReach: undefined, network: "internet_only" }, 0], ["longer", { minutes: 200 }, 0], ["a place named by itself", { less: { ...shown.less, places: { lists: ["packages"], names: ["c.example.org"] } } }, 0], ["fewer of the connected tools", { less: { ...shown.less, tools: [] } }, 0], ["another sign-in", { signIn: "key_outside" }, 0], ["never by itself", { finish: { kind: "never" } }, 0], ["a browser", { browser: true }, 0],
  ] as const) {
    const b = await bench(t)
    b.does.facts = { ...shown } as never
    await b.put(A, isolatedStart(), daily())
    b.does.facts = { ...shown, ...change } as never
    await b.to("2026-12-18T08:31Z")
    assert.equal(b.does.started.length, n, which)
    if (!n) assert.deepEqual([b.last(A)!.result, b.last(A)!.says], ["failed", SAYS.ranChanged], which)
  }
})

test("TS-65: names a list has got since the yes are left out, and those it lost are gone", LIMIT, async (t) => {
  const b = await bench(t)
  b.does.facts = { mayReach: ["a.example.org", "b.example.org"] }
  await b.put(A, isolatedStart(), daily())
  b.does.facts = { mayReach: ["b.example.org", "c.example.org"] }
  await b.to("2026-12-18T08:31Z")
  assert.deepEqual(b.does.started[0]!.facts!.mayReach, ["b.example.org"])
})

test("NS-16: a file changed to name another setter carries no yes; a change of the time or the folder asks anew, and until then nothing is changed", LIMIT, async (t) => {
  const b = await bench(t)
  const a = await b.put(A, isolatedStart(), daily())
  const basedOn = a.ok.schedule.revision
  for (const [what, when] of [[isolatedStart(), daily("09:00")], [isolatedStart({ folder: "/w/ledger" }), daily()]] as const) assert.equal((await b.put(A, what, when, { basedOn, yes: false })).refused.cause, "needs_confirmation")
  assert.equal(b.one(A).what.folder, "/w/orchard")
  await b.stop()
  b.edit((d) => void (d.schedules[0].schedule.setBy.deviceId = "d-tablet"))
  await b.restart("2026-12-18T08:29Z")
  await b.to("2026-12-18T09:00Z")
  assert.deepEqual([b.does.started.length, b.last(A)!.result], [0, "failed"])
})

test("NS-17, TS-114: what would ask by its moment is a failure and never asked: trust, an agent's own question, a charge, a level that never asks", LIMIT, async (t) => {
  const b = await bench(t)
  await b.put(A, start(), daily())
  for (const [day, no, says] of [
    ["18", { cause: "would_ask", wouldAsk: "trust", says: "x" }, SAYS.ranTrust], ["19", { cause: "would_ask", wouldAsk: "own_questions", says: "x" }, SAYS.ranOwnQuestion], ["20", { cause: "would_ask", wouldAsk: "confirmation", says: "It charges now." }, "It charges now."],
  ] as const) {
    b.does.refuses = no
    await b.to(`2026-12-${day}T09:00Z`)
    assert.deepEqual([b.last(A)!.result, b.last(A)!.says], ["failed", says])
  }
  assert.deepEqual([b.does.started.length, ...why(b.one(A))], [0, "stopped", "failures"])
})
