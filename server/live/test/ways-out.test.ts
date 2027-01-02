/**
 * What never leaves: units the contract wouldn't carry, by the rows of SAFETY.md, and anybody's words in the owner's log (CS-55, CS-58).
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { ok, ownQuestionDigest, REQUEST_TYPES, WriteError, type RequestType } from "../../codec/src/index.ts"
import { asks, builtServer, causeOf, fieldsOf, MemoryAnswers, OWNER, sample, serves, session, settle, type Json, type TestServer } from "./helpers.ts"

/** `value` with one thing changed. */
const but = (value: unknown, change: (v: never) => void) => {
  const v = structuredClone(value)
  change(v as never)
  return v as never
}
type Lists = { accounts: Json[]; isolated: Json }[]
type Choices = { lists: { agentsMay: boolean; listId: string; places: Json[] }[]; presets: { agentsMay: boolean; what: Json }[]; agentsMostMinutes: number }
type Answers = { questions: (Json & { words: string; digest: string; answered: Json })[]; folders: Json[] }[]

describe("a unit that breaks a rule is refused: nothing is sent, nothing changes, and the mistake doesn't repeat the words", () => {
  const settings = (s: TestServer) => s.core.picture.view().settings
  const accounts = sample("accounts_changed~in-its-terminal").accounts
  const line = sample("sealed_line_changed").line
  const choices = sample("isolated_choices_changed").choices
  const answers = sample("isolated_answers_changed").answers
  const BAD: [string, (s: TestServer) => void][] = [
    ["TS-1: a limit the slider hasn't", (s) => s.core.picture.setSettings({ ...settings(s), sealedLimit: { kind: "up_to", count: 4 } } as never)],
    ["TS-2: one entry twice in the line", (s) => s.core.picture.setSealedLine(but(line, (l: { waiting: unknown[] }) => void l.waiting.push(l.waiting[0])))],
    ["TS-3: places out of order", (s) => s.core.picture.setSealedLine(but(line, (l: { waiting: unknown[] }) => void l.waiting.reverse()))],
    ["TS-15: any part of the sign-in itself", (s) => s.core.picture.setAccounts(but(accounts, (a: Lists) => void (a[0].accounts[1].token = "secret")))],
    ["TS-15: a whole address", (s) => s.core.picture.setAccounts(but(accounts, (a: Lists) => void Object.assign(a[0].accounts[0], { state: "signed_in", whose: "secret@press.example" })))],
    ["TS-17: two in use", (s) => s.core.picture.setAccounts(but(accounts, (a: Lists) => a[0].accounts.forEach((x) => (x.inUse = true))))],
    ["TS-17: one agent twice", (s) => s.core.picture.setAccounts(but(accounts, (a: Lists) => void a.push(a[0])))],
    ["TS-97: a page that isn't https", (s) => s.core.picture.setAccounts(but(accounts, (a: Lists) => a[0].accounts.forEach((x) => x.signingIn && (((x.signingIn as Json).step as Json).page = "http://claude.ai/secret"))))],
    ["TS-27: a name with a hidden character", (s) => s.core.picture.setSession(session("x", { name: { text: { text: "secret \u202e", cut: false, covered: false, cleaned: false }, source: "given" } }))],
    ["TS-59: a ready list for agents before the person said so", (s) => s.core.picture.setIsolatedChoices(but(choices, (c: Choices) => c.lists.forEach((l) => void (l.agentsMay = true))))],
    ["TS-60: a number as a place", (s) => s.core.picture.setIsolatedChoices(but(choices, (c: Choices) => void (c.lists.at(-1)!.places[0].name = "80.0.0.9")))],
    ["TS-62: a preset for agents with the home network", (s) => s.core.picture.setIsolatedChoices(but(choices, (c: Choices) => c.presets.forEach((p) => ((p.agentsMay = true), (p.what.network = "home_network")))))],
    ["TS-65: one id twice, so that a yes would be for both", (s) => s.core.picture.setIsolatedChoices(but(choices, (c: Choices) => void (c.lists.at(-1)!.listId = c.lists[0].listId)))],
    ["TS-100: more calls in the background than there are", (s) => s.core.picture.setSession(session("x", { callsOut: { running: 1, background: 2 } }))],
    ["TS-99: what a call was given", (s) => s.core.picture.setSession(session("x", { callsOut: { running: 1, background: 0, given: "secret" } }))],
    ["TS-103: a choice nobody was offered", (s) => s.core.picture.setIsolatedAnswers(but(answers, (a: Answers) => void (a[0].questions[0].answered.choice = "secret")))],
    ["TS-104: other words under the digest of before", (s) => s.core.picture.setIsolatedAnswers(but(answers, (a: Answers) => void (a[0].questions[1].words += " secret")))],
    ["TS-104: words with something hidden in them", (s) => s.core.picture.setIsolatedAnswers(but(answers, (a: Answers) => {
      const q = a[0].questions[1]
      q.words += "\u202esecret"
      q.digest = ownQuestionDigest(q as never)
    }))],
    ["TS-114: trust given by a schedule", (s) => s.core.picture.setIsolatedAnswers(but(answers, (a: Answers) => void (a[0].folders[0].by = { kind: "schedule", scheduleId: "secret" })))],
    ["TS-25: a blocked prompt under another digest than what is shown", (s) => s.core.picture.setSession(but(sample("session_changed~allow-blocked").session, (x: { menu: Json }) => void (x.menu.what += " secret")))],
  ]
  for (const [what, put] of BAD) {
    it(what, () => {
      const s = builtServer()
      const app = s.app().hello()
      const before = s.core.picture.view()
      assert.throws(() => put(s), (e) => e instanceof WriteError && !/secret|80\.0\.0\.9/.test(e.message))
      assert.deepEqual([s.core.picture.view(), app.events.length], [before, 1])
    })
  }

  it("TS-151: half a character in a text keeps nothing back: a card, what it does, a chat's change, an answer and a notice go out with a sign in its place", async () => {
    const HALF = "caf\udcff"
    const s = builtServer({
      handlers: serves("session.tool_calls", async () => ({ ok: but(sample("session.tool_calls.answer").ok as Lists & Json, (c: { calls: { tool: Json }[] } & Json) => void (c.calls[0].tool.text = HALF)) })),
      notices: () => [{ kind: "set_aside", says: HALF, at: 1 }],
    })
    const app = s.app().hello()
    const seen = (): string => app.socket.sent.join("\n")
    assert.ok(seen().includes("caf\ufffd"), "the notice")
    s.core.picture.setSession(session("x", { lastWords: { text: HALF, cut: false, covered: false, cleaned: true } }))
    s.core.picture.setActivity("x", { helpers: [], workflows: [{ runId: "r", name: HALF, stage: "s", running: 1, done: 0, failed: 0 }] })
    s.core.tell(but(sample("side_answer"), (x: Json) => void (x.text = HALF)) as never)
    assert.deepEqual([(await app.ask("session.tool_calls", fieldsOf("session.tool_calls.request")) as any).ok.calls[0].tool.text, app.open], ["caf\ufffd", true])
    await s.core.idle()
    assert.ok(!/\\ud[89a-f]/i.test(seen()))
    assert.ok(seen().split("caf\ufffd").length >= 5, seen().slice(-2000))
    const later = s.app().hello()
    assert.ok(JSON.stringify(later.events).includes("caf\ufffd"), "one that connects anew has it too")
  })

  it("TS-7, TS-102: the same for answers: server_broke, and the connection stays", async () => {
    const calls = sample("session.tool_calls.answer").ok as { calls: { server: Json }[] }
    const work = sample("sealed.work.read.answer").ok as { files: Json[] }
    const wrong: [RequestType, unknown][] = [
      ["session.tool_calls", but(calls, (c: typeof calls) => void (c.calls[0].server.text = "secret \u202e"))],
      ["sealed.work.read", but(work, (w: typeof work) => void w.files.reverse())],
      ["sealed.work.push", { ...(sample("sealed.work.push.answer").ok as Json), host: "priya:secret@github.com" }],
    ]
    for (const [type, value] of wrong) {
      const s = builtServer({ handlers: serves(type, async () => ({ ok: value })) })
      const app = s.app().hello()
      assert.deepEqual([causeOf(await app.ask(type, fieldsOf(`${type}.request`))), app.open], ["server_broke", true], type)
      assert.ok(!(app.socket.sent.slice(1).join() + JSON.stringify(s.problems)).includes("secret"), type)
    }
  })
})

