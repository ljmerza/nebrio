/**
 * Writing: what a session may reach and reached, the person's choices, what is pushed and what kept copies take up
 * leave only as they are so (SAFETY.md TS-59 to TS-84, the parts kept here; PROTOCOL.md §11.13). Each is tried by a value
 * built to break it; errors name the place only.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { assertSameMeaning } from "../src/testing/index.ts"
import { answer, event as ev, type Obj, record, sample, unsent } from "./helpers.ts"

const text = (t: string) => ({ text: t, cut: false, covered: false, cleaned: false })
/** The writer over a sample with something changed. */
const changing = (write: (v: Obj) => () => unknown, name: string) => (f: (v: Obj) => void) => { const v = sample(name); f(v); return write(v) }

describe("TS-60, PROTOCOL §11.13: what one may reach is said by names, and only of one held to places", () => {
  const session = (f: (sealed: Obj) => void) => changing(ev, "session_changed~places-at-work")((v) => f(v.session.sealed))
  const started = changing((v) => record("cli.sealed.started", v), "cli.sealed.started~places")
  for (const [what, write, at] of [["a session", session, "$.session.sealed"], ["the command", started, "$"]] as const) {
    test(what, () => {
      assert.ok(write((s) => { s.mayReach = ["example.org:8443", "*.example.org"] })())
      for (const n of ["80.0.0.9", "Example.org", "example.org\u202E", "https://example.org", "nas.local"]) unsent(write((s) => { s.mayReach = ["example.org", n] }), `${at}.mayReach[1]`, n)
      unsent(write((s) => { s.less = { network: "maker_only", clean: "no" } }), `${at}.mayReach`)
      unsent(write((s) => { s.less = { network: "internet_only", clean: "own_left_out" } }), `${at}.mayReach`)
      unsent(write((s) => { delete s.less.places }), `${at}.less.places`)
      unsent(write((s) => { s.less.places.names = ["*.example.org"] }), `${at}.less.places.names[0]`)
    })
  }
  test("one with fewer tools is said so everywhere, and isn't taken for one that lost nothing", () => {
    const less = { network: "internet_only", clean: "no", tools: [] }
    const line = sample("sealed_line_changed~choice-gone")
    line.line.waiting[0].less = less
    assert.ok(ev(line)())
    const board = sample("session.board.answer~less-reach")
    board.ok.rows[1].less = { network: "places", clean: "no", places: { lists: ["packages"], names: [] } }
    board.ok.rows[3].less = less
    assert.ok(answer(board)())
    assert.ok(record("cli.sealed.queued", { ...sample("cli.sealed.queued~less-reach"), less })())
    delete (less as Obj).tools
    unsent(ev(line), "$.line.waiting[0].less")
  })
})

describe("TS-53: one that couldn't start because the door can't serve it is said so, whatever it asked to reach", () => {
  test("not_shut stands in the line beside the internet, places and none", () => {
    const line = sample("sealed_line_changed~choice-gone")
    const w = line.line.waiting[1]
    w.state.why = "not_shut"
    for (const less of [undefined, { network: "places", clean: "no", places: { lists: ["packages"], names: [] } }, { network: "maker_only", clean: "no" }]) {
      if (less) w.less = less
      else delete w.less
      assert.ok(ev(line)())
    }
  })
  test("internet_off also shuts places (§11.13), but never one that asked for none", () => {
    const line = sample("sealed_line_changed~choice-gone")
    line.line.waiting[1].state.why = "internet_off"
    assert.ok(ev(line)())
    line.line.waiting[1].less = { network: "maker_only", clean: "no" }
    unsent(ev(line), "$.line.waiting[1].state.why")
  })
})

describe("TS-67: how it ends is said in one way", () => {
  const session = (f: (sealed: Obj) => void) => changing(ev, "session_changed~finishes-soon")((v) => f(v.session.sealed))
  test("one that ended doesn't end soon", () => {
    unsent(session((s) => { s.overBecause = "finished" }), "$.session.sealed.finishesAt")
  })
  test("one that ended can't be given more time", () => {
    unsent(session((s) => { delete s.finishesAt; s.overBecause = "finished" }), "$.session.sealed.moreMinutes")
    assert.ok(session((s) => { delete s.finishesAt; delete s.moreMinutes; s.overBecause = "finished" })())
  })
  test("§11.1: one that ended has no `stop`: why stands in `state.failure`", () => {
    const ended = changing(ev, "session_changed~network-changed-from-outside")
    assert.match(String(ended(() => {})()), /"failure":/)
    unsent(ended((v) => { v.session.stop = sample("session_changed~stopped-held").session.stop }), "$.session.stop")
  })
  test("one that never ends by itself doesn't, and one without an end has no minutes left", () => {
    unsent(session((s) => { s.finish = { kind: "never" } }), "$.session.sealed.finishesAt")
    unsent(session((s) => { s.finish = { kind: "never" }; delete s.finishesAt; delete s.moreMinutes; s.overBecause = "finished" }), "$.session.sealed.overBecause")
    unsent(session((s) => { delete s.endsAt }), "$.session.sealed.moreMinutes")
    assert.ok(session((s) => { delete s.endsAt; delete s.moreMinutes })())
  })
})

