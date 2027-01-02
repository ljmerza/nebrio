/**
 * Writing: the accounts are written as the samples have them, and what SAFETY.md keeps where things leave the server
 * (TS-15, TS-17, TS-53, TS-87, TS-88, TS-97) is caught, each tried by a value built to break it. Errors never hold the value.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { writeAnswer, writeCli, writeEvent, WriteError, type AnswerOut, type CliName, type RequestType, type ServerEvent } from "../src/index.ts"
import { listSamples, assertSameMeaning } from "../src/testing/index.ts"
import { type Obj, sample, unsent } from "./helpers.ts"

const ev = (v: Obj) => writeEvent(v as ServerEvent)
const cli = (name: CliName, v: Obj) => writeCli(name, v as never)
/** The three ways the accounts leave: the event, the snapshot, the command. */
const ways: [string, (v: Obj) => unknown][] = [["accounts_changed", ev], ["snapshot~part-three", ev], ["cli.accounts", (v) => cli("cli.accounts", v)]]
/** Writes sample `name` with its accounts changed. */
const changed = (change: (list: Obj[]) => void, name = "accounts_changed", write = ev as (v: Obj) => unknown) => () => {
  const v = sample(name)
  change(v.accounts)
  return write(v)
}

test("the command's records with accounts are written as their samples", () => {
  for (const s of listSamples().filter((x) => ["cli.accounts", "cli.sealed.started"].includes(x.base))) {
    const v = sample(s.name)
    if (s.variant?.startsWith("unknown")) assert.throws(() => cli(s.base as CliName, v), WriteError)
    else assertSameMeaning(cli(s.base as CliName, v), v, s.name)
  }
})

describe("TS-15: no part of a sign-in leaves, and whose it is only half covered", () => {
  for (const [name, write] of ways) {
    test(name, () => {
      const at = "$.accounts[0].accounts[1]"
      for (const field of ["accessToken", "credentials", "email", "refreshToken"]) unsent(changed((l) => { l[0].accounts[1][field] = "sk-ant-ort01-SECRET" }, name, write), `${at}.${field}`, "SECRET")
      unsent(changed((l) => { l[0].isolated.token = "sk-ant-oat01-SECRET" }, name, write), "$.accounts[0].isolated.token", "SECRET")
      for (const whose of ["priya", "priya@quaver.example", "pr…a@quaver.example", "p…a@quaver.example\u202E"]) {
        unsent(changed((l) => { l[0].accounts[1].whose = whose }, name, write), `${at}.whose`, whose)
        unsent(changed((l) => { l[0].isolated.whose = whose }, name, write), "$.accounts[0].isolated.whose", whose)
      }
      assert.ok(changed((l) => { l[0].accounts[1].whose = "…@press.example" }, name, write)())
    })
  }
  test("the answers of the eight have room for ids, a pass and a time, and nothing else", () => {
    for (const s of listSamples().filter((x) => x.base.startsWith("accounts.") && x.part === "answer" && !x.variant?.startsWith("unknown"))) {
      const a = sample(s.name)
      if (!a.ok) continue
      a.ok.credentials = { accessToken: "sk-ant-oat01-SECRET" }
      unsent(() => writeAnswer(a as AnswerOut<RequestType>), "$.ok.credentials", "SECRET")
    }
  })
})

