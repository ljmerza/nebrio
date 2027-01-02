/**
 * Features (PROTOCOL.md §7, §11.17): a word is announced only when all of it is there, and what isn't announced isn't served.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { EVENT_FEATURE, REQUEST_FEATURE, REQUEST_TYPES, type Feature, type RequestType } from "../../codec/src/index.ts"
import { FEATURES } from "../../../contract/ts/connection.ts"
import { assertSamePicture, builtServer, Calls, causeOf, fieldsOf, pictureOf, refusedOf, sample, handlersThatRecord, testServer, wholePicture, without, type Json, type TestServer } from "./helpers.ts"

const announced = (s: TestServer) => s.core.picture.view().server.features as string[]
const requestsOf = (feature: Feature) => REQUEST_TYPES.filter((t) => (REQUEST_FEATURE as Partial<Record<RequestType, Feature>>)[t] === feature)
const PARTS: Partial<Record<Feature, string[]>> = {
  self_update: ["serverUpdate"], server_log: ["serverLog"], providers: ["providers"], agent_setup: ["toolServerSignIn"], scheduled_messages: ["schedules"], sealed: ["sealedStatus", "sealedLine"],
  isolated_choices: ["isolatedChoices"], copilot: ["companions"], runs_on: ["runsOn"],
}
const SETTING: Partial<Record<Feature, string>> = { continue_after_signin: "continueAfterSignIn", codex: "withCodex", sealed: "sealed", sealed_less: "agentsNoInternet", isolated_by_itself: "isolatedWorkflows", isolated_internet: "isolatedInternet", isolated_room: "isolatedRoom" }
const STANDS_ON: Partial<Record<Feature, Feature>> = {
  sealed_less: "sealed", isolated_choices: "sealed_less", isolated_push: "sealed", isolated_kept: "sealed", isolated_browser: "isolated_choices", isolated_by_itself: "sealed", isolated_internet: "sealed_less", isolated_room: "sealed",
}

describe("announcing", () => {
  it("a server with everything announces every word, in the contract's order; one that offers none announces none", () => {
    assert.deepEqual(announced(builtServer()), [...FEATURES])
    assert.deepEqual(announced(testServer({ initial: wholePicture(), handlers: handlersThatRecord() })), [])
  })

  for (const feature of FEATURES) {
    const parts = PARTS[feature] ?? []
    const setting = SETTING[feature]
    const requests = requestsOf(feature)
    it(`${feature}: only when offered, and not without ${[...requests, ...parts.map((p) => `its part ${p}`), setting && `its setting ${setting}`, STANDS_ON[feature]].filter(Boolean).join(", ") || "anything else"}`, () => {
      const picture = wholePicture()
      const make = (o: { without?: RequestType; part?: string; setting?: boolean; below?: boolean }) => {
        const settings = o.setting === false ? without(picture.settings as never, setting!, ...(setting === "sealed" ? ["sealedCommand"] : [])) : picture.settings
        const initial = { ...(o.part ? without(picture as never, o.part) : picture), settings } as never
        const s = testServer({ initial, handlers: handlersThatRecord(REQUEST_TYPES.filter((t) => t !== o.without)) })
        s.core.offer(...FEATURES.filter((f) => o.below !== false || f !== STANDS_ON[feature]))
        return { on: announced(s).includes(feature), missing: s.core.features().waiting.find((w) => w.feature === feature)?.missing }
      }
      assert.deepEqual(make({}), { on: true, missing: undefined })
      assert.ok(!announced(builtServer({ withhold: [feature] })).includes(feature), "held back")
      for (const t of requests) assert.deepEqual(make({ without: t }), { on: false, missing: [`request:${t}`] })
      for (const part of parts) assert.deepEqual(make({ part }), { on: false, missing: [`part:${part}`] })
      if (setting) assert.deepEqual(make({ setting: false }), { on: false, missing: [`setting:${setting}`] })
      if (STANDS_ON[feature]) assert.deepEqual(make({ below: false }), { on: false, missing: ["feature"] })
    })
  }

  it("a setting goes with its feature: withheld until that is announced, then right after the word, and taken away with it; what was put stays known", () => {
    const whole = wholePicture()
    for (const [feature, setting] of Object.entries(SETTING) as [Feature, string][]) {
      const s = builtServer({ withhold: [feature] })
      const app = s.app().hello()
      assert.ok(!(setting in (app.snapshot!.settings as Json)), setting)
      s.core.picture.setSettings({ ...whole.settings, allowedFolders: whole.settings.allowedFolders.length === 0 ? [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] : [] }, "A phone")
      assert.deepEqual([app.events.length, app.events[1].changedBy, setting in (app.events[1].settings as Json)], [2, "A phone", false])
      s.core.offer(feature)
      assert.deepEqual(app.events.slice(2, 4).map((e) => e.type), ["server_changed", "settings_changed"], feature)
      assert.deepEqual((app.view().settings as Json)[setting], (whole.settings as unknown as Json)[setting])
      s.core.withdraw(feature)
      assert.ok(!(setting in (app.view().settings as Json)), setting)
      assertSamePicture(s, app)
      assertSamePicture(s, s.app().hello())
    }
  })

  it("a switch that completes its feature still says whose change it was", () => {
    const whole = wholePicture()
    const s = builtServer({ initial: { ...whole, settings: without(whole.settings as never, "withCodex") as never } })
    const app = s.app().hello()
    s.core.picture.setSettings(whole.settings, "A phone")
    assert.deepEqual(app.events.slice(1).map((e) => [e.type, e.changedBy]), [["server_changed", undefined], ["settings_changed", "A phone"]])
    assertSamePicture(s, app)
  })

  it("`isolated_by_itself` stays announced while agents aren't told `always`, when there is nothing to say of workflows (§11.17)", () => {
    const s = builtServer()
    const app = s.app().hello()
    s.core.picture.setSettings({ ...(without(wholePicture().settings as never, "isolatedWorkflows") as Json), isolatedNote: "may_offer" } as never)
    assert.ok(announced(s).includes("isolated_by_itself"))
    assert.deepEqual(app.events.slice(1).map((e) => e.type), ["settings_changed"])
    assertSamePicture(s, s.app().hello())
  })

  it("the questions agents asked for isolated sessions go out only with those, but aren't needed for them", () => {
    const { isolatedAnswers, ...rest } = wholePicture()
    const s = builtServer({ initial: rest })
    assert.ok(announced(s).includes("sealed"))
    const app = s.app().hello()
    s.core.withdraw("sealed")
    s.core.picture.setIsolatedAnswers(isolatedAnswers!)
    assert.equal(app.of("isolated_answers_changed").length, 0)
    s.core.offer("sealed")
    assert.deepEqual(app.view().isolatedAnswers, sample("snapshot~change-four").isolatedAnswers)
    assertSamePicture(s, app)
  })

  it("whatever comes last: the word goes out first, then its part, and the app's picture is right", () => {
    const s = testServer({ initial: { ...wholePicture(), isolatedChoices: undefined }, handlers: handlersThatRecord(REQUEST_TYPES.filter((t) => t !== "sealed.more_time")) })
    const app = s.app().hello()
    s.core.offer("sealed", "sealed_less", "isolated_choices")
    s.core.picture.setIsolatedChoices(sample("isolated_choices_changed").choices as never)
    assert.deepEqual([announced(s), app.view().isolatedChoices], [["sealed", "sealed_less"], undefined])
    s.core.serve(handlersThatRecord(["sealed.more_time"]))
    assert.deepEqual(app.events.slice(-2).map((e) => e.type), ["server_changed", "isolated_choices_changed"])
    assert.deepEqual(announced(s), ["isolated_choices", "sealed", "sealed_less"])
    assertSamePicture(s, app)
  })

  it("what stood on a word that went goes with it, its part too: not in the next snapshot, and not sent again", () => {
    const s = builtServer()
    const app = s.app().hello()
    s.core.withdraw("sealed_less")
    for (const f of ["isolated_browser", "isolated_choices", "sealed_less"]) assert.ok(!announced(s).includes(f), f)
    assert.deepEqual((app.view().server as Json).features, announced(s))
    s.core.picture.setIsolatedChoices(sample("isolated_choices_changed~as-it-begins").choices as never)
    assert.deepEqual([app.of("isolated_choices_changed").length, s.app().hello().snapshot!.isolatedChoices], [0, undefined])
    s.core.offer("sealed_less")
    assert.deepEqual(app.view().isolatedChoices, sample("isolated_choices_changed~as-it-begins").choices, "back again, with what is by now")
    assertSamePicture(s, app)
  })

  it("the features a piece puts with the server's facts count for nothing: they are worked out here", () => {
    const s = testServer()
    s.core.picture.setServer({ ...s.core.picture.view().server, features: [...FEATURES] } as never)
    assert.deepEqual(announced(s), [])
  })
})

describe("what isn't announced isn't there", () => {
  it("every request of a feature is server_too_old until it is announced, and reaches no handler; then it is served", async () => {
    const calls = new Calls()
    const s = builtServer({ calls, withhold: FEATURES })
    const app = s.app().hello()
    const types = Object.keys(REQUEST_FEATURE) as RequestType[]
    for (const type of types) {
      const a = await app.ask(type, fieldsOf(`${type}.request`))
      assert.deepEqual([causeOf(a), refusedOf(a).update, calls.of(type)], ["server_too_old", "server", 0], type)
    }
    s.core.offer(...FEATURES)
    for (const type of types) {
      await app.ask(type, fieldsOf(`${type}.request`))
      assert.equal(calls.of(type), 1, type)
    }
  })

  it("PROTOCOL §11.12: a word in a request that is always served, too: the start of now isn't made with other reach than was asked", async () => {
    const cases: [RequestType, string, Feature][] = [
      ["session.start", "session.start.request~no-internet", "sealed_less"],
      ["session.start", "session.start.request~places", "isolated_choices"],
      ["session.start", "session.start.request~fewer-tools", "isolated_choices"],
      ["session.start", "session.start.request~never-by-itself-with-browser", "isolated_browser"],
      ["schedule.put", "schedule.put.request~start-places", "isolated_choices"],
      ["menu.choose", "menu.choose.request~allow-this-session", "after_turn_prompts"],
      ["settings.change", "settings.change.request~agents-no-internet", "sealed_less"],
      ["settings.change", "settings.change.request~isolated-internet", "isolated_internet"],
      ["session.start", "session.start.request~more-disk", "isolated_room"],
      ["session.pick_up", "session.pick_up.request~without-internet", "isolated_internet"],
    ]
    for (const [type, name, feature] of cases) {
      const calls = new Calls()
      const s = builtServer({ calls, withhold: [feature] })
      const app = s.app().hello()
      assert.deepEqual([causeOf(await app.ask(type, fieldsOf(name))), calls.of(type)], ["server_too_old", 0], name)
      s.core.offer(feature)
      assert.deepEqual([causeOf(await app.ask(type, fieldsOf(name))), calls.of(type)], ["ok", 1], name)
    }
  })

  it("no part of a feature that isn't there is in the snapshot or sent as an event", () => {
    const s = testServer({ initial: { ...pictureOf("snapshot"), ...pictureOf("snapshot~change-four") } })
    const app = s.app().hello()
    s.core.picture.setCompanions(sample("companions_changed~updating").companions as never)
    s.core.picture.setIsolatedChoices(sample("isolated_choices_changed").choices as never)
    for (const part of [...Object.values(PARTS).flat(), "isolatedAnswers"]) assert.equal(app.snapshot![part], undefined, part)
    for (const setting of Object.values(SETTING)) assert.equal((app.snapshot!.settings as Json)[setting], undefined, setting)
    assert.equal(app.events.length, 1)
    // These belong to every server that has them.
    for (const part of ["accounts", "speech"]) assert.ok(app.snapshot![part] !== undefined, part)
    assert.equal(Object.keys(EVENT_FEATURE).length, 9)
  })
})

describe("serving", () => {
  it("a type served twice, or one the protocol lacks, is a mistake, and nothing of that call is taken", async () => {
    const s = testServer({ handlers: handlersThatRecord(["session.stop"]) })
    assert.throws(() => s.core.serve(handlersThatRecord(["session.end", "session.stop"])), /already served/)
    assert.throws(() => s.core.serve({ "no.such": async () => ({ ok: {} }) } as never), /not a request type/)
    s.core.serve(handlersThatRecord(["session.end"]))
  })

  it("one nobody serves is server_too_old, as is one nobody knows", async () => {
    const app = testServer().app().hello()
    assert.equal(causeOf(await app.ask("session.stop", { sessionId: "x" })), "server_too_old")
    assert.equal(causeOf(await app.ask("session.fly", {})), "server_too_old")
  })
})
