/**
 * The person's explicit yes (PROTOCOL.md §4.4; SAFETY.md VS-1, VS-4, TS-65): five minutes, once, for the device that was asked, for
 * exactly that request and exactly what was shown. Silence, a used one, a late one or somebody else's is none.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok, type ConfirmationKind, type Question, type RequestType } from "../../codec/src/index.ts"
import { listSamples } from "../../codec/src/testing/index.ts"
import type { RequestContext } from "../src/index.ts"
import {
  asks, builtServer, causeOf, confirmationOf, fieldsOf, FakeTime, gate, mistakes, OWNER, PHONE, refusedOf, sample, serves, SESSION, settle, testServer, THIEF, tokenOf, type FakeApp, type Json,
} from "./helpers.ts"

const MINUTE_MS = 60 * 1000
const END = { sessionId: SESSION }
const JOB: Question = { kind: "end_job", says: "End the background job? It can be picked up later." }
const cause = async (app: FakeApp, type: string, fields: Json, yes?: string[]) => causeOf(await app.ask(type, fields, yes))

/** `fields` with the value at `path` changed; undefined takes it out. */
function but(fields: Json, path: string, value: unknown): Json {
  const out = structuredClone(fields)
  const keys = path.split(".")
  const last = keys.pop()!
  const at = keys.reduce((o, k) => o[k] as Json, out)
  if (value === undefined) delete at[last]
  else at[last] = value
  return out
}

/** Safety rows, the request, the yes it asks for, its sample, and other requests that yes must not be good for. */
const CASES: [string, RequestType, ConfirmationKind, string, [string, unknown][]][] = [
  ["VS-1", "session.end", "end_job", "session.end.request", [["sessionId", "another"]]],
  ["TS-1", "sealed.limit.set", "sealed_no_limit", "sealed.limit.set.request~no-limit", []],
  ["TS-5", "isolated_note.set", "isolated_always", "isolated_note.set.request", []],
  ["NS-16", "schedule.put", "sealed_start", "schedule.put.request~start", [["what.folder", "/home/priya/code/other"], ["basedOn", "rv-9"], ["when", { kind: "daily", time: "00:01" }]]],
  ["TS-10", "sealed.work.bring", "bring_work", "sealed.work.bring.request", [["digest", "0".repeat(64)], ["realMark", "rm-2"], ["how", { kind: "branch", name: "photos" }]]],
  ["TS-10", "sealed.work.discard", "discard_work", "sealed.work.discard.request", [["sessionId", "another-copy"]]],
  ["TS-17, TS-19", "accounts.use", "use_account", "accounts.use.request", [["accountId", "ac-3"], ["basedOn", "ac-r13"], ["agent", "codex"]]],
  ["TS-19", "accounts.remove", "remove_account", "accounts.remove.request", [["accountId", "ac-3"], ["agent", "codex"]]],
  ["TS-19", "accounts.signin", "replace_account", "accounts.signin.request", [["where", { kind: "account", accountId: "ac-3" }], ["agent", "codex"]]],
  ["TS-88", "accounts.signin", "isolated_signin", "accounts.signin.request~isolated", [["agent", "codex"]]],
  ["TS-20, TS-94", "session.restart", "other_account", "session.restart.request~other-account", [["accountId", "ac-3"], ["sessionId", "another"]]],
  ["TS-20, TS-94", "session.pick_up", "other_account", "session.pick_up.request~other-account", [["accountId", "ac-3"], ["sessionId", "another"]]],
  ["TS-65", "isolated_choices.change", "isolated_wider", "isolated_choices.change.request", [["basedOn", "ch-8"], ["change.what.minutes", 240], ["change.what.browser", true], ["change.presetId", "ps-other"], ["change.name", "Orchard"]]],
  ["TS-65", "isolated_choices.change", "isolated_wider", "isolated_choices.change.request~list", [["basedOn", "ch-8"], ["change.places", ["docs.python.org", "pastebin.com"]], ["change.listId", "packages"]]],
  ["TS-65", "isolated_choices.change", "isolated_wider", "isolated_choices.change.request~agents-minutes", [["basedOn", "ch-8"], ["change.minutes", 61]]],
  ["TS-65, TS-81", "isolated_choices.change", "discard_copies", "isolated_choices.change.request~old-copies", [["basedOn", "ch-8"], ["change.days", 1]]],
  ["TS-65", "session.start", "sealed_places", "session.start.request~places", [
    ["sealed.less.places.names", ["docs.python.org", "example.org"]], ["sealed.less.places.names", ["example.org"]], ["sealed.less.places.lists", ["packages"]], ["sealed.less.clean", "own_left_out"],
    ["sealed.minutes", 31], ["sealed.presetId", undefined], ["folder", "/home/priya/code/other"],
  ]],
  ["TS-72, TS-74, TS-75", "sealed.work.push", "push_work", "sealed.work.push.request", [
    ["digest", "0".repeat(64)], ["placeMark", "pm-4"], ["branch", "nebrio/another"], ["title", "Something else"], ["text", "@everyone"], ["leaveOut", ["LICENSE"]], ["pull.base", "release"], ["pull.draft", true],
    ["pull", undefined], ["sessionId", "another-copy"],
  ]],
  ["TS-81", "sealed.kept.discard", "discard_copies", "sealed.kept.discard.request", [["basedOn", "kr-13"], ["what.sessionIds", ["b0b0b0b0-other"]]]],
  ["AS-1", "agent.update.switch", "agent_upkeep_on", "agent.update.switch.request~confirmed", []],
  ["AS-1", "agent.update.own", "agent_own_updater", "agent.update.own.request", []],
]

