/**
 * A removed device is cut off from everything it began, in the moment of its removal (SAFETY.md TS-6, TS-19, TS-24, TS-66, TS-114, NS-15,
 * NS-18): what it follows, what it opened, the sign-in it began, and what other parts keep for it.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok, type ChangesTarget } from "../../codec/src/index.ts"
import type { Channel, ChangesFollow, Handlers, LiveCore } from "../src/index.ts"
import {
  assertSamePicture, builtServer, causeOf, fieldsOf, gate, mistakes, OWNER, PHONE, sample, serves, SESSION, settle, THIEF, type FakeApp, type Json, type TestServer,
} from "./helpers.ts"

const without = (s: TestServer, id: string) => s.core.picture.setDevices(s.core.picture.view().devices.filter((d) => d.deviceId !== id))

describe("everybody who asked is told", () => {
  it("NS-18: once for each removal, whether somebody says so or it only leaves the list; a listener can be taken off", () => {
    const s = builtServer()
    const told: string[] = []
    const off = s.core.onDeviceRemoved((d) => told.push(d))
    const all = s.core.picture.view().devices
    without(s, THIEF)
    s.core.forgetDevice(THIEF)
    assert.deepEqual(told, [THIEF])
    s.core.picture.setDevices(all)
    s.core.forgetDevice(THIEF)
    without(s, THIEF)
    assert.deepEqual(told, [THIEF, THIEF])
    off()
    s.core.forgetDevice(OWNER)
    assert.equal(told.length, 2)
  })

  it("NS-18: one that throws doesn't keep the others from hearing it, and the log has no word of it", () => {
    const s = builtServer()
    const told: string[] = []
    s.core.onDeviceRemoved(() => {
      throw new Error("secret thing")
    })
    s.core.onDeviceRemoved((d) => told.push(d))
    s.core.forgetDevice(THIEF)
    assert.deepEqual([told, s.problems], [[THIEF], [{ kind: "core_broke", where: "device_removed", errorName: "Error" }]])
  })

  it("NS-15, TS-6, TS-66: what a piece takes back then, every other device sees at once", () => {
    const s = builtServer()
    const owner = s.app(OWNER).hello()
    const settings = s.core.picture.view().settings
    s.core.picture.setSettings({ ...settings, sealedLimit: { kind: "no_limit" } } as never, "The thief's")
    s.core.openUntilRemoved(THIEF, () => s.core.picture.setSettings({ ...settings, sealedLimit: { kind: "up_to", count: 1 } } as never))
    s.core.forgetDevice(THIEF)
    assert.deepEqual([(owner.view().settings as Json).sealedLimit, owner.events.at(-1)!.changedBy], [{ kind: "up_to", count: 1 }, undefined])
    assertSamePicture(s, owner)
  })
})

describe("what it has open", () => {
  it("TS-6, TS-24: ends once, in that moment; not what is another's or was closed before; and what is made for it later ends at once", () => {
    const s = builtServer()
    const ended: string[] = []
    s.core.openUntilRemoved(THIEF, () => ended.push("take"))
    s.core.openUntilRemoved(THIEF, () => {
      throw new Error("secret words")
    })
    s.core.openUntilRemoved(THIEF, () => ended.push("ticket"))
    s.core.openUntilRemoved(OWNER, () => ended.push("the owner's"))
    const unwatch = s.core.openUntilRemoved(THIEF, () => ended.push("closed before"))
    unwatch()
    unwatch()
    without(s, THIEF)
    s.core.forgetDevice(THIEF)
    assert.deepEqual(ended, ["take", "ticket"])
    s.core.openUntilRemoved(THIEF, () => ended.push("made after"))
    assert.deepEqual(ended, ["take", "ticket", "made after"])
    assert.ok(!JSON.stringify(s.problems).includes("secret"))
  })

  it("TS-6: its terminal hears `terminal.ended` before the way in closes it, in the same step, and nothing it sends after that is passed on", () => {
    const s = builtServer()
    // Stand-ins for the terminals, which give the last frame, and the way in, which closes.
    const wire: unknown[] = []
    let open = true
    const typed: string[] = []
    const type = (keys: string) => void (open && typed.push(keys))
    s.core.onDeviceRemoved(() => wire.push(4330))
    s.core.openUntilRemoved(THIEF, () => ((open = false), wire.push(sample("terminal.ended").type)))
    type("a")
    s.core.forgetDevice(THIEF)
    type("b")
    assert.deepEqual([wire, typed], [["terminal.ended", 4330], ["a"]])
  })

  it("NS-18: what it follows ends before the way in has closed its connections, and another's goes on", async () => {
    const follows: ChangesFollow[] = []
    const chats: Channel[] = []
    const view = (target: unknown, places?: unknown) => ({ ...(sample("changes_changed").view as Json), target, ...(places ? { places } : {}) }) as never
    const s = builtServer({
      handlers: {
        ...serves("changes.follow", async (r, ctx) => (follows.push(ctx.followChanges(r.target as ChangesTarget, view(r.target))!), ok(view(r.target)))),
        ...serves("chat.follow", async (_r, ctx) => (chats.push(ctx.follow("chat:x")), { ok: sample("chat.follow.answer").ok })),
      },
    })
    const target = { kind: "session", sessionId: SESSION }
    const [thief, owner] = [s.app(THIEF).hello(), s.app(OWNER).hello()]
    for (const app of [thief, owner]) {
      await app.ask("changes.follow", { target })
      await app.ask("chat.follow", { conversation: { sessionId: SESSION } })
    }
    s.core.forgetDevice(THIEF)
    assert.deepEqual([...follows, ...chats].map((x) => x.open), [false, true, false, true])
    await s.time.advance(3_000)
    for (const f of follows) f.put(view(target, []))
    assert.deepEqual([thief, owner].map((a) => a.of("changes_changed").length), [0, 1])
  })

  it("TS-6: until the way in has closed its connections nothing it asks is done, late or waiting its turn; what was at work already is answered, the rest isn't", async () => {
    const done: string[] = []
    const gates = [gate(), gate()]
    const s = builtServer({
      handlers: serves("session.stop", async (_r, ctx) => {
        await gates[done.push(ctx.requestId!) - 1]?.wait
        return { ok: { done: true, already: false } }
      }),
    })
    const app = s.app(THIEF).hello()
    for (const id of ["r-1", "r-2"]) app.request("session.stop", { sessionId: SESSION }, id)
    await settle()
    s.core.forgetDevice(THIEF)
    app.request("session.stop", { sessionId: "another" }, "r-3")
    for (const g of gates) g.open()
    await s.core.idle()
    assert.deepEqual(done, ["r-1"])
    assert.equal(app.answers.get("r-1")![0].refused, undefined)
    for (const id of ["r-2", "r-3"]) assert.equal(app.answers.get(id), undefined, id)
    assert.deepEqual(s.problems, [])
  })
})

/** A stand-in for the accounts piece: one sign-in at a time, begun by whichever request. It tells the core nothing of a device. */
function signIns() {
  let core!: LiveCore
  let n = 0
  const st = { running: undefined as string | undefined, stops: [] as string[], wait: Promise.resolve() }
  const put = (id: string | undefined, step: Json) => {
    const list = structuredClone(sample("accounts_changed~in-its-terminal").accounts) as { accounts: Json[]; isolated?: Json }[]
    for (const a of list) for (const x of [...a.accounts, a.isolated]) if (x?.signingIn) x.signingIn = { ...(x.signingIn as Json), attemptId: id, step }
    core.picture.setAccounts(list as never)
  }
  const begin = () => {
    st.running = `sa-${++n}`
    put(st.running, { kind: "in_terminal", page: "https://claude.ai/oauth/authorize?code=true" })
    return st.running
  }
  const handlers: Handlers = {
    ...serves("accounts.add", async () => {
      if (st.running) return { refused: { cause: "busy", says: "x", retry: "later" } }
      const attemptId = begin()
      await st.wait
      return ok({ ...(sample("accounts.add.answer").ok as Json), attemptId })
    }),
    ...serves("accounts.signin", async () => {
      await st.wait
      return ok({ attemptId: st.running ?? begin() })
    }),
    ...serves("accounts.signin.stop", async (req) => {
      st.stops.push(req.attemptId as string)
      const ran = st.running === req.attemptId
      if (ran) {
        st.running = undefined
        put(req.attemptId as string, { kind: "failed", why: "stopped" })
      }
      return ok({ done: true, already: !ran })
    }),
  }
  const server = (more: Handlers = {}) => {
    const s = builtServer({ handlers: { ...handlers, ...more } })
    core = s.core
    return s
  }
  return { st, server, begin }
}

