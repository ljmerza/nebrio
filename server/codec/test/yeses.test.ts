/** The person's explicit yes (PROTOCOL.md §4.4): asked, bound to exactly what was shown, and used once (SAFETY.md TS-65). */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { createYeses, limits, SAYS, writeAnswer, type AnswerOut, type Question } from "../src/index.ts"
import { request, sample } from "./helpers.ts"

type Obj = Record<string, any>
const wider: Question = { kind: "isolated_wider", says: "Agents may then reach registry.npmjs.org.", command: "registry.npmjs.org" }
const base = sample("isolated_choices.change.request")

function setup() {
  const clock = { at: 1_797_238_800_000, now: () => clock.at }
  let n = 0
  const yeses = createYeses({ clock, newId: () => `yes-${++n}` })
  /** What is asked, or `true` when it may go on. A new request each time, as an app sends it. */
  let r = 0
  const ask = (confirmed: string[], questions: readonly Question[] = [wider], more: Obj = {}, device = "d1") => {
    const refusal = yeses.ask(device, request({ ...base, requestId: `r${++r}`, ...(confirmed.length ? { confirmed } : {}), ...more }), questions)
    return refusal === undefined ? (true as const) : refusal.confirmation!
  }
  const id = (c: ReturnType<typeof ask>): string => {
    assert.ok(c !== true, "went on")
    return c.id
  }
  return { yeses, clock, ask, id }
}

test("asked first, with everything there is to see, for five minutes; the answer is one the writer sends", () => {
  const s = setup()
  const refusal = s.yeses.ask("d1", request(base), [{ ...wider, warning: "Anybody can put things there." }])!
  assert.deepEqual(refusal, {
    cause: "needs_confirmation", says: SAYS.needsYes, retry: "no",
    confirmation: { id: "yes-1", kind: "isolated_wider", says: wider.says, command: wider.command, warning: "Anybody can put things there.", expiresAt: s.clock.at + 5 * 60_000 },
  })
  assert.ok(writeAnswer({ to: "isolated_choices.change", requestId: "r", seq: 1, repeat: false, refused: refusal } as AnswerOut<"isolated_choices.change">))
})

test("a yes lets it go on once; the second time it is asked again", () => {
  const s = setup()
  const id = s.id(s.ask([]))
  assert.equal(s.ask([id]), true)
  assert.notEqual(s.ask([id]), true)
})

test("five minutes after the question its yes is worth nothing", () => {
  for (const [after, good] of [[limits.YES_LIFE_MS - 1, true], [limits.YES_LIFE_MS, false]] as const) {
    const s = setup()
    const id = s.id(s.ask([]))
    s.clock.at += after
    assert.equal(s.ask([id]) === true, good, `${after}`)
  }
})

describe("TS-65: a yes is for exactly what was shown, and for nothing else", () => {
  test("another device, another field, an id nobody gave: no yes, and asked anew", () => {
    const s = setup()
    const id = s.id(s.ask([]))
    const other = structuredClone(base.change)
    other.name = `${other.name} too`
    for (const c of [s.ask([id], [wider], {}, "d2"), s.ask([id], [wider], { change: other }), s.ask(["yes-9"]), s.ask(["__proto__"])]) {
      assert.ok(c !== true && c.id !== id)
    }
    assert.equal(s.ask([id]), true, "the one that was given is still good")
  })
  test("what would happen changed meanwhile, in any part that was shown", () => {
    for (const changed of [{ says: "Agents may then reach pypi.org." }, { command: "pypi.org" }, { warning: "Anybody can put things there." }]) {
      const s = setup()
      const id = s.id(s.ask([]))
      const c = s.ask([id], [{ ...wider, ...changed }])
      assert.ok(c !== true && c.id !== id, JSON.stringify(changed))
    }
  })
  test("words can't move from one part to the other", () => {
    const s = setup()
    const id = s.id(s.ask([], [{ ...wider, says: "a", command: "b" }]))
    assert.notEqual(s.ask([id], [{ ...wider, says: "ab", command: "" }]), true)
  })
  test("what stands at stake may change until the yes comes: files are written meanwhile", () => {
    const s = setup()
    const { atStake } = sample("session.start.answer~skip-asking-needs-confirmation").refused.confirmation
    const id = s.id(s.ask([], [{ ...wider, atStake }]))
    assert.equal(s.ask([id], [{ ...wider, atStake: { ...atStake, uncommittedFiles: 40 } }]), true)
  })
})

describe("several questions", () => {
  const two = [wider, { ...wider, says: "And pypi.org.", command: "pypi.org" }]
  test("one after the other; the newest carries the earlier yes, and both are used up together", () => {
    const s = setup()
    const first = s.ask([], two)
    assert.ok(first !== true && first.command === "registry.npmjs.org")
    const second = s.ask([first.id], two)
    assert.ok(second !== true && second.command === "pypi.org")
    assert.equal(s.ask([second.id], two), true)
    assert.notEqual(s.ask([first.id], [wider]), true, "the first went with it")
  })
  test("both may be sent along", () => {
    const s = setup()
    const first = s.id(s.ask([], two))
    const second = s.id(s.ask([first], two))
    assert.equal(s.ask([first, second], two), true)
  })
  test("a yes to the second alone isn't one to the first", () => {
    const s = setup()
    const only = s.id(s.ask([], [two[1]]))
    const c = s.ask([only], two)
    assert.ok(c !== true && c.command === "registry.npmjs.org")
  })
})

test("nothing to ask: it goes on; a kind that isn't the request's is a mistake of ours, never a question", () => {
  const s = setup()
  assert.equal(s.ask([], []), true)
  assert.throws(() => s.ask([], [{ ...wider, kind: "end_job" }]))
})

test("so many open for a device, the newest kept; none after it was removed", () => {
  const s = setup()
  const ids = Array.from({ length: limits.YESES_PER_DEVICE_MAX + 1 }, () => s.id(s.ask([])))
  assert.notEqual(s.ask([ids[0]]), true)
  assert.equal(s.ask([ids[ids.length - 1]]), true)
  s.yeses.forget("d1")
  assert.notEqual(s.ask([ids[50]]), true)
})