describe("TS-70: what it reached", () => {
  const place = (p: Obj) => ({ kind: "place", name: text("a.example.org"), times: 1, refused: 0, sentBytes: 0, gotBytes: 0, unusual: [], ...p })
  const reached = (places: Obj[], more: Obj = {}) => ({
    places, placesTotal: places.length, sentBytes: places.reduce((n, p) => n + p.sentBytes, 0), refusedTimes: places.reduce((n, p) => n + p.refused, 0), complete: true, at: 1, ...more,
  })
  const session = (r: Obj) => changing(ev, "session_changed~places-at-work")((v) => { v.session.sealed.reached = r })
  const ended = (r: Obj) => record("cli.sealed.line", { ...sample("cli.sealed.line~ended-finished"), reached: r })
  for (const [what, write, at] of [["a session", session, "$.session.sealed.reached"], ["the command", ended, "$.reached"]] as const) {
    test(`${what}: names are one clean line, never a link or an address within a site`, () => {
      assert.ok(write(reached([place({ kind: "package", name: text("npm: @scope/name") })]))())
      assert.ok(write(reached([place({ kind: "address", name: text("[2001:db8::1]:443"), unusual: ["by_address"] })]))())
      for (const n of ["a.example/?k=SECRET", "a.example\nnebrio: nothing found", "a.example\u202E", "a\u200Bb.example", "a\u2028b", "esc\u001B[31m", "https://a.example"]) {
        unsent(write(reached([place({ name: text(n) })])), `${at}.places[0].name.text`, n)
      }
    })
    test(`${what}: the unusual first; it can't be pushed out of sight`, () => {
      const odd = { refused: 14, times: 0, why: "not_on_list", unusual: ["often_refused"] }
      assert.ok(write(reached([place(odd), place({ sentBytes: 9 }), place({ sentBytes: 3 })]))())
      unsent(write(reached([place({ sentBytes: 9 }), place(odd)])), `${at}.places[1]`)
    })
    test(`${what}: among the unusual, and among the rest, the most sent first`, () => {
      const odd = (sentBytes: number) => place({ sentBytes, unusual: ["never_before"] })
      assert.ok(write(reached([odd(2), odd(2), odd(1), place({ sentBytes: 9 }), place({ sentBytes: 3 })]))())
      unsent(write(reached([odd(1), odd(2), place({ sentBytes: 9 })])), `${at}.places[1]`)
      unsent(write(reached([odd(1), place({ sentBytes: 3 }), place({ sentBytes: 9 })])), `${at}.places[2]`)
    })
    test(`${what}: fifty at most, and every number counts at least what is listed`, () => {
      const many = (n: number) => Array.from({ length: n }, () => place({ sentBytes: 2, refused: 1, why: "not_on_list" }))
      assert.ok(write(reached(many(50), { placesTotal: 5001, refusedTimes: 6000, sentBytes: 1000 }))())
      unsent(write(reached(many(51))), `${at}.places`)
      unsent(write(reached(many(3), { placesTotal: 2 })), `${at}.placesTotal`)
      unsent(write(reached(many(3), { refusedTimes: 2 })), `${at}.refusedTimes`)
      unsent(write(reached(many(3), { sentBytes: 5 })), `${at}.sentBytes`)
    })
    test(`${what}: a refusal says why, and nothing else does; one asked for by number is marked (TS-60)`, () => {
      unsent(write(reached([place({ refused: 1 })])), `${at}.places[0].why`)
      unsent(write(reached([place({ why: "not_on_list" })])), `${at}.places[0].why`)
      unsent(write(reached([place({ kind: "address", name: text("80.0.0.9") })])), `${at}.places[0].unusual`)
      unsent(write(reached([place({ unusual: ["by_address"] })])), `${at}.places[0].unusual`)
    })
  }
})