describe("TS-17: the list never contradicts itself, and says nothing nobody answered", () => {
  const broken: [string, (l: Obj[]) => void, string][] = [
    ["two in use", (l) => { l[0].accounts[1].inUse = true }, "[0].accounts[1].inUse"],
    ["none in use", (l) => { l[0].accounts[0].inUse = false }, "[0].accounts"],
    ["the main one isn't the first", (l) => { l[0].accounts.reverse() }, "[0].accounts[0].main"],
    ["two main ones", (l) => { l[0].accounts[1].main = true }, "[0].accounts[1].main"],
    ["two usual folders", (l) => { l[0].accounts[1].usual = true; l[0].accounts[1].shares = [] }, "[0].accounts[1].usual"],
    ["the usual folder isn't there", (l) => { l[0].accounts[0].usual = false }, "[0].accounts"],
    ["one id twice", (l) => { l[0].accounts[1].accountId = "ac-usual" }, "[0].accounts[1].accountId"],
    ["one name twice", (l) => { l[0].accounts[1].name = "Home" }, "[0].accounts[1].name"],
    ["a name with something hidden", (l) => { l[0].accounts[1].name = "Home\u200B" }, "[0].accounts[1].name"],
    ["eleven", (l) => { for (let i = 0; i < 9; i++) l[0].accounts.push({ ...l[0].accounts[1], accountId: `x${i}`, name: `n${i}` }) }, "[0].accounts"],
    ["none at all, though the agent is there", (l) => { l[0].accounts = [] }, "[0].accounts"],
    ["one agent twice", (l) => { l[1].agent = "claude_code" }, "[1].agent"],
    ["not known, but whose it is", (l) => { l[0].accounts[0].state = "not_known"; delete l[0].accounts[0].plan; delete l[0].accounts[0].endsAt }, "[0].accounts[0].whose"],
    ["not known, but its plan", (l) => { l[0].accounts[0].state = "not_known"; delete l[0].accounts[0].whose; delete l[0].accounts[0].endsAt }, "[0].accounts[0].plan"],
    ["not known, but its end", (l) => { l[0].accounts[0].state = "not_known"; delete l[0].accounts[0].whose; delete l[0].accounts[0].plan }, "[0].accounts[0].endsAt"],
    ["the isolated one not known, but whose", (l) => { l[0].isolated.state = "not_known" }, "[0].isolated.plan"],
    ["the isolated one never made, but whose", (l) => { l[0].isolated.state = "not_made" }, "[0].isolated.plan"],
  ]
  for (const [what, change, at] of broken) {
    test(what, () => { for (const [name, write] of ways) unsent(changed(change, name, write), `$.accounts${at}`) })
  }
  test("ten are written; an agent that isn't installed has none", () => {
    assert.ok(changed((l) => { for (let i = 0; i < 8; i++) l[0].accounts.push({ ...l[0].accounts[1], accountId: `x${i}`, name: `n${i}` }) })())
    assert.ok(ev(sample("accounts_changed~not-installed")))
  })
})

describe("a sign-in under way", () => {
  const under = (l: Obj[]) => l[0].accounts[1].signingIn as Obj
  test("one at a time for each agent, the isolated sessions' among them; one that is over may still be shown", () => {
    const other = (step: Obj) => changed((l) => { l[0].isolated.signingIn = { ...under(l), attemptId: "sa-8", step } }, "accounts_changed~in-its-terminal")
    for (const kind of ["checking", "in_terminal", "starting"]) unsent(other({ kind }), "$.accounts[0].isolated.signingIn")
    assert.ok(other({ kind: "failed", why: "timed_out" })())
    assert.ok(other({ kind: "done", at: 1 })())
    assert.ok(changed((l) => {
      l[1] = structuredClone(sample("accounts_changed").accounts.find((a: Obj) => a.agent !== l[0].agent))
      l[1].accounts[0].signingIn = { ...under(l), attemptId: "sa-8" }
    }, "accounts_changed~in-its-terminal")(), "another agent's")
  })
  test("TS-97: only a page a browser opens at a plain https host is offered; never the address in the error", () => {
    const page = (p: string) => changed((l) => { under(l).step.page = p }, "accounts_changed~in-its-terminal")
    for (const p of ["http://claude.ai/x", "https://cl\u0430ude.ai/", "https://claude.ai/\u202Egpj", "https://claude.ai@magpie.example/", "https://xn--clude-4ve.ai/", "javascript:alert(1)"]) unsent(page(p), "$.accounts[0].accounts[1].signingIn.step.page", p)
    const inside = (p: string) => changed((l) => { l[0].isolated.signingIn.step.page = p }, "accounts_changed~isolated-signing-in")
    unsent(inside("http://claude.ai/x"), "$.accounts[0].isolated.signingIn.step.page")
    assert.ok(inside("https://claude.ai/oauth/authorize?code=true")())
  })
  test("TS-97: no place for what its terminal showed or what was typed", () => {
    for (const k of ["code", "lines", "output"]) unsent(changed((l) => { under(l).step[k] = "SECRET" }, "accounts_changed~in-its-terminal"), `$.accounts[0].accounts[1].signingIn.step.${k}`, "SECRET")
  })
})

