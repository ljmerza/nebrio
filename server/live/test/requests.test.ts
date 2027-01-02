/**
 * Requests through the whole core: every sample, how long a handler may take, what becomes of one that goes wrong, and who waits for
 * whom (PROTOCOL.md §4.1, §4.3, §4.5, §11.17).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok, REQUEST_TYPES, type RequestType } from "../../codec/src/index.ts"
import { assertSameMeaning, listSamples, readByName } from "../../codec/src/testing/index.ts"
import type { Channel } from "../src/index.ts"
import { builtServer, Calls, causeOf, fieldsOf, gate, mistakes, OWNER, refusedOf, sample, serves, SESSION, session, settle, testServer, without, type Json } from "./helpers.ts"

const done = () => ok({ done: true, already: false })
const invalid = () => ({ refused: { cause: "invalid", says: "x", retry: "no" } })
let messages = 0

describe("every sample", () => {
  /** An answer that goes only with a request of its own kind: the variant, and the request sample to use. */
  const ASKED_BY: Record<string, string> = {
    "session.restart.answer~other-account-needs-confirmation": "session.restart.request~other-account",
    "accounts.signin.answer~isolated-needs-confirmation": "accounts.signin.request~isolated",
  }
  const all = listSamples().map((x) => x.name)
  for (const type of REQUEST_TYPES) {
    const requests = all.filter((n) => (n === `${type}.request` || n.startsWith(`${type}.request~`)) && !n.includes("unknown"))
    const answers = all.filter((n) => n === `${type}.answer` || n.startsWith(`${type}.answer~`))
    it(`${type}: ${requests.length} requests reach the handler whole, ${answers.length} answers go out with the sample's meaning`, async () => {
      assert.ok(requests.length > 0 && answers.length > 0)
      let got: Json | undefined
      let reply: unknown = invalid()
      const s = builtServer({ handlers: serves(type, async (req) => ((got = req), structuredClone(reply))) })
      const app = s.app().hello()
      for (const name of requests) {
        got = undefined
        const a = await app.ask(type, fieldsOf(name))
        assert.ok(got, `${name}: ${JSON.stringify(a)}`)
        for (const [k, v] of Object.entries(fieldsOf(name))) assert.deepEqual((got as Json)[k], v, `${name}: ${k}`)
      }
      for (const name of answers) {
        const want = sample(name)
        reply = want.refused ? { refused: want.refused } : { ok: want.ok }
        const byName = requests.find((r) => r.split("~")[1] === name.split("~")[1])
        let sent: Json | undefined
        for (const r of [ASKED_BY[name], byName, ...requests].filter((x) => x !== undefined)) {
          // A message known by its id isn't taken twice: each has its own here.
          const id = app.request(type, { ...fieldsOf(r), ...(type === "message.send" ? { messageId: `msg-${++messages}` } : {}) })
          sent = await app.waitAnswer(id)
          if (causeOf(sent) !== "server_broke") break
        }
        if (causeOf(sent) === "server_broke" && refusedOf(want).cause !== "server_broke") {
          assert.ok(name.includes("unknown"), `${name}: ${JSON.stringify(s.problems.at(-1))}`)
          continue
        }
        if (name.includes("unknown")) continue // extras beside the answer: they have no way in
        assert.ok(readByName(`${type}.answer`, JSON.stringify(sent)), "it reads as an app reads it")
        assertSameMeaning({ ok: sent!.ok, refused: sent!.refused }, { ok: want.ok, refused: want.refused }, name)
      }
    })
  }
})

