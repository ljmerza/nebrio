/** The agent's own first questions, read off the screen of a made-up one by the program that runs in the image (TS-103, TS-104). */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { FOLDER, readFirstQuestions, trustWords, whatToAsk } from "../src/first-questions.ts"
import { WORK } from "./helpers/work.ts"
import { printed } from "./helpers/ask-inside.ts"


test("its words are read whole: the greeting with its looks and its notes on safety, working unasked, trust", { timeout: 60_000 }, async (t) => {
  const out = printed(t)
  const q = await readFirstQuestions(out)
  assert.ok(q)
  assert.equal(q.version, "2.1.361")
  assert.deepEqual(q.questions.map((x) => x.question), ["welcome", "works_unasked"])
  assert.equal(q.questions[0]!.words, "Welcome to Claude Code\n\nLet's get started.\n\nChoose the text style that looks best with your terminal To change this later, run /theme\n\nSecurity notes:\n\n1. Claude can make mistakes You should always review Claude's responses, especially when running code.\n\n2. Due to prompt injection risks, only use it with code you trust")
  assert.deepEqual(q.questions[0]!.choices, [{ id: "dark", label: "Dark mode" }, { id: "light", label: "Light mode" }, { id: "dark-daltonized", label: "Dark mode (colorblind-friendly)" }])
  assert.ok(q.questions[1]!.words.startsWith("WARNING: Claude Code running in Bypass Permissions mode\n\nIn Bypass Permissions mode, Claude Code will not ask"))
  assert.ok(q.questions[1]!.words.endsWith("you accept all responsibility for actions taken while running in Bypass Permissions mode."))
  assert.equal(trustWords(q, "/home/priya/$&x"), "Trust this folder? /home/priya/$&x Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions")
  assert.ok(trustWords(q, "/home/priya/a\u202eb\nc")!.startsWith("Trust this folder? /home/priya/a⟨U+202E⟩b⟨U+000A⟩c Files"))
  // The same terminal, the same words: once more is the same to the letter.
  assert.deepEqual(await readFirstQuestions(printed(t)), q)
})

test("trust's words are one line for each run of rows, without the choices, the row of keys and the empty lines", { timeout: 60_000 }, async (t) => {
  const q = (await readFirstQuestions(printed(t, { apart: true })))!
  assert.equal(trustWords(q, "/x"), "Trust this folder?\n/x\nFiles here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions")
})

test("TS-104: one word more in its warning is another question, and its number alone is none", { timeout: 60_000 }, async (t) => {
  const before = (await readFirstQuestions(printed(t)))!
  const more = (await readFirstQuestions(printed(t, { more: "Logs of this mode may be kept for 30 days.", version: "2.1.380" })))!
  assert.equal(more.questions[0]!.words, before.questions[0]!.words)
  assert.equal(more.questions[1]!.words, `${before.questions[1]!.words}\n\nLogs of this mode may be kept for 30 days.`)
})

test("TS-104: a version that asks one more thing, or keeps its answers elsewhere, or has looks nobody knows: nothing of it is known", { timeout: 60_000 }, async (t) => {
  for (const how of [{ other: true }, { elsewhere: true }, { looks: ["Plaid", "Paisley"] }]) assert.deepEqual(await readFirstQuestions(printed(t, how)), { version: "2.1.361", questions: [] }, JSON.stringify(how))
})

test("what isn't an answer of that program is no reading: it is tried again, and never taken for a version without questions", { timeout: 60_000 }, async () => {
  for (const x of ["", "{}", '{"v":1}', '{"v":1,"version":"","runs":{}}', "Error\n{}", "[1]"]) assert.equal(await readFirstQuestions(x), null, x)
  assert.deepEqual(await readFirstQuestions('{"v":1,"version":"7.40.2 (x)","runs":{"welcome":{"seen":[7,"!!"]}}}'), { version: "7.40.2", questions: [] })
})

test("the terminal it is asked in, and what it is asked with, are always the same; no sign-in and no name of a maker is among it", () => {
  const ask = whatToAsk("/x")
  assert.equal(createHash("sha256").update(JSON.stringify(ask)).digest("hex"), createHash("sha256").update(JSON.stringify(whatToAsk("/x"))).digest("hex"))
  assert.ok(!/anthropic|claude\.(ai|com)|sk-ant/i.test(fs.readFileSync(path.join(WORK, "src", "image", "ask.py"), "utf8").replace(/ANTHROPIC_API_KEY|CLAUDE_[A-Z_]+/g, "")))
  assert.ok(JSON.stringify(ask).includes(FOLDER))
})
