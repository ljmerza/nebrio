/** The asks of the contract's samples, made from what an agent would have said: every field as it stands there but for the digest and the times. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { claudeAction, claudeQuestions, codexAsk, aboutPlan, aboutQuestions, aboutTool, type AskFrame } from "../src/ask-build.ts"
import { KEYS_STILL_MS } from "../src/numbers.ts"
import { assertSameMeaning, listSamples, loadSample } from "../../codec/src/testing/index.ts"

/** With a name or a line of their own; by the alphabet. */
const SAY_A_NAME = [
  "Somebody at attic-box was quicker: this one has its answer.",
  "A comma is missing in line 14, so nothing in this file counts.",
  "Tell the agent there to stop the tests call.",
  "choirbook has said more since that notification, so your reply wasn't sent. It is in the session's box.",
  "work-laptop is changing this message.",
].sort()

const sampleAsk = (id: string): any => {
  const found = (loadSample("snapshot").value as any).sessions.flatMap((s: any) => s.asks).find((a: any) => a.id === id)
  assert.ok(found, id)
  return structuredClone(found)
}
const frameOf = (a: any): AskFrame => ({ id: a.id, sessionId: a.sessionId, openedAt: a.openedAt, announceAt: a.announceAt, silence: a.silence, ...(a.helper ? { helper: a.helper } : {}) })
const same = (made: any, like: any): void => assertSameMeaning({ ...made, digest: like.digest }, like)

test("VS-18, CS-32: a command with a secret and a rule to offer: whole for whoever decides, covered in short", () => {
  const release = sampleAsk("asked-7b")
  const { command, folder } = release.action
  assert.ok(command.endsWith("--token made-up-russet"))
  const made = aboutTool(frameOf(release), "Bash", claudeAction("Bash", { command }, folder), { ruleOffers: release.ruleOffers, why: release.why, digestOf: 1 })
  same(made, release)
})

test("a tool's ask: an address, a file to be looked at, a command of Codex's that isn't there whole", () => {
  const web = sampleAsk("ask-2")
  const fetch = aboutTool(frameOf(web), "WebFetch", claudeAction("WebFetch", { url: web.action.url, prompt: "x" }, "/w"), { ruleOffers: [], digestOf: 1 })
  same(fetch, web)
  // Somebody pressed a key there twelve seconds before it was asked.
  assert.equal(web.announceAt - web.openedAt, KEYS_STILL_MS - 12_000)

  const read = sampleAsk("ask-3")
  same(aboutTool(frameOf(read), "Read", claudeAction("Read", { file_path: read.action.path }, "/w"), { ruleOffers: [], looksIn: read.looksIn, digestOf: 1 }), read)

  const engrave = sampleAsk("ask-4")
  const made = aboutTool(frameOf(engrave), "shell", { kind: "run", command: "lilypond --pdf alto.ly" }, { ruleOffers: [], digestOf: 1, whole: false })
  same(made, engrave)
  assert.equal((codexAsk(frameOf(engrave), { agent: "codex", sessionId: engrave.sessionId, callId: "c", at: 1, kind: "run", command: "lilypond --pdf alto.ly" }) as any).tool, "shell")
})

test("a question and a plan", () => {
  const clef = sampleAsk("ask-5")
  const q = clef.questions[0]
  const input = { questions: [{ question: q.text, header: q.header, multiSelect: false, options: q.options }] }
  const made = aboutQuestions(frameOf(clef), claudeQuestions(input)!, input)
  assert.equal(made.kind, "question")
  // The name of a question, and the few words a person found for the card of the sample, are the maker's own.
  same({ ...made, short: clef.short, questions: (made as any).questions.map((x: any) => ({ ...x, id: q.id })) }, clef)
  const loft = sampleAsk("ask-6")
  const plan = aboutPlan(frameOf(loft), loft.markdown)
  same(plan, loft)
})

test("every sentence that a sample gives this part's refusals and news stands in its source, letter for letter; those with a name or a line in them, and where a conversation went (`messages`), are compared where they are made", () => {
  const src = path.join(import.meta.dirname, "../src")
  const code = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(path.join(src, f), "utf8")).join("\n")
  const mine = /^(ask\.|ask_settled|menu\.choose|message\.send|message_returned|queue\.|refused\.|session\.rules|session\.stop|session\.tool_call\.stop)/
  const missing = new Set<string>()
  let seen = 0
  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object" || (v as { cause?: unknown }).cause === "moved") return
    for (const [k, x] of Object.entries(v)) {
      if ((k === "says" || k === "howAtTerminal") && typeof x === "string") {
        seen++
        if (!code.includes(x)) missing.add(x)
      } else walk(x)
    }
  }
  for (const s of listSamples()) if (mine.test(s.name)) walk(loadSample(s.name).value)
  assert.ok(seen > 15)
  assert.deepEqual([...missing].sort(), SAY_A_NAME)
})
