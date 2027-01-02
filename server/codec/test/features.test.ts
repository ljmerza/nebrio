/**
 * What an app may ask only after the server announced it (PROTOCOL.md §7): a request is never done half, as if the word that
 * wasn't known weren't there (PROTOCOL §11.12, §11.13).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  featuresNeeded, featuresServed, FEATURE_SETTING, REQUEST_FEATURE, REQUEST_TYPES, SNAPSHOT_PARTS, emptyHandlers, writeEvent, WriteError, type Feature,
} from "../src/index.ts"
import { FEATURES } from "../../../contract/ts/connection.ts"
import { listSamples } from "../src/testing/index.ts"
import { answered, request, sample } from "./helpers.ts"

type Obj = Record<string, any>
const needs = (v: Obj) => [...featuresNeeded(request(v))].sort()
const requests = listSamples().filter((s) => s.part === "request" && !s.name.includes("unknown") && !s.base.startsWith("http."))

test("every word is the contract's, and every request of a feature is one of ours", () => {
  for (const [type, feature] of Object.entries(REQUEST_FEATURE)) {
    assert.ok((REQUEST_TYPES as readonly string[]).includes(type), type)
    assert.ok((FEATURES as readonly string[]).includes(feature), feature)
  }
})

describe("what is in a request counts as well as its type", () => {
  const start = sample("session.start.request~sealed")
  const less = (more: Obj) => ({ ...start, sealed: { ...start.sealed, network: "less", less: { network: "maker_only", clean: "no", ...more } } })
  const inside = (more: Obj) => ({ ...start, sealed: { ...start.sealed, ...more } })
  for (const [what, v, expected] of [
    ["an isolated start", start, []],
    ["one without internet", less({}), ["sealed_less"]],
    ["one held to places", sample("session.start.request~places"), ["isolated_choices", "sealed_less"]],
    ["one with fewer tools", sample("session.start.request~fewer-tools"), ["isolated_choices", "sealed_less"]],
    ["minutes of its own", inside({ minutes: 30 }), ["isolated_choices"]],
    ["its own browser", inside({ browser: true }), ["isolated_browser"]],
    ["no browser", inside({ browser: false }), []],
    ["a message for later", sample("message.send.request~later"), ["scheduled_messages"]],
    ["a message for now", sample("message.send.request"), []],
    ["Copilot", sample("agent.update.check.request~copilot"), ["agent_update", "copilot"]],
  ] as [string, Obj, string[]][]) {
    test(what, () => assert.deepEqual(needs(v), expected))
  }
  test("the same start kept as a schedule needs the same", () => {
    const v = sample("schedule.put.request~start-places")
    assert.deepEqual(needs(v), ["isolated_choices", "sealed_less"])
  })
  test("more disk, and going on without the internet: a server that passed over the word would do another thing", () => {
    const start = sample("session.start.request~no-internet")
    assert.deepEqual(needs(start), needs(start).filter((f) => f !== "isolated_room"))
    start.sealed.disk = { kind: "up_to", gb: 5 }
    assert.ok(needs(start).includes("isolated_room"))
    assert.ok(needs(sample("session.pick_up.request~without-internet")).includes("isolated_internet"))
    assert.ok(!needs(sample("session.pick_up.request")).includes("isolated_internet"))
  })
  test("switches: each of its own feature, the others of none", () => {
    for (const [setting, feature] of [["self_update", "self_update"], ["continue_after_signin", "continue_after_signin"], ["with_codex", "codex"], ["agents_no_internet", "sealed_less"], ["isolated_internet", "isolated_internet"]]) {
      assert.deepEqual(needs({ type: "settings.change", requestId: "r", setting, on: true }), [feature], setting)
    }
  })
})

describe("PROTOCOL §11.12, §11.13: what wasn't announced is refused whole, and its handler never runs", () => {
  test("every request sample, with any one of its features missing", async () => {
    let n = 0
    for (const s of requests) {
      const v = sample(s.name)
      for (const missing of featuresNeeded(request(v))) {
        const { reply, ran } = await answered(v, { ok: {} }, FEATURES.filter((f) => f !== missing))
        assert.deepEqual([reply.refused?.cause, reply.refused?.update, ran], ["server_too_old", "server", 0], `${s.name} without ${missing}`)
        n++
      }
    }
    assert.ok(n > 60, `${n}`)
  })
  test("with exactly what it needs announced, each reaches its handler", async () => {
    for (const s of requests) {
      const v = sample(s.name)
      const { ran } = await answered(v, { refused: { cause: "gone", says: "x", retry: "no" } }, featuresNeeded(request(v)))
      assert.equal(ran, 1, s.name)
    }
  })
})

describe("a feature is announced only when what is behind it is there", () => {
  const full = Object.fromEntries(REQUEST_TYPES.map((t) => [t, () => {}])) as Obj
  test("everything there: all of them, in the contract's order", () => assert.deepEqual(featuresServed(full, () => true), [...FEATURES]))
  test("nothing handled: none that has a request of its own", () => {
    const own = new Set<string>(Object.values(REQUEST_FEATURE))
    for (const f of featuresServed(emptyHandlers<null>(), () => true)) assert.ok(!own.has(f), f)
  })
  test("one handler missing takes its feature, and what stands on that one", () => {
    for (const [type, feature] of Object.entries(REQUEST_FEATURE) as [string, Feature][]) {
      const served = featuresServed({ ...full, [type]: undefined }, () => true)
      const gone = FEATURES.filter((f) => !served.includes(f))
      assert.deepEqual(gone, feature === "isolated_choices" ? FEATURES.filter((f) => f === "isolated_choices" || f === "isolated_browser") : [feature], type)
    }
  })
  test("what the computer can't do isn't announced, nor what needs it", () => {
    const served = featuresServed(full, (f) => f !== "sealed_less")
    for (const f of ["isolated_browser", "isolated_choices", "isolated_internet", "sealed_less"] as const) assert.ok(!served.includes(f), f)
    assert.equal(served.length, FEATURES.length - 4)
  })
  test("§11.17: without isolated sessions, nothing that is said of them", () => {
    const served = featuresServed(full, (f) => f !== "sealed")
    assert.deepEqual(FEATURES.filter((f) => !served.includes(f)), ["isolated_browser", "isolated_by_itself", "isolated_choices", "isolated_internet", "isolated_kept", "isolated_push", "isolated_room", "sealed", "sealed_less"])
  })
})

describe("§11.17: the snapshot has a feature's part and its setting exactly when it announces the feature", () => {
  const all = "snapshot~change-four"
  /** The same with what came since. */
  const everything = (): Obj => {
    const v = sample(all)
    v.server.features.push("runs_on")
    return { ...v, runsOn: sample("runs_on_changed").runsOn }
  }
  const throwsAt = (v: Obj, path: string) => assert.throws(() => writeEvent(v as never), (e) => e instanceof WriteError && e.path === path, path)
  const without = (v: Obj, feature: string) => { v.server.features = v.server.features.filter((f: string) => f !== feature) }
  test("each part: announced without it, and there without being announced", () => {
    let n = 0
    for (const part of Object.values(SNAPSHOT_PARTS).flat()) {
      const missing = everything()
      delete missing[part]
      throwsAt(missing, `$.${part}`)
      const v = sample("snapshot~places")
      // One that announces as little as can be, with this part put in.
      v.server.features = []
      for (const p of Object.values(SNAPSHOT_PARTS).flat()) delete v[p]
      v.settings = { allowedFolders: [] }
      assert.ok(writeEvent(v as never))
      throwsAt({ ...v, [part]: everything()[part] }, `$.${part}`)
      n++
    }
    assert.equal(n, 9)
  })
  test("each setting the same; what workflows do only while \"always\" is on", () => {
    for (const setting of Object.values(FEATURE_SETTING)) {
      const v = sample(all)
      v.server.features.push("isolated_by_itself", "isolated_internet", "isolated_room")
      v.settings.isolatedInternet = true
      v.settings.isolatedRoom = sample("snapshot~change-seven").settings.isolatedRoom
      v.settings.isolatedNote = "always"
      v.settings.isolatedWorkflows = "ask"
      assert.ok(writeEvent(v as never))
      delete v.settings[setting]
      throwsAt(v, `$.settings.${setting}`)
    }
    const codex = sample(all)
    without(codex, "codex")
    throwsAt(codex, "$.settings.withCodex")
    const note = sample(all)
    note.settings.isolatedNote = "may_offer"
    delete note.settings.isolatedWorkflows
    assert.ok(writeEvent(note as never))
  })
  test("a feature never without the one it stands on; the agents' own questions not without isolated sessions", () => {
    const v = sample("snapshot~places")
    without(v, "isolated_choices")
    delete v.isolatedChoices
    assert.ok(writeEvent(v as never))
    v.server.features.push("isolated_browser")
    throwsAt(v, "$.server.features")
    const none = sample("snapshot")
    none.isolatedAnswers = sample(all).isolatedAnswers
    throwsAt(none, "$.isolatedAnswers")
  })
})