describe("the owner's log", () => {
  const MARK = "marked-word"
  /** Every text in `v` with the marked word behind it, one at a time. */
  function* marked(v: unknown, whole: unknown = v): Generator<Json> {
    if (typeof v !== "object" || v === null) return
    const o = v as Json
    for (const k of Object.keys(o)) {
      const was = o[k]
      if (typeof was === "string") {
        o[k] = `${was}${MARK}`
        yield structuredClone(whole) as Json
        o[k] = was
      } else yield* marked(was, whole)
    }
  }

  it("CS-55, CS-58: no word of what apps send, handlers answer or throw, or pieces put, whatever goes wrong with it; only names, numbers and lengths", async () => {
    let how = 0
    const handlers = Object.assign({}, ...REQUEST_TYPES.map((type) => serves(type, async (req) => {
      switch (how++ % 6) {
        case 0: throw new Error(MARK)
        case 1: throw Object.assign(new Error(MARK), { name: `${MARK} x` })
        case 2: return { ok: { ...(sample(`${type}.answer`).ok as Json), markedword: MARK, [MARK]: MARK } }
        case 3: return { refused: { cause: MARK, says: MARK, retry: "no" } }
        case 4: return { ok: (sample(`${type}.answer`).ok) }
        default: return { ok: req }
      }
    })))
    const s = builtServer({ handlers, memory: Object.assign(new MemoryAnswers(), { add: () => Promise.reject(Object.assign(new Error(MARK), { why: `${MARK} x` })) }) })
    const app = s.app().hello().alive(s.time)
    const send = async (type: string, f: Json) => {
      app.request(type, f)
      await s.core.idle()
    }
    for (const type of REQUEST_TYPES) {
      const f = fieldsOf(`${type}.request`)
      for (const x of marked(f)) await send(type, x)
      await send(type, { ...f, [MARK]: MARK, markedword: 1 })
      await send(type, Object.fromEntries(Object.keys(f).map((k) => [k, { [MARK]: MARK }])))
    }
    await send(MARK, {})
    await send("session.stop", { sessionId: MARK })
    how = 4
    app.request("session.stop", { sessionId: MARK }, MARK)
    app.request("session.stop", { sessionId: `${MARK}2` }, MARK)
    app.send(`{"type":"${MARK}"`)
    app.send({ type: MARK, [MARK]: MARK })
    app.send({ type: "tick", at: MARK })
    // Units: with a word too many, and those a snapshot can't be made of.
    for (const put of [
      () => s.core.picture.setSession(session(MARK, { [MARK]: MARK })),
      () => s.core.picture.setServer({ ...s.core.picture.view().server, name: `${MARK}\u202e`, markedword: MARK } as never),
      () => s.core.tell({ type: MARK } as never),
    ]) assert.throws(put, (e) => !(e as Error).message.includes(MARK) || (e as Error).message.includes(`.${MARK}`))
    s.core.onDeviceRemoved(() => {
      throw new Error(MARK)
    })
    s.core.forgetDevice(OWNER)
    await settle()
    const log = JSON.stringify(s.problems)
    for (const word of [MARK, "markedword"]) assert.ok(!log.includes(word), log.slice(Math.max(0, log.indexOf(word) - 200), log.indexOf(word) + 50))
    const kinds = new Set(s.problems.map((p) => p.kind))
    for (const kind of ["core_broke", "frame_dropped", "handler_bad_reply", "handler_cause_not_listed", "handler_threw", "remember_failed", "request_id_reused"]) assert.ok(kinds.has(kind as never), kind)
  })

  it("TS-24: a pass goes to its device alone, and into no log", async () => {
    const s = builtServer({ handlers: serves("speech.pass", async () => ok({ pass: "sp-very-secret".padEnd(40, "x"), expiresAt: 1 })) })
    const [app, other] = [s.app().hello(), s.app(OWNER).hello()]
    await app.ask("speech.pass", {})
    assert.deepEqual([app.socket.sent.join().includes("very-secret"), other.socket.sent.join().includes("very-secret"), JSON.stringify(s.problems).includes("secret")], [true, false, false])
  })

  it("a log that breaks doesn't break a connection", async () => {
    const s = builtServer({
      report: () => {
        throw new Error("x")
      },
      handlers: serves("session.stop", async () => Promise.reject(new Error("x"))),
    })
    const app = s.app().hello()
    app.send("{")
    assert.equal(causeOf(await app.ask("session.stop", { sessionId: "a" })), "server_broke")
    assert.equal(app.open, true)
  })

  it("what isn't asked anybody for isn't in it: a question's words", async () => {
    const s = builtServer({ handlers: asks("session.end", [{ kind: "end_job", says: "secret" }], { n: 0 }) })
    await s.app().hello().ask("session.end", { sessionId: "a" })
    assert.deepEqual(s.problems, [])
  })
})
