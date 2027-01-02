/**
 * Writing: running calls, the agent's own questions and the two images leave as the samples have them, and what SAFETY.md
 * keeps where things leave the server (TS-87, TS-99, TS-100, TS-102 to TS-105, TS-113, TS-114) is caught, each tried by a value built
 * to break it. Errors never hold the value.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as codec from "../src/index.ts"
import { writeAnswer, writeEvent, type AnswerOut, type RequestType, type ServerEvent } from "../src/index.ts"
import { listSamples } from "../src/testing/index.ts"
import { type Obj, record, sample, unsent } from "./helpers.ts"

const write = (v: Obj) => (v.type === "answer" ? writeAnswer(v as AnswerOut<RequestType>) : writeEvent(v as ServerEvent))
/** Writes sample `name` after a change to it. */
const changed = (name: string, change: (v: Obj) => void) => () => { const v = sample(name); change(v); return write(v) }

describe("TS-99: what a call was given and what it gave back has no place", () => {
  test("in the list and in a session's summary", () => {
    for (const field of ["agentCallId", "arguments", "input", "output", "result", "summary", "taskId"]) {
      unsent(changed("session.tool_calls.answer", (v) => { v.ok.calls[0][field] = "MARKED" }), `$.ok.calls[0].${field}`, "MARKED")
      unsent(changed("session_changed~tool-calls", (v) => { v.session.callsOut[field] = "MARKED" }), `$.session.callsOut.${field}`, "MARKED")
    }
    unsent(changed("session_changed~tool-calls", (v) => { v.session.callsOut.calls = [{ server: "MARKED" }] }), "$.session.callsOut.calls", "MARKED")
  })
})

describe("TS-100: numbers and list agree with themselves", () => {
  const list = (change: (l: Obj) => void) => changed("session.tool_calls.answer", (v) => change(v.ok))
  test("of those that run some are in the background, never more", () => {
    unsent(changed("session_changed~tool-calls", (v) => { v.session.callsOut = { running: 1, background: 2 } }), "$.session.callsOut.background")
    unsent(changed("session_changed~tool-calls", (v) => { v.session.callsOut = { running: -1, background: 0 } }), "$.session.callsOut.running")
    unsent(changed("session_changed~tool-calls", (v) => { v.session.callsOut = { running: 1 } }), "$.session.callsOut.background")
    assert.ok(changed("session_changed~tool-calls", (v) => { v.session.callsOut = { running: 2, background: 2 } })())
  })
  test("not known is left out, and is another thing than none", () => {
    assert.ok(!changed("session_changed~tool-calls", (v) => { v.session.callsOut = undefined })().includes("callsOut"))
    assert.ok(changed("session_changed~no-tool-calls", () => {})().includes(`"callsOut":{"running":0,"background":0}`))
  })
  test("each once, longest first, and the number counts at least those named", () => {
    unsent(list((l) => { l.total = 2 }), "$.ok.total")
    unsent(list((l) => { l.calls[1].callId = l.calls[0].callId }), "$.ok.calls[1].callId")
    unsent(list((l) => { l.calls.reverse() }), "$.ok.calls[1]")
    unsent(list((l) => { l.calls = Array.from({ length: 51 }, (_, i) => ({ ...l.calls[0], callId: `c${i}` })); l.total = 51 }), "$.ok.calls")
  })
  test("one the turn waits for ends with the turn: it can't be asked to stop, nor have been", () => {
    unsent(list((l) => { l.calls[1].canStop = true }), "$.ok.calls[1].canStop")
    unsent(list((l) => { l.calls[1].stopAskedAt = 1797238800000 }), "$.ok.calls[1].stopAskedAt")
  })
})

test("TS-102: the names of server and tool are one clean line each", () => {
  for (const k of ["server", "tool"]) for (const text of ["a\tb", "a\u2028b", "git\u202Ehub", "Nebrio\nNo tool call is running now.", "x\u001B[2K", "x\u200By"]) {
    unsent(changed("session.tool_calls.answer", (v) => { v.ok.calls[0][k].text = text }), `$.ok.calls[0].${k}.text`, text)
  }
})

