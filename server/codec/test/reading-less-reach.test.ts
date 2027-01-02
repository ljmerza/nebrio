/**
 * Reading: a start that reaches less, now (`session.start`) and later (`schedule.put`). It is said in one way
 * only, and what isn't understood is refused, never passed over: no such request may ever end as an ordinary start
 * (SAFETY.md TS-39, TS-47; PROTOCOL.md §11.12).
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { readAppFrame, SAYS, type Inbound } from "../src/index.ts"
import { listSamples, loadSample, assertSameMeaning } from "../src/testing/index.ts"
import { type Obj, sample } from "./helpers.ts"

const read = (v: unknown): Inbound => readAppFrame(JSON.stringify(v))
function refused(v: unknown, cause: string, field: string, note = "") {
  const r = typeof v === "string" ? readAppFrame(v) : read(v)
  assert.equal(r.kind, "refused", `${note} ${JSON.stringify(r)}`)
  if (r.kind !== "refused") return
  assert.deepEqual([r.refusal.cause, r.refusal.field], [cause, field], note)
}
function reads(v: unknown): Obj {
  const r = read(v)
  assert.equal(r.kind, "request", JSON.stringify(r))
  return (r as { request: unknown }).request as Obj
}

/** The two requests that start one, each with where its `sealed` is. */
const starts: [string, string, (v: Obj) => Obj][] = [
  ["session.start.request~no-internet", "", (v) => v],
  ["schedule.put.request~start-no-internet", "what.", (v) => v.what],
]

