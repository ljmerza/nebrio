/**
 * What a session set going and waits for (PROTOCOL.md §11.18; SAFETY.md TS-139 to TS-145): the two requests, the list and the numbers
 * beside the state, and what a script gets back. Each rule is tried by a value built to break it.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  causeAllowed, defineHandlers, emptyHandlers, LOOKS, ok, readAppFrame, readByName, refuse, REQUEST_CAUSES, writeAnswer, writeCli, writeEvent, WriteError,
  type AnswerOut, type AwaitedKind, type AwaitedList, type AwaitedNow, type AwaitedThing, type RequestType, type RulesNotRead, type ServerEvent, type WorkBegun,
} from "../src/index.ts"
import { answered, type Obj, request, sample, unsent } from "./helpers.ts"

const write = (v: Obj) => (v.type === "answer" ? writeAnswer(v as AnswerOut<RequestType>) : writeEvent(v as ServerEvent))
const changed = (name: string, change: (v: Obj) => void) => () => { const v = sample(name); change(v); return write(v) }
const refusedAt = (v: Obj, field: string) => {
  const r = readAppFrame(JSON.stringify(v))
  assert.deepEqual(r.kind === "refused" && [r.refusal.cause, r.refusal.field], ["invalid", field], JSON.stringify(v))
}

describe("the requests", () => {
  test("saying whether one counts names it, and says of both words what is meant", () => {
    const v = sample("session.awaited.count.request")
    for (const thingId of [undefined, "", "x".repeat(65), 7]) refusedAt({ ...v, thingId }, "thingId")
    for (const field of ["counts", "alike"]) for (const word of [undefined, "yes", null]) refusedAt({ ...v, [field]: word }, field)
    assert.deepEqual(Object.keys(request({ ...v, name: "Print proofs", like: "npm test" })).sort(), ["alike", "counts", "requestId", "sessionId", "thingId", "type"])
  })
  test("refused as PROTOCOL.md says, and it never asks for a yes", async () => {
    assert.deepEqual([...REQUEST_CAUSES["session.awaited"]].sort(), ["gone", "moved"])
    assert.deepEqual([...REQUEST_CAUSES["session.awaited.count"]].sort(), ["forbidden", "gone", "moved"])
    assert.ok(causeAllowed("session.awaited.count", "invalid"))
    const r = await answered(sample("session.awaited.count.request"), { refused: { cause: "needs_confirmation", says: "x", retry: "no" } })
    assert.equal(r.reply.refused.cause, "server_broke")
  })
  test("TS-145: the list only looks, so its words are never on disk", () => {
    assert.ok(LOOKS.includes("session.awaited"))
    assert.ok(!LOOKS.includes("session.awaited.count"))
  })
})

describe("the numbers beside the state", () => {
  const dozen = "session_changed~waits-for-a-dozen"
  const now = (state: Obj, kinds: AwaitedKind[]) => changed(dozen, (v) => {
    v.session.state = state
    v.session.awaited.counted = kinds.map((kind) => ({ kind, count: 1 }))
  })
  const at = "$.session.state"
  test("TS-143: while something counts it is never at rest", () => {
    unsent(now({ kind: "at_rest", outcome: "done" }, ["command"]), at)
    assert.ok(now({ kind: "at_rest", outcome: "done" }, [])())
  })
  test("why it is at work is what counts", () => {
    const table: [string, AwaitedKind[]][] = [
      ["helpers", ["helper"]], ["helpers", ["workflow"]], ["helpers", ["helper", "workflow"]], ["isolated", ["isolated"]], ["watching", ["watch"]],
      ["set_going", ["command"]], ["set_going", ["helper", "isolated"]], ["set_going", ["isolated", "watch"]], ["set_going", ["agent_program"]],
    ]
    for (const [right, kinds] of table) for (const because of ["helpers", "isolated", "set_going", "watching"]) {
      const f = now({ kind: "under_way", because }, kinds)
      if (because === right) assert.ok(f(), `${because} ${kinds}`)
      else unsent(f, at)
    }
  })
  test("its own turn and a question come before all that; for ten seconds after the last one ended it stays at work", () => {
    assert.ok(now({ kind: "under_way", because: "main" }, ["command", "watch"])())
    assert.ok(now({ kind: "asks_you", by: "question_in_words" }, ["helper"])())
    for (const because of ["helpers", "set_going"]) assert.ok(now({ kind: "under_way", because }, [])())
  })
  test("each kind once, in the order they are named in, and none of nothing", () => {
    const state = { kind: "under_way", because: "set_going" }
    unsent(now(state, ["command", "helper"]), "$.session.awaited.counted[1].kind")
    unsent(now(state, ["command", "command"]), "$.session.awaited.counted[1].kind")
    unsent(changed(dozen, (v) => { v.session.awaited.counted[0].count = 0 }), "$.session.awaited.counted[0].count")
  })
  test("what runs beside it in the same shape and order; never more ended badly than ended; no turn of its own beside what it waits for", () => {
    const also = "session_changed~at-rest-still-runs"
    unsent(changed(also, (v) => { v.session.awaited.alsoRuns = [{ kind: "watch", count: 1 }, { kind: "command", count: 1 }] }), "$.session.awaited.alsoRuns[1].kind")
    unsent(changed("session_changed~ended-badly", (v) => { v.session.awaited.endedBadly = v.session.awaited.ended + 1 }), "$.session.awaited.endedBadly")
    unsent(changed(dozen, (v) => { v.session.turn = sample("session_changed~key-outside").session.turn }), "$.session.turn")
  })
  test("not known is left out, and is another thing than none", () => {
    assert.ok(!changed(dozen, (v) => { v.session.awaited = undefined })().includes("awaited"))
    assert.ok(changed("session_changed~at-rest-still-runs", () => {})().includes(`"counted":[],"alsoRuns":[{"kind":"command","count":1}]`))
  })
  test("`stop` may stand beside what still runs (§11.18)", () => {
    assert.ok(changed(dozen, (v) => { v.session.stop = sample("session_changed~stopped-limit-goes-on").session.stop })())
  })
})

describe("the list", () => {
  const list = (name: string, change: (l: Obj) => void) => changed(`session.awaited.answer${name}`, (v) => change(v.ok))
  const at = (i: number, field = "") => `$.ok.things[${i}]${field && `.${field}`}`
  test("each once, and the number counts at least those named", () => {
    unsent(list("", (l) => { l.things[1].thingId = l.things[0].thingId }), at(1, "thingId"))
    unsent(list("", (l) => { l.total = l.things.length - 1 }), "$.ok.total")
    unsent(list("", (l) => { l.things = Array.from({ length: 201 }, (_, i) => ({ ...l.things[0], thingId: `t${i}` })); l.total = 201 }), "$.ok.things")
  })
  test("what hasn't ended first, the longest first; then the latest that ended", () => {
    unsent(list("", (l) => { [l.things[0], l.things[1]] = [l.things[1], l.things[0]] }), at(1))
    const ended = sample("session.awaited.answer~ended").ok.things as Obj[]
    const from = ended.findIndex((t) => t.endedAt !== undefined)
    assert.ok(from >= 0 && ended.length > from + 1)
    unsent(list("~ended", (l) => { [l.things[from], l.things[from + 1]] = [l.things[from + 1], l.things[from]] }), at(from + 1))
    unsent(list("", (l) => { l.things = [ended[from], l.things[0]]; l.total = 2 }), at(1))
    // Since when isn't known of one: it has no place of its own among the others.
    assert.ok(list("", (l) => { delete l.things[1].startedAt })())
  })
  test("why it doesn't count: exactly of what runs and doesn't", () => {
    unsent(list("", (l) => { l.things[0].counts = false }), at(0, "whyNot"))
    unsent(list("", (l) => { l.things[0].whyNot = "person" }), at(0, "whyNot"))
    const i = (sample("session.awaited.answer~ended").ok.things as Obj[]).findIndex((t) => t.endedAt !== undefined)
    unsent(list("~ended", (l) => { l.things[i].counts = true }), at(i, "counts"))
    unsent(list("~ended", (l) => { l.things[i].whyNot = "too_long" }), at(i, "whyNot"))
  })
  test("TS-144: an end only of what has ended, and always of that", () => {
    unsent(list("", (l) => { l.things[0].endedAt = l.things[0].startedAt }), at(0, "endedAt"))
    const i = (sample("session.awaited.answer~ended").ok.things as Obj[]).findIndex((t) => t.endedAt !== undefined)
    unsent(list("~ended", (l) => { delete l.things[i].endedAt }), at(i, "endedAt"))
  })
  test("nobody says of a helper, a workflow or an isolated session that it doesn't count", () => {
    for (const i of [1, 2, 3]) unsent(list("", (l) => { l.things[i].canSay = true }), at(i, "canSay"))
    unsent(list("", (l) => { l.things[0].canSay = false }), at(0, "alike"))
  })
  test("which program is said of agent programs, and none of them is like another", () => {
    unsent(list("", (l) => { delete l.things[4].program }), at(4, "program"))
    unsent(list("", (l) => { l.things[0].program = "codex" }), at(0, "program"))
    unsent(list("", (l) => { l.things[4].alike = l.things[4].name }), at(4, "alike"))
  })
  test("never further than the whole, and under one that is there", () => {
    unsent(list("", (l) => { l.things[5].progress = { done: 41, of: 40 } }), at(5, "progress.done"))
    unsent(list("", (l) => { l.things[1].under = "th-none" }), at(1, "under"))
    // Of more than are listed, the one above may be among the others.
    assert.ok(list("", (l) => { l.things[1].under = "th-none"; l.total = 214 })())
  })
  test("TS-141, TS-145: a name hides nothing, and what a command printed has no place", () => {
    unsent(list("", (l) => { l.things[5].name.text = "Print\u202Eproofs" }), at(5, "name.text"), "proofs")
    for (const field of ["command", "like", "output", "pid", "taskId"]) unsent(list("", (l) => { l.things[0][field] = "MARKED" }), at(0, field), "MARKED")
  })
  test("one that can't be read costs only itself, and is still counted", () => {
    const v = sample("session.awaited.answer")
    const { total, things } = v.ok
    delete things[1].name
    const r = readByName("session.awaited.answer", { parsed: v })
    assert.ok(r.ok)
    const got = (r.value as Obj).ok
    assert.deepEqual([got.total, got.things.length, r.notes.dropped.length], [total, things.length - 1, 1])
  })
})

test("work that a script announced: its id, its session, when, and no more", () => {
  const v = sample("cli.work.begun")
  assert.equal(writeCli("cli.work.begun", v as WorkBegun).includes("\n"), false)
  for (const field of ["at", "sessionId", "workId"]) assert.throws(() => writeCli("cli.work.begun", { ...v, [field]: undefined } as never), (e) => e instanceof WriteError && e.path === `$.${field}`)
  assert.throws(() => writeCli("cli.work.begun", { ...v, key: "MARKED" } as never), (e) => e instanceof WriteError && !e.message.includes("MARKED"))
})

function compileTimeOnly(list: AwaitedList, thing: AwaitedThing, now: AwaitedNow, notRead: RulesNotRead[]) {
  defineHandlers<null>({
    ...emptyHandlers<null>(),
    "session.awaited": (r) => (r.sessionId ? ok(list) : refuse("moved", "x")),
    "session.awaited.count": (r) => (r.alike && !thing.alike ? refuse("invalid", "x", "no", { field: "alike" }) : r.counts ? ok({ done: true, already: true }) : refuse("forbidden", "x")),
    "session.rules": () => ok({ rules: [], managedOnly: false, looksAllowedIn: [], notRead }),
    // @ts-expect-error looking at the list is never forbidden
    "session.tool_calls": () => refuse("forbidden", "x"),
  })
  void now
}
test("the typing tests compile (checked by tsc)", () => assert.equal(typeof compileTimeOnly, "function"))
