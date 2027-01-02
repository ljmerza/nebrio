import { test } from "node:test"
import assert from "node:assert/strict"
import { cut, HIDDEN as MASK } from "../../conversations/src/guard.ts"
import { guard, mask } from "../src/guard.ts"

test("V-37 VS-17: an access token in the latest words is covered at the server", () => {
  const g = guard("Use this: Authorization: Bearer pearPLUM48213796quince5082461397 and go", 300)
  assert.equal(g.covered, true)
  assert.ok(!g.text.includes("pearPLUM48213796"))
  assert.ok(g.text.includes(`Bearer ${MASK}`))
})

test("VS-17: secrets of many shapes are covered; their names stay readable", () => {
  // Whose they are, by the alphabet: Amazon, Anthropic, GitHub (its two kinds), OpenSSH. Then those that are nobody's, by the number of their RFC: an address with a password (3986), a JWT (7519).
  const cases = [
    "AKIAPEARPLUMQUINCE48",
    "sk-ant-api03-PearPlumQuinceSloeMedlar48213",
    "ghp_PearPlumQuinceSloeMedlarDamson482137",
    "github_pat_11PEARPLUM4821379650_quincesloemedlardamsoncherry",
    "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----",
    "https://priya:gravel-pie@quaver.example/choirbook.git",
    ["{\"alg\":\"HS256\"}", "{\"sub\":\"priya\"}", "signed by the choir's master"].map((part) => Buffer.from(part).toString("base64url")).join("."),
  ]
  for (const s of cases) {
    const m = mask(`before ${s} after`)
    assert.equal(m.covered, true, s)
    assert.ok(m.text.includes(MASK), s)
    assert.ok(m.text.startsWith("before "), s)
  }
  const named = mask("export API_TOKEN=s3cr3tvalue123")
  assert.equal(named.covered, true)
  assert.ok(named.text.includes("API_TOKEN="))
  assert.ok(!named.text.includes("s3cr3tvalue123"))
})

test("VS-17: ordinary words are not covered", () => {
  const m = mask("Pruned the hedge; 3 tests pass in src/trees/pear.ts")
  assert.equal(m.covered, false)
})

test("VS-17: invisible, direction-changing and control characters are shown as visible marks; space joined", () => {
  const c = guard("a‮b​c\u0007d   \n\t e", 300)
  assert.equal(c.cleaned, true)
  assert.ok(!c.text.includes("‮"))
  assert.ok(!c.text.includes("​"))
  assert.ok(c.text.includes("⟨U+0007⟩"))
  assert.ok(c.text.includes("⟨U+202E⟩"))
  assert.ok(c.text.includes("⟨U+200B⟩"))
  assert.ok(c.text.endsWith("d e"))
})

test("VS-17: cut by characters, never splitting one", () => {
  const k = cut("😀".repeat(10), 5)
  assert.equal(k.cut, true)
  assert.equal(Array.from(k.text).length, 5)
  assert.ok(k.text.endsWith("…"))
  assert.deepEqual(cut("short", 10), { text: "short", cut: false })
})

test("VS-17: a guarded text says what was done to it", () => {
  const g = guard("x".repeat(400), 300)
  assert.deepEqual([g.cut, g.covered, g.cleaned], [true, false, false])
})
