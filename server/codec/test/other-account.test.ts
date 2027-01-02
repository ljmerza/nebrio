/**
 * Work changes accounts only by a request that names one, after its own yes (SAFETY.md TS-20, TS-88, TS-94).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import {
  readAppFrame, writeAnswer, mayAskFor, requestMayAskFor, tooLarge, limits,
  REQUEST_CONFIRMATION, REQUEST_TYPES, SIGNIN_CONFIRMATION, WriteError, type AnswerOut, type RequestType,
} from "../src/index.ts"
import { answered, request, sample } from "./helpers.ts"

type Obj = Record<string, any>
const said = async (v: Obj, reply: unknown) => { const { reply: r, problems } = await answered(v, reply); return { reply: r, problems } }

describe("going on with another account", () => {
  const both = ["session.restart", "session.pick_up"] as const
  test("TS-20: the yes for it, and the session it goes on as, only for a request that names an account", async () => {
    const yes = { refused: sample("session.restart.answer~other-account-needs-confirmation").refused }
    const went = { ok: sample("session.restart.answer~went-on-with-another-account").ok }
    for (const t of both) {
      const named = sample(`${t}.request~other-account`)
      assert.deepEqual(await said(named, yes), { reply: yes, problems: [] }, t)
      assert.equal(requestMayAskFor(request(named), "other_account"), true)
      const plain = sample(`${t}.request`)
      assert.equal(requestMayAskFor(request(plain), "other_account"), false)
      const { reply, problems } = await said(plain, yes)
      assert.equal(reply.refused.cause, "server_broke", t)
      assert.deepEqual(problems.map((p) => [p.kind, p.path]), [["bad_reply", "$.refused.confirmation.kind"]])
    }
    assert.deepEqual(await said(sample("session.restart.request~other-account"), went), { reply: went, problems: [] })
    const { reply, problems } = await said(sample("session.restart.request"), went)
    assert.equal(reply.refused.cause, "server_broke")
    assert.deepEqual(problems.map((p) => [p.kind, p.path]), [["bad_reply", "$.ok.sessionId"]])
    // Restarted in place, as ever.
    const doneInPlace = { ok: { done: true, already: false } }
    for (const n of ["session.restart.request", "session.restart.request~other-account"]) assert.deepEqual(await said(sample(n), doneInPlace), { reply: doneInPlace, problems: [] })
  })
  test("TS-94: at a limit it can be `forbidden`, and only naming an account is what is forbidden about a restart", async () => {
    const no = { refused: sample("session.restart.answer~at-a-limit").refused }
    assert.deepEqual(await said(sample("session.restart.request~other-account"), no), { reply: no, problems: [] })
    assert.deepEqual(await said(sample("session.pick_up.request~other-account"), no), { reply: no, problems: [] })
    const { reply, problems } = await said(sample("session.restart.request"), no)
    assert.equal(reply.refused.cause, "server_broke")
    assert.deepEqual(problems, [{ kind: "cause_not_listed", type: "session.restart", cause: "forbidden" }])
  })
})

describe("yeses", () => {
  const yes = (kind: string, more: Obj = { warning: "w" }) => ({ refused: { cause: "needs_confirmation", says: "x", retry: "no", confirmation: { id: "cf", kind, says: "x", expiresAt: 1, ...more } } })
  test("each kind belongs to its own requests", () => {
    assert.equal(REQUEST_CONFIRMATION["accounts.use"], "use_account")
    assert.equal(REQUEST_CONFIRMATION["accounts.remove"], "remove_account")
    assert.deepEqual(SIGNIN_CONFIRMATION, { account: "replace_account", isolated: "isolated_signin" })
    const where = (kind: string) => REQUEST_TYPES.filter((t) => mayAskFor(t, kind)).sort()
    assert.deepEqual(where("use_account"), ["accounts.use"])
    assert.deepEqual(where("remove_account"), ["accounts.remove"])
    assert.deepEqual(where("other_account"), ["session.pick_up", "session.restart"])
    assert.deepEqual(where("isolated_signin"), ["accounts.signin"])
    for (const t of ["accounts.remove", "accounts.signin", "accounts.use"]) for (const kind of ["end_job", "other_account", "sealed_start", "sign_out_everywhere"]) assert.equal(mayAskFor(t, kind), false, `${t} ${kind}`)
  })
  test("TS-88: signing in inside asks with the yes that says what it means, and never with another", async () => {
    const isolated = sample("accounts.signin.request~isolated")
    const account = sample("accounts.signin.request")
    const plan = sample("signin.start.request")
    for (const [v, kind, may] of [
      [isolated, "isolated_signin", true], [isolated, "replace_account", false], [account, "replace_account", true], [account, "isolated_signin", false],
      [plan, "replace_account", true], [plan, "isolated_signin", false],
    ] as const) {
      assert.equal(requestMayAskFor(request(v), kind), may, `${v.type} ${kind}`)
      const { reply } = await said(v, yes(kind))
      assert.equal(reply.refused.cause, may ? "needs_confirmation" : "server_broke", `${JSON.stringify(v)} ${kind}`)
    }
  })
  test("TS-88: that yes is never sent without its warning", async () => {
    const a = sample("accounts.signin.answer~isolated-needs-confirmation")
    assert.ok(writeAnswer(a as AnswerOut<RequestType>))
    for (const warning of [undefined, "", "  "]) {
      a.refused.confirmation.warning = warning
      assert.throws(() => writeAnswer(a as AnswerOut<RequestType>), (e) => e instanceof WriteError && e.path === "$.refused.confirmation.warning")
    }
  })
  test("needs_confirmation always says for what", async () => {
    for (const t of ["accounts.remove", "accounts.signin", "accounts.use"]) {
      const { problems } = await said(sample(`${t}.request`), { refused: { cause: "needs_confirmation", says: "x", retry: "no" } })
      assert.equal(problems[0]?.path, "$.refused.confirmation", t)
    }
  })
  test("another account, another agent, a changed list or another place → another digest, so a yes given before doesn't fit", () => {
    const digest = (v: Obj) => { const r = readAppFrame(JSON.stringify(v)); return r.kind === "request" ? r.digest : assert.fail(JSON.stringify(r)) }
    for (const [name, changes] of [
      ["accounts.use.request", [{ accountId: "ac-3" }, { agent: "codex" }, { basedOn: "ac-r13" }]],
      ["accounts.remove.request", [{ accountId: "ac-3" }, { agent: "codex" }]],
      ["accounts.signin.request", [{ where: { kind: "isolated" } }, { where: { kind: "account", accountId: "ac-3" } }]],
      ["session.restart.request~other-account", [{ accountId: "ac-3" }, { accountId: undefined }]],
      ["session.pick_up.request~other-account", [{ accountId: "ac-3" }, { accountId: undefined }]],
    ] as [string, Obj[]][]) {
      const v = sample(name)
      const all = [digest(v), ...changes.map((c) => digest({ ...v, ...c }))]
      assert.equal(new Set(all).size, all.length, name)
      assert.equal(digest({ ...v, requestId: "other", confirmed: ["cf"] }), all[0], name)
    }
    assert.equal(digest(sample("accounts.use.request~confirmed")), digest(sample("accounts.use.request")))
  })
})

test("too many accounts is said in accounts", () => {
  const r = tooLarge(limits.ACCOUNTS_MAX, "accounts", 11)
  assert.deepEqual([r.limit, r.limitUnit, r.size], [10, "accounts", 11])
})

test("handedOver is said only where the request named another account; in place the conversation itself goes on", async () => {
  const { ok } = sample("session.restart.answer~handed-over")
  assert.deepEqual((await said(sample("session.restart.request~trusted"), { ok })).problems, [])
  const r = await said(sample("session.restart.request"), { ok: { done: true, already: false, handedOver: true } })
  assert.equal(r.reply.refused.cause, "server_broke")
  assert.equal((r.problems[0] as Obj).path, "$.ok.handedOver")
  assert.deepEqual((await said(sample("session.restart.request"), { ok: { done: true, already: false, handedOver: false } })).problems, [])
})

