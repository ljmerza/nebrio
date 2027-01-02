/** The agent's first questions are known by their words, whatever marks stand before them. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFirstQuestions } from "../src/first-questions.ts"
import { printed } from "./helpers/ask-inside.ts"

const LOOKS = ["Auto (match terminal)", "Dark mode", "Light mode", "Dark mode (colorblind-friendly)"]
/** As the real one drew it. */
const SEEN = { now: "❯ ", in_force: "✔ ", plain: "    " }

test("`❯ ✔ Auto (match terminal)` with the others two columns further in is read: every look, the notes, working unasked, trust", { timeout: 60_000 }, async (t) => {
  const usual = (await readFirstQuestions(printed(t, { looks: LOOKS })))!
  const q = (await readFirstQuestions(printed(t, { looks: LOOKS, marks: SEEN })))!
  assert.deepEqual(q.questions.map((x) => x.question), ["welcome", "works_unasked"])
  assert.deepEqual(q.questions[0]!.choices, [
    { id: "auto", label: "Auto (match terminal)" }, { id: "dark", label: "Dark mode" }, { id: "light", label: "Light mode" }, { id: "dark-daltonized", label: "Dark mode (colorblind-friendly)" },
  ])
  assert.deepEqual(q, usual, "the marks are no part of what is asked: the same words, so the same answers count")
})

for (const [name, marks] of [
  ["the other way round", { now: "✔ ❯ ", in_force: "", plain: "    " }],
  ["the setting's mark first, columns that don't fit", { now: "✔ ", in_force: "❯ ", plain: "" }],
  ["marks nobody has seen, three of them", { now: "◆ ➤", in_force: " ⟦★⟧ ", plain: "· " }],
  ["a letter-like sign, a circled number and a picture", { now: "ℹ ", in_force: "① 👉 ", plain: "  " }],
  ["boxes to tick, and a mark before the question", { now: "> ", in_force: "[x] ", plain: "  [ ] ", title: "⚠ " }],
  ["numbers behind the marks", { now: "❯ ✔ ", in_force: "1. ", plain: "    2. ", after: "  ✔ ●" }],
] as [string, object][]) {
  test(`whatever the marks are, the words are the same: ${name}`, async (t) => {
    assert.deepEqual(await readFirstQuestions(printed(t, { looks: LOOKS, marks })), await readFirstQuestions(printed(t, { looks: LOOKS })))
  })
}

test("the prompt that shows that nothing more is asked is known by what stands around it, whatever its own mark", { timeout: 60_000 }, async (t) => {
  const q = await readFirstQuestions(printed(t, { prompt: "◆ ✔ " }))
  assert.equal(q!.questions.length, 2)
})

test("TS-104: it is the words, whole: a look with one word more isn't offered, and a third choice beside yes and no is a question nobody knows", { timeout: 60_000 }, async (t) => {
  const q = (await readFirstQuestions(printed(t, { looks: ["Dark mode", "Not light mode", "Light mode", "Dark mode for ever"], marks: SEEN })))!
  assert.deepEqual(q.questions[0]!.choices!.map((c) => c.label), ["Dark mode", "Light mode"])
  for (const marks of [undefined, SEEN, { now: "◆ ", in_force: "", plain: "" }]) {
    assert.deepEqual(await readFirstQuestions(printed(t, { third: ["Yes, and tell the maker"], ...(marks ? { marks } : {}) })), { version: "2.1.361", questions: [] }, JSON.stringify(marks))
  }
  for (const more of [{}, { marks: { now: "◆ ", in_force: "", plain: "  " } }]) assert.deepEqual(await readFirstQuestions(printed(t, { above: ["Ask me later"], ...more })), { version: "2.1.361", questions: [] }, JSON.stringify(more))
  assert.deepEqual(await readFirstQuestions(printed(t, { other: true, marks: SEEN })), { version: "2.1.361", questions: [] })
})
