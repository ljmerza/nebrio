/** What `nebrio sealed` prints, held to the contract's samples (PROTOCOL §11.10), alone against a made-up socket; and its guide (DESIGN §10.3). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import { SEALED_GUIDE } from "../src/agent-note.ts"
import { sealedWords } from "../src/sealed-words.ts"
import { sample, withOwner } from "./kit/owner.ts"
import { contractDocument, SAMPLES } from "../../../test/contract.ts"

/** A sample with words a newer server may add is the readers' test. */
const all = (kind: string): string[] => fs.readdirSync(SAMPLES).filter((f) => f.startsWith(kind) && !f.includes("unknown")).map((f) => f.slice(0, -5))

test("a start and a place in the line are printed as the samples have them with --json, and to a person with the id and what comes next", () =>
  withOwner(() => undefined, async (x) => {
    const names = [...all("cli.sealed.started"), ...all("cli.sealed.queued")]
    assert.ok(names.length >= 8, names.join(" "))
    for (const name of names) {
      const s = sample(name)
      const id = s.sessionId ?? s.waitId
      x.answer = () => ({ ok: true, ...(s.waitId !== undefined && s.sessionId === undefined ? { queued: s } : { started: s }) })
      const j = await x.run(["sealed", "a task here", "--no-follow", "--json"])
      assert.deepEqual([j.code, JSON.parse(j.out)], [0, s], name)
      const p = await x.run(["sealed", "a task here", "--no-follow"])
      assert.equal(p.code, 0, name)
      assert.ok(p.out.includes(id) && p.out.includes(`nebrio sealed follow ${id}`), p.out)
      for (const l of p.out.trimEnd().split("\n")) assert.match(l, /^(nebrio: |│ )/, name)
    }
  }))

test("a secret is asked for on standard input, and given from there, so that no list of commands has it", () =>
  withOwner(() => undefined, async (x) => {
    assert.match(sealedWords(sample("cli.sealed.line~secret-question"), "id-1"), /answer with: nebrio sealed answer id-1 - \(the secret on standard input\)/)
    const told: any[] = []
    x.answer = (c: any) => (told.push(c), { ok: true })
    assert.equal((await x.run(["sealed", "answer", "id-1", "-"], { input: "medlar\n" })).code, 0)
    assert.deepEqual([told.at(-1).cmd, told.at(-1).words], ["sealed_answer", "medlar"])
    const none = await x.run(["sealed", "answer", "id-1", "-"], { input: "\n" })
    assert.equal(none.code, 1)
    assert.match(none.err, /standard input/)
  }))

test("NS-22 (lookalike_text): every line of a followed session is said to a person, the command's own behind `nebrio: ` and the session's behind │", () => {
  const names = all("cli.sealed.line")
  assert.ok(names.length >= 10, names.join(" "))
  for (const name of names) {
    const said = sealedWords(sample(name), "id-1").trimEnd()
    assert.ok(said.length > 0, name)
    for (const l of said.split("\n")) assert.match(l, /^(nebrio: |│ )/, `${name}: ${l}`)
  }
})

test("the guide says less reach and places in the contract's own words, and names what else can be asked for", () => {
  const design = contractDocument("DESIGN.md")
  const flat = (t: string): string => t.replace(/^> ?/gm, "").replace(/\s+/g, " ")
  const guide = flat(SEALED_GUIDE)
  for (const start of ["> Less reach. Two words", "> Places. `--reach <list>`"]) {
    const from = design.indexOf(start)
    assert.ok(from > 0, start)
    const part = flat(design.slice(from, design.indexOf("\n\n", from))).trim()
    assert.ok(part.length > 400 && guide.includes(part), start)
  }
  for (const w of ["71 ", "nebrio sealed choices", "nebrio sealed more"]) assert.ok(guide.includes(w), w)
})