describe("TS-19: the sign-in it began ends with it, though no piece asks for that", () => {
  const add = (app: FakeApp, name = "Side work") => app.ask("accounts.add", { agent: "claude_code", name, shares: [] })
  const askToSignIn = (app: FakeApp) => app.request("accounts.signin", fieldsOf("accounts.signin.request"))

  it("TS-19: in that moment and once, for every device to see", async () => {
    const x = signIns()
    const s = x.server()
    const [thief, owner] = [s.app(THIEF).hello(), s.app(OWNER).hello()]
    await add(thief)
    s.core.forgetDevice(THIEF)
    assert.deepEqual([x.st.stops, x.st.running], [["sa-1"], undefined])
    assert.ok(JSON.stringify(owner.view().accounts).includes('"why":"stopped"'))
    assertSamePicture(s, owner)
    without(s, THIEF)
    await s.core.idle()
    assert.deepEqual([x.st.stops.length, mistakes(s)], [1, []])
  })

  it("TS-19: removed while it is only being begun, or after its request was given up: ended as soon as it is there, paired again or not", async () => {
    for (const again of [false, true]) {
      const x = signIns()
      const s = x.server()
      const g = gate()
      x.st.wait = g.wait
      askToSignIn(s.app(THIEF).hello())
      await settle()
      const all = s.core.picture.view().devices
      without(s, THIEF)
      if (again) s.core.picture.setDevices(all)
      assert.deepEqual(x.st.stops, [])
      g.open()
      await s.core.idle()
      await settle()
      assert.deepEqual(x.st.stops, ["sa-1"])
    }
    const x = signIns()
    const s = x.server()
    const g = gate()
    x.st.wait = g.wait
    const thief = s.app(THIEF).hello().alive(s.time)
    const id = askToSignIn(thief)
    await s.time.advance(38_000)
    assert.equal(causeOf(thief.answerTo(id)), "server_broke")
    g.open()
    await settle()
    s.core.forgetDevice(THIEF)
    assert.deepEqual(x.st.stops, ["sa-1"])
  })

  it("TS-19: one that another device or the computer began doesn't end with whoever only asked for it too", async () => {
    const x = signIns()
    const s = x.server()
    const [thief, owner] = [s.app(THIEF).hello(), s.app(OWNER).hello()]
    await add(owner)
    await thief.waitAnswer(askToSignIn(thief))
    s.core.forgetDevice(THIEF)
    assert.deepEqual([x.st.stops, x.st.running], [[], "sa-1"])
    s.core.forgetDevice(OWNER)
    assert.deepEqual(x.st.stops, ["sa-1"])
    x.begin() // at the computer
    const phone = s.app(PHONE).hello()
    await phone.waitAnswer(askToSignIn(phone))
    s.core.forgetDevice(PHONE)
    assert.equal(x.st.stops.length, 1)
  })

  it("TS-19: a sign-in by `signin.start` is cancelled with its device", async () => {
    const cancelled: string[] = []
    const shown = { ...(sample("signin_changed~page").signIn as Json), attemptId: "si-1" }
    const s: TestServer = builtServer({
      handlers: {
        ...serves("signin.start", async () => (s.core.picture.setSignIn(shown as never), { ok: { ...(sample("signin.start.answer").ok as Json), attemptId: "si-1" } })),
        ...serves("signin.cancel", async (r) => (cancelled.push(r.attemptId as string), s.core.picture.setSignIn(null), ok({ done: true, already: false }))),
      },
    })
    const f = fieldsOf("signin.start.request")
    assert.equal(causeOf(await s.app(THIEF).hello().ask("signin.start", f)), "ok")
    assert.equal(causeOf(await s.app(OWNER).hello().ask("signin.start", f)), "ok")
    s.core.forgetDevice(OWNER)
    assert.deepEqual(cancelled, [])
    s.core.forgetDevice(THIEF)
    assert.deepEqual([cancelled, s.core.picture.view().signIn], [["si-1"], null])
  })

  it("TS-19: one that couldn't be ended is told to the owner's log without a word of it, also when the stop hangs; the removal goes on", async () => {
    for (const stop of [() => Promise.reject(new Error("secret")), () => new Promise(() => {})]) {
      const x = signIns()
      const s = x.server(serves("accounts.signin.stop", stop))
      await add(s.app(THIEF).hello())
      let went = false
      s.core.openUntilRemoved(THIEF, () => void (went = true))
      s.core.forgetDevice(THIEF)
      assert.ok(went)
      await s.time.advance(9_000)
      assert.ok(s.problems.some((p) => p.kind === "sign_in_not_ended" && p.type === "accounts.signin.stop"))
      assert.ok(!JSON.stringify(s.problems).includes("secret"))
    }
  })

  it("TS-19: one long over isn't asked after, and one that was refused leaves nothing", async () => {
    const x = signIns()
    const s = x.server()
    const thief = s.app(THIEF).hello().alive(s.time)
    await add(thief)
    assert.equal(causeOf(await add(thief, "Another")), "busy")
    await s.time.advance(3_600_000)
    s.core.forgetDevice(THIEF)
    assert.deepEqual(x.st.stops, [])
  })
})
