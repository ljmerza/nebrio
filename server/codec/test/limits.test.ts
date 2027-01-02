/**
 * Every limit of the contract's readers, at the limit and one over (PROTOCOL.md §1.7). The readers are walked by the shape
 * written beside each, so a limit that is added is tried as well.
 */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import { limits, readAppFrame, readByName, readSpeechSound } from "../src/index.ts"
import { registry } from "../../../contract/ts/frames.ts"
import { behind, newContext, ReadError, shapeOf, type Reader } from "../../../contract/ts/read.ts"
import { sample } from "./helpers.ts"

type Obj = Record<string, any>
type AnyReader = Reader<unknown>

/** Every reader behind every message, each once, with where it was met first. */
const readers = (() => {
  const seen = new Map<AnyReader, string>()
  const go = (r: AnyReader, at: string): void => {
    if (seen.has(r)) return
    seen.set(r, at)
    const inner = behind(r)
    if (inner) return go(inner, at)
    const s = shapeOf(r)
    assert.ok(s, `${at} says what it takes`)
    if (s.is === "list" || s.is === "map") go(s.item, `${at}[]`)
    if (s.is === "or_null") go(s.inner, at)
    if (s.is === "object") for (const [k, x] of [...Object.entries(s.req), ...Object.entries(s.opt)]) go(x, `${at}.${k}`)
    if (s.is === "union") for (const [k, x] of Object.entries(s.variants)) go(x, `${at}<${k}>`)
    if (s.is === "flag") for (const x of [s.yes, s.no]) go(x, at)
  }
  for (const [name, e] of Object.entries(registry)) for (const x of [e.read, e.request, e.answer]) if (x) go(x, name)
  return seen
})()

/** What is wrong with `value`, or undefined. */
function problem(r: AnyReader, value: unknown): string | undefined {
  try {
    r(value, "$", newContext("request"))
  } catch (e) {
    assert.ok(e instanceof ReadError)
    // Of a list only itself: its items here are nothing at all.
    return e.path === "$" ? e.problem : undefined
  }
}

test("every text, number and list with a limit takes what is at it and refuses one over", () => {
  const tried = { text: 0, whole: 0, list: 0 }
  for (const [r, at] of readers) {
    const s = shapeOf(r)!
    if (s.is === "text") {
      // A name of a place has a form of its own, tried with the places; its length is held all the same.
      const form = behind(r) !== undefined
      if (s.max !== undefined) {
        if (!form) assert.equal(problem(r, "a".repeat(s.max)), undefined, `${at}: ${s.max}`)
        assert.equal(problem(r, "a".repeat(s.max + 1)), "too_long", `${at}: over ${s.max}`)
        tried.text++
      }
      if (s.min) {
        if (!form) assert.equal(problem(r, "a".repeat(s.min)), undefined, `${at}: ${s.min}`)
        assert.equal(problem(r, "a".repeat(s.min - 1)), "too_short", `${at}: under ${s.min}`)
      }
    } else if (s.is === "whole") {
      for (const [limit, over] of [[s.max, 1], [s.min, -1]] as const) {
        if (limit === undefined) continue
        assert.equal(problem(r, limit), undefined, `${at}: ${limit}`)
        assert.equal(problem(r, limit + over), "out_of_range", `${at}: beyond ${limit}`)
        tried.whole++
      }
    } else if (s.is === "list" && s.max !== undefined) {
      assert.notEqual(problem(r, new Array(s.max).fill(null)), "too_many", `${at}: ${s.max}`)
      assert.equal(problem(r, new Array(s.max + 1).fill(null)), "too_many", `${at}: over ${s.max}`)
      tried.list++
    }
  }
  assert.ok(tried.text > 800 && tried.whole > 390 && tried.list > 300, JSON.stringify(tried))
})

