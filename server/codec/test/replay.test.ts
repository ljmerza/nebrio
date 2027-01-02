/**
 * A fake app replays every request sample; a stand-in handler answers with each answer sample; what the dispatcher writes means
 * the same as the sample.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { REQUEST_TYPES } from "../src/index.ts"
import { listSamples, loadSample, assertSameMeaning } from "../src/testing/index.ts"
import { answered, sample } from "./helpers.ts"

/** The request sample that goes with an answer sample: the same variant when there is one, else the plain one. */
function requestFor(type: string, variant: string | null): string {
  const names = new Set(listSamples(`${type}.request`).map((s) => s.name))
  if (variant && names.has(`${type}.request~${variant}`)) return `${type}.request~${variant}`
  if (type === "message.send" && variant === "moved-on") return "message.send.request~from-notification"
  // A yes or an answer about an account goes with the request that names one.
  if (type === "session.restart" && ["at-a-limit", "handed-over", "other-account-needs-confirmation", "went-on-with-another-account"].includes(variant ?? "")) return "session.restart.request~other-account"
  if (type === "accounts.signin" && variant === "isolated-needs-confirmation") return "accounts.signin.request~isolated"
  // The agent's own questions are asked only of an isolated start.
  if (type === "schedule.put" && variant === "own-questions") return "schedule.put.request~start-places"
  return `${type}.request`
}

describe("stand-in handlers answer with the samples", () => {
  for (const type of REQUEST_TYPES) {
    test(type, async () => {
      for (const s of listSamples(`${type}.answer`)) {
        if (s.variant?.startsWith("unknown")) continue
        const answer = sample(s.name)
        const of = sample(requestFor(type, s.variant))
        const { text, problems } = await answered(of, "ok" in answer ? { ok: answer.ok } : { refused: answer.refused })
        assert.deepEqual(problems, [], s.name)
        assertSameMeaning(text, { ...answer, requestId: of.requestId, seq: 1, repeat: false }, s.name)
      }
      assert.ok(loadSample(`${type}.request`).text)
    })
  }
})
