/**
 * The same request sent twice is done once (PROTOCOL.md §4.2, STORAGE.md §2.5): at once, later, after a restart, from another
 * connection. An answer is on disk before it is sent, but one that opens something or names an account never is.
 */
import { describe, it, after } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ok, type RequestType } from "../../codec/src/index.ts"
import { realDisk, type Disk } from "../../storage/src/index.ts"
import { answersOnDisk } from "../src/index.ts"
import {
  asks, builtServer, causeOf, confirmationOf, FakeTime, fieldsOf, gate, MemoryAnswers, OWNER, PHONE, refusedOf, sample, serves, SESSION, settle, tempStorage, testServer, tokenOf, type Json,
  type TempStorage,
} from "./helpers.ts"

const DAY_MS = 24 * 3_600_000
const STOP = { sessionId: SESSION }

/** A `session.stop` that counts how often it ran, and waits where a test wants. */
function stopper(wait?: Promise<void>) {
  const st = { ran: 0 }
  const handlers = serves("session.stop", async () => {
    st.ran++
    await wait
    return ok({ done: true, already: st.ran > 1 })
  })
  return Object.assign(st, { handlers })
}

const temps: TempStorage[] = []
after(async () => {
  for (const t of temps) await t.remove()
})
const onDisk = async (time: FakeTime, disk?: Disk) => {
  const t = await tempStorage(time, disk)
  temps.push(t)
  return { ...t, file: () => readFileSync(join(t.root, "remembered.json"), "utf8") }
}

describe("a request sent again", () => {
  it("at once, on the same connection or another of that device: done once, both hear it, the copy with `repeat`", async () => {
    const g = gate()
    const st = stopper(g.wait)
    const s = testServer({ handlers: st.handlers })
    const [a, b] = [s.app().hello(), s.app().hello()]
    for (const app of [a, a, b]) app.request("session.stop", STOP, "r-1")
    await settle()
    g.open()
    await s.core.idle()
    assert.equal(st.ran, 1)
    assert.deepEqual([...a.answers.get("r-1")!, ...b.answers.get("r-1")!].map((x) => [x.repeat, x.ok]), [false, true, true].map((r) => [r, { done: true, already: false }]))
  })

  it("within 8 days: the first answer again, nothing done; after them it is a new request", async () => {
    const st = stopper()
    const s = testServer({ handlers: st.handlers })
    await s.app().hello().ask("session.stop", STOP, undefined, "r-1")
    await s.time.advance(8 * DAY_MS - 1)
    const again = await s.app().hello().ask("session.stop", STOP, undefined, "r-1")
    assert.deepEqual([st.ran, again.repeat, again.ok], [1, true, { done: true, already: false }])
    await s.time.advance(1)
    const new_ = await s.app().hello().ask("session.stop", STOP, undefined, "r-1")
    assert.deepEqual([st.ran, new_.repeat], [2, false])
  })

  it("with other fields, or as another request: refused `invalid`, nothing done, and the log says so", async () => {
    const st = stopper()
    const s = testServer({ handlers: st.handlers })
    const app = s.app().hello()
    await app.ask("session.stop", STOP, undefined, "r-1")
    for (const [type, fields] of [["session.stop", { sessionId: "other" }], ["session.end", STOP]] as const) {
      const n = app.answers.get("r-1")!.length
      app.request(type, fields, "r-1")
      await s.core.idle()
      assert.deepEqual([app.answers.get("r-1")!.length, causeOf(app.answerTo("r-1"))], [n + 1, "invalid"], type)
    }
    assert.equal(st.ran, 1)
    assert.deepEqual(s.problems, [{ kind: "request_id_reused", type: "session.stop" }, { kind: "request_id_reused", type: "session.end" }])
  })

  it("from another device it is another request", async () => {
    const st = stopper()
    const s = testServer({ handlers: st.handlers })
    for (const d of [PHONE, OWNER]) assert.equal((await s.app(d).hello().ask("session.stop", STOP, undefined, "r-1")).repeat, false)
    assert.equal(st.ran, 2)
  })

  it("`busy` and `server_broke` are no outcome: it is tried again; any other refusal is one, and stays", async () => {
    let ran = 0
    const replies = [{ cause: "busy", retry: "now" }, "throw", { cause: "gone", retry: "no" }]
    const s = testServer({
      handlers: serves("session.end", async () => {
        const r = replies[ran++]
        if (typeof r === "string") throw new Error("x")
        return { refused: { ...r, says: "x" } }
      }),
    })
    const app = s.app().hello()
    for (let i = 0; i < 4; i++) {
      app.request("session.end", STOP, "r-1")
      await s.core.idle()
    }
    assert.deepEqual(app.answers.get("r-1")!.map((a) => [causeOf(a), a.repeat]), [["busy", false], ["server_broke", false], ["gone", false], ["gone", true]])
    assert.equal(ran, 3)
  })

  it("the connection went while it was being done: the next connection hears how it ended", async () => {
    const g = gate()
    const st = stopper(g.wait)
    const s = testServer({ handlers: st.handlers })
    const app = s.app().hello()
    app.request("session.stop", STOP, "r-1")
    await settle()
    app.socket.drop()
    g.open()
    await s.core.idle()
    const a = await s.app().hello().ask("session.stop", STOP, undefined, "r-1")
    assert.deepEqual([st.ran, app.answers.size, a.repeat], [1, 0, true])
  })

  it("a message is known by its own id too: under a new requestId it isn't typed a second time", async () => {
    let typed = 0
    const s = testServer({ handlers: serves("message.send", async () => (typed++, { ok: sample("message.send.answer").ok })) })
    const f = fieldsOf("message.send.request")
    const first = await s.app().hello().ask("message.send", f)
    const again = await s.app().hello().ask("message.send", f)
    assert.deepEqual([typed, again.repeat, again.ok], [1, true, first.ok])
    await s.app().hello().ask("message.send", { ...f, messageId: "msg-other" })
    assert.equal(typed, 2)
  })
})

