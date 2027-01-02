/**
 * The pages a stranger meets first say what is so: every command in them is one the program or an installer knows, every place is there, and no maker
 * is named but the two whose agents Nebrio follows.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8")
const PAGES = ["README.md", "CONTRIBUTING.md", "SECURITY.md", "docs/INSTALL.md"]

/** What stands in a page as code: whole blocks by their lines, and words between backticks. */
function codeOf(page: string): string[] {
  const text = read(page)
  const blocks = [...text.matchAll(/^```\w*\n([\s\S]*?)^```/gm)].flatMap((m) => m[1]!.split("\n")).filter((l) => l !== "")
  return [...blocks, ...[...text.replace(/^```[\s\S]*?^```/gm, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!)]
}
// Help alone: it looks for no agent and starts nothing.
const explained = new Map<string, string>()
const help = (of: string): string => {
  if (explained.has(of)) return explained.get(of)!
  const r = spawnSync(process.execPath, [join(ROOT, "server/program/src/main.ts"), "help", of], { encoding: "utf8", env: { PATH: "/nowhere", HOME: "/nowhere" } })
  assert.equal(r.status, 0, r.stderr)
  explained.set(of, r.stdout)
  return r.stdout
}

test("every `nebrio` command in them is one the program explains, with the words and options it has", () => {
  let looked = 0
  for (const page of PAGES) for (const line of codeOf(page)) {
    const m = /^(?:nebrio|nebrio-beside) ([a-z][a-z-]*)((?: \S+)*)$/.exec(line)
    if (!m) continue
    looked++
    const says = help(m[1]!)
    assert.match(says, new RegExp(`^nebrio ${m[1]}\\b`), `${page}: ${line}`)
    for (const word of m[2]!.trim().split(" ").filter((w) => /^(--)?[a-z-]+$/.test(w))) assert.ok(says.includes(word), `${page}: ${line}: ${word} isn't in its help`)
  }
  assert.ok(looked >= 12, String(looked))
})

test("every option of an installer in them is one it explains", () => {
  let looked = 0
  for (const page of PAGES) for (const line of codeOf(page)) {
    const m = /^sh install-(host|desktop)\.sh((?: \S+)*)$/.exec(line)
    if (!m) continue
    looked++
    const words = /<<'WORDS'\n([\s\S]*?)\nWORDS/.exec(read(`install/src/parts/${m[1]}.sh`))![1]!
    for (const o of m[2]!.trim().split(" ").filter(Boolean)) assert.ok(words.includes(`  ${o} `), `${page}: ${line}`)
  }
  assert.ok(looked >= 5, String(looked))
})

test("what they build and test with is there: npm's scripts, programs of the tree and Gradle's modules", () => {
  const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> }
  const modules = read("app/settings.gradle.kts")
  let looked = 0
  for (const line of codeOf("CONTRIBUTING.md")) {
    const script = /^npm (?:run )?(\w+)/.exec(line)?.[1]
    if (script && script !== "ci") assert.ok(script in scripts, line)
    const program = /^(?:node|sh) (\S+)/.exec(line)?.[1]
    if (program) assert.ok(existsSync(join(ROOT, program)), line)
    for (const [, module] of line.startsWith("./gradlew") ? line.matchAll(/:([a-z]+):/g) : []) assert.ok(modules.includes(`":${module}"`), `${line}: ${module}`)
    if (script || program || line.startsWith("./gradlew")) looked++
  }
  assert.ok(looked >= 10, String(looked))
})

test("the first lines say what one can do, two pictures of the demo are shown, and the two makers are said to be strangers", () => {
  const page = read("README.md")
  assert.match(page.split("\n").slice(0, 4).join("\n"), /Leave the desk while your coding agents work\. .*you answer there/)
  const pictures = [...page.matchAll(/src="([^"]+)"/g)].map((m) => m[1]!)
  assert.equal(pictures.length, 2)
  for (const p of pictures) assert.ok(p.startsWith("app/demo/pictures/") && existsSync(join(ROOT, p)), p)
  assert.match(page, /isn't made by, or connected with, Anthropic or OpenAI/)
  for (const word of ["a real Mac", "a real Windows", "by key"]) assert.ok(page.includes(word), word)
})

test("a heading that is linked to is there", () => {
  const anchor = (s: string): string => s.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-")
  for (const page of PAGES) for (const [, to, heading] of read(page).matchAll(/\]\(([^)#\s]*)#([^)\s]+)\)/g)) {
    const text = read(to === "" ? page : join(dirname(page), to!))
    assert.ok([...text.matchAll(/^#+ (.*)$/gm)].some((m) => anchor(m[1]!) === heading), `${page}: #${heading}`)
  }
})
