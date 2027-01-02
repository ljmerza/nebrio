/**
 * The snapshot: everything every screen needs, taken at one moment, and nothing lost while it is taken (PROTOCOL.md §3.2).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { WriteError } from "../../codec/src/index.ts"
import { FEATURES } from "../../../contract/ts/connection.ts"
import { assertSameMeaning, listSamples, readByName } from "../../codec/src/testing/index.ts"
import { assertSamePicture, builtServer, expectedFor, FakeTime, OWNER, PHONE, pictureOf, sample, session, handlersThatRecord, testServer, type Json, type TestServer } from "./helpers.ts"

describe("the snapshot", () => {
  for (const { name } of listSamples("snapshot").filter((x) => !x.name.includes("unknown"))) {
    it(`${name}: a server with these units opens with exactly the sample`, async () => {
      const want = sample(name)
      const time = new FakeTime()
      await time.advance((want.serverTime as number) - time.now())
      const s = testServer({ time, bootId: want.bootId as string, initial: pictureOf(name), handlers: handlersThatRecord() })
      const server = want.server as { features: string[] }
      s.core.offer(...(server.features as never[]))
      const app = s.app(want.deviceId as string).hello()
      server.features = FEATURES.filter((f) => server.features.includes(f)) // in the order of the contract's list
      assertSameMeaning(app.snapshot, { ...want, server, seq: 1 })
      assert.ok(readByName("snapshot", app.socket.sent[0]), "it reads as an app reads it")
    })
  }

  it("its units stand in the contract's order, all that there are", () => {
    const text = readFileSync(new URL("../../../contract/ts/frames.ts", import.meta.url), "utf8")
    const event = text.slice(text.indexOf("export interface SnapshotEvent"), text.indexOf("const readSnapshot"))
    const declared = [...event.matchAll(/^ {2}([a-zA-Z]+)\??:/gm)].map((m) => m[1])
    const app = builtServer().app().hello()
    const there = Object.keys(app.snapshot!)
    assert.deepEqual([...there].sort(), [...declared, "seq"].sort(), "every unit of the contract is there")
    const written = Object.keys(JSON.parse(app.socket.sent[0]) as Json)
    const needed = [...event.matchAll(/^ {2}([a-zA-Z]+):/gm)].map((m) => m[1]).filter((f) => f !== "type")
    assert.deepEqual(written.filter((f) => needed.includes(f)), needed)
    const more = [...event.matchAll(/^ {2}([a-zA-Z]+)\?:/gm)].map((m) => m[1])
    const reader = text.slice(text.indexOf("const readSnapshot"))
    const order = more.toSorted((a, b) => reader.indexOf(`    ${a}:`) - reader.indexOf(`    ${b}:`))
    assert.deepEqual(written.filter((f) => more.includes(f)), order)
  })

  it("says which device reads it, and marks that one alone", () => {
    const s = testServer()
    for (const id of [PHONE, OWNER]) {
      const app = s.app(id).hello()
      assert.equal(app.snapshot!.deviceId, id)
      assert.deepEqual((app.snapshot!.devices as Json[]).filter((d) => d.thisDevice).map((d) => d.deviceId), [id])
    }
  })

  it("every connection of every device gets the later changes, numbered from 2 and without a gap", () => {
    const s = testServer()
    const apps = [s.app().hello(), s.app().hello(), s.app(OWNER).hello()]
    s.core.picture.setSession(session("s-new"))
    s.core.picture.setSignIn(s.core.picture.view().signIn) // as it was: nothing to say
    s.core.picture.setAppOffer(null)
    s.core.picture.removeSession("s-new", { why: "ended" })
    for (const app of apps) {
      assert.deepEqual(app.events.map((e) => [e.seq, e.type]), [[1, "snapshot"], [2, "session_changed"], [3, "app_offer_changed"], [4, "session_gone"]])
      assertSamePicture(s, app)
    }
  })

  it("after a gap a new one replaces everything: an ask settled meanwhile is simply not in it", () => {
    const s = testServer()
    const asked = s.core.picture.view().sessions.find((x) => x.asks.length > 0)!
    const app = s.app().hello()
    app.socket.drop()
    s.core.picture.setSession({ ...asked, asks: [] })
    const again = s.app().hello()
    assert.deepEqual((again.view().sessions as Json[]).find((x) => x.id === asked.id)!.asks, [])
    assertSamePicture(s, again)
  })

  it("a change held back for its moment is in neither the snapshot nor lost: the event after it brings it", async () => {
    const s = builtServer()
    const speech = sample("speech_changed~fetching").speech as Json
    const got = (n: number) => ({ ...speech, state: { ...(speech.state as Json), got: n } }) as never
    s.core.picture.setSpeech(got(1))
    s.core.picture.setSpeech(got(2))
    const app = s.app().hello()
    assert.equal(((app.snapshot!.speech as Json).state as Json).got, 1)
    await s.time.advance(1_000)
    assert.equal((((app.view().speech as Json).state) as Json).got, 2)
    assertSamePicture(s, app)
  })
})

describe("a change at every point of taking the snapshot", () => {
  const points: string[] = []
  builtServer({ hooks: { snapshotStep: (unit) => void points.push(unit) } }).app().hello()

  const changes: [string, (s: TestServer) => void, string?][] = [
    ["a new session", (s) => s.core.picture.setSession(session("s-during"))],
    ["a session leaving", (s) => void s.core.picture.removeSession(s.core.picture.view().sessions[0].id, { why: "ended" })],
    ["the settings", (s) => s.core.picture.setSettings({ ...s.core.picture.view().settings, allowedFolders: [{ folder: "/home/priya/songs", since: 1, deviceName: "Priya's phone" }] }, "Priya's phone")],
    ["the devices", (s) => s.core.picture.setDevices(s.core.picture.view().devices.slice(0, 2))],
    ["an agent", (s) => s.core.picture.setAgent({ ...s.core.picture.view().agents[0], version: "7.40.2" })],
    ["the accounts", (s) => s.core.picture.setAccounts(sample("accounts_changed~not-known").accounts as never)],
    ["the line", (s) => s.core.picture.setSealedLine(sample("sealed_line_changed~could-not-start").line as never)],
    ["the choices", (s) => s.core.picture.setIsolatedChoices(sample("isolated_choices_changed~as-it-begins").choices as never)],
    ["the companions", (s) => s.core.picture.setCompanions(sample("companions_changed~updating").companions as never)],
    ["the features", (s) => s.core.offer(...FEATURES), "without"],
    ["the features going", (s) => s.core.withdraw(...FEATURES)],
    ["news", (s) => s.core.tell({ type: "ask_settled", sessionId: "x", askId: "a", settled: { outcome: "refused", by: "computer", at: 1 } })],
  ]
  for (const [what, change, how] of changes) {
    it(`${what}, at each of ${points.length} points: no gap, and both who comes and who was there hold the server's picture`, () => {
      assert.ok(points.length > 25)
      for (const point of new Set(points)) {
        let done = false
        const s: TestServer = builtServer({
          withhold: how ? FEATURES : [],
          hooks: {
            snapshotStep: (unit, deviceId) => {
              if (unit !== point || done || deviceId !== PHONE) return
              done = true
              change(s)
            },
          },
        })
        const there = s.app(OWNER).hello()
        const comes = s.app().hello()
        assert.ok(done, point)
        for (const app of [there, comes]) {
          assert.equal(app.gap, false, point)
          assert.deepEqual(app.view(), expectedFor(s.core, app.deviceId), `${what} at ${point}`)
          assert.ok(app.events.length > 1, `${point}: told`)
        }
      }
    })
  }

  it("a half unit put meanwhile is refused as ever, and the snapshot goes out whole", () => {
    let thrown: unknown
    const s: TestServer = testServer({
      hooks: {
        snapshotStep: (unit) => {
          if (unit !== "sessions") return
          try {
            s.core.picture.setSession({ id: "half" } as never)
          } catch (e) {
            thrown = e
          }
        },
      },
    })
    const app = s.app().hello()
    assert.ok(thrown instanceof WriteError)
    assertSamePicture(s, app)
  })
})