describe("TS-87: what an account shares", () => {
  const shares = (s: Obj[]) => changed((l) => { l[0].accounts[1].shares = s })
  const at = "$.accounts[0].accounts[1].shares"
  test("what follows is written by nobody here, what is copied belongs to the folder: never the other way round", () => {
    for (const part of ["instructions", "skills"]) { assert.ok(shares([{ part, how: "follows" }])()); unsent(shares([{ part, how: "copied_once" }]), `${at}[0].how`) }
    for (const part of ["tool_servers", "settings"]) { assert.ok(shares([{ part, how: "copied_once" }])()); unsent(shares([{ part, how: "follows" }]), `${at}[0].how`) }
    unsent(shares([{ part: "skills", how: "follows" }, { part: "skills", how: "follows" }]), `${at}[1].part`)
  })
  test("the usual folder shares nothing: it is whose setup it is", () => {
    unsent(changed((l) => { l[0].accounts[0].shares = [{ part: "skills", how: "follows" }] }), "$.accounts[0].accounts[0].shares")
  })
  test("what was left out is named, never its value", () => {
    const left = (x: string) => shares([{ part: "settings", how: "copied_once", leftOut: ["env", x] }])
    for (const x of ["\u202ESECRET", "a\nSECRET", "ANTHROPIC_API_KEY=SECRET", "Bearer eyJhbGciOiJSECRET", "sk-ant-api03-SECRET"]) unsent(left(x), `${at}[0].leftOut[1]`, "SECRET")
    for (const x of ["apiKeyHelper", "issue-tracker: its sign-in", "task-skeleton"]) assert.ok(left(x)(), x)
  })
})

describe("a session's account", () => {
  const session = (name: string, f: (s: Obj) => void) => () => { const v = sample(name); f(v.session); return ev(v) }
  test("TS-53: none with an isolated session, nor with a provider: neither runs in an account's folder", () => {
    const account = { accountId: "ac-2", name: "Work" }
    unsent(session("session_changed~sign-in-inside", (s) => { s.account = account }), "$.session.account")
    unsent(session("session_changed~with-an-account", (s) => { s.provider = { id: "pv-1", name: "OpenRouter" } }), "$.session.account")
    assert.ok(session("session_changed~with-an-account", () => {})())
  })
  test("its name is one clean line, and nothing of whose it is stands beside it", () => {
    unsent(session("session_changed~with-an-account", (s) => { s.account.name = "Work\u202E" }), "$.session.account.name")
    unsent(session("session_changed~with-an-account", (s) => { s.account.whose = "p…a@press.example" }), "$.session.account.whose")
  })
  test("in the snapshot too", () => {
    const v = sample("snapshot~part-three")
    v.sessions = [sample("session_changed~with-an-account").session]
    assert.ok(ev(v))
    v.sessions[0].account.name = " "
    unsent(() => ev(v), "$.sessions[0].account.name")
  })
})

test("cli.accounts: what an agent answered, or a name in a file, is one clean line on the person's terminal", () => {
  const bad = "x\u001B[2Jy"
  for (const [f, at] of [
    [(l: Obj[]) => { l[0].accounts[0].plan = bad }, "[0].accounts[0].plan"],
    [(l: Obj[]) => { l[0].accounts[0].says = bad }, "[0].accounts[0].says"],
    [(l: Obj[]) => { l[0].isolated.plan = bad }, "[0].isolated.plan"],
    [(l: Obj[]) => { l[0].isolated.says = "a\nb" }, "[0].isolated.says"],
    [(l: Obj[]) => { l[0].canAdd = { possible: false, why: "managed", says: bad } }, "[0].canAdd.says"],
  ] as const) unsent(changed(f, "cli.accounts", (v) => cli("cli.accounts", v)), `$.accounts${at}`)
})

test("TS-16: nebrio refuses an agent's change of accounts with 77", () => {
  const refused = (cause: string, exitCode: number) => () => cli("cli.refused", { cause, says: "Only you can change accounts, in your own shell.", exitCode })
  assert.ok(refused("from_an_agent", 77)())
  unsent(refused("from_an_agent", 1), "$.exitCode")
})

test("an MCP server's definition from the agent's own file isn't taken for an account", () => {
  const a = sample("setup.read.answer")
  a.ok.toolServers[0].definition = { command: "x", accounts: [{ whose: "priya" }], account: { name: " " }, canAdd: 1, revision: "r", sealed: 1, shares: [{ part: "x" }] }
  assert.ok(writeAnswer(a as AnswerOut<RequestType>))
})
