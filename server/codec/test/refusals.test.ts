/** Every refusal of PROTOCOL.md §5 is made once: what this part refuses by itself, from what came; what others refuse, through the writer. */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import {
  createDispatcher, createYeses, emptyHandlers, httpStatusOf, readAppFrame, readByName, readPairBody, SAYS, writeHttp, type HandlerTable, type Refusal,
} from "../src/index.ts"
import { listSamples, assertSameMeaning } from "../src/testing/index.ts"
import { answered, fakeTimer, request, sample, settle } from "./helpers.ts"

type Obj = Record<string, any>
const section = (() => {
  const text = contractDocument("PROTOCOL.md")
  return text.slice(text.indexOf("\n## 5. Refusals"), text.indexOf("\n## 6. "))
})()
const causes = section.split("\n").filter((l) => l.startsWith("| `")).flatMap((l) => [...l.split("|")[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]))

const refusalOf = (v: Obj | string): Refusal => {
  const r = readAppFrame(typeof v === "string" ? v : JSON.stringify(v))
  assert.ok(r.kind === "refused", JSON.stringify(r))
  return r.refusal
}

describe("made here", () => {
  const start = sample("session.start.request~sealed")
  const less = { network: "less", less: { network: "maker_only", clean: "no" } }
  const without = (o: Obj, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))
  const cases: [string, () => Refusal, Partial<Refusal>][] = [
    ["invalid: a field that isn't right", () => refusalOf({ type: "session.stop", requestId: "r", sessionId: 7 }), { cause: "invalid", says: SAYS.invalidField, retry: "no", field: "sessionId" }],
    ["invalid: no stop of the slider", () => refusalOf({ ...sample("sealed.limit.set.request"), limit: { kind: "up_to", count: 4 } }), sample("sealed.limit.set.answer~invalid").refused],
    ["invalid: workflows beside a note that isn't \"always\"", () => refusalOf({ type: "isolated_note.set", requestId: "r", note: "not_told", workflows: "ask" }), { cause: "invalid", field: "workflows" }],
    ["forbidden: from a notification", () => refusalOf({ ...sample("ask.answer.request~allow-always"), via: "notification" }), { cause: "forbidden", says: SAYS.notFromNotification, retry: "no", field: "reply.kind" }],
    ["forbidden: another provider without internet", () => refusalOf({ ...start, providerId: "p-1", sealed: { ...without(start.sealed, "network"), ...less } }), { cause: "forbidden", says: SAYS.onlyTheMaker, field: "providerId" }],
    ["forbidden: its own browser with less reach", () => refusalOf({ ...without(start, "providerId"), sealed: { ...start.sealed, ...less, browser: true } }), { cause: "forbidden", says: SAYS.noBrowserWithLess, field: "sealed.browser" }],
    ["forbidden: the home network for agents", () => refusalOf({ ...sample("isolated_choices.change.request"), change: { ...without(sample("isolated_choices.change.request").change, "what"), what: { network: "home_network", readFolders: [], onCopy: true } } }), sample("isolated_choices.change.answer~home-network-for-agents").refused],
    ["too_large", () => refusalOf({ ...sample("session.rename.request"), name: "a".repeat(73) }), { cause: "too_large", says: SAYS.overTheMost, retry: "no", limit: 72, limitUnit: "characters", size: 73 }],
    ["server_too_old", () => refusalOf({ type: "session.fly", requestId: "r" }), { cause: "server_too_old", says: SAYS.serverTooOld, retry: "no", update: "server" }],
    ["needs_confirmation", () => {
      const v = sample("isolated_choices.change.request")
      return createYeses({ clock: { now: () => 1 }, newId: () => "yes-1" }).ask("d", request(v), [{ kind: "isolated_wider", says: "x" }])!
    }, { cause: "needs_confirmation", says: SAYS.needsYes, retry: "no" }],
  ]
  for (const [title, make, expected] of cases) {
    test(title, () => {
      const got = make() as Obj
      for (const [k, v] of Object.entries(expected)) assert.deepEqual(got[k], v, k)
    })
  }
  test("server_broke: a handler that breaks, and one that never answers", async () => {
    const v = sample("session.stop.request")
    const clock = fakeTimer()
    const broken = createDispatcher({ ...emptyHandlers<null>(), "session.stop": () => { throw new Error("x") } } as HandlerTable<null>, { timer: clock.timer })
    const silent = createDispatcher({ ...emptyHandlers<null>(), "session.stop": () => new Promise(() => {}) } as unknown as HandlerTable<null>, { timer: clock.timer })
    const first = await broken.handle(JSON.stringify(v), null)
    const waits = silent.handle(JSON.stringify(v), null)
    await settle()
    clock.fireAll()
    const second = await waits
    assert.deepEqual([first, second].map((h) => h.kind === "answer" && h.reply.refused), [
      { cause: "server_broke", says: SAYS.serverBroke, retry: "now" }, { cause: "server_broke", says: SAYS.noAnswer, retry: "now" },
    ])
  })
  test("version_mismatch: whichever side is behind is the one to update, and 426", () => {
    for (const [protocol, update] of [[2, "server"], [0, "app"]] as const) {
      const r = readPairBody(JSON.stringify({ ...sample("http.pair.request"), protocol }))
      assert.deepEqual(r, { ok: false, status: 426, refusal: { cause: "version_mismatch", says: SAYS.versionMismatch, retry: "no", update } })
    }
  })
  test("HTTP: a body that is too large is 413, one that isn't JSON 400", () => {
    const big = readPairBody(`"${"a".repeat(1_048_576)}"`)
    assert.ok(!big.ok)
    assert.deepEqual([big.status, big.refusal.cause, big.refusal.limitUnit], [413, "too_large", "bytes"])
    const bad = readPairBody("{")
    assert.ok(!bad.ok)
    assert.deepEqual([bad.status, bad.refusal.cause], [400, "invalid"])
  })
})

/** Refusals that belong to one kind of a request only. */
const OF: Record<string, string> = { "message.send.answer~moved-on": "message.send.request~from-notification", "schedule.put.answer~own-questions": "schedule.put.request~start-places" }

describe("every cause of the table leaves the server and is read back as itself", () => {
  assert.ok(causes.length >= 33, `${causes.length}`)
  const answers = listSamples().filter((s) => s.part === "answer" && !s.name.includes("unknown"))
  for (const cause of causes) {
    test(cause, async () => {
      const s = answers.find((s) => sample(s.name).refused?.cause === cause)
      if (s) {
        const v = sample(s.name)
        const type = s.base.slice(0, -".answer".length)
        const of = OF[s.name] ?? `${type}.request`
        const { reply, problems } = await answered(sample(of), { refused: v.refused })
        assert.deepEqual([reply.refused, problems], [v.refused, []], s.name)
        return
      }
      // What is refused before there is a channel, or by the reader itself.
      const body = listSamples("http.refusal").map((x) => sample(x.name)).find((v) => v.cause === cause) ?? { cause, says: "x", retry: "no", ...(cause === "server_too_old" ? { update: "server" } : {}) }
      const written = writeHttp("http.refusal", body as never)
      assertSameMeaning(written, body)
      const back = readByName("http.refusal", written)
      assert.ok(back.ok && (back.value as Obj).cause === cause && back.notes.unknownWords.length === 0)
      assert.ok(httpStatusOf(body as Refusal) >= 400)
    })
  }
})