describe("a yes is for exactly what was shown", () => {
  for (const [row, type, kind, name, others] of CASES) {
    it(`${row}: ${name}: ${kind} holds once, for five minutes, for its device${others.length ? `, and for no other ${[...new Set(others.map(([p]) => p.split(".").at(-1)))].join(", ")}` : ""}`, async () => {
      const done = { n: 0 }
      const s = builtServer({ handlers: asks(type, [{ kind, says: "Do it?", warning: "Think." }], done) })
      const app = s.app().hello().alive(s.time)
      const owner = s.app(OWNER).hello().alive(s.time)
      const f = fieldsOf(name)
      const asked = await app.ask(type, f)
      assert.deepEqual([confirmationOf(asked).kind, confirmationOf(asked).says, confirmationOf(asked).expiresAt], [kind, "Do it?", s.time.now() + 5 * MINUTE_MS])
      const token = tokenOf(asked)
      const none: [string, () => Promise<unknown>][] = [
        ["invented", () => cause(app, type, f, ["cf-invented"])],
        ["another device", () => cause(owner, type, f, [token])],
        ...others.map(([path, value]): [string, () => Promise<unknown>] => [path, () => cause(app, type, but(f, path, value), [token])]),
      ]
      for (const [what, send] of none) assert.equal(await send(), "needs_confirmation", what)
      assert.equal(done.n, 0)
      assert.equal(await cause(app, type, f, [token]), "ok", "somebody else's try didn't use it up")
      assert.equal(await cause(app, type, f, [token]), "needs_confirmation", "used already")
      const [late, inTime] = [tokenOf(await app.ask(type, f)), tokenOf(await app.ask(type, f))]
      await s.time.advance(5 * MINUTE_MS - 1)
      assert.equal(await cause(app, type, f, [inTime]), "ok")
      await s.time.advance(1)
      assert.equal(await cause(app, type, f, [late]), "needs_confirmation", "too late")
      assert.deepEqual([done.n, mistakes(s)], [2, []])
    })
  }

  it("VS-1: silence is no yes: a question nobody answers does nothing, however long", async () => {
    const done = { n: 0 }
    const s = testServer({ handlers: asks("session.end", [JOB], done) })
    const app = s.app().hello().alive(s.time)
    await app.ask("session.end", END)
    await s.time.advance(3 * 60 * MINUTE_MS)
    app.socket.drop()
    await s.core.idle()
    assert.equal(done.n, 0)
  })

  it("VS-1: two requests with one yes at the same moment: one goes ahead", async () => {
    const done = { n: 0 }
    const s = testServer({ handlers: asks("session.end", [JOB], done) })
    const app = s.app().hello()
    const token = tokenOf(await app.ask("session.end", END))
    const [a, b] = [app.request("session.end", END, undefined, [token]), app.request("session.end", END, undefined, [token])]
    await s.core.idle()
    assert.deepEqual([[a, b].map((id) => causeOf(app.answerTo(id))).sort(), done.n], [["needs_confirmation", "ok"], 1])
  })

  it("CS-61, TS-32: a yes given on one server is none on another with the same devices, sessions and requests; a silent one holds up nobody", async () => {
    const time = new FakeTime()
    const [here, there] = [{ n: 0 }, { n: 0 }]
    const a = builtServer({ time, handlers: { ...asks("session.end", [JOB], here), ...serves("session.board", () => new Promise(() => {})) } })
    const b = builtServer({ time, handlers: asks("session.end", [JOB], there) })
    const [appA, appB] = [a.app().hello(), b.app().hello()]
    appA.request("session.board", fieldsOf("session.board.request"), "r-1")
    const token = tokenOf(await appA.ask("session.end", END, undefined, "r-2"))
    assert.equal(causeOf(await appB.ask("session.board", fieldsOf("session.board.request"), undefined, "r-1")), "ok")
    assert.equal(await cause(appB, "session.end", END, [token]), "needs_confirmation")
    assert.deepEqual([here.n, there.n], [0, 0])
    assert.equal(await cause(appA, "session.end", END, [token]), "ok")
    assert.deepEqual([here.n, there.n], [1, 0], "only the server that was pressed on did it")
    a.core.stop()
    assert.deepEqual([appA.socket.closedWith, appB.open], [4110, true])
  })
})