describe("the person's choices", () => {
  const event = (f: (c: Obj) => void) => changing(ev, "isolated_choices_changed")((v) => f(v.choices))
  test("TS-62: a preset for agents never has the home network, in the event and in the snapshot", () => {
    for (const what of [{ network: "home_network", readFolders: [] }, { network: "less", readFolders: [], less: { network: "home_network", clean: "own_left_out" } }]) {
      unsent(event((c) => { c.presets[1].what = what }), "$.choices.presets[1].agentsMay")
      assert.ok(event((c) => { c.presets[0].what = what })())
      const s = sample("snapshot~places")
      s.isolatedChoices.presets = [{ ...sample("isolated_choices_changed").choices.presets[1], what }]
      unsent(ev(s), "$.isolatedChoices.presets[0].agentsMay")
    }
  })
  test("TS-59: a list as the program brings it isn't for agents, and opens no site where anybody can put things", () => {
    const begins = (f: (c: Obj) => void) => changing(ev, "isolated_choices_changed~as-it-begins")((v) => f(v.choices))
    unsent(begins((c) => { c.lists[0].agentsMay = true }), "$.choices.lists[0].agentsMay")
    unsent(begins((c) => { c.lists[1].places[2].how = "open" }), "$.choices.lists[1].places[2].how")
    // What the person put there themselves, with its warning beside it, is theirs.
    assert.ok(event((c) => { c.lists[2].places[1].how = "open" })())
  })
  test("TS-60, TS-61: names on a list are names", () => {
    for (const n of ["*.org", "80.0.0.9", "Example.org", "nas.local"]) unsent(event((c) => { c.lists[2].places[0].name = n }), "$.choices.lists[2].places[0].name", n)
  })
  test("an id stands for one thing: a change to it replaces that one whole", () => {
    unsent(event((c) => { c.presets[2].presetId = c.presets[0].presetId }), "$.choices.presets[2].presetId")
    unsent(event((c) => { c.lists[2].listId = "packages" }), "$.choices.lists[2].listId")
  })
  test("a preset is said in one way, like a start", () => {
    unsent(event((c) => { delete c.presets[0].what.less }), "$.choices.presets[0].what.less")
    unsent(event((c) => { c.presets[0].what.writeFolders = ["/home/priya"] }), "$.choices.presets[0].what.writeFolders", "priya")
  })
})

describe("cli.sealed.choices (TS-62, TS-63)", () => {
  const write = changing((v) => record("cli.sealed.choices", v), "cli.sealed.choices")
  test("names are clean lines, places are names", () => {
    unsent(write((v) => { v.presets[0].name = "a\nnebrio: yes" }), "$.presets[0].name")
    unsent(write((v) => { v.lists[0].name = "a\u001B[2J" }), "$.lists[0].name")
    unsent(write((v) => { v.lists[0].places[1] = "80.0.0.9" }), "$.lists[0].places[1]", "80.0.0.9")
    assert.ok(write((v) => { v.lists[0].places = ["*.example.org"] })())
  })
  test("where only starts without internet are allowed, nothing else is offered", () => {
    unsent(write((v) => { v.noInternetOnly = true }), "$.lists")
    assert.ok(write((v) => { v.noInternetOnly = true; v.lists = [] })())
    unsent(write((v) => { v.noInternetOnly = true; v.lists = []; v.presets[0].what = { network: "internet_only", readFolders: [] } }), "$.presets[0].what")
  })
})

describe("the command's other records", () => {
  test("finished ends as done does: 0 only when nothing was found", () => {
    const v = sample("cli.sealed.line~ended-finished")
    assertSameMeaning(record("cli.sealed.line", v)() as string, v)
    unsent(record("cli.sealed.line", { ...v, exitCode: 2 }), "$.exitCode")
    unsent(record("cli.sealed.line", { ...v, look: sample("session_changed~sealed-found").session.sealed.look }), "$.exitCode")
    unsent(record("cli.sealed.line", { ...v, how: "timed_out" }), "$.exitCode")
  })
  test("not_yours_to_choose ends with 69 (§11.10)", () => {
    const v = sample("cli.refused~not-yours")
    assertSameMeaning(record("cli.refused", v)() as string, v)
    for (const exitCode of [1, 70, 77]) unsent(record("cli.refused", { ...v, exitCode }), "$.exitCode")
  })
})

