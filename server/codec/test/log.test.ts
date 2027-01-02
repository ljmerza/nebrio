/** What of a message may stand in a log: names, ids, places and lengths, never a word somebody wrote (SAFETY.md CS-55, CS-58). */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { createDispatcher, emptyHandlers, lengthOf, lineOfAnswer, lineOfInbound, lineOfProblem, readAppFrame, type DispatchProblem, type HandlerTable } from "../src/index.ts"
import { listSamples } from "../src/testing/index.ts"
import { fakeTimer, sample } from "./helpers.ts"

type Obj = Record<string, any>
/** As a key, a path or a sentence might be: whoever finds a piece of it in a log has found what isn't to be there. */
const PLANTED = "sk-ant-Marigold/priya secret?code=8841"
const pieces = /Marigold|priya|8841|sk-ant/

/** The value with the planted words in place of each text in turn, and as the name of a field beside each. */
function* planted(v: Obj): Generator<Obj> {
  const places: [Obj, string][] = []
  const copy = structuredClone(v)
  const walk = (o: any) => {
    if (!o || typeof o !== "object") return
    for (const k of Object.keys(o)) typeof o[k] === "string" ? places.push([o, k]) : walk(o[k])
  }
  walk(copy)
  for (const [o, k] of places) {
    if (o === copy && k === "type") continue
    const was = o[k]
    o[k] = PLANTED
    yield copy
    o[k] = was
    if (Array.isArray(o)) continue
    o[PLANTED] = 1
    yield copy
    delete o[PLANTED]
  }
}

describe("CS-55, CS-58: planted words stand in no line", () => {
  test("in every text and field name of every request, read and answered by a handler that throws, answers wrongly or refuses", async () => {
    let lines = 0
    const problems: DispatchProblem[] = []
    let turn = 0
    const handler = (r: Obj) => {
      switch (turn++ % 4) {
        case 0: throw new Error(`ENOENT: ${PLANTED} ${JSON.stringify(r)}`)
        case 1: return { ok: { [PLANTED]: r } }
        case 2: return { refused: { cause: PLANTED, says: PLANTED, retry: "no" } }
        default: return { refused: { cause: "gone", says: PLANTED, retry: "no" } }
      }
    }
    for (const s of listSamples().filter((s) => s.part === "request" && !s.base.startsWith("http."))) {
      const type = s.base.slice(0, -".request".length)
      const d = createDispatcher({ ...emptyHandlers<null>(), [type]: handler } as unknown as HandlerTable<null>, { timer: fakeTimer().timer, onProblem: (p) => problems.push(p) })
      for (const v of planted(sample(s.name))) {
        const text = JSON.stringify(v)
        assert.doesNotMatch(lineOfInbound(readAppFrame(text)), pieces, s.name)
        const h = await d.handle(text, null)
        if (h.kind === "answer") assert.doesNotMatch(lineOfAnswer(h), pieces, s.name)
        lines++
      }
    }
    for (const p of problems) assert.doesNotMatch(lineOfProblem(p), pieces, p.kind)
    assert.ok(lines > 1000 && problems.length > 200, `${lines} ${problems.length}`)
  })
  test("a text is its length", () => assert.equal(lengthOf(PLANTED), `len=${PLANTED.length}`))
})

test("a line still says what whoever looks for a mistake needs", () => {
  const read = (v: unknown) => lineOfInbound(readAppFrame(typeof v === "string" ? v : JSON.stringify(v)))
  assert.equal(read({ type: "session.stop", requestId: "r-1" }), "refused session.stop r-1 invalid at=$.sessionId")
  assert.equal(read({ ...sample("session.stop.request"), requestId: "r-1", extra: 1 }), "request session.stop r-1 unknown_fields=1")
  assert.equal(read("{"), "dropped not_json")
  assert.equal(lineOfProblem({ kind: "threw", type: "session.stop", error: new TypeError("abc") }), "threw session.stop TypeError len=3")
  assert.equal(lineOfProblem({ kind: "no_answer", type: "session.stop", afterMs: 9000 }), "no_answer session.stop after=9000ms")
})
