/**
 * The sentences, letter for letter as the contract's samples have them, and that every refusal can be written in the contract's form, with the
 * status its cause has (PROTOCOL §2.2). Which of them is given when: `judging.test.ts` and the others.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { httpStatusOf, writeHttp, type Refusal } from "../../codec/src/index.ts"
import { loadSample, readByName } from "../../codec/src/testing/index.ts"
import { CLOSE, closeWords } from "../src/index.ts"
import { besideTheCode, CODE_LASTS, CODE_OVER, minutes, REFUSED } from "../src/says.ts"

const SHA = "ab".repeat(32)

test("a refusal the contract has a sample of is that sample, letter for letter", () => {
  const same: [string, Refusal][] = [
    ["http.refusal", REFUSED.tooManyCodes(401_000)],
    ["http.refusal~certificate-wait-first", REFUSED.certificatesWaitFirst(600_000)],
    ["http.refusal~certificate", REFUSED.certificateNeeded()],
    ["http.refusal~code-spent", REFUSED.codeSpent()],
    ["http.refusal~code-wrong", REFUSED.codeWrong()],
    ["http.refusal~device-unknown", REFUSED.deviceUnknown("attic-box")],
    ["http.refusal~no-code", REFUSED.noCode()],
    ["http.refusal~version", REFUSED.versionsApart("attic-box", "server")],
  ]
  for (const [name, refusal] of same) assert.deepEqual(refusal, loadSample(name).value, name)
})

test("every refusal the way in has is written and read as http.refusal, with its status, and speaks in whole sentences", () => {
  const all: Record<keyof typeof REFUSED, [Refusal, number]> = {
    tooManyCodes: [REFUSED.tooManyCodes(1), 429],
    noCode: [REFUSED.noCode(), 409],
    codeSpent: [REFUSED.codeSpent(), 410],
    codeWrong: [REFUSED.codeWrong(), 403],
    versionsApart: [REFUSED.versionsApart("attic-box", "app"), 426],
    certificateNeeded: [REFUSED.certificateNeeded(), 401],
    deviceUnknown: [REFUSED.deviceUnknown("attic-box"), 401],
    certificatesWaitFirst: [REFUSED.certificatesWaitFirst(1), 429],
    devicesUnreadable: [REFUSED.devicesUnreadable(), 503],
    noAppFile: [REFUSED.noAppFile(), 404],
    noPage: [REFUSED.noPage(), 404],
    nothingHere: [REFUSED.nothingHere(), 404],
    pastTheEnd: [REFUSED.pastTheEnd(), 400],
    speechPass: [REFUSED.speechPass(), 404],
  }
  assert.deepEqual(Object.keys(all).sort(), Object.keys(REFUSED).sort())
  for (const [name, [refusal, status]] of Object.entries(all)) {
    const back = readByName("http.refusal", writeHttp("http.refusal", refusal))
    assert.ok(back.ok, name)
    // `pastTheEnd` alone goes out with a status of its own, 416 (§2.4): `routes.test.ts`.
    assert.equal(httpStatusOf(refusal), status, name)
    assert.match(refusal.says, /^[A-Za-z].*\.$/, name)
  }
  assert.match(REFUSED.versionsApart("attic-box", "app").says, /^This app is older than attic-box can talk to\. Update this app\.$/)
})

test("how long something takes is said in whole minutes, rounded up", () => {
  assert.deepEqual([1, 60_000, 60_001, 401_000].map(minutes), ["1 minute", "1 minute", "2 minutes", "7 minutes"])
  assert.equal(CODE_LASTS, "12 minutes")
})

test("CS-12, TS-96: beside the code stands how long it lasts, that it lets in one device, what to do then, to keep it to oneself, what the browser's warning means, and how to check the file", () => {
  const says = besideTheCode("attic-box", SHA).join("\n")
  for (const x of [CODE_LASTS, "One device can use it", "this command makes the next", "Keep the square and the link to yourself till then", "Expect a warning in the phone's browser; choose Advanced there, then go on.", "attic-box signed its own", "the code says which certificate is the right one", SHA]) assert.ok(says.includes(x), x)
  assert.ok(!besideTheCode("attic-box", null).join("\n").includes("SHA-256"))
  assert.ok(CODE_OVER.ran_out.includes(CODE_LASTS))
})

test("PROTOCOL 3.6: only the codes after which the person must act carry words, and those fit into a close", () => {
  for (const code of Object.values(CLOSE)) {
    const person = code >= 4300
    assert.equal(closeWords(code) !== "", person, String(code))
    assert.ok(Buffer.byteLength(closeWords(code)) <= 123)
  }
})
