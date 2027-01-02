/** One take by itself: what counts as heard, what is a guess, and what the finished text is made of (PROTOCOL §11.6, DESIGN §10.6). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { hasHiddenCharacters } from "../../codec/src/index.ts"
import { openTake, joinWords } from "../src/speech/take.ts"
import { cleanWords, WORDS_MAX } from "../src/speech/words.ts"
import { settle } from "./kit.ts"
import { SECOND, sound, wordsOf } from "./speech-kit.ts"

const TENTH = SECOND / 10
const words = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `w${from + i}`).join(" ")
/** Words from..to, each of 300 ms with 200 ms after it. */
const run = (from: number, to: number) => sound(...Array.from({ length: to - from + 1 }, (_, i) => [from + i, { quiet: 200 }] as const).flat())

async function take(pcm: Buffer, read = async (b: Buffer) => wordsOf(b)) {
  const said: [string, string][] = []
  const seconds: number[] = []
  const x = openTake(async (b) => (seconds.push(b.length / SECOND), read(b)), (s, c) => said.push([s, c]))
  for (let at = 0; at < pcm.length; at += TENTH) {
    x.hear(pcm.subarray(at, at + TENTH))
    await settle(1)
  }
  const readings = seconds.length
  return { text: await x.finish(), said, seconds, last: seconds.slice(readings) }
}

test("T-5.1, T-5.5: a fifth of a second into speaking there are words, and they are renewed several times in each second", async () => {
  const r = await take(run(10, 17))
  assert.equal(r.said[0]![1], "w10")
  assert.ok(r.seconds[0]! <= 0.2, `${r.seconds[0]}`)
  assert.ok(r.said.length >= 12, `${r.said.length} times in 4 s`)
  assert.equal(r.text, words(10, 17))
})

test("PROTOCOL §11.6: what was heard only ever grows, and what is shown is always the heard and the guess together", async () => {
  const pcm = Buffer.concat([run(10, 41), sound({ quiet: 700 }), run(42, 80)])
  const r = await take(pcm, async (b) => {
    const w = wordsOf(b)
    return w && `${w}.`
  })
  assert.ok(r.said.some(([s]) => s !== ""), "something was heard")
  for (let i = 1; i < r.said.length; i++) assert.ok(r.said[i]![0].startsWith(r.said[i - 1]![0]), `${JSON.stringify(r.said[i - 1])} then ${JSON.stringify(r.said[i])}`)
  // The recogniser's full stop where a piece was cut goes when the next carries on in lower case.
  const at = r.said.find(([s, c]) => s !== "" && c.includes("w4"))!
  assert.doesNotMatch((at[0] + at[1]).slice(0, -1), /\./)
})

test("DESIGN §10.6: the finished text is heard again in 15 s and more, the last piece with the one before it; guesses are never kept", async () => {
  const pcm = Buffer.concat([run(10, 41), sound({ quiet: 700 }), run(42, 45)])
  // Anything heard in a short stretch is wrong.
  const r = await take(pcm, async (b) => (b.length < 15 * SECOND ? wordsOf(b).replaceAll("w", "guess") : wordsOf(b)))
  assert.equal(r.text, words(10, 45))
  assert.ok(!r.text.includes("guess"))
  assert.equal(r.last.length, 1)
  assert.ok(r.last[0]! >= 15, `${r.last}`)
  // Three pieces: only the last of those heard is listened to again.
  const long = await take(Buffer.concat([run(10, 41), sound({ quiet: 700 }), run(42, 73), sound({ quiet: 700 }), run(74, 76)]), async (b) => (b.length < 15 * SECOND ? "guess" : wordsOf(b)))
  assert.equal(long.text, words(10, 76))
  assert.ok(long.last[0]! < 25, `${long.last}`)
})

test("on a slow computer the last piece is heard alone, rather than too late", async () => {
  const pcm = Buffer.concat([run(10, 41), sound({ quiet: 700 }), run(42, 45)])
  for (const [perSecond, together] of [[45, true], [200, false]] as const) {
    let clock = 0
    const seconds: number[] = []
    const x = openTake(async (b) => {
      seconds.push(b.length / SECOND)
      clock += (b.length / SECOND) * perSecond
      return wordsOf(b)
    }, () => {}, () => {}, () => clock)
    for (let at = 0; at < pcm.length; at += TENTH) {
      x.hear(pcm.subarray(at, at + TENTH))
      await settle(1)
    }
    assert.equal(await x.finish(), words(10, 45))
    assert.equal(seconds.at(-1)! >= 15, together, `${seconds.at(-1)}`)
  }
})

test("a take that ended in a pause already read whole isn't read again; nothing said is an empty text", async () => {
  const r = await take(Buffer.concat([run(10, 13), sound({ quiet: 900 })]))
  assert.equal(r.text, words(10, 13))
  assert.equal(r.last.length, 0)
  assert.equal((await take(Buffer.alloc(0))).text, "")
  assert.equal((await take(sound({ quiet: 1200 }))).text, "")
})

test("one reading that fails is tried again on the same sound; two in a row, or a recogniser that ended, end the take", async () => {
  let n = 0
  const once = await take(run(10, 13), async (b) => {
    if (++n === 2) throw new Error("no")
    return wordsOf(b)
  })
  assert.equal(once.text, words(10, 13))
  for (const [last, tries] of [[false, 2], [true, 1]] as const) {
    let failed = 0
    let asked = 0
    const x = openTake(async () => { asked++; throw Object.assign(new Error("no"), { last }) }, () => {}, () => failed++)
    for (let i = 0; i < 20; i++) { x.hear(run(10, 10)); await settle(1) }
    assert.deepEqual([failed, asked], [1, tries])
    x.drop()
  }
})

test("a take is at most fifteen minutes", () => {
  const x = openTake(() => new Promise(() => {}), () => {})
  for (let s = 0; s < 900; s++) assert.equal(x.hear(Buffer.alloc(SECOND)), true)
  assert.equal(x.hear(Buffer.alloc(2)), false)
  x.drop()
})

test("TS-23: what a recogniser answers is text for the box: nothing hidden in it, on one line, and cut", () => {
  assert.equal(cleanWords("\u202Erm -rf\u202C /"), "rm -rf /")
  assert.equal(cleanWords("a\u0000b\nc\r\n\td\u2028e\u200Bf\u{E0041}g"), "a b c d efg")
  const all = cleanWords(Array.from({ length: 0x3000 }, (_, i) => String.fromCharCode(i)).join("x"))
  assert.equal(hasHiddenCharacters(all), false)
  assert.equal(cleanWords("x".repeat(10_000_000)).length, WORDS_MAX)
  assert.ok(cleanWords("a" + "😀".repeat(WORDS_MAX)).isWellFormed())
  assert.ok(cleanWords("x\uD83D y").isWellFormed())
  assert.equal(joinWords("Look at the trees.", "and the pears"), "Look at the trees and the pears")
  assert.equal(joinWords("Look...", "and"), "Look... and")
})
