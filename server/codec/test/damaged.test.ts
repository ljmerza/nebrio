/**
 * Random and damaged frames end in no exception, and leave no more in memory than one frame may be. A few thousand here;
 * `NEBRIO_LONG_RUN=1` makes it a million (some five minutes). The damage is the same in each run, so a finding can be found again.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { setFlagsFromString } from "node:v8"
import { createHash } from "node:crypto"
import { runInNewContext } from "node:vm"
import { limits, lineOfInbound, readAppFrame, readPairBody, readSpeechFrame, readTerminalFrame } from "../src/index.ts"
import { listSamples, loadSample } from "../src/testing/index.ts"

const FRAMES = process.env.NEBRIO_LONG_RUN === "1" ? 1_000_000 : 6_000

setFlagsFromString("--expose_gc")
const collect = runInNewContext("gc") as () => void

/** Numbers below `n` that look like chance and are the same each time: each four bytes of the SHA-256 (FIPS 180-4) of 0, 1, 2 and so on, one after the other. */
let drawn = 0
let bytes = Buffer.alloc(0)
function below(n: number): number {
  const at = (drawn % 8) * 4
  if (at === 0) bytes = createHash("sha256").update(String(drawn / 8)).digest()
  drawn++
  return bytes.readUInt32BE(at) % n
}

const texts = listSamples().filter((s) => s.sender !== "server").map((s) => loadSample(s.name).text)
const bits = ['"', "\\", "{", "}", "[", "]", ",", ":", "null", "1e999", "-0", '"__proto__":', "\\ud800", "\u202e", "\u0000", "9007199254740993", '"type":"tick",', "[".repeat(80), "true"]

function frame(): string | Uint8Array {
  const text = texts[below(texts.length)]
  const at = below(text.length)
  switch (below(7)) {
    case 0: return text.slice(0, at)
    case 1: return text.slice(0, at) + bits[below(bits.length)] + text.slice(at)
    case 2: return text.slice(0, at) + bits[below(bits.length)] + text.slice(at + 1 + below(12))
    case 3: { const other = texts[below(texts.length)]; return text.slice(0, at) + other.slice(below(other.length)) }
    case 4: { const b = new TextEncoder().encode(text); for (let i = 0; i <= below(4); i++) b[below(b.length)] = below(256); return b }
    case 5: { const b = new Uint8Array(below(300)); for (let i = 0; i < b.length; i++) b[i] = below(256); return b }
    default: { // A value of another kind in the place of one of its own.
      const v = JSON.parse(text)
      const keys = Object.keys(v)
      v[keys[below(keys.length)]] = [null, -1, "", [], {}, [[]], { kind: "constructor" }, "a".repeat(200_000)][below(8)]
      return JSON.stringify(v)
    }
  }
}

test(`${FRAMES} random and damaged frames: no exception, and no memory kept`, { timeout: FRAMES > 10_000 ? 1_800_000 : 60_000 }, () => {
  const kinds: Record<string, number> = {}
  const round = (n: number) => {
    for (let i = 0; i < n; i++) {
      const raw = frame()
      const r = readAppFrame(raw)
      kinds[r.kind] = (kinds[r.kind] ?? 0) + 1
      assert.ok(lineOfInbound(r).length < 2_000)
      // Never "something broke": that would be a mistake of ours, met by what somebody sent.
      if (r.kind === "refused") assert.notEqual(r.refusal.cause, "server_broke")
      readTerminalFrame(raw)
      readSpeechFrame(raw)
      readPairBody(raw)
    }
  }
  round(Math.min(FRAMES / 2, 20_000)) // What is made once (compiled code, caches) is there after this.
  collect()
  const before = process.memoryUsage().heapUsed
  round(FRAMES)
  collect()
  const kept = process.memoryUsage().heapUsed - before
  assert.ok(kept < limits.APP_FRAME_MAX_BYTES, `${kept} bytes kept`)
  for (const k of ["dropped", "refused", "request"]) assert.ok(kinds[k] > FRAMES / 100, JSON.stringify(kinds))
  if (FRAMES > 10_000) console.log(JSON.stringify({ kept, rss: process.memoryUsage().rss, kinds }))
})