for (const [name, at, of] of starts) {
  describe(`${name}: said in one way only`, () => {
    /** The sample with another network and another (or no) `less`. */
    const start = (network: unknown, less?: unknown) => {
      const v = sample(name)
      const sealed = of(v).sealed
      sealed.network = network
      if (less === undefined) delete sealed.less
      else sealed.less = less
      return v
    }

    test("every pair of words: `less` with what it takes away, an ordinary network without it, and nothing else", () => {
      let good = 0
      for (const network of ["home_network", "internet_only", "less"]) {
        if (network === "less") refused(start(network), "invalid", `${at}sealed.less`, "less alone")
        else assert.equal(of(reads(start(network))).sealed.network, network)
        for (const left of ["home_network", "internet_only", "maker_only"]) {
          for (const clean of ["no", "own_left_out", "project_left_out_too"]) {
            const v = start(network, { network: left, clean })
            const takesAway = left === "maker_only" || clean !== "no"
            if (network !== "less" || !takesAway) refused(v, "invalid", `${at}sealed.less`, `${network} ${left} ${clean}`)
            else {
              good++
              assert.deepEqual(of(reads(v)).sealed.less, { network: left, clean })
            }
          }
        }
      }
      assert.equal(good, 7)
    })

    test("one more field in `less` is refused, whatever it is called; beside `less` it is ignored as ever", () => {
      for (const extra of ["clock", "constructor", "internet", "Network", "toString"]) {
        refused(start("less", { network: "maker_only", clean: "no", [extra]: "x" }), "invalid", `${at}sealed.less`, extra)
      }
      // Even where so many others were ignored before it.
      const many = start("less", { network: "maker_only", clean: "no", clock: "stopped" })
      for (let i = 0; i < 500; i++) of(many).sealed[`x${i}`] = i
      refused(many, "invalid", `${at}sealed.less`)
      const beside = start("less", { network: "maker_only", clean: "no" })
      of(beside).sealed.mood = "x"
      const r = read(beside)
      assert.deepEqual(r.kind === "request" && r.notes.extras, [`$.${at}sealed.mood`])
    })

    test("a word it doesn't know, a missing one, another type → invalid, and never an ordinary start", () => {
      refused(start("nothing"), "invalid", `${at}sealed.network`)
      refused(start("nothing", { network: "maker_only", clean: "no" }), "invalid", `${at}sealed.network`)
      refused(start("less", { network: "own_computer_only", clean: "no" }), "invalid", `${at}sealed.less.network`)
      refused(start("less", { network: "maker_only", clean: "everything" }), "invalid", `${at}sealed.less.clean`)
      refused(start("less", { network: "less", clean: "no" }), "invalid", `${at}sealed.less.network`)
      refused(start("less", { clean: "own_left_out" }), "invalid", `${at}sealed.less.network`)
      refused(start("less", { network: "maker_only" }), "invalid", `${at}sealed.less.clean`)
      refused(start("less", { network: "maker_only", clean: false }), "invalid", `${at}sealed.less.clean`)
      for (const less of [null, "maker_only", ["maker_only"], true, 0]) refused(start("less", less), "invalid", `${at}sealed.less`)
      // As the only thing in it: `less` beside an ordinary network isn't passed over either.
      refused(start("internet_only", null), "invalid", `${at}sealed.less`)
    })

    test("hostile: a choice said twice, or hidden in `__proto__` → refused, and it says nothing of what came", () => {
      const text = JSON.stringify(start("less", { network: "maker_only", clean: "no" }))
      for (const bad of [
        text.replace('"network":"maker_only"', '"network":"maker_only","network":"internet_only"'),
        text.replace('"network":"less"', '"network":"less","network":"internet_only"'),
        text.replace('"clean":"no"}', '"clean":"no","__proto__":{"network":"internet_only"}}'),
        text.replace('"clean":"no"}', '"clean":"no"},"less":{"network":"internet_only","clean":"own_left_out"}'),
      ]) {
        assert.notEqual(bad, text)
        const r = readAppFrame(bad)
        assert.equal(r.kind === "refused" && r.refusal.cause, "invalid")
      }
      const secret = read(start("less", { network: "maker_only", clean: "sk-ant-SECRET" }))
      assert.ok(!JSON.stringify(secret).includes("SECRET"))
    })
  })

  describe(`${name}: without internet there is only the agent's own maker`, () => {
    test("another provider → forbidden, whatever is confirmed", () => {
      const v = sample(name)
      of(v).providerId = "or-main"
      const r = read(v)
      assert.deepEqual(r.kind === "refused" && r.refusal, { cause: "forbidden", says: SAYS.onlyTheMaker, retry: "no", field: `${at}providerId` })
      assert.ok(!JSON.stringify(r).includes("or-main"))
    })
    test("the subscription, or none named → reads; a start that is only clean may have any provider", () => {
      const v = sample(name)
      of(v).providerId = "subscription"
      reads(v)
      const clean = sample(name)
      of(clean).providerId = "or-main"
      of(clean).sealed.less = { network: "internet_only", clean: "own_left_out" }
      reads(clean)
      of(clean).sealed = { network: "internet_only", readFolders: [] }
      reads(clean)
    })
  })

  test(`${name}: TS-8 goes on: on a copy with write folders → invalid, with less reach too`, () => {
    const v = sample(name)
    of(v).sealed.writeFolders = ["/home/priya/code/choirbook"]
    refused(v, "invalid", `${at}sealed.onCopy`)
  })

  test(`${name}: TS-47: the choice is part of what a yes is for`, () => {
    const digest = (change: (sealed: Obj) => void) => {
      const v = sample(name)
      change(of(v).sealed)
      const r = read(v)
      assert.equal(r.kind, "request")
      return r.kind === "request" ? r.digest : ""
    }
    const digests = [
      digest(() => {}),
      digest((s) => { s.less = { network: "internet_only", clean: "own_left_out" } }),
      digest((s) => { s.less = { network: "home_network", clean: "own_left_out" } }),
      digest((s) => { s.less = { network: "maker_only", clean: "own_left_out" } }),
      digest((s) => { s.network = "internet_only"; delete s.less }),
    ]
    assert.equal(new Set(digests).size, digests.length)
  })
}

test("the samples of this change that an app sends read, whole", () => {
  const names = [
    "session.start.request~no-internet", "session.start.request~clean-start", "session.start.request~no-internet-and-clean",
    "session.start.request~clean-with-home-network", "schedule.put.request~start-no-internet", "settings.change.request~agents-no-internet",
  ]
  const have = new Set(listSamples().map((s) => s.name))
  for (const n of names) {
    assert.ok(have.has(n), n)
    assertSameMeaning(JSON.stringify(reads(sample(n))), loadSample(n).value, n)
  }
})

test("agents_no_internet is on or off, no third thing", () => {
  for (const on of [true, false]) assert.equal(reads({ type: "settings.change", requestId: "r", setting: "agents_no_internet", on }).on, on)
  refused({ type: "settings.change", requestId: "r", setting: "agents_no_internet", on: "only_me" }, "invalid", "on")
  refused({ type: "settings.change", requestId: "r", setting: "agentsNoInternet", on: false }, "invalid", "setting")
})
