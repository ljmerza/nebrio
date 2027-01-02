/**
 * The picture: whole units in, whole numbered units out; one not whole is refused, one unchanged isn't sent, and what changes
 * often goes as often as it is shown (PROTOCOL.md §3.2, §3.3, §9).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { WriteError } from "../../codec/src/index.ts"
import { assertSameMeaning, listSamples } from "../../codec/src/testing/index.ts"
import { assertSamePicture, builtServer, FakeTime, mistakes, OWNER, PHONE, sample, session, SESSION, tempStorage, testServer, THIEF, without, type FakeApp, type Json, type TestServer } from "./helpers.ts"

describe("whole units", () => {
  it("a half unit is refused: nothing changes and nothing is sent", () => {
    const s = builtServer()
    const app = s.app().hello()
    const before = s.core.picture.view()
    const p = s.core.picture
    const half: (() => void)[] = [
      () => p.setSession(without(session("s-half"), "state") as never),
      () => p.setServer(without(before.server as never, "name") as never),
      () => p.setActivity(before.sessions[0].id, { nonsense: true } as never),
      () => p.setDevices([{ deviceId: "d" }] as never),
      () => p.setCompanions([{ program: "copilot" }] as never),
      () => p.setAccounts([{}] as never),
      () => p.setSchedules([], -1),
    ]
    for (const put of half) assert.throws(put, WriteError)
    assert.deepEqual(p.view(), before)
    assert.equal(app.events.length, 1)
  })

  it("a field the contract lacks is refused, and the error names the place without the value", () => {
    const s = builtServer()
    const provider = { ...s.core.picture.view().providers![0], key: "sk-secret" }
    assert.throws(() => s.core.picture.setProviders([provider]), (e) => e instanceof WriteError && !e.message.includes("sk-secret"))
  })

  it("a unit that hasn't changed isn't sent again", () => {
    const s = builtServer()
    const app = s.app().hello()
    const p = s.core.picture
    const v = p.view()
    p.setServer(v.server)
    p.setSettings(v.settings, "Priya's phone")
    p.setDevices(v.devices)
    p.setAppOffer(v.appOffer)
    p.setAgent(v.agents[0])
    p.setSignIn(v.signIn)
    p.setProviders(v.providers!)
    p.setServerLog(v.serverLog!)
    p.setServerUpdate(v.serverUpdate!)
    p.setSchedules(v.schedules!)
    p.setSealedStatus(v.sealedStatus!)
    p.setSealedLine(v.sealedLine!)
    p.setAccounts(v.accounts!)
    p.setSpeech(v.speech!)
    p.setIsolatedChoices(v.isolatedChoices!)
    p.setIsolatedAnswers(v.isolatedAnswers!)
    p.setCompanions(v.companions!)
    p.setRunsOn(v.runsOn!)
    p.setToolServerSignIn(v.toolServerSignIn!)
    p.syncSessions(v.sessions, () => ({ why: "ended" }))
    assert.equal(app.events.length, 1)
  })

  it("what a handler was given stays as it is: a view is a copy that can't be changed", () => {
    const s = testServer()
    const v = s.core.picture.view()
    assert.throws(() => void ((v.settings as unknown as Json).allowedFolders = []), TypeError)
  })
})

describe("every sample of an event, put in and sent out, means the same", () => {
  const put: Record<string, (s: TestServer, e: Json) => void> = {
    server_changed: (s, e) => {
      s.core.picture.setServer(e.server as never)
      s.notices.push(...((e.notices ?? []) as never[]))
      s.core.noticesFound()
    },
    settings_changed: (s, e) => s.core.picture.setSettings(e.settings as never, e.changedBy as string),
    devices_changed: (s, e) => {
      const plain = (d: unknown) => without(d as Json, "thisDevice") as never
      s.core.picture.setDevices((e.devices as Json[]).map(plain), e.paired ? plain(e.paired) : undefined)
    },
    app_offer_changed: (s, e) => s.core.picture.setAppOffer(e.appOffer as never),
    server_update_changed: (s, e) => s.core.picture.setServerUpdate(e.serverUpdate as never),
    server_log_changed: (s, e) => s.core.picture.setServerLog(e.serverLog as never),
    session_changed: (s, e) => s.core.picture.setSession(e.session as never),
    session_gone: (s, e) => {
      s.core.picture.setSession(session(e.sessionId as string))
      s.core.picture.removeSession(e.sessionId as string, without(e, "type", "seq", "sessionId") as never)
    },
    session_activity: (s, e) => {
      if (!s.core.picture.listed(e.sessionId as string)) s.core.picture.setSession(session(e.sessionId as string))
      s.core.picture.setActivity(e.sessionId as string, e.activity as never)
    },
    agent_changed: (s, e) => s.core.picture.setAgent(e.agent as never),
    providers_changed: (s, e) => s.core.picture.setProviders(e.providers as never),
    signin_changed: (s, e) => s.core.picture.setSignIn(e.signIn as never),
    schedules_changed: (s, e) => s.core.picture.setSchedules(e.schedules as never, e.lost as number | undefined),
    sealed_status_changed: (s, e) => s.core.picture.setSealedStatus(e.status as never),
    sealed_line_changed: (s, e) => s.core.picture.setSealedLine(e.line as never),
    accounts_changed: (s, e) => s.core.picture.setAccounts(e.accounts as never, e.changedBy as string),
    speech_changed: (s, e) => s.core.picture.setSpeech(e.speech as never),
    isolated_choices_changed: (s, e) => s.core.picture.setIsolatedChoices(e.choices as never, e.changedBy as string),
    isolated_answers_changed: (s, e) => s.core.picture.setIsolatedAnswers(e.answers as never, e.changedBy as string),
    companions_changed: (s, e) => s.core.picture.setCompanions(e.companions as never),
    runs_on_changed: (s, e) => s.core.picture.setRunsOn(e.runsOn as never, e.changedBy as string),
    toolserver_signin_changed: (s, e) => s.core.picture.setToolServerSignIn(e.signIn as never),
  }
  for (const type of ["ask_settled", "message_returned", "setup_files_changed", "side_answer"]) put[type] = (s, e) => s.core.tell(without(e, "seq") as never)

  const putAndSent = (s: TestServer, app: FakeApp, e: Json) => (put[e.type as string](s, e), JSON.stringify(app.events.at(-1)))

  const infos = listSamples().filter((x) => x.sender === "server" && put[x.message] !== undefined)
  it("there is a way in for every event the contract has, but those of one connection's own", () => {
    const all = new Set(listSamples().filter((x) => x.sender === "server" && !x.message.includes(".") && !["answer", "snapshot", "tick"].includes(x.message)).map((x) => x.message))
    assert.deepEqual([...all].filter((m) => !put[m]).sort(), ["changes_changed", "chat_update"])
  })

  for (const info of infos) {
    const unknown = info.variant?.includes("unknown") ?? false
    it(`${info.name}${unknown ? " (what the contract lacks is never sent)" : ""}`, async () => {
      const s = builtServer()
      const app = s.app().hello().alive(s.time)
      const e = sample(info.name)
      if (info.name === "sealed_status_changed~unknown-extras") return assert.ok(!putAndSent(s, app, e).includes('"disk":1000'), "what stands beside the unit has no way in")
      if (info.name === "server_changed~unknown-notice") {
        put[info.message](s, e)
        assert.ok(!app.socket.sent.join().includes("moved_house"))
        return assert.deepEqual(s.problems, [{ kind: "notice_unwritable", path: "$.notices[0].kind", reason: (s.problems[0] as { reason: string }).reason }])
      }
      if (unknown) {
        assert.throws(() => put[info.message](s, e), WriteError)
        assert.equal(app.events.length, 1)
        return
      }
      put[info.message](s, e)
      await s.time.advance(60_000)
      assertSamePicture(s, app)
      const got = app.of(info.message).at(-1)
      if (got === undefined) return // it is what the server began with, and rightly not sent again
      // The features are the core's own to say.
      const bare = (x: Json) => (x.server ? { ...without(x, "seq"), server: without(x.server as Json, "features") } : without(x, "seq"))
      assertSameMeaning(bare(got), bare(e))
    })
  }
  it("nearly all of them were sent as events", () => assert.ok(infos.length > 180, `${infos.length}`))
})

describe("how often", () => {
  const base = (s: TestServer) => s.core.picture.view().sessions[0] as unknown as Json
  const sent = (app: FakeApp, type = "session_changed") => app.of(type).length

  it("a session's turn, last activity and working word at most once a second, the latest; anything else at once, taking along what waited", async () => {
    const s = testServer()
    const app = s.app().hello()
    const b = base(s)
    const at = (n: number, more: Json = {}) => s.core.picture.setSession({ ...b, stirredAt: (b.stirredAt as number) + n, ...more } as never)
    await s.time.advance(1_000)
    for (let i = 1; i < 10; i++) at(i)
    assert.equal(sent(app), 1, "the first in a while goes at once")
    await s.time.advance(999)
    assert.equal(sent(app), 1)
    await s.time.advance(1)
    assert.equal((app.of("session_changed")[1].session as Json).stirredAt, (b.stirredAt as number) + 9)
    at(20)
    at(21, { refusedCalls: 3 })
    assert.equal(sent(app), 3)
    await s.time.advance(5_000)
    assert.equal(sent(app), 3, "nothing was left waiting")
    assertSamePicture(s, app)
  })

  it("a session's facts of its repository alone every 30 s, its working time alone once a minute; the shorter wait takes the other along", async () => {
    const s = testServer()
    const app = s.app().hello().alive(s.time)
    const b = sample("session_changed~owner-shell").session as Json
    const put = (added: number, agentSeconds: number) => s.core.picture.setSession({ ...b, repo: { ...(b.repo as Json), uncommittedLines: { added, removed: 0 } }, agentSeconds } as never)
    put(0, 100)
    const n = sent(app)
    put(1, 100)
    assert.equal(sent(app), n)
    await s.time.advance(29_999)
    put(2, 130)
    assert.equal(sent(app), n)
    await s.time.advance(1)
    assert.equal(sent(app), n + 1, "with the repository's, the working time goes along")
    put(2, 150)
    await s.time.advance(59_999)
    assert.equal(sent(app), n + 1)
    await s.time.advance(1)
    assert.equal(sent(app), n + 2)
    assertSamePicture(s, app)
  })

  const withCalls = (running: number | undefined) => session(SESSION, running === undefined ? {} : { callsOut: { running, background: 0 } })
  const calls = (app: FakeApp) => app.of("session_changed").map((e) => ((e.session as Json).callsOut as Json | undefined)?.running)

  it("TS-100: running calls at most once a second, but their fall to none at once, also while a rise waits or when they can't be told any more", async () => {
    for (const none of [0, undefined]) {
      const s = testServer()
      s.core.picture.setSession(withCalls(1))
      const app = s.app().hello()
      for (let i = 2; i < 5; i++) s.core.picture.setSession(withCalls(i))
      assert.deepEqual(calls(app), [])
      s.core.picture.setSession(withCalls(none))
      assert.deepEqual([calls(app), s.core.picture.waiting()], [[none], 0])
      s.core.picture.setSession(withCalls(1))
      s.core.picture.setSession(withCalls(0))
      await s.time.advance(5_000)
      if (none === 0) assert.deepEqual(calls(app), [0], "one that began and ended within the second is never shown")
      assertSamePicture(s, app)
    }
  })

  /** At work for what it waits for, `builders` of them, or at rest; `more`: what else is said. */
  const waits = (builders: number, more: Json = {}, because = "set_going") => session(SESSION, {
    state: builders > 0 ? { kind: "under_way", because } : { kind: "at_rest", outcome: "done" },
    awaited: { counted: builders > 0 ? [{ kind: "agent_program", count: builders }] : [], alsoRuns: [], ended: 0, endedBadly: 0, ...more },
  })
  const waited = (app: FakeApp) => app.of("session_changed").map((e) => {
    const { state, awaited } = e.session as { state: Json; awaited?: { counted: { count: number }[] } }
    return [state.kind, awaited && awaited.counted.reduce((n, c) => n + c.count, 0)]
  })

  it("TS-143: what a session waits for at most once a second, the latest; its fall to nothing at once, in one event with the state", async () => {
    const s = testServer()
    s.core.picture.setSession(waits(12))
    const app = s.app().hello()
    for (let n = 11; n > 6; n--) s.core.picture.setSession(waits(n))
    assert.deepEqual(waited(app), [])
    await s.time.advance(999)
    assert.deepEqual(waited(app), [])
    await s.time.advance(1)
    assert.deepEqual(waited(app), [["under_way", 7]])
    s.core.picture.setSession(waits(1))
    s.core.picture.setSession(waits(0, { alsoRuns: [{ kind: "command", count: 1 }], ended: 12, endedBadly: 2 }))
    assert.deepEqual([waited(app).slice(1), s.core.picture.waiting()], [[["at_rest", 0]], 0])
    await s.time.advance(5_000)
    assert.equal(sent(app), 2, "told once")
    assertSamePicture(s, app)
  })

  it("while its own turn runs, or in the moment before it is called done: the fall to nothing at once too, and when it can't be told any more", async () => {
    for (const because of ["main", "set_going"]) for (const awaited of [{ counted: [], alsoRuns: [], ended: 0, endedBadly: 0 }, undefined]) {
      const s = testServer()
      const none = { ...(waits(1, {}, because) as Json), awaited } as never
      s.core.picture.setSession(waits(4, {}, because))
      const app = s.app().hello()
      s.core.picture.setSession(waits(5, {}, because))
      s.core.picture.setSession(none)
      assert.deepEqual([waited(app), s.core.picture.waiting()], [[["under_way", awaited && 0]], 0])
      s.core.picture.setSession(waits(1, {}, because))
      s.core.picture.setSession(none)
      await s.time.advance(5_000)
      assert.equal(sent(app), 1, "one that began and ended within the second is never shown")
      assertSamePicture(s, app)
    }
  })

  it("TS-140: a script that begins and ends a thousand pieces of work makes one event a second, though the kinds counted change with each", async () => {
    const s = testServer()
    const put = (counted: Json[], because: string, state: Json = {}) => s.core.picture.setSession(session(SESSION, { state: { kind: "under_way", because, ...state }, awaited: { counted, alsoRuns: [], ended: 0, endedBadly: 0 } }))
    const helper = { kind: "helper", count: 1 }
    put([helper], "helpers")
    const app = s.app().hello()
    await s.time.advance(1_000)
    for (let n = 0; n < 1_000; n++) {
      if (n % 2) put([helper], "helpers")
      else put([helper, { kind: "announced", count: 1 + (n % 50) }], "set_going")
      await s.time.advance(10)
    }
    assert.ok(sent(app) >= 5 && sent(app) <= 11, `${sent(app)} in ten seconds`)
    const n = sent(app)
    put([helper], "main")
    put([helper], "helpers")
    assert.equal(sent(app), n + 2, "its own turn beginning and ending is told at once")
    await s.time.advance(1_000)
    assertSamePicture(s, app)
  })

  it("after a start: a session at work of which isn't known yet what it waits for stays so in the snapshot, with nothing said of it; then all is told in one event", () => {
    const s = testServer()
    s.core.picture.setSession({ ...(waits(3) as Json), awaited: undefined } as never)
    const app = s.app().hello()
    const there = (app.snapshot!.sessions as Json[]).find((x) => x.id === SESSION)!
    assert.deepEqual([there.state, "awaited" in there], [{ kind: "under_way", because: "set_going" }, false])
    s.core.picture.setSession(waits(0))
    assert.deepEqual(waited(app), [["at_rest", 0]])
  })

  it("TS-143: a session at rest that still waits for something is a mistake of its owner: refused, and nothing is sent", () => {
    const s = testServer()
    const app = s.app().hello()
    assert.throws(() => s.core.picture.setSession({ ...(waits(1) as Json), state: { kind: "at_rest", outcome: "done" } } as never), WriteError)
    assert.equal(app.events.length, 1)
  })

  it("activity at most once a second for each session, a newer replacing an older; one session's doesn't hold back another's", async () => {
    const s = testServer()
    const app = s.app().hello()
    const activity = sample("session_activity").activity as Json
    const [a, b] = s.core.picture.view().sessions.map((x) => x.id)
    await s.time.advance(1_000)
    const put = (id: string, since: number) => s.core.picture.setActivity(id, { ...activity, helpers: Array.from({ length: since }, () => (activity.helpers as Json[])[0]) } as never)
    for (let i = 0; i < 5; i++) put(a, i)
    put(b, 1)
    assert.deepEqual(app.of("session_activity").map((e) => e.sessionId), [a, b])
    await s.time.advance(1_000)
    assert.deepEqual(app.of("session_activity").map((e) => e.sessionId), [a, b, a])
    assertSamePicture(s, app)
  })

  it("the battery, and devices that come and go, are news for once a minute; a pairing, or anything else in the same unit, is news right away", async () => {
    const s = testServer()
    const app = s.app().hello().alive(s.time)
    const v = s.core.picture.view()
    const battery = (percent: number) => ({ ...v.server, battery: { kind: "reading", percent, power: "on_battery", readAt: 1 } }) as never
    await s.time.advance(60_000)
    for (const p of [50, 49, 48]) s.core.picture.setServer(battery(p))
    for (const on of [true, false, true]) s.core.picture.setDevices(v.devices.map((d) => ({ ...d, connectedNow: on })))
    assert.deepEqual([sent(app, "server_changed"), sent(app, "devices_changed")], [1, 1])
    await s.time.advance(59_999)
    assert.deepEqual([sent(app, "server_changed"), sent(app, "devices_changed")], [1, 1])
    await s.time.advance(1)
    assert.equal(((app.view().server as Json).battery as Json).percent, 48)
    s.core.picture.setServer({ ...(battery(47) as Json), name: "attic" } as never)
    assert.equal(sent(app, "server_changed"), 3)
    const n = sent(app, "devices_changed")
    const tablet = { deviceId: "dev-e5e5e5", name: "Priya's tablet", model: "Larkspur Slate", platform: "android" as const, pairedAt: 1, connectedNow: true }
    s.core.picture.setDevices([...v.devices, tablet], tablet)
    assert.equal(sent(app, "devices_changed"), n + 1)
    assertSamePicture(s, app)
  })

  it("what is being fetched for speech, and how far an image has come, at most once a second; how it ends at once", async () => {
    const s = builtServer()
    const app = s.app().hello()
    const speech = sample("speech_changed~fetching").speech as Json
    const status = sample("sealed_status_changed~one-image-building").status as { images: Json[] }
    const building = status.images.findIndex((i) => i.state === "building")
    const step = (n: number) => {
      s.core.picture.setSpeech({ ...speech, checkedAt: 1 + n, state: { ...(speech.state as Json), got: n } } as never)
      const images = structuredClone(status.images)
      images[building].progress = { step: n, of: 50, says: `step ${n}` }
      s.core.picture.setSealedStatus({ ...status, images } as never)
    }
    for (let i = 1; i <= 20; i++) step(i)
    assert.deepEqual([sent(app, "speech_changed"), sent(app, "sealed_status_changed")], [1, 1], "that it began goes at once")
    await s.time.advance(1_000)
    assert.deepEqual([sent(app, "speech_changed"), sent(app, "sealed_status_changed")], [2, 2])
    step(30)
    s.core.picture.setSpeech(sample("speech_changed~wrong-file").speech as never)
    s.core.picture.setSealedStatus(sample("sealed_status_changed~image-failed").status as never)
    assert.deepEqual([sent(app, "speech_changed"), sent(app, "sealed_status_changed")], [3, 3])
    await s.time.advance(5_000)
    assert.deepEqual([sent(app, "speech_changed"), sent(app, "sealed_status_changed")], [3, 3])
    assertSamePicture(s, app)
  })

  it("TS-3: the line of waiting sessions at every change, however quick: no place in it is shown late", () => {
    const s = builtServer()
    const app = s.app().hello()
    const line = sample("sealed_line_changed~empty").line as Json
    for (let running = 1; running < 9; running++) s.core.picture.setSealedLine({ ...line, running } as never)
    assert.deepEqual(app.of("sealed_line_changed").map((e) => (e.line as Json).running), [1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe("what each reader gets of its own", () => {
  it("`thisDevice` in the list and in the notice of a pairing", () => {
    const s = testServer()
    const [a, b] = [s.app(PHONE).hello(), s.app(THIEF).hello()]
    const v = s.core.picture.view()
    const again = v.devices.find((d) => d.deviceId === THIEF)!
    s.core.picture.setDevices(v.devices, again)
    const mine = (app: FakeApp) => (app.events.at(-1)!.devices as Json[]).filter((d) => d.thisDevice).map((d) => d.deviceId)
    assert.deepEqual([mine(a), mine(b)], [[PHONE], [THIEF]])
    assert.deepEqual([a, b].map((x) => (x.events.at(-1)!.paired as Json).thisDevice), [false, true])
  })

  it("TS-19: whose change it was goes with that one event alone, and is in no snapshot", () => {
    const s = builtServer()
    const app = s.app().hello()
    const choices = sample("isolated_choices_changed").choices as Json
    for (const [i, by] of ["A phone", undefined, "Another"].entries()) s.core.picture.setIsolatedChoices({ ...choices, revision: `ch-x${i}` } as never, by)
    assert.deepEqual(app.of("isolated_choices_changed").map((e) => e.changedBy), ["A phone", undefined, "Another"])
    s.core.picture.setSettings({ ...s.core.picture.view().settings, allowedFolders: [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] }, "A phone")
    assert.equal(app.events.at(-1)!.changedBy, "A phone")
    assert.ok(!s.app().hello().socket.sent[0].includes("changedBy"))
  })
})

describe("sessions leaving", () => {
  it("one that goes takes its activity along, and what waited about it is dropped", async () => {
    const s = testServer()
    const app = s.app().hello()
    const v = s.core.picture.view()
    const id = Object.keys(v.activity)[0]
    const b = v.sessions.find((x) => x.id === id)!
    s.core.picture.setSession({ ...b, stirredAt: b.stirredAt + 5 })
    s.core.picture.setSession({ ...b, stirredAt: b.stirredAt + 6 })
    const moved = { to: "s-next", how: "cleared" as const, old: "still_there" as const, at: 1 }
    assert.equal(s.core.picture.removeSession(id, { why: "moved", moved }), true)
    assert.equal(s.core.picture.removeSession(id, { why: "ended" }), false)
    assert.equal(s.core.picture.setActivity(id, sample("session_activity").activity as never), false)
    await s.time.advance(2_000)
    assert.deepEqual([app.events.at(-1)!.type, app.events.at(-1)!.moved], ["session_gone", moved])
    assertSamePicture(s, app)
  })

  it("a list built anew takes off what isn't in it", () => {
    const s = testServer()
    const app = s.app().hello()
    const [a, b, ...gone] = s.core.picture.view().sessions
    s.core.picture.syncSessions([a, b, session("s-fresh")], () => ({ why: "ended" }))
    assert.deepEqual(app.of("session_gone").map((e) => e.sessionId), gone.map((x) => x.id))
    assert.deepEqual((app.view().sessions as Json[]).map((x) => x.id), [a.id, b.id, "s-fresh"])
    assertSamePicture(s, app)
  })
})

describe("news", () => {
  it("goes to every connection in its place; a device is never told that it was itself, and no unit goes this way", () => {
    const s = testServer()
    const apps = [s.app().hello(), s.app(OWNER).hello()]
    const settled = without(sample("ask_settled"), "seq")
    s.core.tell(settled as never)
    for (const app of apps) assert.deepEqual([app.events.length, app.gap, app.events[1].type], [2, false, "ask_settled"])
    assert.throws(() => s.core.tell({ ...settled, settled: { outcome: "refused", by: "this_device", at: 1 } } as never), WriteError)
    for (const unit of ["changes_changed", "chat_update", "session_changed"]) assert.throws(() => s.core.tell(without(sample(unit), "seq") as never), WriteError, unit)
    assert.equal(apps[0].events.length, 2)
  })
})

describe("schedules that were lost with a damaged list", () => {
  const scheduling = () => {
    const s = testServer()
    s.core.offer("scheduled_messages")
    return s
  }

  for (const variant of ["lost", "lost-uncounted"]) {
    it(`schedules_changed~${variant}: said before anybody was connected, each device hears it once, after its snapshot`, () => {
      const e = sample(`schedules_changed~${variant}`)
      const s = scheduling()
      s.core.picture.setSchedules(e.schedules as never, e.lost as number)
      for (const id of [PHONE, OWNER]) {
        const app = s.app(id).hello()
        if (e.lost === undefined) return assert.equal(app.events.length, 1)
        assert.deepEqual(app.events.map((x) => x.type), ["snapshot", "schedules_changed"])
        assertSameMeaning(without(app.events[1], "seq"), without(e, "seq"))
        app.socket.drop()
        assert.equal(s.app(id).hello().events.length, 1)
      }
    })
  }

  it("those connected hear it too, though their list is the same; later changes don't say it again", () => {
    const s = scheduling()
    s.core.picture.setSchedules([])
    const app = s.app().hello()
    s.core.picture.setSchedules([], 2)
    s.core.picture.setSchedules([], 2)
    s.core.picture.setSchedules(sample("schedules_changed").schedules as never)
    assert.deepEqual(app.of("schedules_changed").map((e) => e.lost), [2, undefined])
    assertSamePicture(s, app)
  })
})

it("TS-6: a removed device isn't told of lost schedules while its connection is still open; paired again it hears of them as any new one does", () => {
  const s = testServer()
  s.core.offer("scheduled_messages")
  const [thief, owner] = [s.app(THIEF).hello(), s.app(OWNER).hello()]
  const lost = (app: FakeApp) => app.of("schedules_changed").flatMap((e) => (e.lost === undefined ? [] : [e.lost]))
  const all = s.core.picture.view().devices
  s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
  s.core.picture.setSchedules([], 3)
  assert.deepEqual([lost(thief), lost(owner)], [[], [3]])
  s.core.picture.setDevices(all)
  assert.deepEqual(lost(s.app(THIEF).hello()), [3])
  s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
  s.core.picture.setDevices(all)
  assert.deepEqual([lost(s.app(THIEF).hello()), lost(s.app(OWNER).hello())], [[3], []])
})

it("schedules that were lost are told once their feature is announced, and not before", () => {
  const s = testServer()
  const app = s.app().hello()
  s.core.picture.setSchedules([], 2)
  assert.equal(app.events.length, 1)
  s.core.offer("scheduled_messages")
  assert.deepEqual(app.events.slice(1).map((e) => [e.type, e.lost]), [["server_changed", undefined], ["schedules_changed", undefined], ["schedules_changed", 2]])
  assertSamePicture(s, app)
})

describe("what the server found in its own files (PROTOCOL.md §3.3, SAFETY.md NS-10)", () => {
  const notice = (n: number) => ({ kind: "set_aside" as const, says: `File ${n} couldn't be read and was set aside.`, at: n })
  const heard = (...apps: FakeApp[]) => apps.map((a) => a.of("server_changed").flatMap((e) => ((e.notices ?? []) as { at: number }[]).map((n) => n.at)))

  it("NS-10: goes once to each device, right after the first snapshot it gets, beside the facts as they are, whichever of its connections comes first", () => {
    const s = testServer()
    s.notices.push(...(sample("server_changed~changed-outside").notices as never[]))
    for (const id of [PHONE, OWNER]) {
      const [app, second] = [s.app(id).hello(), s.app(id).hello()]
      assert.deepEqual(app.events.map((e) => [e.seq, e.type]), [[1, "snapshot"], [2, "server_changed"]])
      assert.deepEqual([app.events[1].notices, app.events[1].server], [s.notices, app.snapshot!.server])
      app.socket.drop()
      assert.deepEqual([second.events.length, s.app(id).hello().events.length], [1, 1])
      assertSamePicture(s, second)
    }
  })

  it("before the word of lost schedules, which isn't of the facts", () => {
    const s = testServer()
    s.core.offer("scheduled_messages")
    s.core.picture.setSchedules([], 2)
    s.notices.push(notice(1))
    assert.deepEqual(s.app().hello().events.map((e) => e.type), ["snapshot", "server_changed", "schedules_changed"])
  })

  it("found while it runs: whoever is connected hears it at once, the others after their next snapshot, nobody what they had", () => {
    const s = testServer()
    s.notices.push(notice(1))
    const phone = s.app().hello()
    s.notices.push(notice(2))
    s.core.noticesFound()
    s.core.noticesFound()
    assert.deepEqual(heard(phone, s.app(OWNER).hello()), [[1, 2], [1, 2]])
  })

  it("from the storage itself: files lost before the start go in several events in its order; one lost meanwhile is told by `notify`", async (t) => {
    const time = new FakeTime()
    const box: { core?: TestServer["core"] } = {}
    const st = await tempStorage(time, undefined, () => box.core?.noticesFound())
    t.after(st.remove)
    await st.storage.idle()
    const lost = ["session-providers", "schedules", "sealed-line", "kept-messages", "providers", "redirects", "sessions-state", "refused-calls", "continuations", "accounts", "session-use", "upkeep", "turned-calls", "remembered"]
    for (const f of lost) await writeFile(join(st.root, `${f}.json`), "{", { mode: 0o600 })
    const storage = await st.reopen()
    const s = testServer({ time, notices: () => storage.notices() })
    box.core = s.core
    const app = s.app().hello()
    const told = () => app.of("server_changed").flatMap((e) => (e.notices ?? []) as Json[])
    assert.ok(storage.notices().length > 10, `${storage.notices().length}`)
    assert.deepEqual([told(), (app.of("server_changed")[0].notices as Json[]).length], [[...storage.notices()], 10])
    const before = told().length
    // Read only when somebody asks for it, so found only now.
    await storage.paidThrough(SESSION)
    assert.deepEqual([told().length, told()], [before + 1, [...storage.notices()]])
    assert.deepEqual(mistakes(s), [])
  })

  it("what holds no more isn't told to who hasn't heard it", () => {
    const s = testServer()
    s.notices.push(notice(1), notice(2))
    s.notices.shift()
    assert.deepEqual(heard(s.app().hello()), [[2]])
  })

  it("more than ten go in further events, in order, and none is left out", () => {
    const s = testServer()
    for (let i = 0; i < 23; i++) s.notices.push(notice(i))
    const app = s.app().hello()
    assert.deepEqual(app.of("server_changed").map((e) => (e.notices as Json[]).length), [10, 10, 3])
    assert.deepEqual(heard(app), [Array.from({ length: 23 }, (_, i) => i)])
    assert.equal(app.gap, false)
  })

  it("one the contract wouldn't carry keeps back no other and closes nothing; the log says it once, without its words", () => {
    const s = testServer()
    s.notices.push(notice(1), { ...notice(2), says: "secret".repeat(100) }, notice(3))
    const apps = [s.app().hello(), s.app(OWNER).hello()]
    assert.deepEqual([heard(...apps), apps.map((a) => a.open)], [[[1, 3], [1, 3]], [true, true]])
    assert.deepEqual([s.problems.map((p) => p.kind), JSON.stringify(s.problems).includes("secret")], [["notice_unwritable"], false])
  })

  it("a connection that ended before it was told hasn't told its device", () => {
    const s = testServer()
    const app = s.app()
    s.notices.push(notice(1))
    // It falls behind with this very event, which never arrives.
    app.lose = (f) => f.type === "server_changed" && (app.socket.queued = 9 * 1024 * 1024) > 0
    app.hello()
    assert.deepEqual([app.events.length, app.socket.closedWith], [1, 4120])
    assert.deepEqual(heard(s.app().hello()), [[1]])
  })

  it("TS-6: a removed device hears no more of it; paired again, it begins anew", () => {
    const s = testServer()
    s.notices.push(notice(1))
    const app = s.app(THIEF).hello()
    const all = s.core.picture.view().devices
    s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
    s.notices.push(notice(2))
    s.core.noticesFound()
    assert.deepEqual(heard(app), [[1]])
    s.core.picture.setDevices(all)
    assert.deepEqual(heard(s.app(THIEF).hello()), [[1, 2]])
  })
})

it("a session that left takes what it was doing with it: one that comes back under its id begins without", async () => {
  const s = builtServer()
  const app = s.app().hello()
  s.core.picture.setSession(session("x"))
  s.core.picture.setActivity("x", sample("session_activity").activity as never)
  s.core.picture.removeSession("x", { why: "ended" })
  s.core.picture.setSession(session("x"))
  assert.equal(s.core.picture.view().activity.x, undefined)
  assertSamePicture(s, app)
  assertSamePicture(s, s.app().hello())
})
