/** Reading: what an app may ask about accounts, and what is refused from the request alone (PROTOCOL.md §11.5). */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, readTerminalFrame, isAccountName, isHalfCovered, isSignInPage, type Inbound } from "../src/index.ts"
import { type Obj, sample } from "./helpers.ts"

const read = (v: unknown): Inbound => readAppFrame(JSON.stringify(v))
const reads = (v: unknown) => assert.equal(read(v).kind, "request", JSON.stringify(read(v)))
function invalid(v: unknown, field: string, secret?: string) {
  const r = read(v)
  assert.equal(r.kind, "refused", JSON.stringify(r))
  if (r.kind !== "refused") return
  assert.deepEqual([r.refusal.cause, r.refusal.field], ["invalid", field])
  if (secret) assert.ok(!JSON.stringify(r).includes(secret))
}

describe("a name is 1 to 36 characters on one line, with nothing hidden", () => {
  const good = ["H", "Work (Team)", "Büro", "x".repeat(36)]
  const bad = ["", "   ", "a\nb", "a\u2028b", "a\rb", "a\tb", "Home\u202E", "Ho\u200Bme", "x".repeat(37)]
  for (const type of ["accounts.add", "accounts.rename"]) {
    test(type, () => {
      for (const name of good) reads({ ...sample(`${type}.request`), name })
      for (const name of bad) invalid({ ...sample(`${type}.request`), name }, "name")
    })
  }
  test("isAccountName reads them the same way, for names from the terminal", () => {
    for (const n of good) assert.ok(isAccountName(n), n)
    for (const n of [...bad, undefined, 3]) assert.ok(!isAccountName(n as string), JSON.stringify(n))
  })
})

describe("TS-87: what an added account shares is said, and only what can be shared", () => {
  const add = (shares: unknown) => ({ ...sample("accounts.add.request"), shares })
  test("none, some or all of the four; each once", () => {
    for (const s of [[], ["settings"], ["instructions", "skills", "tool_servers", "settings"]]) reads(add(s))
    invalid(add(["skills", "skills"]), "shares")
    invalid(add("skills"), "shares")
  })
  test("not said at all, or a part nobody may share → invalid, never passed over", () => {
    const v = sample("accounts.add.request")
    delete v.shares
    invalid(v, "shares")
    for (const part of ["plugins", "sign_in", "credentials", "constructor", "__proto__", 1]) invalid(add(["skills", part]), "shares[1]")
  })
})

describe("where to sign in", () => {
  const signin = (where: unknown) => ({ ...sample("accounts.signin.request"), where })
  test("an account by its id, or the isolated sessions'; nothing else", () => {
    reads(signin({ kind: "isolated" }))
    reads(signin({ kind: "account", accountId: "ac-2" }))
    invalid(signin({ kind: "account" }), "where.accountId")
    invalid(signin({ kind: "account", accountId: "" }), "where.accountId")
    invalid(signin({ kind: "folder", path: "/home/priya/.claude" }), "where.kind")
    invalid(signin("isolated"), "where")
  })
  test("TS-53: an account named beside `isolated` reaches no handler", () => {
    const r = read(signin({ kind: "isolated", accountId: "ac-2" }))
    assert.deepEqual(r.kind === "request" && (r.request as Obj).where, { kind: "isolated" })
  })
})

test("TS-17: using one names the list the person saw", () => {
  const v = sample("accounts.use.request")
  delete v.basedOn
  invalid(v, "basedOn")
  invalid({ ...sample("accounts.use.request"), basedOn: "" }, "basedOn")
})

test("`accountId` of a restart or picking up: an id, or not there at all", () => {
  for (const t of ["session.restart", "session.pick_up"]) {
    const v = sample(`${t}.request~other-account`)
    reads(v)
    for (const accountId of ["", "x".repeat(65), null, 2, ["ac-2"]]) invalid({ ...v, accountId }, "accountId")
  }
})

test("TS-15: a sign-in sent along by mistake reaches no handler, no note and no refusal", () => {
  const token = "sk-ant-oat01-SECRET"
  const r = read({ ...sample("accounts.add.request"), token, credentials: { accessToken: token } })
  assert.equal(r.kind, "request")
  assert.ok(!JSON.stringify(r).includes("SECRET"))
  invalid({ ...sample("accounts.add.request"), shares: [token] }, "shares[0]", "SECRET")
  invalid({ ...sample("accounts.signin.stop.request"), attemptId: [token] }, "attemptId", "SECRET")
})

test("TS-97: what is typed into a sign-in's terminal is only handed on; a bad frame says where, never what", () => {
  const typed = "code-SECRET#state"
  assert.deepEqual(readTerminalFrame(JSON.stringify({ type: "terminal.input", data: typed })), { kind: "terminal", frame: { type: "terminal.input", data: typed } })
  for (const bad of [{ type: "terminal.input", data: [typed] }, { type: "terminal.input", text: typed }, { type: typed }, typed]) {
    const r = readTerminalFrame(JSON.stringify(bad))
    assert.equal(r.kind, "dropped")
    assert.ok(!JSON.stringify(r).includes("SECRET"))
  }
})

describe("isSignInPage: what may be offered to open (TS-97)", () => {
  const hosts = ["claude.ai", "auth.openai.com"]
  test("https at one of the maker's hosts", () => {
    for (const p of ["https://auth.openai.com/a#b", "https://claude.ai", "https://claude.ai/oauth/authorize?code=true&client_id=example"]) assert.ok(isSignInPage(p, hosts), p)
  })
  test("another site, letters that pass for others, a user before the host, another way in → no", () => {
    for (const p of [
      "", " https://claude.ai/", "//claude.ai/", "http://claude.ai/", "https://", "https://cl\u0430ude.ai/", "https://claude.ai./",
      "https://claude.ai.magpie.example/oauth", "https://claude.ai/\n", "https://claude.ai/\u202Ex", "https://claude.ai/a b",
      "https://claude.ai:8443/", "https://claude.ai@magpie.example/", "https://magpie.example/claude.ai", "https://magpie.example\\@claude.ai/",
      "https://sub.claude.ai/", "https://xn--clude-4ve.ai/", "https:/claude.ai/", "javascript:alert(1)",
    ]) assert.ok(!isSignInPage(p, hosts), p)
  })
  test("without the hosts it still holds the shape, for the writer", () => {
    assert.ok(isSignInPage("https://magpie.example/oauth"))
    for (const p of ["http://claude.ai/", "https://a@claude.ai/", "https://cl\u0430ude.ai/", "https://xn--clude-4ve.ai/"]) assert.ok(!isSignInPage(p), p)
    assert.ok(!isSignInPage("https://claude.ai/", []), "no host is none allowed")
  })
})

test("isHalfCovered: at most the first and last letter of the first part", () => {
  for (const w of ["p…a@quaver.example", "ü…😀@quaver.example", "…@quaver.example"]) assert.ok(isHalfCovered(w), w)
  for (const w of ["priya", "priya@quaver.example", "pr…a@quaver.example", "p…a@", "p…a@quaver.example priya@quaver.example", "p…a@quaver.example\u202E", "p…ya@quaver.example", "…"]) assert.ok(!isHalfCovered(w), w)
})