describe("how long a handler may take (PROTOCOL.md §4.3)", () => {
  const never = () => new Promise<never>(() => {})
  /** What the app waits for 40 s and 110 s; it is answered a little earlier. */
  const SLOW = ["allowance.refresh", "health.read", "signin.code", "provider.check", "provider.save", "activity.report", "models.list", "session.start", "session.restart", "session.clear", "session.go_back", "session.pick_up", "accounts.add", "accounts.signin", "accounts.use", "accounts.remove"]
  for (const [seconds, types] of [[9, ["session.stop", "chat.page", "accounts.rename", "settings.change"]], [38, SLOW], [100, ["sealed.work.push"]]] as const) {
    it(`TS-77: ${seconds} s for ${types.join(", ")}: then server_broke, to be tried again now`, async () => {
      for (const type of types) {
        const s = builtServer({ handlers: serves(type, never) })
        const app = s.app().hello().alive(s.time)
        const id = app.request(type, fieldsOf(`${type}.request`))
        await s.time.advance(seconds * 1_000 - 1)
        assert.equal(app.answerTo(id), undefined, type)
        await s.time.advance(1)
        assert.deepEqual([causeOf(app.answerTo(id)), refusedOf(app.answerTo(id)).retry], ["server_broke", "now"], type)
        assert.deepEqual(s.problems, [{ kind: "handler_no_answer", type, afterMs: seconds * 1_000 }])
      }
    })
  }

  it("an answer that comes later is thrown away, and the log says that it came", async () => {
    const g = gate()
    const s = testServer({ handlers: serves("session.stop", async () => (await g.wait, done())) })
    const app = s.app().hello()
    app.request("session.stop", { sessionId: "a" }, "r-1")
    await s.time.advance(9_000)
    g.open()
    await settle()
    assert.equal(app.answers.get("r-1")!.length, 1)
    assert.ok(s.problems.some((p) => p.kind === "handler_late"))
  })
})

describe("a handler that goes wrong", () => {
  it("CS-55, CS-58: it throws, answers nonsense, or a cause that isn't its own: server_broke, and none of its words in the answer or the log", async () => {
    const s = testServer({
      handlers: {
        ...serves("session.stop", () => {
          throw new Error("sk-ant-api03-secret /home/priya/hidden")
        }),
        ...serves("session.end", async () => {
          throw new TypeError("secret")
        }),
        ...serves("session.restart", async () => ({ secret: true })),
        ...serves("session.clear", async () => ({ refused: { cause: "already_settled", says: "secret", retry: "no" } })),
        ...serves("session.rename", async () => ({ ok: { taken: "now", secret: "secret" } })),
        ...serves("session.pick_up", async () => undefined),
      },
    })
    const app = s.app().hello()
    for (const type of ["session.clear", "session.end", "session.pick_up", "session.rename", "session.restart", "session.stop"]) {
      const a = await app.ask(type, { ...fieldsOf(`${type}.request`), sessionId: "x" })
      assert.deepEqual([causeOf(a), refusedOf(a).retry], ["server_broke", "now"], type)
    }
    assert.equal(mistakes(s).length, 6)
    assert.ok(![...app.socket.sent.slice(1), JSON.stringify(s.problems)].join().includes("secret"))
    assert.equal(app.open, true)
  })

  it("a refusal the contract knows for another request only doesn't go out: an app wouldn't know what it means there", async () => {
    for (const [type, cause] of [["accounts.rename", "folder_changed"], ["sealed.work.proposal", "not_pushed"]] as const) {
      const s = builtServer({ handlers: serves(type, async () => ({ refused: { cause, says: "x", retry: "no" } })) })
      assert.equal(causeOf(await s.app().hello().ask(type, fieldsOf(`${type}.request`))), "server_broke")
      assert.deepEqual(s.problems, [{ kind: "handler_cause_not_listed", type, cause }])
    }
  })

  it("TS-104: what is wrong in the request itself is refused at its field, before any handler", async () => {
    const calls = new Calls()
    const s = builtServer({ calls })
    const app = s.app().hello()
    const start = fieldsOf("session.start.request~places")
    const schedule = fieldsOf("schedule.put.request~start-places")
    const what = schedule.what as Json
    const names = (n: string) => ({ ...start, sealed: { ...(start.sealed as Json), less: { network: "places", clean: "no", places: { lists: [], names: [n] } } } })
    const wrong: [RequestType, Json][] = [
      ["session.stop", { sessionId: 5 }],
      ["session.start", names("80.0.0.9")],
      ["session.start", names("ex\u0430mple.org")],
      ["session.start", names("*.example.org")],
      ["sealed.work.push", { ...fieldsOf("sealed.work.push.request"), branch: "--mirror" }],
      ["isolated_answers.take_back", fieldsOf("isolated_answers.take_back.request~unknown-kind")],
      ["session.start", { ...start, sealed: { ...(start.sealed as Json), image: "mine" } }],
      ["schedule.put", { ...schedule, what: { ...what, sealed: { ...(what.sealed as Json), image: "mine" } } }],
    ]
    for (const [type, fields] of wrong) {
      const a = await app.ask(type, fields)
      assert.deepEqual([causeOf(a), typeof refusedOf(a).field, calls.of(type)], ["invalid", "string", 0], `${type} ${JSON.stringify(a)}`)
    }
  })

  it("a word it doesn't know in an optional field is passed over where nothing is started by it (§1.6): the image to make is then the usual one", async () => {
    let got: Json = {}
    const s = builtServer({ handlers: serves("sealed.image.build", async (r) => ((got = r), ok({ done: true, already: false }))) })
    assert.equal(causeOf(await s.app().hello().ask("sealed.image.build", { image: "mine" })), "ok")
    assert.ok(!("image" in got))
  })

  it("TS-74: a title and a text reach the handler letter for letter", async () => {
    let got: Json = {}
    const s = builtServer({ handlers: serves("sealed.work.push", async (r) => ((got = r), invalid())) })
    const f = { ...fieldsOf("sealed.work.push.request"), title: "--web @everyone", text: "One\u200b\r\n\ttwo \ud83d\udc69\u200d\ud83d\ude80 #41\n" }
    await s.app().hello().ask("sealed.work.push", f)
    assert.deepEqual([got.title, got.text], [f.title, f.text])
  })
})