describe("the agent's own questions", () => {
  const digestOf = (q: Obj) => createHash("sha256").update([q.question, "\n", q.words, ...(q.choices ?? []).flatMap((c: Obj) => ["\n", c.id, "\t", c.label])].join("")).digest("hex")
  /** Changes the first agent's entry, in the event and in the snapshot. */
  const both = (change: (a: Obj) => void, path: string) => {
    unsent(changed("isolated_answers_changed", (v) => change(v.answers[0])), `$.answers[0]${path}`)
    unsent(changed("snapshot~change-four", (v) => { v.isolatedAnswers = structuredClone(sample("isolated_answers_changed").answers); change(v.isolatedAnswers[0]) }), `$.isolatedAnswers[0]${path}`)
  }
  test("TS-104: the digest is of exactly what is shown, and made in one place", () => {
    for (const q of sample("isolated_answers_changed").answers[0].questions) {
      assert.equal((codec as Obj).ownQuestionDigest(q), q.digest)
      assert.equal(digestOf(q), q.digest)
    }
    both((a) => { a.questions[1].words += " And more." }, ".questions[1].digest")
    both((a) => { a.questions[0].choices[1].label = "Light" }, ".questions[0].digest")
    both((a) => { a.questions[0].choices.pop() }, ".questions[0].digest")
    both((a) => { a.questions[0].digest = "0".repeat(64) }, ".questions[0].digest")
  })
  test("TS-104: nothing hidden in the words, and nothing in a choice that could be read as two", () => {
    const again = (q: Obj) => { q.digest = digestOf(q) }
    both((a) => { a.questions[1].words += "\u202E"; again(a.questions[1]) }, ".questions[1].words")
    both((a) => { a.questions[0].choices[0].label = "Dark\nlight\tLight mode"; again(a.questions[0]) }, ".questions[0].choices[0].label")
    both((a) => { a.questions[0].choices[0].id = "da\trk"; again(a.questions[0]) }, ".questions[0].choices[0].id")
    both((a) => { a.questions[0].choices[1].id = "dark"; again(a.questions[0]) }, ".questions[0].choices[1].id")
    both((a) => { a.questions[1].choices = []; again(a.questions[1]) }, ".questions[1].choices")
  })
  test("TS-103, TS-114: only a person at a device has answered, and with a choice that is there", () => {
    for (const by of [{ kind: "computer" }, { kind: "session", sessionId: "s" }, { kind: "schedule", scheduleId: "x" }]) {
      both((a) => { a.questions[0].answered.by = by }, ".questions[0].answered.by")
      both((a) => { a.folders[0].by = by }, ".folders[0].by")
    }
    both((a) => { a.questions[0].answered.choice = "pink" }, ".questions[0].answered.choice")
    both((a) => { delete a.questions[0].answered.choice }, ".questions[0].answered.choice")
    both((a) => { a.questions[1].answered = { ...a.questions[0].answered } }, ".questions[1].answered.choice")
  })
  test("each agent, question and folder once; folders the last answered first, and all of them counted", () => {
    both((a) => { a.questions[1] = structuredClone(a.questions[0]) }, ".questions[1].question")
    both((a) => { a.folders = [a.folders[0], a.folders[0]]; a.foldersTotal = 2 }, ".folders[1].folder")
    both((a) => { const f = a.folders[0]; a.folders = [f, { ...f, folder: "/home/priya/other", at: f.at + 1 }]; a.foldersTotal = 2 }, ".folders[1]")
    both((a) => { a.foldersTotal = 0 }, ".foldersTotal")
    unsent(changed("isolated_answers_changed", (v) => { v.answers.push(structuredClone(v.answers[0])) }), `$.answers[${sample("isolated_answers_changed").answers.length}].agent`)
  })
})

describe("TS-105: the trust question", () => {
  test("is always there with needs_trust, only there, and shows what is hidden", () => {
    for (const name of ["session.pick_up.answer~needs-trust", "session.restart.answer~needs-trust", "session.start.answer~isolated-needs-trust"]) {
      unsent(changed(name, (v) => { delete v.refused.trust }), "$.refused.trust")
      unsent(changed(name, (v) => { v.refused.trust.words += "\u202Eon ,tixe" }), "$.refused.trust.words")
      unsent(changed(name, (v) => { v.refused.cause = "busy" }), "$.refused.trust")
      unsent(changed(name, (v) => { v.refused.cause = "forbidden" }), "$.refused.trust")
    }
  })
  test("its digest is made in one place, over folder and words", () => {
    for (const { name } of listSamples().filter((x) => x.part === "answer" && sample(x.name).refused?.trust)) {
      const { folder, words, digest } = sample(name).refused.trust
      assert.equal((codec as Obj).trustDigest(folder, words), digest, name)
      unsent(changed(name, (v) => { v.refused.trust.words += " Yes." }), "$.refused.trust.digest")
      unsent(changed(name, (v) => { v.refused.trust.folder += "/b" }), "$.refused.trust.digest")
    }
    const t = sample("session.restart.answer~needs-trust").refused.trust
    assert.equal((codec as Obj).trustDigest(t.folder, t.words), t.digest)
    assert.notEqual((codec as Obj).trustDigest(`${t.folder}/b`, t.words), t.digest)
  })
})

describe("TS-113: two images", () => {
  const status = (change: (s: Obj) => void) => changed("sealed_status_changed~two-images", (v) => change(v.status))
  test("each once, and by the two words alone", () => {
    unsent(status((s) => { s.images[1].image = "with_tools" }), "$.status.images[1].image")
    unsent(status((s) => { s.images[1].image = "MARKED" }), "$.status.images[1].image", "MARKED")
    unsent(changed("session_changed~small-image", (v) => { v.session.sealed.image = "MARKED" }), "$.session.sealed.image", "MARKED")
  })
  test("a sign-in that couldn't be asked about has no end that was kept from before", () => {
    unsent(changed("sealed_status_changed~sign-in-not-known", (v) => { v.status.signIn.endsAt = 1828774800000 }), "$.status.signIn.endsAt")
  })
})