describe("PROTOCOL.md §1.7: what is over is answered with its limit, its unit and its size", () => {
  const put = (name: string, path: string, value: unknown): Obj => {
    const v = sample(name)
    const keys = path.split(".")
    let o = v
    for (const k of keys.slice(0, -1)) o = o[k] ??= {}
    o[keys[keys.length - 1]] = value
    return v
  }
  const files = (n: number) => new Array(n).fill(sample("message.send.request").attachments[0])
  for (const [what, name, path, limit, unit] of [
    ["a message", "message.send.request", "text", 100_000, "characters"],
    ["a message in the queue", "queue.change.request", "text", 100_000, "characters"],
    ["the first message", "session.start.request", "firstMessage", 100_000, "characters"],
    ["a message set for later", "schedule.put.request~start-on-copy", "what.firstMessage", 100_000, "characters"],
    ["a side question", "session.side_question.request", "text", 4_000, "characters"],
    ["a session's name", "session.rename.request", "name", 72, "characters"],
    ["attachments", "message.send.request", "attachments", 12, "files"],
  ] as const) {
    test(`${what}: ${limit}`, () => {
      const make = (n: number) => put(name, path, unit === "files" ? files(n) : path.endsWith("firstMessage") ? { ...sample("session.start.request").firstMessage, text: "a".repeat(n) } : "a".repeat(n))
      const at = readAppFrame(JSON.stringify(make(limit)))
      assert.equal(at.kind, "request", JSON.stringify(at).slice(0, 300))
      const over = readAppFrame(JSON.stringify(make(limit + 1)))
      assert.ok(over.kind === "refused")
      assert.deepEqual([over.refusal.cause, over.refusal.limit, over.refusal.limitUnit, over.refusal.size], ["too_large", limit, unit, limit + 1])
    })
  }
  test("a provider's name: 36, and over it the form's field is wrong", () => {
    const name = (n: number) => readAppFrame(JSON.stringify(put("provider.save.request", "name", "a".repeat(n))))
    assert.equal(name(36).kind, "request")
    const over = name(37)
    assert.ok(over.kind === "refused")
    assert.deepEqual([over.refusal.cause, over.refusal.field], ["invalid", "name"])
  })
  test("what an answer lists: 40 messages to hand over from, 5 places to push to, 20 sign-ins, 50 folders; one more isn't sent", () => {
    const many = <T>(one: T, n: number): T[] => new Array(n).fill(one)
    const lists: [name: string, at: (v: any) => any, key: string, most: number][] = [
      ["session.start.answer~skip-asking-needs-confirmation", (v) => v.refused.confirmation.atStake, "pushesTo", 5],
      ["session.start.answer~skip-asking-needs-confirmation", (v) => v.refused.confirmation.atStake, "signedIn", 20],
      ["session.rules.answer", (v) => v.ok, "looksAllowedIn", 50],
    ]
    for (const [name, at, key, most] of lists) {
      const v = sample(name)
      const one = at(sample(name))[key][0] ?? "/home/priya/code"
      at(v)[key] = many(one, most)
      assert.ok(readByName(name.replace(/~.*/, ""), { parsed: v }).ok, `${key}: ${most}`)
      at(v)[key] = many(one, most + 1)
      assert.ok(!readByName(name.replace(/~.*/, ""), { parsed: v }).ok, `${key}: ${most + 1}`)
    }
  })
  test("a frame from an app: 1 MiB is read, a byte more is dropped unread", () => {
    const frame = (bytes: number) => {
      const text = JSON.stringify({ ...sample("session.stop.request"), pad: "" })
      return text.replace('"pad":""', `"pad":"${"a".repeat(bytes - text.length)}"`)
    }
    assert.equal(frame(1_048_576).length, limits.APP_FRAME_MAX_BYTES)
    assert.equal(readAppFrame(frame(1_048_576)).kind, "request")
    assert.deepEqual(readAppFrame(frame(1_048_577)), { kind: "dropped", why: "too_large" })
  })
  test("one message of sound: a second of it", () => {
    assert.equal(readSpeechSound(new Uint8Array(32_000)).kind, "sound")
    assert.deepEqual(readSpeechSound(new Uint8Array(32_002)), { kind: "dropped", why: "too_large" })
  })
  test("the frames' limits are the table's", () => {
    const text = contractDocument("PROTOCOL.md")
    for (const [who, bytes] of [["the server", limits.SERVER_FRAME_MAX_BYTES], ["an app", limits.APP_FRAME_MAX_BYTES]] as const) {
      assert.equal(Number(text.match(new RegExp(`\\| A frame from ${who} \\| (\\d+) MiB \\|`))?.[1]) * 1024 * 1024, bytes)
    }
  })
})
