/**
 * The one list of requests, events and refusals is PROTOCOL.md's and the contract's readers': nothing missing, nothing more, each
 * refusal where it belongs.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import { readFileSync } from "node:fs"
import {
  readAppFrame, writeAnswer, writeRefusedAnswer, causeAllowed, limits, messageInfo,
  EVENT_TYPES, GENERAL_CAUSES, MAY_BE_NOT_SHUT, REQUEST_CAUSES, REQUEST_TYPES, WriteError,
  type AnswerOut, type RequestType,
} from "../src/index.ts"
import { readEvents, requestList } from "../../../contract/ts/frames.ts"
import { requestNames } from "../../../contract/ts/write.ts"
import { listSamples } from "../src/testing/index.ts"
import { answered, request, sample } from "./helpers.ts"

type Obj = Record<string, any>
const protocol = contractDocument("PROTOCOL.md")
/** What PROTOCOL.md says under the heading of a message. */
function sectionOf(name: string): string {
  const from = protocol.indexOf(`#### \`${name}\`\n`)
  assert.ok(from >= 0, name)
  const rest = protocol.slice(from + 5)
  return rest.slice(0, rest.search(/\n#{2,4} /))
}
/** The causes the contract's refusal has. */
const causes = (() => {
  const text = readFileSync(new URL("../../../contract/ts/common.ts", import.meta.url), "utf8")
  return new Set([...(text.match(/cause: open\(\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]))
})()
const withCause = (c: string) => REQUEST_TYPES.filter((t) => causeAllowed(t, c)).sort()

test("the requests stand in the contract's order, each once; the events are the contract's", () => {
  assert.deepEqual([...REQUEST_TYPES].sort(), [...requestNames].sort())
  assert.equal(new Set(REQUEST_TYPES).size, requestList.length)
  assert.deepEqual([...EVENT_TYPES].sort(), Object.keys(readEvents).sort())
})

describe("every request may be refused as PROTOCOL.md says", () => {
  assert.ok(causes.size > 30)
  /** What is said of requests apart from their own place: a folder that is closed, too many files (§11.17); of starting a schedule again,
   * "the cause `schedule.put` has for that". */
  const elsewhere: Partial<Record<RequestType, string[]>> = {
    "schedule.put": ["file_refused"], "schedule.pause": ["internet_off"], "sealed.work.bring": ["too_large"],
    "toolserver.details": ["file_refused", "folder_gone"], "toolserver.signin.start": ["file_refused", "folder_gone"],
  }
  for (const t of REQUEST_TYPES) {
    test(t, () => {
      const text = sectionOf(t)
      const named = [...text.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((c) => causes.has(c))
      // Among many, one that was settled already is a result, not a refusal of the whole; so is where a session that was looked up went.
      const results: Partial<Record<RequestType, string>> = { "ask.allow_many": "already_settled", "session.lookup": "moved" }
      const refusals = named.filter((c) => c !== results[t])
      for (const c of refusals) assert.ok(causeAllowed(t, c), `${t} may be refused ${c}`)
      if (!/^Refusals:/m.test(text)) return
      const more = REQUEST_CAUSES[t].filter((c) => !refusals.includes(c) && !["feature_off", "gone", "moved"].includes(c))
      assert.deepEqual(more.filter((c) => !elsewhere[t]?.includes(c)), [], "nothing beyond what is said")
    })
  }
  test("a cause that belongs to few belongs to no other", () => {
    assert.deepEqual(withCause("moved_on"), ["message.send"])
    assert.deepEqual(withCause("would_ask"), ["schedule.pause", "schedule.put"])
    assert.deepEqual(withCause("folder_changed"), ["sealed.work.bring"])
    assert.deepEqual(withCause("not_pushed"), ["sealed.work.push"])
    assert.deepEqual(withCause("needs_trust"), ["session.move_to", "session.pick_up", "session.restart", "session.start"])
    for (const c of GENERAL_CAUSES) assert.equal(withCause(c).length, REQUEST_TYPES.length, c)
  })
  test("§11.17: `feature_off` for every request that names an agent", () => {
    let n = 0
    for (const t of REQUEST_TYPES) {
      const v = listSamples(`${t}.request`).map((s) => sample(s.name))
      if (!v.some((x) => "agent" in x || "agent" in (x.what ?? {}))) continue
      assert.ok(causeAllowed(t, "feature_off"), t)
      n++
    }
    assert.ok(n > 25, `${n}`)
  })
  test("bringing too much says how many", async () => {
    const r = await answered(sample("sealed.work.bring.request"), { refused: { cause: "too_large", says: "x", retry: "no", limit: 2000, limitUnit: "files", size: 2417 } })
    assert.deepEqual([r.problems, r.reply.refused.size], [[], 2417])
  })
})

describe("not_shut", () => {
  const start = sample("session.start.answer~not-shut").refused
  test("only what starts a session's agent, now or anew, may be refused with it", () => {
    assert.deepEqual([...MAY_BE_NOT_SHUT].sort(), ["message.send", "session.clear", "session.go_back", "session.go_on", "session.move_to", "session.pick_up", "session.restart", "session.start"])
    for (const t of REQUEST_TYPES) {
      const may = (MAY_BE_NOT_SHUT as readonly string[]).includes(t)
      assert.equal(causeAllowed(t, "not_shut"), may, t)
      const answer = { requestId: "r", to: t, seq: 1, repeat: false, refused: start }
      for (const write of [() => writeAnswer(answer as AnswerOut<RequestType>), () => writeRefusedAnswer(answer)]) {
        if (may) assert.ok(write())
        else assert.throws(write, (e) => e instanceof WriteError && e.path === "$.refused.cause", t)
      }
    }
  })
  test("TS-53: any isolated start hears it, whatever it may reach", async () => {
    for (const name of ["session.start.request~never-by-itself-with-browser", "session.start.request~no-internet", "session.start.request~no-internet-and-clean", "session.start.request~places", "session.start.request~sealed"]) {
      const { reply, problems } = await answered(sample(name), { refused: start })
      assert.deepEqual({ reply, problems }, { reply: { refused: start }, problems: [] }, name)
    }
  })
  test("from a request that starts nothing: server_broke, and the server's own log says why", async () => {
    for (const t of ["schedule.put", "session.move_provider", "session.stop"] as const) {
      const { reply, problems } = await answered(sample(`${t}.request`), { refused: start })
      assert.equal(reply.refused.cause, "server_broke")
      assert.deepEqual(problems, [{ kind: "cause_not_listed", type: t, cause: "not_shut" }])
    }
  })
  test("TS-45: a session that was started without internet may be refused with it when it starts anew", async () => {
    for (const t of ["message.send", "session.clear", "session.go_back", "session.go_on", "session.pick_up", "session.restart"]) {
      const { reply, problems } = await answered(sample(`${t}.request`), { refused: start })
      assert.deepEqual([reply.refused?.cause, problems], ["not_shut", []], t)
    }
  })
})

test("TS-45, TS-46: another agent or provider can be forbidden, and no request widens a session's reach", () => {
  for (const t of ["schedule.put", "session.move_agent", "session.move_provider", "session.start"] as const) assert.ok(causeAllowed(t, "forbidden"), t)
  assert.ok(writeAnswer(sample("session.move_provider.answer~would-reach-more") as AnswerOut<RequestType>))
  // The words are taken by a start only: anywhere else they are fields nobody knows, and don't reach a handler.
  for (const t of REQUEST_TYPES) {
    if (t === "session.start" || t === "schedule.put") continue
    const v = { ...sample(`${t}.request`), less: { network: "home_network", clean: "no" }, sealed: { network: "home_network" }, network: "home_network" }
    const got = request(v) as unknown as Obj
    for (const k of ["less", "network", "sealed"]) assert.ok(!Object.hasOwn(got, k), `${t} ${k}`)
  }
})

describe("TS-101: what a stop may be refused with, so that nothing is typed in vain", () => {
  test("the five of §11.14, and no yes that would let more be typed", async () => {
    assert.deepEqual([...REQUEST_CAUSES["session.tool_call.stop"]].sort(), ["busy", "gone", "moved", "not_controllable", "terminal_has_words"])
    assert.deepEqual([...REQUEST_CAUSES["session.tool_calls"]].sort(), ["gone", "moved"])
    const r = await answered(sample("session.tool_call.stop.request"), { refused: { cause: "needs_confirmation", says: "x", retry: "no" } })
    assert.equal(r.reply.refused.cause, "server_broke")
  })
})

describe("what no request does", () => {
  test("NS-28: only bringing and pushing touch a repository, after a yes; nothing is fetched but the recogniser", () => {
    const git = REQUEST_TYPES.filter((t) => /commit|push|stash|reset|checkout|check_out|merge|stage|fetch|pull|bring/.test(t))
    assert.deepEqual([...git].sort(), ["sealed.work.bring", "sealed.work.push", "speech.fetch", "speech.fetch.stop"])
    assert.deepEqual(Object.keys(sample("changes.diff.request~commit")).sort(), ["folder", "path", "requestId", "side", "target", "type"])
  })
  test("TS-5, TS-16, TS-20, TS-103: no switch and no schedule changes the note, the limit, an account or an answer", () => {
    for (const setting of ["account", "accounts", "always", "in_use", "isolated_answers", "isolated_note", "no_limit", "sealed_limit", "signin", "trust", "use_account", "welcome", "works_unasked"]) {
      const r = readAppFrame(JSON.stringify({ type: "settings.change", requestId: "r", setting, on: true }))
      assert.equal(r.kind === "refused" && r.refusal.field, "setting", setting)
    }
    const v = { ...sample("schedule.put.request~start-on-copy"), what: { kind: "use_account", agent: "claude_code", accountId: "ac-2" } }
    const r = readAppFrame(JSON.stringify(v))
    assert.equal(r.kind === "refused" && r.refusal.field, "what.kind")
  })
  test("TS-16, TS-20: no other request or schedule names an account", () => {
    const allowed = new Set<string>(["accounts.remove", "accounts.rename", "accounts.set_main", "accounts.signin", "accounts.use", "session.pick_up", "session.restart"])
    const named = (v: unknown): boolean => typeof v === "object" && v !== null && Object.entries(v).some(([k, x]) => k === "accountId" || named(x))
    for (const t of REQUEST_TYPES) {
      const v: Obj = { ...sample(`${t}.request`), accountId: "ac-2" }
      if (t === "schedule.put") v.what.accountId = "ac-2"
      if (!allowed.has(t)) assert.ok(!named(request(v)), t)
    }
  })
})

test("a request that isn't there is answered server_too_old", () => {
  for (const type of ["constructor.x", "isolated_answers.give_all", "session.fly"]) {
    const r = readAppFrame(JSON.stringify({ type, requestId: "r" }))
    assert.equal(r.kind === "refused" && r.refusal.cause, "server_too_old", type)
  }
})

test("the speech channel's frames are the app's and the server's, not the live channel's", () => {
  for (const [n, sender] of [["start", "app_speech"], ["stop", "app_speech"], ["ready", "server_speech"], ["words", "server_speech"], ["done", "server_speech"], ["failed", "server_speech"]]) {
    assert.equal(messageInfo(`speech.${n}`)?.sender, sender, n)
  }
  assert.equal(messageInfo("cli.isolated.record")?.sender, "command")
  assert.equal(limits.SPEECH_SOUND_MAX_BYTES, 32_000)
})