describe("order", () => {
  /** Handlers that note when they begin and end, and wait to be let go. */
  function slow(types: readonly string[]) {
    const order: string[] = []
    const gates = new Map<string, () => void>()
    const handlers = Object.assign({}, ...types.map((type) => serves(type, async (req) => {
      const name = `${type}${req.sessionId ? ` ${String(req.sessionId)}` : ""}`
      order.push(name)
      const g = gate()
      gates.set(name, g.open)
      await g.wait
      order.push(`${name} done`)
      return invalid()
    })))
    return { order, gates, handlers }
  }

  it("one device's requests about one session go one after another, as they came, on whichever connection; another session's needn't wait", async () => {
    const w = slow(["session.stop", "session.rename", "session.end"])
    const s = testServer({ handlers: w.handlers })
    const [a, b] = [s.app().hello(), s.app().hello()]
    a.request("session.stop", { sessionId: "one" })
    b.request("session.rename", { sessionId: "one", name: "n" })
    a.request("session.end", { sessionId: "two" })
    await settle()
    assert.deepEqual(w.order, ["session.stop one", "session.end two"])
    w.gates.get("session.end two")!()
    w.gates.get("session.stop one")!()
    await settle()
    assert.deepEqual(w.order.slice(2), ["session.end two done", "session.stop one done", "session.rename one"])
    w.gates.get("session.rename one")!()
    await s.core.idle()
  })

  it("two devices don't wait for each other: whoever serves the session settles that", async () => {
    const w = slow(["session.stop", "session.rename"])
    const s = testServer({ handlers: w.handlers })
    s.app().hello().request("session.stop", { sessionId: "one" })
    s.app(OWNER).hello().request("session.rename", { sessionId: "one", name: "n" })
    await settle()
    assert.equal(w.order.length, 2)
  })

  it("TS-17: other changes too: a switch and the next one, a start after the account was chosen or the choices were changed", async () => {
    for (const [first, second] of [["settings.change", "isolated_note.set"], ["accounts.use", "session.start"], ["isolated_choices.change", "session.start"], ["isolated_answers.give", "session.start"]]) {
      const w = slow([first, second])
      const s = builtServer({ handlers: w.handlers })
      const app = s.app().hello()
      app.request(first, fieldsOf(`${first}.request`))
      app.request(second, fieldsOf(`${second}.request`))
      await settle()
      assert.deepEqual(w.order, [first])
      w.gates.get(first)!()
      await settle()
      assert.deepEqual(w.order, [first, `${first} done`, second])
    }
  })

  const FREE: RequestType[] = [
    "sealed.work.read", "sealed.work.diff", "sealed.work.proposal", "sealed.work.push", "sealed.kept.read", "sealed.kept.discard", "sealed.patch.open", "session.board",
    "session.tool_calls", "session.awaited", "speech.check", "speech.pass", "accounts.signin.stop", "changes.diff", "sealed.status", "toolserver.details", "files.list",
  ]
  for (const type of FREE) {
    it(`${type} waits for nothing and holds up nothing: not the session's own work, not a second one of its kind`, async () => {
      const w = slow([type, "session.stop", "session.rename"])
      const s = builtServer({ handlers: w.handlers })
      const app = s.app().hello()
      const f = fieldsOf(`${type}.request`)
      const about = (f.sessionId as string | undefined) ?? ((f.target as Json | undefined)?.sessionId as string | undefined) ?? SESSION
      app.request("session.stop", { sessionId: about })
      app.request(type, f)
      app.request(type, f)
      await settle()
      assert.equal(w.order.filter((x) => x.startsWith(type)).length, 2, "both at work")
      // The session's next change waits for the one before it, and for neither of these.
      app.request("session.rename", { ...fieldsOf("session.rename.request"), sessionId: about })
      await settle()
      assert.ok(!w.order.includes(`session.rename ${about}`))
      w.gates.get(`session.stop ${about}`)!()
      await settle()
      assert.ok(w.order.includes(`session.rename ${about}`), "while both are still at work")
      assert.ok(!w.order.some((x) => x.startsWith(type) && x.endsWith("done")))
      assert.equal(causeOf(await app.ask("message.send", { ...fieldsOf("message.send.request"), sessionId: "another" })), "ok")
      assert.equal(causeOf(await app.ask("settings.change", fieldsOf("settings.change.request"))), "ok")
    })
  }

  it("a request answered at its deadline still keeps the next one waiting until it has really ended, but a minute at most", async () => {
    const w = slow(["session.stop", "session.end"])
    const s = testServer({ handlers: w.handlers })
    const app = s.app().hello().alive(s.time)
    app.request("session.stop", { sessionId: "one" })
    app.request("session.end", { sessionId: "one" })
    await s.time.advance(12_000)
    assert.deepEqual(w.order, ["session.stop one"])
    w.gates.get("session.stop one")!()
    await settle()
    assert.deepEqual(w.order.slice(1), ["session.stop one done", "session.end one"])

    const hangs = slow(["session.stop", "session.end"])
    const t = testServer({ handlers: hangs.handlers })
    const other = t.app().hello().alive(t.time)
    other.request("session.stop", { sessionId: "one" })
    other.request("session.end", { sessionId: "one" })
    await t.time.advance(9_000 + 59_999)
    assert.equal(hangs.order.length, 1)
    await t.time.advance(1)
    assert.equal(hangs.order.length, 2)
    assert.ok(t.problems.some((p) => p.kind === "order_held_too_long" && p.type === "session.stop" && p.afterMs === 60_000))
  })
})