describe("on disk", () => {
  it("the answer is there before it is sent", async () => {
    const memory = new MemoryAnswers()
    const g = gate()
    memory.hold = g.wait
    const s = testServer({ memory, handlers: stopper().handlers })
    const app = s.app().hello()
    app.request("session.stop", STOP, "r-1")
    await settle()
    assert.equal(app.answers.size, 0)
    g.open()
    await s.core.idle()
    assert.equal(causeOf(app.answerTo("r-1")), "ok")

    const time = new FakeTime()
    const t = await onDisk(time)
    const real = testServer({ time, memory: answersOnDisk(t.storage.remembered), handlers: stopper().handlers })
    const other = real.app().hello()
    let held: boolean | undefined
    const heard = other.socket.heard
    other.socket.heard = (text) => {
      if ((JSON.parse(text) as Json).type === "answer") held = t.file().includes('"r-1"')
      heard(text)
    }
    await other.ask("session.stop", STOP, undefined, "r-1")
    assert.equal(held, true)
  })

  it("after a restart: the first answer again, also of a message known by its id", async () => {
    const time = new FakeTime()
    const t = await onDisk(time)
    let ran = 0
    const handlers = { ...serves("session.stop", async () => (ran++, ok({ done: true, already: false }))), ...serves("message.send", async () => (ran++, { ok: sample("message.send.answer").ok })) }
    const first = testServer({ time, memory: answersOnDisk(t.storage.remembered), handlers, bootId: "boot-1" })
    const app = first.app().hello()
    await app.ask("session.stop", STOP, undefined, "r-1")
    await app.ask("message.send", fieldsOf("message.send.request"))
    first.core.stop()
    const second = testServer({ time, memory: answersOnDisk((await t.reopen()).remembered), handlers, bootId: "boot-2" })
    const back = second.app().hello()
    assert.deepEqual([(await back.ask("session.stop", STOP, undefined, "r-1")).repeat, (await back.ask("message.send", fieldsOf("message.send.request"))).repeat, ran], [true, true, 2])
  })

  it("a full disk: the answer says truly what was done, a repeat is still known, and the owner is told without a word of it", async () => {
    const time = new FakeTime()
    let full = false
    const disk: Disk = {
      ...realDisk,
      open: async (p, flags, mode) => {
        const h = await realDisk.open(p, flags, mode)
        const write: typeof h.write = (...a) => (full ? Promise.reject(Object.assign(new Error("ENOSPC: '/home/priya/secret'"), { code: "ENOSPC" })) : h.write(...a))
        return { ...h, write, read: h.read.bind(h), sync: h.sync.bind(h), chmod: h.chmod.bind(h), stat: h.stat.bind(h), close: h.close.bind(h) }
      },
    }
    const t = await onDisk(time, disk)
    const st = stopper()
    const s = testServer({ time, memory: answersOnDisk(t.storage.remembered), handlers: st.handlers })
    const app = s.app().hello()
    full = true
    assert.deepEqual((await app.ask("session.stop", STOP, undefined, "r-1")).ok, { done: true, already: false })
    assert.deepEqual(s.problems, [{ kind: "remember_failed", type: "session.stop", why: "in_memory" }])
    app.request("session.stop", STOP, "r-1")
    await s.core.idle()
    assert.deepEqual([st.ran, app.answerTo("r-1")!.repeat], [1, true])
  })

  const SECRET = "made-up-and-never-on-the-disk-00"
  const OPENS: [RequestType, (n: string) => Json][] = [
    ["speech.pass", (n) => ({ pass: n, expiresAt: 1 })],
    ["sealed.patch.open", (n) => ({ ...(sample("sealed.patch.open.answer").ok as Json), ticket: n })],
    ["web.open", (n) => ({ ...(sample("web.open.answer").ok as Json), url: `https://10.61.4.18:6328/w/${n}/` })],
    ["sealed.work.proposal", (n) => ({ ...(sample("sealed.work.proposal.answer").ok as Json), title: n })],
    ["files.view_private", (n) => ({ ...(sample("files.view_private.answer").ok as Json), ticket: n })],
  ]
  for (const [type, answer] of OPENS) {
    it(`TS-24, NS-18: ${type}: a repeat gets the same one and none is made twice, but it is never on disk, and after a restart it is made anew`, async () => {
      const time = new FakeTime()
      const t = await onDisk(time)
      let made = 0
      const handlers = serves(type, async () => ({ ok: answer(`${SECRET}${++made}`) }))
      const s = builtServer({ time, memory: answersOnDisk(t.storage.remembered), handlers })
      const app = s.app().hello()
      const f = fieldsOf(`${type}.request`)
      const first = await app.ask(type, f, undefined, "r-1")
      assert.ok(JSON.stringify(first.ok).includes(SECRET), JSON.stringify([first, s.problems]))
      const again = await s.app().hello().ask(type, f, undefined, "r-1")
      assert.deepEqual([again.repeat, again.ok, made], [true, first.ok, 1])
      await app.ask("accounts.rename", fieldsOf("accounts.rename.request"))
      assert.ok(t.file().includes("accounts.rename") && !t.file().includes(SECRET))
      s.core.stop()
      const later = builtServer({ time, memory: answersOnDisk((await t.reopen()).remembered), handlers })
      assert.deepEqual([(await later.app().hello().ask(type, f, undefined, "r-1")).repeat, made], [false, 2])
    })
  }

  const ABOUT_AN_ACCOUNT: [RequestType, string, string][] = [
    ["accounts.signin", "accounts.signin.request", "replace_account"],
    ["accounts.signin", "accounts.signin.request~isolated", "isolated_signin"],
    ["accounts.use", "accounts.use.request", "use_account"],
    ["accounts.remove", "accounts.remove.request", "remove_account"],
    ["session.restart", "session.restart.request~other-account", "other_account"],
    ["session.pick_up", "session.pick_up.request~other-account", "other_account"],
  ]
  for (const [type, name, kind] of ABOUT_AN_ACCOUNT) {
    it(`TS-15: ${name}: the question ${kind} may say whose an account is, so it is never on disk; after a restart it is asked anew, and that yes is good`, async () => {
      const time = new FakeTime()
      const t = await onDisk(time)
      const done = { n: 0 }
      const handlers = asks(type, [{ kind: kind as never, says: "Signed in as p…a@press.example.", warning: "Think." }], done)
      const s = builtServer({ time, memory: answersOnDisk(t.storage.remembered), handlers })
      const app = s.app().hello()
      const f = fieldsOf(name)
      const token = tokenOf(await app.ask(type, f, undefined, "r-q"))
      assert.equal(tokenOf(await s.app().hello().ask(type, f, undefined, "r-q")), token, "a repeat gets the same question")
      await app.ask("accounts.rename", fieldsOf("accounts.rename.request"))
      assert.ok(t.file().includes("accounts.rename") && !t.file().includes("press.example"))
      s.core.stop()
      const later = builtServer({ time, memory: answersOnDisk((await t.reopen()).remembered), handlers })
      const back = later.app().hello()
      const asked = await back.ask(type, f, undefined, "r-q")
      assert.notEqual(tokenOf(asked), token)
      assert.deepEqual([causeOf(await back.ask(type, f, [tokenOf(asked)], "r-yes")), done.n], ["ok", 1])
      assert.ok(t.file().includes("r-yes"), "what was done is on disk as ever")
    })
  }
})