describe("the samples of a question", () => {
  for (const info of listSamples().filter((x) => x.message.endsWith(".answer") && (refusedOf(x.name.includes("unknown") ? {} : sample(x.name)).cause === "needs_confirmation"))) {
    const type = info.message.slice(0, -".answer".length) as RequestType
    it(`${info.name}: asked in those words; the yes is good for them alone`, async () => {
      const { id: _i, expiresAt: _e, ...shown } = confirmationOf(sample(info.name)) as unknown as Question & { id: string; expiresAt: number }
      let question = shown as Question
      const done = { n: 0 }
      const s = builtServer({ handlers: asks(type, () => [question], done) })
      const app = s.app().hello()
      const requests = listSamples().filter((x) => x.message === `${type}.request` && !x.name.includes("unknown")).map((x) => x.name)
      // The request that can bring this question about.
      let f: Json | undefined
      let asked: Json = {}
      for (const r of requests) {
        asked = await app.ask(type, (f = fieldsOf(r)))
        if (causeOf(asked) === "needs_confirmation") break
      }
      const { id, expiresAt, ...said } = confirmationOf(asked)
      assert.deepEqual([said, refusedOf(asked).says, refusedOf(asked).retry], [shown, refusedOf(sample(info.name)).says, refusedOf(sample(info.name)).retry])
      assert.equal(expiresAt, s.time.now() + 5 * MINUTE_MS)
      // What would happen is another thing by now: its words are others, and it is asked anew.
      question = { ...question, says: `${question.says} And one more.` }
      const anew = await app.ask(type, f!, [id as string])
      assert.deepEqual([causeOf(anew), confirmationOf(anew).says, done.n], ["needs_confirmation", question.says, 0])
      assert.deepEqual([await cause(app, type, f!, [tokenOf(anew)]), done.n], ["ok", 1])
    })
  }

  for (const info of listSamples().filter((x) => x.message.endsWith(".answer") && refusedOf(x.name.includes("unknown") ? {} : sample(x.name)).cause === "stale")) {
    const type = info.message.slice(0, -".answer".length) as RequestType
    it(`TS-65: ${info.name}: what it was based on has changed since: refused, an outcome, and a yes given before isn't kept for later`, async () => {
      let stale = false
      let ran = 0
      const kind = CASES.find(([, t]) => t === type)?.[2]
      const s = builtServer({
        handlers: serves(type, async (_r, ctx) => {
          if (kind) {
            const refused = ctx.ask({ kind, says: "Do it?" })
            if (refused) return refused
          }
          ran++
          return stale ? { refused: sample(info.name).refused } : { ok: sample(`${type}.answer`).ok }
        }),
      })
      const app = s.app().hello()
      const f = fieldsOf(kind ? CASES.find(([, t]) => t === type)![3] : `${type}.request`)
      const yes = kind ? [tokenOf(await app.ask(type, f))] : undefined
      stale = true
      const a = await app.ask(type, f, yes, "r-s")
      assert.deepEqual(refusedOf(a), sample(info.name).refused)
      const again = await s.app().hello().ask(type, f, yes, "r-s")
      assert.deepEqual([again.repeat, causeOf(again), ran], [true, "stale", 1])
      stale = false
      if (kind) assert.equal(await cause(app, type, f, yes), "needs_confirmation")
    })
  }
})

