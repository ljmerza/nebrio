/** Which command lines are no session: as the contract's list has them (LISTS §3), each once, in its order. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { contractDocument } from "../../../test/contract.ts"
import { classifyProcess } from "../src/computer.ts"
import { CLAUDE_NO_SESSION, CODEX_NO_SESSION, CODEX_PICKS_UP, RUNS_FOR_A_PROGRAM } from "../src/lists.ts"

const inOrder = (words: readonly string[]) => assert.deepEqual([...words], [...new Set(words)].sort((a, b) => (a.replace(/^-+/, "").toLowerCase() < b.replace(/^-+/, "").toLowerCase() ? -1 : 1)))

test("each list is by the alphabet, options first, each entry once", () => {
  for (const l of [CLAUDE_NO_SESSION, CODEX_NO_SESSION]) {
    assert.ok(l.options.every((o) => o.startsWith("-")) && l.words.every((w) => !w.startsWith("-")))
    for (const part of [l.options, l.words]) assert.equal(new Set(part).size, part.length)
    inOrder(l.words)
  }
  for (const w of [...RUNS_FOR_A_PROGRAM.claude_code, ...RUNS_FOR_A_PROGRAM.codex]) {
    assert.ok([CLAUDE_NO_SESSION, CODEX_NO_SESSION].some((l) => [...l.options, ...l.words].includes(w as never)), w)
  }
})

test("LISTS §3: the entries are the contract's, all of them and no other", () => {
  const part = contractDocument("LISTS.md").split(/^## /m).find((p) => p.startsWith("3. "))!
  const [claude, codex] = part.split("**Codex**")
  const entries = (text: string) => [...text.matchAll(/^\| (`[^|]*`) \|/gm)].flatMap((m) => [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1])).sort()
  assert.deepEqual([...CLAUDE_NO_SESSION.options, ...CLAUDE_NO_SESSION.words].sort(), entries(claude))
  assert.deepEqual([...CODEX_NO_SESSION.options, ...CODEX_NO_SESSION.words].sort(), entries(codex))
})

test("a command line on the list is no session, a prompt and a picked-up conversation are", () => {
  for (const [agent, l] of [["claude", CLAUDE_NO_SESSION], ["codex", CODEX_NO_SESSION]] as const) {
    for (const w of [...l.options, ...l.words]) assert.notEqual(classifyProcess([agent, w])?.role, "session", `${agent} ${w}`)
    assert.equal(classifyProcess([agent, "tidy the orchard"])?.role, "session")
  }
  for (const w of CODEX_PICKS_UP) assert.equal(classifyProcess(["codex", w])?.role, "session")
})
