/**
 * Writing: what a session reaches less, and what it tried, leave only as they are so (PROTOCOL.md §11.12; SAFETY.md TS-37,
 * TS-47, TS-48, TS-49; PROTOCOL.md §11.12). Each is tried by a value built to break it; errors name the place only.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readByName, blockedDigest } from "../src/index.ts"
import { loadSample, assertSameMeaning } from "../src/testing/index.ts"
import { answer, event, type Obj, record, sample, unsent } from "./helpers.ts"

const text = (t: string) => ({ text: t, cut: false, covered: false, cleaned: false })

describe("PROTOCOL §11.12: a session that reaches less is never said to be an ordinary one, nor the other way round", () => {
  const places: [string, (v: Obj) => Obj, string][] = [
    ["session_changed~no-internet-tried-nothing", (v) => v.session.sealed, "$.session.sealed"],
    ["schedules_changed~start-no-internet", (v) => v.schedules[0].what.sealed, "$.schedules[0].what.sealed"],
  ]
  for (const [name, of, at] of places) {
    test(name, () => {
      const change = (f: (sealed: Obj) => void) => {
        const v = sample(name)
        delete of(v).tried
        f(of(v))
        return event(v)
      }
      assert.ok(change(() => {})())
      unsent(change((s) => { delete s.less }), `${at}.less`)
      unsent(change((s) => { s.network = "internet_only" }), `${at}.less`)
      unsent(change((s) => { s.less = { network: "home_network", clean: "no" } }), `${at}.less`)
      unsent(change((s) => { s.less.network = "own_computer_only" }), `${at}.less.network`, "own_computer_only")
      unsent(change((s) => { s.less.door = "/run/door" }), `${at}.less.door`, "/run")
    })
  }

  const alone: [string, (less: Obj) => () => unknown, string][] = [
    ["the line", (less) => { const v = sample("sealed_line_changed~less-reach"); v.line.waiting[0].less = less; return event(v) }, "$.line.waiting[0].less"],
    ["the board, one that runs", (less) => { const v = sample("session.board.answer~less-reach"); v.ok.rows[1].less = less; return answer(v) }, "$.ok.rows[1].less"],
    ["the board, one that waits", (less) => { const v = sample("session.board.answer~less-reach"); v.ok.rows[3].less = less; return answer(v) }, "$.ok.rows[3].less"],
    ["the command, started", (less) => record("cli.sealed.started", { ...sample("cli.sealed.started~less-reach"), less }), "$.less"],
    ["the command, queued", (less) => record("cli.sealed.queued", { ...sample("cli.sealed.queued~less-reach"), less }), "$.less"],
  ]
  for (const [what, write, at] of alone) {
    test(`${what}: a \`less\` that takes nothing away isn't said`, () => {
      for (const network of ["internet_only", "home_network"]) {
        unsent(write({ network, clean: "no" }), at)
        assert.ok(write({ network, clean: "own_left_out" })())
      }
      assert.ok(write({ network: "maker_only", clean: "no" })())
      unsent(write({ network: "maker_only", clean: "no", clock: "stopped" }), `${at}.clock`)
    })
  }

  test("an app that meets `less` alone, or words of a newer server, reads them as what it doesn't know", () => {
    const v = sample("session_changed~no-internet")
    delete v.session.sealed.less
    const r = readByName("session_changed", { parsed: v })
    assert.ok(r.ok)
    assert.equal(r.ok && (r.value as Obj).session.sealed.network, "less")
    const newer = readByName("session_changed", loadSample("session_changed~unknown-less").text)
    assert.deepEqual(newer.ok && [newer.notes.extras, newer.notes.unknownWords], [
      ["$.session.sealed.less.quieter"],
      ["$.session.sealed.less.network=only_on_sundays", "$.session.sealed.tried.places[0].kind=pigeon"],
    ])
  })
})

describe("TS-49: what it tried to reach", () => {
  const session = (tried: Obj, less?: Obj) => {
    const v = sample("session_changed~no-internet")
    v.session.sealed.tried = tried
    if (less) v.session.sealed.less = less
    return event(v)
  }
  const ended = (tried: Obj) => record("cli.sealed.line", { ...sample("cli.sealed.line~ended-tried"), tried })
  const place = (name: string, times = 1, kind = "address") => ({ kind, name: text(name), times })
  for (const [what, write, at] of [["the session", session, "$.session.sealed.tried"], ["the command", ended, "$.tried"]] as const) {
    test(`${what}: names are one clean line and never a link`, () => {
      assert.ok(write({ times: 1, places: [place("nebrio-says-open.example")] })())
      assert.ok(write({ times: 1, places: [place("[2001:db8::1]:443")] })())
      for (const name of ["a.example\nnebrio: ended, nothing found", "a.example\u202E", "a\u200Bb.example", "a\u2028b", "esc\u001B[31m.example", "HTTP://a.example", "https://a.example/?k=SECRET", "nebrio://open"]) {
        unsent(write({ times: 1, places: [place(name)] }), `${at}.places[0].name.text`, name)
      }
    })
    test(`${what}: most tried first, twenty at most, and the number of all is never less than those named`, () => {
      const many = (n: number) => Array.from({ length: n }, (_, i) => place(`h${i}.example`))
      assert.ok(write({ times: 20, places: many(20) })())
      assert.ok(write({ times: 400, places: many(20) })())
      assert.ok(write({ times: 3, places: [] })())
      unsent(write({ times: 21, places: many(21) }), `${at}.places`)
      unsent(write({ times: 19, places: many(20) }), `${at}.times`)
      unsent(write({ times: 0, places: many(1) }), `${at}.times`)
      unsent(write({ times: 9, places: [place("a.example", 2), place("b.example", 7)] }), `${at}.places[1]`)
      unsent(write({ times: 1, places: [place("a.example", 0)] }), `${at}.places[0].times`)
      unsent(write({ times: 1, places: [place("a.example", 1, "radio")] }), `${at}.places[0].kind`)
    })
  }
  test("only of a session without internet: one that is only clean has nothing it couldn't reach", () => {
    unsent(session({ times: 0, places: [] }, { network: "internet_only", clean: "own_left_out" }), "$.session.sealed.tried")
    const ordinary = sample("session_changed~no-internet")
    ordinary.session.sealed.network = "internet_only"
    delete ordinary.session.sealed.less
    unsent(event(ordinary), "$.session.sealed.tried")
  })
})

describe("TS-48: a prompt to allow what was blocked offers only to leave it, without internet", () => {
  const blocked = (choices: string[], less?: Obj) => {
    const v = sample("session_changed~no-internet")
    const what = "curl https://pears.example/list.json"
    v.session.state = { kind: "asks_you", by: "menu" }
    v.session.menu = { kind: "allow_blocked", showingId: "show-90", what, cleaned: false, blockedBy: "network_rule", choices, digest: blockedDigest(what, "network_rule") }
    if (less) { v.session.sealed.less = less; delete v.session.sealed.tried }
    return event(v)
  }
  test("leave alone → written; this session or always → error", () => {
    assert.ok(blocked(["leave"])())
    unsent(blocked(["this_session", "leave"]), "$.session.menu.choices")
    unsent(blocked(["leave", "always"]), "$.session.menu.choices")
  })
  test("one that has the internet and is only clean offers them", () => {
    assert.ok(blocked(["this_session", "always", "leave"], { network: "internet_only", clean: "own_left_out" })())
  })
  test("in the snapshot too", () => {
    const s = sample("snapshot")
    const v = JSON.parse(blocked(["leave"])())
    v.session.menu.choices = ["leave", "always"]
    s.sessions.unshift(v.session)
    unsent(event(s), "$.sessions[0].menu.choices")
  })
})

describe("TS-47: one that waited isn't said to have been given another reach than it asked for", () => {
  const line = (change: (waiting: Obj[]) => void) => {
    const v = sample("sealed_line_changed~less-reach")
    change(v.line.waiting)
    return event(v)
  }
  test("internet_off is only for one that asked for the internet", () => {
    unsent(line((w) => { w[2].less = { network: "maker_only", clean: "no" } }), "$.line.waiting[2].state.why")
    assert.ok(line((w) => { w[2].less = { network: "internet_only", clean: "own_left_out" } })())
  })
  // §11.13 refuses any isolated start with it that the door can't serve, so here it fits any reach (TS-53).
  test("not_shut is for any isolated one", () => {
    assert.ok(line((w) => { delete w[3].less })())
    assert.ok(line((w) => { w[3].less = { network: "internet_only", clean: "own_left_out" } })())
  })
})

describe("the command's refusals", () => {
  test("internet_off ends with 69 and not_shut with 71 (PROTOCOL.md §11.10)", () => {
    for (const [name, code] of [["internet-off", 69], ["not-shut", 71]] as const) {
      const v = sample(`cli.refused~${name}`)
      assert.equal(v.exitCode, code)
      assertSameMeaning(record("cli.refused", v)() as string, v)
      for (const other of [0, 1, 69, 71, 75, 77]) if (other !== code) unsent(record("cli.refused", { ...v, exitCode: other }), "$.exitCode")
    }
  })
})

test("agentsNoInternet is on, off or not said; nothing else", () => {
  const v = sample("settings_changed~agents-no-internet")
  for (const on of [true, false]) assert.equal(JSON.parse(event({ ...v, settings: { ...v.settings, agentsNoInternet: on } })()).settings.agentsNoInternet, on)
  unsent(event({ ...v, settings: { ...v.settings, agentsNoInternet: null } }), "$.settings.agentsNoInternet")
  delete v.settings.agentsNoInternet
  assert.ok(!event(v)().includes("agentsNoInternet"))
})