describe("several yeses for one request", () => {
  const f = fieldsOf("session.start.request~sealed")
  const both: Question[] = [{ kind: "sealed_start", says: "Nothing will be asked." }, { kind: "sealed_home_network", says: "It reaches your home network.", warning: "This can't be turned off." }]

  it("are asked one after the other; the newer one carries the earlier, and either way of sending them is good, once", async () => {
    for (const how of ["the newest", "all"]) {
      const done = { n: 0 }
      const s = builtServer({ handlers: asks("session.start", both, done) })
      const app = s.app().hello()
      const first = await app.ask("session.start", f)
      const second = await app.ask("session.start", f, [tokenOf(first)])
      assert.deepEqual([confirmationOf(first).kind, confirmationOf(second).kind, confirmationOf(second).warning, done.n], ["sealed_start", "sealed_home_network", "This can't be turned off.", 0])
      const yes = how === "all" ? [tokenOf(first), tokenOf(second)] : [tokenOf(second)]
      assert.equal(await cause(app, "session.start", f, yes), "ok", how)
      assert.equal(await cause(app, "session.start", f, [tokenOf(first), tokenOf(second)]), "needs_confirmation")
      assert.equal(done.n, 1)
    }
  })

  it("a handler that asks for them in parts would ask for ever: server_broke, and the log names it", async () => {
    const s = builtServer({
      handlers: serves("session.start", async (_r, ctx) => ctx.ask(both[0]) ?? ctx.ask(both[1]) ?? { ok: sample("session.start.answer").ok }),
    })
    const app = s.app().hello()
    const token = tokenOf(await app.ask("session.start", f))
    assert.equal(await cause(app, "session.start", f, [token]), "server_broke")
    assert.ok(s.problems.some((p) => p.kind === "yes_asked_in_parts" && p.type === "session.start"))
  })
})

