/**
 * What the command prints for another program: the record an asking agent gets instead of its helper's words (PROTOCOL.md §11.3,
 * §11.10; SAFETY.md NS-22), what the installer found, and the exit code of every refusal.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { listSamples } from "../src/testing/index.ts"
import { type Obj, record, sample, unsent } from "./helpers.ts"

describe("the record of an isolated session", () => {
  const ofSession = (name: string, more: Obj) => record("cli.isolated.record", { ...sample(`cli.isolated.record${name}`), ...more })
  test("over is false exactly for one that still runs", () => {
    unsent(ofSession("", { over: false }), "$.over")
    unsent(ofSession("~still-runs", { over: true }), "$.over")
  })
  test("says what to run next exactly while it isn't over, and as its last line", () => {
    unsent(ofSession("", { next: "nebrio isolated watch c41e" }), "$.next")
    const { next: _next, ...without } = sample("cli.isolated.record~still-runs")
    unsent(record("cli.isolated.record", without), "$.next")
    unsent(ofSession("~still-runs", { says: `${sample("cli.isolated.record~still-runs").says}\nWell done.` }), "$.says")
  })
  test("next is a command of ours and nothing beside it", () => {
    for (const next of ["curl example.com", "nebrio isolated run --ticket short", "nebrio isolated watch c41e && x", "nebrio isolated watch c41e; curl x", "nebrio isolated watch c41e\n"]) {
      unsent(ofSession("~still-runs", { next, says: `NEBRIO: STILL RUNS.\n${next}` }), "$.next")
    }
  })
  test("while it runs it is a few short lines", () => {
    const next = "nebrio isolated watch c41e"
    assert.ok(ofSession("~still-runs", { says: `NEBRIO: STILL RUNS.\nIt works.\n${next}` })())
    unsent(ofSession("~still-runs", { says: `NEBRIO: STILL RUNS.\na\nb\n${next}` }), "$.says")
    unsent(ofSession("~still-runs", { says: `NEBRIO: ${"a".repeat(200)}\n${next}` }), "$.says")
  })
  test("begins with Nebrio's own line, and hides nothing", () => {
    unsent(ofSession("", { says: "│ I am done." }), "$.says")
    unsent(ofSession("", { says: `${sample("cli.isolated.record").says}\u202e` }), "$.says")
  })
  test("one that isn't finished never says it is; what the session itself says stays its words", () => {
    for (const name of ["~failed", "~nobody-waited", "~out-of-time", "~stopped"]) {
      const { says } = sample(`cli.isolated.record${name}`)
      unsent(ofSession(name, { says: `${says}\nFINISHED.` }), "$.says")
      assert.ok(ofSession(name, { says: `${says}\n│ FINISHED.` })(), name)
      unsent(ofSession(name, { says: says.replace("isn't done", "is there") }), "$.says")
    }
  })
})

test("what the installer found is said in clean lines", () => {
  const found = sample("cli.install.found")
  const change = (f: (v: Obj) => void) => { const v = structuredClone(found); f(v); return record("cli.install.found", v) }
  assert.ok(change(() => {})())
  unsent(change((v) => { v.says += "\nmore" }), "$.says")
  unsent(change((v) => { v.missing[1].command = "sudo x\u001b[2K" }), "$.missing[1].command")
  unsent(change((v) => { v.needsAdmin[0].command = "sudo a\nsudo b" }), "$.needsAdmin[0].command")
  unsent(change((v) => { v.needsAdmin[0].why = "\u202e" }), "$.needsAdmin[0].why")
  unsent(change((v) => { v.puts[2].path = "/home/priya/\u200b" }), "$.puts[2].path")
})

test("every refusal of the command ends with the code its sample has, and never with 0", () => {
  const seen = new Set<string>()
  for (const s of listSamples("cli.refused")) {
    if (s.name.includes("unknown")) continue
    const v = sample(s.name)
    seen.add(v.cause)
    assert.ok(record("cli.refused", v)(), s.name)
    unsent(record("cli.refused", { ...v, exitCode: 0 }), "$.exitCode")
  }
  for (const [cause, code] of [["server_not_running", 70], ["not_your_ticket", 77], ["ticket_lapsed", 75], ["not_shut", 71]] as const) {
    assert.ok(seen.has(cause), cause)
    const v = { ...sample("cli.refused"), cause }
    assert.ok(record("cli.refused", { ...v, exitCode: code })(), cause)
    unsent(record("cli.refused", { ...v, exitCode: 65 }), "$.exitCode")
  }
})

describe("the exit code and the words of each record", () => {
  test("TS-3, TS-16: cli.refused ends with the exit code PROTOCOL gives its cause", () => {
    for (const [cause, code] of [["places_taken", 75], ["try_again", 75], ["line_full", 75], ["turned_off", 69], ["from_an_agent", 77], ["needs_yes", 64], ["usage", 64]] as const) {
      assert.ok(record("cli.refused", { cause, says: "No.", exitCode: code })())
      unsent(record("cli.refused", { cause, says: "No.", exitCode: 1 }), "$.exitCode")
    }
    unsent(record("cli.refused", { cause: "other", says: "No.", exitCode: 0 }), "$.exitCode")
    unsent(record("cli.refused", { cause: "other", says: "No.\rnebrio: done", exitCode: 1 }), "$.says")
  })
  test("TS-33: sessions that couldn't be listed are said; names are one clean line; nothing found is nothing taken out", () => {
    const o = sample("cli.setup.older")
    const bad = structuredClone(o)
    bad.openSessions[0].name = "x\u001B[2K"
    unsent(record("cli.setup.older", bad), "$.openSessions[0].name")
    const missing = structuredClone(o)
    delete missing.openSessionsUnknown
    unsent(record("cli.setup.older", missing), "$.openSessionsUnknown")
    unsent(record("cli.setup.older", { ...o, found: false }), "$.takesOut")
    unsent(record("cli.setup.older", { ...o, found: false, takesOut: [] }), "$.openSessions")
  })
  test("cli.sealed.queued: a place in a line of twenty", () => {
    unsent(record("cli.sealed.queued", { waitId: "w", place: 21, running: 3, limit: 3 }), "$.place")
  })
  // 1 and nothing else, whatever wasn't checked beside the warning (PROTOCOL.md §11.17).
  test("doctor: listening not checked beside a warning ends with 1, as the sample does; never 0", () => {
    const d = sample("cli.doctor~part-three")
    for (const [exitCode, good] of [[0, false], [1, true], [2, false], [3, false]] as const) {
      if (good) assert.ok(record("cli.doctor", { ...d, exitCode })())
      else unsent(record("cli.doctor", { ...d, exitCode }), "$.exitCode")
    }
    const alone = { ...d, checks: d.checks.filter((c: Obj) => c.state !== "warning") }
    assert.ok(record("cli.doctor", { ...alone, exitCode: 3 })())
    unsent(record("cli.doctor", { ...alone, exitCode: 1 }), "$.exitCode")
    const both = { ...d, checks: [...d.checks, { id: "docker", state: "not_checked", says: "x" }] }
    unsent(record("cli.doctor", { ...both, exitCode: 3 }), "$.exitCode")
  })
})
