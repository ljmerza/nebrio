/** The check of reasons: a wrong one of each kind is named with its place, a right one never. */
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, test } from "node:test"
import { judgePointers, judgeSources, pointersIn, sectionsOf, underOf, type Files } from "../sources.ts"
import { ignores, readTree } from "../tree.ts"

const tree = (files: Record<string, string>): Files => new Map(Object.entries(files).map(([path, text]) => [path, () => Buffer.from(text)]))
// Put together here, so that this file points at nothing itself.
const to = (document: string, section: string): string => `${document} §${section}`
const rule = (n: number): string => `CS-${n}`

describe("what a pointer is", () => {
  const read = (line: string): string[] => pointersIn(line).map((p) => `${p.document} ${p.section}`)

  test("one or several, with and without the sign and the ending", () => {
    assert.deepEqual(read(`(${to("PROTOCOL.md", "4.3")}, §7 and §8; ${"LISTS"} 19.3)`), ["PROTOCOL 4.3", "PROTOCOL 7", "PROTOCOL 8", "LISTS 19.3"])
    assert.deepEqual(read(`(${to("STORAGE.md", "2.1")}, 2.9)`), ["STORAGE 2.1", "STORAGE 2.9"])
    assert.deepEqual(read(`contract/${to("DESIGN.md", "10.3")} and 10.4`), ["DESIGN 10.3", "DESIGN 10.4"])
  })

  test("a number that counts something isn't one", () => {
    assert.deepEqual(read(`${to("PROTOCOL", "1.7")} and 60,000 files`), ["PROTOCOL 1.7"])
    assert.deepEqual(read("the PROTOCOL 2x"), [])
  })
})

test("sections are the headings' numbers, and what is numbered under them", () => {
  const text = "# Title\n## 1. One\n### 1.1 Below\n1. first\n- 2. second\n## No number\n3. of none\n## §4 Four\n"
  assert.deepEqual([...sectionsOf(text)].sort(), ["1", "1.1", "1.1.1", "1.1.2", "4"])
  assert.equal(underOf(text, "1"), "## 1. One\n### 1.1 Below\n1. first\n- 2. second")
  assert.equal(underOf(text, "4"), "## §4 Four\n")
  assert.ok(sectionsOf("1. a choice\n2. another\n", true).has("2"), "a document that is numbered through has its numbers alone")
})

describe("pointers", () => {
  const documents: Record<string, string> = {
    ...Object.fromEntries(["DESIGN", "LISTS", "STORAGE"].map((d) => [`contract/${d}.md`, ""])),
    "contract/DECISIONS.md": "1. The first.\n2. The second.\n",
    "contract/PROTOCOL.md": "## 1. Basics\n**How long.** Some time.\n## 2. More\n",
    "contract/SAFETY.md": `| ${rule(1)} | a rule |\n`,
  }
  const judge = (line: string, without: string[] = []) =>
    judgePointers(tree({ "src/a.ts": `// ${line}\n`, "src/a.png": `${to("PROTOCOL", "9")}` }), (path) => (without.includes(path) ? undefined : documents[path]))

  test("right ones are passed", () => {
    for (const line of [to("PROTOCOL", "1"), `${to("PROTOCOL", "1")} "How long"`, to("DECISIONS", "2"), rule(1)]) assert.deepEqual(judge(line), { wrong: [], open: [] }, line)
  })

  for (const [what, line, says] of [
    ["no such section", to("PROTOCOL", "9"), "src/a.ts:1 points to PROTOCOL §9, which isn't there"],
    ["no such decision", to("DECISIONS", "3"), "src/a.ts:1 points to DECISIONS §3, which isn't there"],
    ["words that stand in another section", `${to("PROTOCOL", "2")} "How long"`, 'src/a.ts:1 says that PROTOCOL §2 has the words "How long", and it hasn\'t'],
    ["no such rule", rule(7), `src/a.ts:1 names the rule ${rule(7)}, which contract/SAFETY.md doesn't have`],
  ] as const) test(what, () => assert.deepEqual(judge(line).wrong, [says]))

  test("a document that isn't there is told, and nothing is taken for right", () => assert.deepEqual(judge(to("LISTS", "1"), ["contract/LISTS.md"]), { wrong: [], open: ["contract/LISTS.md: isn't there"] }))
})

test("on the disk: a tree is read with its documents", (t) => {
  const root = mkdtempSync(join(tmpdir(), "nebrio-sources-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, "contract"), { recursive: true })
  for (const d of ["DECISIONS", "DESIGN", "LISTS", "PROTOCOL", "SAFETY", "STORAGE"]) writeFileSync(join(root, "contract", `${d}.md`), "## 1. One\n")
  writeFileSync(join(root, "a.ts"), `// ${to("LISTS", "1")}, ${to("STORAGE", "2")}\n`)
  assert.deepEqual(judgeSources(root, readTree(root, ignores("")).files).wrong, ["a.ts:1 points to STORAGE §2, which isn't there"])
})