describe("while a request with its yes runs", () => {
  /** Asks, waits, and asks again just before it does its thing, as a handler must that can't undo it. */
  function careful(question: () => Question, wait: Promise<void>, done: { n: number }) {
    return serves("session.end", async (_r, ctx) => {
      let refused = ctx.ask(question())
      if (refused) return refused
      await wait
      refused = ctx.ask(question())
      if (refused) return refused
      done.n++
      return ok({ done: true, already: false })
    })
  }

  it("asked again in the same words, the yes stands; in others (what would happen has changed), it is asked anew and nothing is done", async () => {
    for (const changes of [false, true]) {
      const g = gate()
      const done = { n: 0 }
      let says = "End it?"
      const s = testServer({ handlers: careful(() => ({ kind: "end_job", says }), g.wait, done) })
      const app = s.app().hello()
      const token = tokenOf(await app.ask("session.end", END))
      const id = app.request("session.end", END, undefined, [token])
      await settle()
      if (changes) says = "End it, and three more?"
      g.open()
      const a = await app.waitAnswer(id)
      assert.deepEqual([causeOf(a), done.n], changes ? ["needs_confirmation", 0] : ["ok", 1])
      if (changes) assert.deepEqual([confirmationOf(a).says, await cause(app, "session.end", END, [tokenOf(a)])], [says, "ok"])
    }
  })

  it("TS-6, TS-69: its device is removed meanwhile: the yes stands no longer, and nothing is done", async () => {
    const g = gate()
    const done = { n: 0 }
    const s = testServer({ handlers: careful(() => JOB, g.wait, done) })
    const thief = s.app(THIEF).hello()
    const token = tokenOf(await thief.ask("session.end", END))
    thief.request("session.end", END, "r-1", [token])
    await settle()
    s.core.forgetDevice(THIEF)
    g.open()
    await s.core.idle()
    assert.equal(done.n, 0)
  })

  it("TS-77: a request that came to nothing (server_broke, busy) keeps its yes for the very same request sent again, as long as that was good", async () => {
    for (const after of ["at once", "too late"]) {
      const results = [() => Promise.reject(new Error("x")), async () => ({ refused: { cause: "busy", says: "x", retry: "now" } }), async () => ok({ done: true, already: false })]
      let ran = 0
      const s = testServer({ handlers: serves("session.end", async (_r, ctx) => ctx.ask(JOB) ?? results[ran++]()) })
      const app = s.app().hello().alive(s.time)
      const yes = [tokenOf(await app.ask("session.end", END))]
      for (const [i, want] of ["server_broke", "busy"].entries()) {
        app.request("session.end", END, "r-1", yes)
        await s.core.idle()
        assert.deepEqual([causeOf(app.answerTo("r-1")), ran], [want, i + 1])
      }
      assert.equal(await cause(app, "session.end", END, yes), "needs_confirmation", "under another requestId it is another request")
      if (after === "too late") await s.time.advance(5 * MINUTE_MS)
      app.request("session.end", END, "r-1", yes)
      await s.core.idle()
      assert.deepEqual([causeOf(app.answerTo("r-1")), ran], after === "too late" ? ["needs_confirmation", 2] : ["ok", 3])
    }
  })
})

describe("a removed device", () => {
  it("TS-6: none of its yeses is good, one asked for while it was being removed neither, until it is paired again", async () => {
    let done = 0
    let hold: Promise<void> | undefined
    const s = testServer({
      handlers: serves("session.end", async (_r, ctx) => {
        await hold
        const refused = ctx.ask(JOB)
        if (refused) return refused
        done++
        return { ok: { done: true, already: false } }
      }),
    })
    const thief = s.app(THIEF).hello()
    const before = tokenOf(await thief.ask("session.end", END))
    const g = gate()
    hold = g.wait
    const asked = thief.ask("session.end", END)
    await settle()
    s.core.forgetDevice(THIEF)
    g.open()
    const during = tokenOf(await asked)
    hold = undefined
    // Other news of the device list that still names it doesn't bring it back.
    const all = s.core.picture.view().devices
    s.core.picture.setDevices(all.map((d) => ({ ...d, name: `${d.name}.` })))
    for (const yes of [before, during]) thief.request("session.end", END, undefined, [yes])
    await s.core.idle()
    assert.equal(done, 0)
    s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
    s.core.picture.setDevices(all, all.find((d) => d.deviceId === THIEF))
    const back = s.app(THIEF).hello()
    assert.equal(await cause(back, "session.end", END, [before, during]), "needs_confirmation")
    assert.equal(await cause(back, "session.end", END, [tokenOf(await back.ask("session.end", END))]), "ok")
  })
})

