/**
 * Every sample an app would send reads; every sample the server would send reads into a typed value and writes back to
 * JSON that means the same; the samples named `unknown` read with their unknowns noted (and the writer refuses them).
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  readAppFrame, readTerminalFrame, readPairBody, readByName, writeEvent, writeAnswer, writeHttp,
  writeTerminal, writeTick, WriteError, messageNames, REQUEST_TYPES, EVENT_TYPES,
  type ServerEvent, type TerminalServerFrame, type HttpOut, type AnswerOut, type RequestType,
} from "../src/index.ts"
import { listSamples, loadSample, assertSameMeaning } from "../src/testing/index.ts"

const samples = listSamples()

test("there are samples, and every one names a message of this protocol", () => {
  assert.ok(samples.length > 1000)
  for (const s of samples) assert.ok(s.sender !== null, `${s.name} is no message`)
})

test("every message has at least one sample", () => {
  const have = new Set(samples.map((s) => s.base))
  for (const name of messageNames()) assert.ok(have.has(name), `no sample for ${name}`)
  for (const t of REQUEST_TYPES) {
    assert.ok(have.has(`${t}.request`), `no request sample for ${t}`)
    assert.ok(have.has(`${t}.answer`), `no answer sample for ${t}`)
  }
  for (const e of EVENT_TYPES) assert.ok(have.has(e), `no sample for event ${e}`)
})

/** Reads a sample an app sends the way the server reads it; returns its notes. */
function readAsServer(name: string, base: string, text: string) {
  if (base.endsWith(".request") && !base.startsWith("http.")) {
    const r = readAppFrame(text)
    assert.equal(r.kind, "request", `${name}: ${JSON.stringify(r)}`)
    if (r.kind === "request") {
      assert.match(r.digest, /^[0-9a-f]{64}$/)
      return r.notes
    }
  }
  if (base === "hello") {
    const r = readAppFrame(text)
    assert.equal(r.kind, "hello", name)
    return r.kind === "hello" ? r.notes : undefined
  }
  if (base === "tick") {
    assert.equal(readAppFrame(text).kind, "tick", name)
    return undefined
  }
  if (base === "terminal.input" || base === "terminal.resize") {
    const r = readTerminalFrame(text)
    assert.equal(r.kind, "terminal", name)
    return undefined
  }
  if (base === "http.pair.request") {
    const r = readPairBody(text)
    assert.ok(r.ok, `${name}: ${JSON.stringify(r)}`)
    return r.ok ? r.notes : undefined
  }
  assert.fail(`${name}: no server reader`)
}

/** Writes a value the server sends, by sample name. */
function writeAsServer(base: string, value: unknown): string {
  const v = value as Record<string, unknown>
  if (base.endsWith(".answer") && !base.startsWith("http.")) return writeAnswer(v as unknown as AnswerOut<RequestType>)
  if (base.startsWith("http.")) return writeHttp(base as keyof HttpOut, v as never)
  if (base.startsWith("terminal.")) return writeTerminal(v as unknown as TerminalServerFrame)
  if (base === "tick") return writeTick(v.at as number)
  return writeEvent(v as unknown as ServerEvent)
}

for (const info of samples) {
  test(`sample ${info.name}`, () => {
    const sample = loadSample(info.name)
    // `device-unknown` is a cause, the others hold something a newer side added.
    const unknown = info.variant !== null && /(?:^|-)unknown(?:-|$)/.test(info.variant) && info.variant !== "device-unknown"

    // An app's request with a kind nobody knows is refused, not read with a note (PROTOCOL.md §1.6).
    if (unknown && info.part === "request") {
      const r = readAppFrame(sample.text)
      assert.equal(r.kind === "refused" && r.refusal.cause, "invalid", info.name)
      return
    }

    if (info.sender === "app" || info.sender === "both") {
      const notes = readAsServer(info.name, info.base, sample.text)
      if (notes) {
        assert.deepEqual(notes.extras, [], `${info.name}: no unknown fields in an app's sample`)
        assert.deepEqual(notes.ignored, [], `${info.name}: no unknown words`)
      }
    }

    if (info.sender === "server" || info.sender === "both") {
      // As an app reads it (tolerant), and as the server's writer checks it (strict).
      const read = readByName(info.base, sample.text)
      assert.ok(read.ok, `${info.name}: ${JSON.stringify(read)}`)
      if (!read.ok) return
      const noted = [...read.notes.extras, ...read.notes.unknownWords, ...read.notes.unknownKinds]
      if (unknown) {
        assert.ok(noted.length > 0, `${info.name}: its unknowns are noted`)
        // The server never sends what it doesn't know: the writer names the first unknown place. (The sample as it
        // is, since one with only unknown fields has none left in what was read.)
        assert.throws(() => writeAsServer(info.base, sample.value), (e: unknown) => {
          assert.ok(e instanceof WriteError)
          assert.ok(noted.some((n) => n === e.path || n.startsWith(`${e.path}=`) || n.startsWith(`${e.path}.`)), `${e.path} among ${noted}`)
          return true
        })
        // Read without its unknowns, it still writes.
        return
      }
      assert.deepEqual(noted, [], `${info.name}: nothing unknown`)
      const written = writeAsServer(info.base, read.value)
      assertSameMeaning(written, sample.value, info.name)
      // And straight from the sample's own JSON, without reading first.
      assertSameMeaning(writeAsServer(info.base, sample.value), sample.value, info.name)
    }
  })
}
