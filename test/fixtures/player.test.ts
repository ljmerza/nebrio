import assert from "node:assert/strict"
import { test } from "node:test"
import { readdirSync } from "node:fs"
import { registry, SAMPLES, writeMessage } from "../contract.ts"
import { Player, readSample, readText, sameText, thereAndBack } from "./player.ts"

const player = new Player()

test("every sample file is loaded once, by its name", () => {
  const files = readdirSync(SAMPLES).filter((f) => f.endsWith(".json"))
  assert.equal(player.all.length, files.length)
  for (const f of files) assert.equal(player.sample(f.slice(0, -5)).id + ".json", f)
})

test("every message of the contract has a sample, and a request has one for each side", () => {
  for (const [name, entry] of Object.entries(registry)) {
    if (entry.kind === "request") {
      assert.ok(player.of(name, "request").length, `${name}: request`)
      assert.ok(player.of(name, "answer").length, `${name}: answer`)
    } else assert.ok(player.of(name, "one").length, name)
  }
})

test("the side that gets a sample can read it", () => {
  for (const s of player.all) if (!(s.unknown && s.role === "request")) assert.doesNotThrow(() => readSample(s), s.id)
})

test("what is written by the shared writer reads back equal", () => {
  let n = 0
  for (const s of player.all) {
    if (s.unknown) continue
    const { read, again } = thereAndBack(s)
    assert.equal(sameText(again), sameText(read), s.id)
    assert.equal(sameText(read), sameText(JSON.parse(s.text)), s.id)
    n++
  }
  assert.ok(n > 900)
})

test("a sample with something unknown is read, the unknown is noted, and the writer refuses it", () => {
  const unknown = player.all.filter((s) => s.unknown)
  assert.ok(unknown.length > 100)
  for (const s of unknown) {
    const r = readSample(s, "tolerant")
    assert.ok(r.extras.length + r.unknownWords.length + r.unknownKinds.length > 0, s.id)
    assert.throws(() => writeMessage(s.name, JSON.parse(s.text), s.role === "one" ? undefined : s.role), s.id)
  }
})

test("a sample without anything unknown notes nothing", () => {
  for (const s of player.all) {
    if (s.unknown) continue
    const r = readSample(s, "tolerant")
    assert.deepEqual([...r.extras, ...r.unknownWords, ...r.unknownKinds], [], s.id)
  }
})

test("a value handed out can be changed without changing the sample", () => {
  const one = player.value("hello")
  one.type = "changed"
  assert.notEqual(player.value("hello").type, "changed")
})

test("a name that isn't there is said, not skipped", () => {
  assert.throws(() => player.sample("no.such"), /no sample "no\.such"/)
  assert.throws(() => readText("no.such", "one", "{}"), /has no message "no\.such"/)
})