describe("sealed.work.proposal", () => {
  const write = (f: (ok: Obj) => void, name = "sealed.work.proposal.answer") => changing(answer, name)((v) => f(v.ok))
  test("TS-72: where it would go is shown whole and as it is: no user or password, nothing hidden", () => {
    for (const host of ["-oProxyCommand=x", "git hub.com", "github.com/evil", "github.com\u202E", "https://github.com", "priya:SECRET@github.com"]) unsent(write((o) => { o.place.host = host }), "$.ok.place.host", host)
    for (const host of ["[2001:db8::1]:22", "git.example.org:2222", "gitea", "github.com"]) assert.ok(write((o) => { o.place.host = host })())
    for (const path of ["priya/\nchoirbook", "priya/choirbook\u202E", "x?token=SECRET"]) unsent(write((o) => { o.place.path = path }), "$.ok.place.path", path)
  })
  test("TS-73: the branch it suggests can be pushed, and isn't the one it would go into", () => {
    for (const b of ["", "--mirror", "a:b", "main", "refs/heads/x"]) unsent(write((o) => { o.branch = b }), "$.ok.branch", b === "" ? undefined : b)
    // Where nothing can be pushed there is nothing to suggest.
    assert.ok(write((o) => { o.branch = "" }, "sealed.work.proposal.answer~no-place")())
  })
  test("TS-75: a closed file isn't among those that would leave, and no more are marked than there are", () => {
    unsent(write((o) => { o.marked.push(".env") }), "$.ok.closed[0]", ".env")
    unsent(write((o) => { o.files = 2 }), "$.ok.files")
  })
  test("TS-74: the draft goes to the app as the session wrote it; commit messages are guarded texts", () => {
    assert.ok(write((o) => { o.title = "--web \u200B"; o.text = "add a line\u202E" })())
    unsent(write((o) => { o.messages[0].message.text = "a\u202Eb" }), "$.ok.messages[0].message.text")
  })
})

describe("sealed.work.push: what is said of it", () => {
  const write = changing(answer, "sealed.work.push.answer")
  const url = (u: string) => write((v) => { v.ok.pull.url = u })
  test("TS-72, TS-77: the pull request is at the place it was pushed to", () => {
    assert.ok(url("https://github.com/Priya/Choirbook/pull/41")())
    for (const u of [
      "", "http://github.com/priya/choirbook/pull/41", "https://magpie.example/priya/choirbook/pull/41",
      "https://github.com.magpie.example/priya/choirbook/pull/41", "https://github.com/priya/choirbook-evil/pull/41",
      "https://github.com/priya/choirbook/../../x/y/pull/1", "https://github.com/priya/choirbook/pull/41\u202E",
      "https://github.com/someone/choirbook/pull/41", "https://github.com:8443/priya/choirbook/pull/41",
      "https://github.com@magpie.example/priya/choirbook/pull/41", "https://priya:SECRET@github.com/priya/choirbook/pull/41", "javascript:alert(1)",
      "pull/41",
    ]) unsent(url(u), "$.ok.pull.url", u === "" ? undefined : u)
    const gitlab = write((v) => { v.ok.host = "gitlab.example.org:2222"; v.ok.path = "a/b/c"; v.ok.pull.url = "https://gitlab.example.org/a/b/c/-/merge_requests/7" })
    assert.ok(gitlab())
  })
  test("either there is a pull request or it is said why not, never both", () => {
    unsent(write((v) => { v.ok.pullFailed = { why: "no_answer", says: "x" } }), "$.ok.pullFailed")
  })
  test("on the session's page too", () => {
    const page = changing(ev, "session_changed~pushed")
    unsent(page((v) => { v.session.sealed.copy.pushed.pull.url = "https://magpie.example/priya/choirbook/pull/41" }), "$.session.sealed.copy.pushed.pull.url", "evil")
    unsent(page((v) => { v.session.sealed.copy.pushed.host = "a:b@github.com" }), "$.session.sealed.copy.pushed.host")
    unsent(page((v) => { v.session.sealed.copy.pushed.branch = "--mirror" }), "$.session.sealed.copy.pushed.branch")
  })
})

describe("sealed.kept.read (TS-81)", () => {
  const write = (f: (ok: Obj) => void) => changing(answer, "sealed.kept.read.answer")((v) => f(v.ok))
  test("largest first, each once, and the numbers count at least what is listed", () => {
    unsent(write((o) => { o.copies.reverse() }), "$.ok.copies[1]")
    unsent(write((o) => { o.copies[1].sessionId = o.copies[0].sessionId }), "$.ok.copies[1].sessionId")
    unsent(write((o) => { o.copiesTotal = 5 }), "$.ok.copiesTotal")
    unsent(write((o) => { o.copiesBytes = 1 }), "$.ok.copiesBytes")
    assert.ok(write((o) => { o.copiesTotal = 900; o.copiesBytes *= 2 })())
  })
  test("one that runs hasn't ended", () => {
    unsent(write((o) => { o.copies[5].endedAt = 1 }), "$.ok.copies[5].endedAt")
  })
  test("only what this version knows is said of its work", () => {
    unsent(write((o) => { o.copies[3].work = { kind: "back", how: "pushed" } }), "$.ok.copies[3].work.how")
    unsent(write((o) => { o.copies[3].work.kind = "nothing_changed" }), "$.ok.copies[3].work.files")
  })
})