describe("answers and events", () => {
  it("an answer comes after the events its request caused, and says so with their number", async () => {
    const s = testServer({
      handlers: serves("session.rename", async (req) => {
        s.core.picture.setSession(session(req.sessionId as string, { refusedCalls: 9 }))
        return ok({ taken: "now" })
      }),
    })
    const [app, other] = [s.app().hello(), s.app(OWNER).hello()]
    const a = await app.ask("session.rename", { sessionId: "s-r", name: "Ferry" })
    assert.deepEqual([a.seq, app.events.at(-1)!.seq, app.events.at(-1)!.type, other.events.at(-1)!.type], [2, 2, "session_changed", "session_changed"])
  })

  it("afterAnswer runs once the answer has gone: so a device that forgets itself hears it, and then its connections are closed", async () => {
    const s = testServer({
      handlers: serves("server.forget_me", async (_r, ctx) => {
        ctx.afterAnswer(() => {
          s.core.forgetDevice(ctx.deviceId)
          for (const a of apps) if (a.deviceId === ctx.deviceId) a.socket.close(4330) // the way in does it
        })
        return done()
      }),
    })
    const apps = [s.app().hello(), s.app().hello(), s.app(OWNER).hello()]
    const id = apps[0].request("server.forget_me", {})
    await s.core.idle()
    assert.equal(causeOf(apps[0].answerTo(id)), "ok")
    assert.deepEqual(apps.map((a) => a.socket.closedWith), [4330, 4330, undefined])
  })
})