it("TS-6: a yes from before its removal isn't good for a device that was paired again meanwhile", async () => {
  const done = { n: 0 }
  const s = testServer({ handlers: asks("session.end", [JOB], done) })
  const before = tokenOf(await s.app(THIEF).hello().ask("session.end", END))
  const all = s.core.picture.view().devices
  s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
  s.core.picture.setDevices(all, all.find((d) => d.deviceId === THIEF))
  assert.equal(await cause(s.app(THIEF).hello(), "session.end", END, [before]), "needs_confirmation")
  assert.equal(done.n, 0)
})

it("TS-6: nor is one that its request came to nothing with", async () => {
  let done = 0
  const s = testServer({
    handlers: serves("session.end", async (_r, ctx) => ctx.ask(JOB) ?? (++done, { refused: { cause: "busy", says: "x", retry: "later" } })),
  })
  const thief = s.app(THIEF).hello()
  const token = tokenOf(await thief.ask("session.end", END))
  assert.equal(causeOf(await thief.ask("session.end", END, [token], "r-same")), "busy")
  const all = s.core.picture.view().devices
  s.core.picture.setDevices(all.filter((d) => d.deviceId !== THIEF))
  s.core.picture.setDevices(all, all.find((d) => d.deviceId === THIEF))
  assert.equal(causeOf(await s.app(THIEF).hello().ask("session.end", END, [token], "r-same")), "needs_confirmation")
  assert.equal(done, 1)
})

describe("what may be asked", () => {
  const WRONG: [string, RequestType, string, ConfirmationKind][] = [
    ["TS-65", "isolated_choices.change", "isolated_choices.change.request~remove-preset", "isolated_wider"],
    ["TS-65", "isolated_choices.change", "isolated_choices.change.request~old-copies-never", "discard_copies"],
    ["TS-81", "sealed.kept.discard", "sealed.kept.discard.request~packages", "discard_copies"],
    ["TS-65", "session.start", "session.start.request~fewer-tools", "sealed_places"],
    ["TS-10", "sealed.work.push", "sealed.work.push.request", "discard_work"],
    ["TS-88", "accounts.signin", "accounts.signin.request~isolated", "replace_account"],
    ["TS-88", "accounts.signin", "accounts.signin.request", "isolated_signin"],
    ["TS-20", "session.restart", "session.restart.request", "other_account"],
    ["TS-5", "isolated_note.set", "isolated_note.set.request~may-offer", "isolated_always"],
    ["TS-1", "settings.change", "settings.change.request", "isolated_wider"],
  ]
  for (const [row, type, name, kind] of WRONG) {
    it(`${row}: ${name} can't ask for ${kind}: nobody is asked, nothing is done, and the log names the request without its words`, async () => {
      const done = { n: 0 }
      const s = builtServer({ handlers: asks(type, [{ kind, says: "Secret words?", warning: "x" }], done) })
      const a = await s.app().hello().ask(type, fieldsOf(name))
      assert.deepEqual([causeOf(a), done.n], ["server_broke", 0])
      assert.ok(s.problems.some((p) => p.kind === "yes_not_its_own" && p.type === type))
      assert.ok(!JSON.stringify(s.problems).includes("Secret"))
    })
  }

  it("TS-1, TS-5, TS-10, TS-19, TS-20, TS-81, TS-88: a handler that forgets to ask is named in the owner's log; what needs no yes isn't", async () => {
    const s = builtServer({
      handlers: serves("session.restart", async (req) => ok({ done: true, already: false, ...(req.accountId === undefined ? {} : { sessionId: "9c9c9c9c-on" }) } as never)),
    })
    const app = s.app().hello()
    const told = () => s.problems.flatMap((p) => (p.kind === "done_without_yes" ? [p.type] : []))
    const send = (name: string) => app.ask(name.slice(0, name.indexOf(".request")), fieldsOf(name))
    const forgot = [
      "sealed.limit.set.request~no-limit", "isolated_note.set.request", "sealed.work.bring.request", "sealed.work.discard.request", "sealed.work.push.request", "sealed.kept.discard.request",
      "isolated_choices.change.request~old-copies", "accounts.use.request", "accounts.remove.request", "accounts.signin.request~isolated", "session.restart.request~other-account",
      "agent.update.switch.request~confirmed", "agent.update.own.request",
    ]
    for (const name of forgot) assert.equal(causeOf(await send(name)), "ok", name)
    assert.deepEqual(told(), forgot.map((n) => n.slice(0, n.indexOf(".request"))))
    for (const name of ["accounts.add.request", "isolated_choices.change.request~old-copies-never", "isolated_choices.change.request~remove-preset", "isolated_note.set.request~may-offer", "isolated_note.set.request~not-told", "sealed.kept.discard.request~packages", "sealed.limit.set.request", "session.restart.request"]) {
      assert.equal(causeOf(await send(name)), "ok", name)
    }
    assert.equal(told().length, forgot.length, "stricter never asks")
    const already = builtServer({ handlers: serves("accounts.use", async () => ok({ done: true, already: true, running: 0 } as never)) })
    await already.app().hello().ask("accounts.use", fieldsOf("accounts.use.request"))
    assert.deepEqual(mistakes(already), [], "it was so already: nothing was done")
  })
})