describe("smaller things", () => {
  test("NS-4: a commit names no closed file, and no more than it changed", () => {
    const at = (v: Obj) => v.ok.places.findIndex((p: Obj) => p.commits?.some((c: Obj) => c.paths))
    const v = sample("changes.follow.answer~commits-with-files")
    const p = at(v)
    const c = v.ok.places[p].commits.findIndex((x: Obj) => x.paths)
    unsent(changed("changes.follow.answer~commits-with-files", (x) => {
      const place = x.ok.places[p]
      place.uncommitted = [{ path: "secret.env", how: "changed", binary: false, closed: true }]
      place.uncommittedTotal = 1
      place.commits[c].paths = ["secret.env"]
    }), `$.ok.places[${p}].commits[${c}].paths[0]`, "secret.env")
    unsent(changed("changes.follow.answer~commits-with-files", (x) => { x.ok.places[p].commits[c].files = 0 }), `$.ok.places[${p}].commits[${c}].paths`)
  })
  test("a step names a file only where it read, edited or wrote one", () => {
    const i = sample("chat.page.answer~file-named").ok.entries.findIndex((e: Obj) => e.path)
    unsent(changed("chat.page.answer~file-named", (v) => { v.ok.entries[i].work = "tool_server" }), `$.ok.entries[${i}].path`)
  })
  test("TS-87: of an account's setup only what follows is said to follow, and its name is one line", () => {
    const where = sample("setup.read.answer~added-account")
    assert.deepEqual(where.ok.follows, ["instructions", "skills"])
    unsent(changed("setup.read.answer~added-account", (v) => { v.ok.follows = ["instructions", "settings"] }), "$.ok.follows[1]")
    unsent(changed("setup.read.answer~added-account", (v) => { v.ok.follows = ["skills", "skills"] }), "$.ok.follows[1]")
    unsent(changed("setup.read.answer~added-account", (v) => { v.ok.accountName = "Work\nHome" }), "$.ok.accountName")
  })
  test("TS-53: an account that is gone is said only as gone", () => {
    unsent(changed("session_changed~account-taken-off", (v) => { v.session.account.removed = false }), "$.session.account.removed")
  })
})

describe("the command's records", () => {
  test("TS-114: answer_in_app ends with 69, in one clean line", () => {
    for (const name of ["cli.refused~answer-in-app", "cli.refused~folder-not-trusted"]) {
      const v = sample(name)
      for (const exitCode of [1, 64, 71, 75, 77]) unsent(record("cli.refused", { ...v, exitCode }), "$.exitCode")
      unsent(record("cli.refused", { ...v, says: "x\nnebrio: started" }), "$.says")
    }
  })
  test("§11.17: the last line's code says first what wasn't looked at, then what was found, then how it ended", () => {
    const v = sample("cli.sealed.line~ended")
    const found = sample("session_changed~sealed-found").session.sealed.look
    const looks: [Obj, number | undefined][] = [[{ kind: "incomplete", why: "time", findings: [], at: 1 }, 3], [{ kind: "looking", since: 1 }, 3], [found, 2], [{ kind: "nothing_found", at: 1 }, undefined]]
    for (const [look, first] of looks) for (const [how, then] of [["timed_out", 4], ["stopped", 5], ["failed", 1], ["done", 0], ["finished", 0]] as const) {
      const code = first ?? then
      for (const exitCode of [0, 1, 2, 3, 4, 5]) {
        const go = record("cli.sealed.line", { ...v, look, how, exitCode })
        if (exitCode === code) assert.ok(go(), `${look.kind} ${how}`)
        else unsent(go, "$.exitCode")
      }
    }
    // The contract has no code for a server that went meanwhile: any but "all is well".
    unsent(record("cli.sealed.line", { ...v, how: "server_lost", exitCode: 0 }), "$.exitCode")
    assert.ok(record("cli.sealed.line", { ...v, how: "server_lost", exitCode: 1 })())
  })
  test("§11.17: doctor ends with 1 for a warning, whatever couldn't be looked at beside it; else with 3", () => {
    const d = (states: string[], exitCode: number) => record("cli.doctor", { ...sample("cli.doctor~not-running"), exitCode, checks: states.map((state, i) => ({ id: ["service", "docker", "disk"][i], state, says: "x" })) })
    for (const [states, code] of [[["warning", "not_checked"], 1], [["not_checked"], 3], [["fine", "not_checked"], 3], [["wrong", "warning", "not_checked"], 2], [["fine"], 0]] as const) {
      for (const exitCode of [0, 1, 2, 3]) {
        if (exitCode === code) assert.ok(d([...states], exitCode)())
        else unsent(d([...states], exitCode), "$.exitCode")
      }
    }
  })
})