describe("a followed conversation (PROTOCOL.md §3.4)", () => {
  const conversation = { sessionId: SESSION }
  const update = (revision: number) => ({ ...without(sample("chat_update"), "seq"), revision }) as never
  function chat() {
    const channels: Channel[] = []
    const s = testServer({
      handlers: {
        ...serves("chat.follow", async (req, ctx) => {
          const ch = ctx.follow(`chat:${(req.conversation as Json).sessionId}`)
          channels.push(ch)
          ch.send(update(1)) // while the page is being made
          return (req.conversation as Json).sessionId === "gone" ? { refused: { cause: "gone", says: "x", retry: "no" } } : { ok: sample("chat.follow.answer").ok }
        }),
        ...serves("chat.unfollow", async (req, ctx) => ok({ done: true, already: !ctx.unfollow(`chat:${(req.conversation as Json).sessionId}`) })),
      },
    })
    return { s, channels }
  }
  const kinds = (sent: string[]) => sent.map((t) => (JSON.parse(t) as Json).type)

  it("what changes while the follow is being answered comes after the answer, in order, and to that connection alone", async () => {
    const { s, channels } = chat()
    const [app, other] = [s.app().hello(), s.app().hello()]
    await app.ask("chat.follow", { conversation })
    channels[0].send(update(2))
    assert.deepEqual([kinds(app.socket.sent), app.gap, other.events.length], [["snapshot", "answer", "chat_update", "chat_update"], false, 1])
  })

  it("a refused follow, an unfollow, a newer follow and the connection's end each end it, and whoever feeds it is told once", async () => {
    const { s, channels } = chat()
    const app = s.app().hello()
    const ended: number[] = []
    const watch = () => channels.forEach((c, i) => i >= ended.length && (ended.push(0), c.onEnd(() => ended[i]++)))
    await app.ask("chat.follow", { conversation: { sessionId: "gone" } })
    assert.deepEqual([channels[0].open, kinds(app.socket.sent)], [false, ["snapshot", "answer"]])
    await app.ask("chat.follow", { conversation })
    await app.ask("chat.follow", { conversation })
    watch()
    assert.deepEqual(channels.map((c) => c.open), [false, false, true])
    assert.deepEqual([(await app.ask("chat.unfollow", { conversation })).ok, (await app.ask("chat.unfollow", { conversation })).ok], [{ done: true, already: false }, { done: true, already: true }])
    await app.ask("chat.follow", { conversation })
    watch()
    app.socket.drop()
    assert.deepEqual([channels.map((c) => c.open), ended], [[false, false, false, false], [1, 1, 1, 1]])
    const n = app.socket.sent.length
    channels[3].send(update(3))
    assert.equal(app.socket.sent.length, n)
  })

  it("it carries what is followed and news, whole, and none of the picture's units", async () => {
    const { s, channels } = chat()
    const app = s.app().hello()
    await app.ask("chat.follow", { conversation })
    assert.throws(() => channels[0].send({ type: "session_changed", session: session("x") } as never))
    assert.throws(() => channels[0].send({ type: "changes_changed", ...without(sample("changes_changed"), "seq") } as never))
    assert.throws(() => channels[0].send({ type: "chat_update" } as never))
    channels[0].send(without(sample("side_answer"), "seq") as never)
    assert.equal(app.events.at(-1)!.type, "side_answer")
  })

  it("a change too large for one frame isn't left out in silence: the connection closes 1011, and the app comes again for the whole", async () => {
    const { s, channels } = chat()
    const app = s.app().hello()
    await app.ask("chat.follow", { conversation })
    const upserts = Array.from({ length: 50 }, (_, i) => ({ kind: "reply", id: `e${i}`, order: i, markdown: "a".repeat(90_000), writing: false }))
    assert.throws(() => channels[0].send({ ...(update(2) as Json), upserts } as never))
    assert.equal(app.socket.closedWith, 1011)
  })
})