describe("following is done again, not remembered", () => {
  it("the very frame of before opens the chat on the new connection, and its unfollow ends it there", async () => {
    const watched = new Set<string>()
    const s = testServer({
      handlers: {
        ...serves("chat.follow", async (_r, ctx) => {
          const ch = ctx.follow("chat:x")
          watched.add(ctx.connectionId)
          ch.onEnd(() => void watched.delete(ctx.connectionId))
          return { ok: sample("chat.follow.answer").ok }
        }),
        ...serves("chat.unfollow", async (_r, ctx) => ok({ done: true, already: !ctx.unfollow("chat:x") })),
      },
    })
    const f = { conversation: STOP }
    const a = s.app().hello()
    await a.ask("chat.follow", f, undefined, "f-1")
    await a.ask("chat.unfollow", f, undefined, "u-1")
    await a.ask("chat.follow", f, undefined, "f-2")
    a.socket.drop()
    assert.equal(watched.size, 0)
    const b = s.app().hello()
    assert.equal((await b.ask("chat.follow", f, undefined, "f-2")).repeat, false)
    assert.deepEqual([...watched], [b.socket.connectionId])
    assert.deepEqual((await b.ask("chat.unfollow", f, undefined, "u-1")).ok, { done: true, already: false })
    assert.equal(watched.size, 0)
  })
})

