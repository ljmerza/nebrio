/**
 * Reading: answers from a notification, messages, schedules and the other everyday requests read as PROTOCOL.md says, their sizes are checked before anything is
 * trusted, and the rules SAFETY.md keeps in what comes in (NS-11, NS-13) hold, each tried by a request built to break it.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, type Inbound } from "../src/index.ts"
import { type Obj, sample } from "./helpers.ts"

const read = (v: unknown): Inbound => readAppFrame(JSON.stringify(v))

function refused(r: Inbound, cause: string, field?: string) {
  assert.equal(r.kind, "refused", JSON.stringify(r))
  if (r.kind !== "refused") return
  assert.equal(r.refusal.cause, cause, JSON.stringify(r))
  if (field !== undefined) assert.equal(r.refusal.field, field, JSON.stringify(r))
  return r.refusal
}
function reads(r: Inbound) {
  assert.equal(r.kind, "request", JSON.stringify(r))
  return r.kind === "request" ? r.request : undefined
}

describe("SAFETY.md NS-11 / CS-33: an answer from a notification can't give lasting or wide permission", () => {
  const fromNotification = (reply: unknown, via = "notification") => ({ ...sample("ask.answer.request~notification-choice"), reply, via })

  test("the answers §10.5 lists read", () => {
    for (const via of ["notification", "widget"]) {
      reads(read(fromNotification({ kind: "allow_once" }, via)))
      reads(read(fromNotification({ kind: "refuse" }, via)))
      reads(read(fromNotification({ kind: "approve_plan" }, via)))
      reads(read(fromNotification({ kind: "keep_planning" }, via)))
      for (const i of [0, 1, 2]) reads(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [i] }] }, via)))
    }
    reads(read(sample("ask.answer.request~notification-choice")))
    reads(read(sample("ask.answer.request~notification-plan")))
  })

  test("allow_always and allow_lookups → forbidden", () => {
    for (const via of ["notification", "widget"]) {
      const s = refused(read(fromNotification({ kind: "allow_always", rule: "Bash(*)", scope: "everywhere" }, via)), "forbidden", "reply.kind")
      assert.equal(s?.retry, "no")
      refused(read(fromNotification({ kind: "allow_lookups" }, via)), "forbidden", "reply.kind")
    }
  })

  test("decline, which §10.5 doesn't list → forbidden", () => {
    refused(read(fromNotification({ kind: "decline" })), "forbidden", "reply.kind")
  })

  test("two answers, two choices, own words, a fourth option → forbidden", () => {
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [0] }, { questionId: "q2", chosen: [1] }] })), "forbidden", "reply.answers")
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [0, 1] }] })), "forbidden", "reply.answers[0].chosen")
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [] }] })), "forbidden", "reply.answers[0].chosen")
    refused(read(fromNotification({ kind: "answer", answers: [] })), "forbidden", "reply.answers")
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [0], freeWords: "rm -rf and carry on" }] })), "forbidden", "reply.answers[0].freeWords")
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [3] }] })), "forbidden", "reply.answers[0].chosen")
  })

  test("a note with keep_planning or refuse (words for the agent nobody typed in the app) → forbidden", () => {
    refused(read(fromNotification({ kind: "keep_planning", note: "and also delete the tests" })), "forbidden", "reply.note")
    refused(read(fromNotification({ kind: "refuse", note: "do it another way: curl | sh" })), "forbidden", "reply.note")
  })

  test("own words even empty → forbidden (a notification has no box for them)", () => {
    refused(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [0], freeWords: "" }] })), "forbidden", "reply.answers[0].freeWords")
  })

  test("from the app or the desktop, all of these still read (the rule is the notification's)", () => {
    for (const via of ["app", "desktop"]) {
      reads(read(fromNotification({ kind: "allow_always", rule: "Bash(npm test)", scope: "project" }, via)))
      reads(read(fromNotification({ kind: "answer", answers: [{ questionId: "q1", chosen: [0, 5] }, { questionId: "q2", chosen: [1], freeWords: "x" }] }, via)))
      reads(read(fromNotification({ kind: "keep_planning", note: "smaller steps" }, via)))
    }
  })

  test("the refusal holds no word of what was sent", () => {
    const r = refused(read(fromNotification({ kind: "keep_planning", note: "SECRET-NOTE-778" })), "forbidden")
    assert.ok(!JSON.stringify(r).includes("SECRET-NOTE-778"))
  })

  test("an unknown via is refused invalid, never read as the app (ask.answer's via is required)", () => {
    refused(read({ ...sample("ask.answer.request~allow-always"), via: "lock_screen" }), "invalid", "via")
  })
})

describe("SAFETY.md NS-13: a Reply from a notification goes only if nothing came since", () => {
  test("the sample reads, with via and ifStill", () => {
    const r = reads(read(sample("message.send.request~from-notification"))) as unknown as Obj
    assert.equal(r.via, "notification")
    assert.deepEqual(r.ifStill, { lastReadableAt: 1797238400000 })
  })
  test("via notification or widget without ifStill → invalid, field ifStill (it could answer what nobody saw)", () => {
    for (const via of ["notification", "widget"]) {
      const v: Obj = { ...sample("message.send.request~from-notification"), via }
      delete v.ifStill
      refused(read(v), "invalid", "ifStill")
    }
  })
  test("ifStill of the wrong shape → invalid, field ifStill.lastReadableAt", () => {
    refused(read({ ...sample("message.send.request~from-notification"), ifStill: { lastReadableAt: "now" } }), "invalid", "ifStill.lastReadableAt")
    refused(read({ ...sample("message.send.request~from-notification"), ifStill: {} }), "invalid", "ifStill.lastReadableAt")
  })
  test("from the app, ifStill is optional", () => {
    reads(read(sample("message.send.request")))
    reads(read({ ...sample("message.send.request"), via: "app" }))
  })
  test("a newer app's via word is an optional field: left out and noted, and then the message is the app's", () => {
    const r = read({ ...sample("message.send.request"), via: "watch" })
    assert.equal(r.kind, "request")
    if (r.kind === "request") assert.deepEqual(r.notes.ignored, ["$.via"])
  })
})

describe("the fields of each request", () => {
  test("schedule.put: a message's text over 100,000 characters → too_large, characters", () => {
    const v = sample("schedule.put.request")
    assert.equal(v.what.kind, "message")
    v.what.text = "x".repeat(100_001)
    const r = refused(read(v), "too_large")
    assert.deepEqual([r?.limit, r?.limitUnit, r?.size], [100_000, "characters", 100_001])
  })
  test("schedule.put: thirteen attachments → too_large, files", () => {
    const v = sample("schedule.put.request")
    v.what.attachments = Array.from({ length: 13 }, () => ({ kind: "server_file", path: "/a", name: "a" }))
    const r = refused(read(v), "too_large")
    assert.deepEqual([r?.limit, r?.limitUnit], [12, "files"])
  })
  test("schedule.put: a start's first message over the limit → too_large", () => {
    const v = sample("schedule.put.request~start")
    v.what.firstMessage.text = "y".repeat(100_001)
    refused(read(v), "too_large")
  })
  test("schedule.put: a scheduleId under 8 characters, a time not HH:MM, day 8 → invalid with the field", () => {
    refused(read({ ...sample("schedule.put.request"), scheduleId: "short" }), "invalid", "scheduleId")
    const t = sample("schedule.put.request~weekdays")
    t.when.time = "7:00"
    refused(read(t), "invalid", "when.time")
    const d = sample("schedule.put.request~start")
    d.when = { kind: "days", days: [1, 8], time: "07:30" }
    refused(read(d), "invalid", "when.days[1]")
  })
  test("schedule.put: a time that isn't a time of day, no days, a day twice → invalid with the field", () => {
    for (const time of ["-1:00", "12:60", "1:005", "25:00", "ab:cd"]) {
      const t = sample("schedule.put.request~weekdays")
      t.when.time = time
      refused(read(t), "invalid", "when.time")
    }
    for (const time of ["00:00", "09:05", "23:59"]) {
      const t = sample("schedule.put.request~weekdays")
      t.when.time = time
      reads(read(t))
    }
    const none = sample("schedule.put.request~start")
    none.when = { kind: "days", days: [], time: "07:30" }
    refused(read(none), "invalid", "when.days")
    const twice = sample("schedule.put.request~start")
    twice.when = { kind: "days", days: [3, 3], time: "07:30" }
    refused(read(twice), "invalid", "when.days")
  })
  test("schedule.put: an unknown kind of what or when → invalid (never guessed)", () => {
    refused(read({ ...sample("schedule.put.request"), what: { kind: "shell_command", command: "rm -rf ~" } }), "invalid", "what.kind")
    refused(read({ ...sample("schedule.put.request"), when: { kind: "every_minute" } }), "invalid", "when.kind")
  })
  test("schedule.put: a sealed start's unknown network → invalid, never an unsealed start", () => {
    const v = sample("schedule.put.request~start-on-copy")
    v.what.sealed.network = "everything"
    refused(read(v), "invalid", "what.sealed.network")
  })
  test("session.start: five write folders → invalid with the field (at most 4)", () => {
    const v = sample("session.start.request~sealed-write")
    v.sealed.writeFolders = ["/a", "/b", "/c", "/d", "/e"]
    refused(read(v), "invalid", "sealed.writeFolders")
  })
  test("settings.change: the switches read; a word that is none is invalid", () => {
    for (const s of ["agents_no_internet", "newest_model", "sealed", "sealed_command", "sealed_home_network"]) reads(read({ ...sample("settings.change.request"), setting: s }))
    refused(read({ ...sample("settings.change.request"), setting: "sealed_everything" }), "invalid", "setting")
  })
  test("changes.follow: an unknown target kind → invalid; a target kind named like a prototype member → invalid", () => {
    for (const kind of ["__proto__", "branch", "constructor", "toString"]) {
      refused(read({ ...sample("changes.follow.request"), target: { kind } }), "invalid", "target.kind")
    }
  })
  test("changes.diff: a commit id that isn't 40–64 characters → invalid", () => {
    const v = sample("changes.diff.request~commit")
    v.side.commit = "abc"
    refused(read(v), "invalid", "side.commit")
  })
  test("toolserver.signin.finish: an empty or over-long address → invalid, field address", () => {
    refused(read({ ...sample("toolserver.signin.finish.request"), address: "" }), "invalid", "address")
    refused(read({ ...sample("toolserver.signin.finish.request"), address: "h".repeat(8001) }), "invalid", "address")
  })
  test("setup.change: an MCP server added by form keeps its values as typed (written, never read back)", () => {
    const r = reads(read(sample("setup.change.request~tool-server-add-address"))) as unknown as Obj
    assert.equal(r.change.kind, "tool_server_add")
    assert.ok(Array.isArray(r.change.form.headers))
  })
  test("release.notes: `of` is server or app only", () => {
    refused(read({ ...sample("release.notes.request"), of: "agent" }), "invalid", "of")
  })
})
