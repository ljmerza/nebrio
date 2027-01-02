/**
 * Writing: how much disk and memory a session takes, what waits and for what (PROTOCOL.md §11.19, §11.20; SAFETY.md TS-153, TS-154,
 * TS-158, TS-159, TS-162). Each is tried by a value built to break it.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { writeAnswer, writeCli, writeEvent } from "../src/index.ts"
import { type Obj, sample, unsent } from "./helpers.ts"

const event = (name: string, change: (v: Obj) => void) => () => {
  const v = sample(name)
  change(v)
  return writeEvent(v as never)
}

describe("TS-158: a session's room agrees with itself", () => {
  const near = "session_changed~room-near-its-limit"
  const at = "$.session.sealed.room"
  test("as it is", () => assert.ok(event(near, () => {})()))
  test("counted without a time, and a time without a count", () => {
    unsent(event(near, (v) => { delete v.session.sealed.room.countedAt }), `${at}.countedAt`)
    unsent(event(near, (v) => { delete v.session.sealed.room.usedBytes; v.session.sealed.room.near = false }), `${at}.countedAt`)
  })
  test("near exactly from 75 % on, never with no limit", () => {
    const with_ = (share: number, says: boolean) => event(near, (v) => {
      const r = v.session.sealed.room
      r.disk = { kind: "up_to", gb: 10 }
      r.usedBytes = Math.round(share * 10 * 1024 ** 3)
      r.near = says
    })
    assert.ok(with_(0.75, true)())
    assert.ok(with_(0.74, false)())
    unsent(with_(0.74, true), `${at}.near`)
    unsent(with_(0.76, false), `${at}.near`)
    unsent(event(near, (v) => { v.session.sealed.room.disk = { kind: "no_limit" } }), `${at}.near`)
  })
  test("the largest first, each one clean line", () => {
    unsent(event(near, (v) => { v.session.sealed.room.most = [{ where: said("a"), bytes: 1 }, { where: said("b"), bytes: 2 }] }), `${at}.most[1]`)
    unsent(event(near, (v) => { v.session.sealed.room.most = [{ where: said("a\nb"), bytes: 1 }] }), `${at}.most[0].where.text`)
  })
})

test("TS-162: one that gave way is at rest, never shown as ended", () => {
  unsent(event("session_changed~gave-way", (v) => { v.session.state = { kind: "under_way", because: "main" } }), "$.session.state")
})

describe("TS-153, TS-154: what waits for the internet", () => {
  const line = "sealed_line_changed~what-each-waits-for"
  test("has no place, and holds nobody up", () => {
    const i = sample(line).line.waiting.findIndex((w: Obj) => w.state.for === "internet")
    unsent(event(line, (v) => { v.line.waiting[i].place = 3 }), `$.line.waiting[${i}].place`)
    // The next behind it goes on counting as if it weren't there.
    assert.ok(event(line, (v) => { v.line.waiting.push({ ...v.line.waiting[0], waitId: "behind", place: i + 1 }) })())
    unsent(event(line, (v) => { delete v.line.waiting[0].place }), "$.line.waiting[0].place")
  })
  test("a snapshot with the switch off has nothing that would begin with more", () => {
    const with_ = (on: boolean, less: Obj, for_?: string) => event("snapshot~change-seven", (v) => {
      v.settings.isolatedInternet = on
      const w = { ...v.sealedLine.waiting.find((x: Obj) => x.state.for !== "internet"), waitId: "one", place: 1, less, state: { kind: "waiting", ...(for_ && { for: for_ }) } }
      if (for_ === "internet") delete (w as Obj).place
      v.sealedLine.waiting = [w]
    })
    const places = { network: "places", clean: "no", places: { lists: ["packages"], names: [] } }
    assert.ok(with_(false, { network: "maker_only", clean: "no" })())
    unsent(with_(false, places), "$.sealedLine.waiting[0].less")
    assert.ok(with_(false, places, "internet")())
    assert.ok(with_(true, places)())
  })
})

test("TS-159: nothing is said to fit below what the computer keeps free", () => {
  const v = sample("isolated_room.read.answer~disk-nearly-full")
  assert.ok(writeAnswer(v as never))
  v.ok.roomForOne = true
  unsent(() => writeAnswer(v as never), "$.ok.roomForOne")
})

test("PROTOCOL §11.20: `since` belongs to a container program that doesn't answer, and always to one", () => {
  const v = sample("sealed.status.answer~not-answering")
  assert.ok(writeAnswer(v as never))
  const c = v.ok.container ?? v.ok.status.container
  delete c.since
  unsent(() => writeAnswer(v as never), v.ok.container ? "$.ok.container.since" : "$.ok.status.container.since")
})

const said = (text: string) => ({ text, cut: false, covered: false, cleaned: false })

describe("what `nebrio sealed room` and `left` print", () => {
  const cli = (name: "cli.sealed.left" | "cli.sealed.room", change: (v: Obj) => void) => () => {
    const v = sample(name)
    change(v)
    return writeCli(name, v as never)
  }
  test("as they are", () => {
    assert.ok(cli("cli.sealed.room", () => {})())
    assert.ok(cli("cli.sealed.left", () => {})())
  })
  test("a folder's name, the file's and the sentence are each one clean line", () => {
    for (const k of ["folder", "rel", "says"]) for (const bad of ["a\nb", "a\u001B[2Jb", "a\u202Eb"]) unsent(cli("cli.sealed.left", (v) => { v.left[0][k] = bad }), `$.left[0].${k}`)
    unsent(cli("cli.sealed.room", (v) => { v.now.says = "a\nb" }), "$.now.says")
  })
})