describe("a removed device", () => {
  it("TS-6: nothing of it is remembered, on disk either; paired again, it begins anew", async () => {
    const time = new FakeTime()
    const t = await onDisk(time)
    const st = stopper()
    const s = testServer({ time, memory: answersOnDisk(t.storage.remembered), handlers: st.handlers })
    await s.app().hello().ask("session.stop", STOP, undefined, "r-phone")
    await s.app(OWNER).hello().ask("session.stop", STOP, undefined, "r-owner")
    const all = s.core.picture.view().devices
    s.core.picture.setDevices(all.filter((d) => d.deviceId !== PHONE))
    await s.core.idle()
    assert.ok(!t.file().includes("r-phone") && t.file().includes("r-owner"))
    s.core.picture.setDevices(all)
    assert.equal((await s.app().hello().ask("session.stop", STOP, undefined, "r-phone")).repeat, false)
    await s.app().hello().ask("session.stop", STOP, undefined, "r-new")
    assert.ok(t.file().includes("r-new"), "it is remembered again")
    assert.equal(st.ran, 4)
  })

  it("TS-6, TS-24: what was still being made as it was removed isn't remembered; that its answers couldn't be taken off the disk is told", async () => {
    const g = gate()
    let made = 0
    const memory = new MemoryAnswers()
    const s = builtServer({ memory, handlers: serves("session.stop", async () => (made++, await g.wait, ok({ done: true, already: false }))) })
    s.app().hello().request("session.stop", STOP, "r-1")
    await settle()
    const all = s.core.picture.view().devices
    memory.full = true
    s.core.picture.setDevices(all.filter((d) => d.deviceId !== PHONE))
    memory.full = false
    g.open()
    await s.core.idle()
    assert.deepEqual([memory.rows, s.problems.map((p) => p.kind)], [[], ["forget_failed"]])
    s.core.picture.setDevices(all)
    await s.app().hello().ask("session.stop", STOP, undefined, "r-1")
    assert.equal(made, 2)
  })
})

it("a repeat of a question gives the same question, and its yes is good (PROTOCOL.md §4.4)", async () => {
  const done = { n: 0 }
  const s = testServer({ handlers: asks("session.end", [{ kind: "end_job", says: "End it?" }], done) })
  const app = s.app().hello()
  const first = await app.ask("session.end", STOP, undefined, "r-1")
  const again = await s.app().hello().ask("session.end", STOP, undefined, "r-1")
  assert.deepEqual([again.repeat, confirmationOf(again)], [true, confirmationOf(first)])
  assert.equal(refusedOf(first).cause, "needs_confirmation")
  assert.deepEqual([causeOf(await app.ask("session.end", STOP, [tokenOf(again)])), done.n], ["ok", 1])
})