describe("what the owners of units do with it", () => {
  it("TS-65: a name added by a second device between question and yes: stale, and the yes is for nothing else", async () => {
    let revision = 7
    const changed: Json[] = []
    const s = builtServer({
      handlers: serves("isolated_choices.change", async (req, ctx: RequestContext) => {
        if (req.basedOn !== `ch-${revision}`) return { refused: { cause: "stale", says: "They were changed meanwhile.", retry: "no" } }
        const c = req.change as Json
        if (c.agentsMay) {
          const refused = ctx.ask({ kind: "isolated_wider", says: `Agents may then reach ${(c.places as string[]).join(", ")}.` })
          if (refused) return refused
        }
        changed.push(c)
        revision++
        return ok({ done: true, already: false })
      }),
    })
    const [app, owner] = [s.app(PHONE).hello(), s.app(OWNER).hello()]
    const docs = (basedOn: string, places: string[], agentsMay: boolean) => ({ basedOn, change: { kind: "put_list", listId: "ls-docs", name: "Documentation", places, agentsMay } })
    const mine = docs("ch-7", ["docs.python.org"], true)
    const token = tokenOf(await app.ask("isolated_choices.change", mine))
    assert.equal(await cause(owner, "isolated_choices.change", docs("ch-7", ["docs.python.org", "pastebin.com"], false)), "ok")
    assert.equal(await cause(app, "isolated_choices.change", mine, [token]), "stale")
    assert.equal(await cause(app, "isolated_choices.change", { ...mine, basedOn: "ch-8" }, [token]), "needs_confirmation")
    assert.deepEqual(changed.map((c) => c.agentsMay), [false])
  })

  it("VS-4: an answer goes only to the ask that was shown: one replaced meanwhile is gone or another, and nothing is allowed", async () => {
    let open = { askId: "ask-pear", digest: "a".repeat(64) }
    const allowed: string[] = []
    const s = testServer({
      handlers: serves("ask.answer", async (req) => {
        if (req.askId !== open.askId) return { refused: { cause: "gone", says: "That request is no longer open.", retry: "no" } }
        if (req.digest !== open.digest) return { refused: { cause: "invalid", says: "x", retry: "no", field: "digest" } }
        allowed.push(open.askId)
        return { ok: sample("ask.answer.answer").ok }
      }),
    })
    const app = s.app().hello()
    const f = { ...fieldsOf("ask.answer.request"), askId: "ask-pear", digest: "a".repeat(64) }
    open = { askId: "ask-plum", digest: "b".repeat(64) }
    assert.equal(await cause(app, "ask.answer", f), "gone")
    assert.equal(await cause(app, "ask.answer", { ...f, askId: "ask-plum" }), "invalid")
    assert.deepEqual(allowed, [])
    assert.equal(await cause(app, "ask.answer", { ...f, askId: "ask-plum", digest: "b".repeat(64) }), "ok")
    assert.deepEqual(allowed, ["ask-plum"])
  })
})
