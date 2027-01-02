/** What a commit of the whole tree would take in, by the two .gitignore files alone: nothing built, no key, no cache. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { readTree, wholeTree } from "../tree.ts"
import { place } from "./made-up.ts"

const tree = wholeTree()

/** The files that aren't text, by the end of their names, and what they are here for. */
const NOT_TEXT = /\.(?:ico|icns|jar|png|pdf|ttf|woff2)$/
/** Far above every text of ours; what a build or a trial leaves is mostly larger. */
const MOST_BYTES = 1_000_000

test("a folder is left out by its place and not by its name: the app's is read by its own lines, another called the same is in", () => {
  for (const p of ["app/NOTES.md", "test/app/fake-app.ts"]) assert.ok(tree.files.has(p), p)
})

test("in a clone git's own folder is no file of ours, nor the file it is in a second working tree", (t) => {
  const clone = place(t)
  for (const d of ["a/.git", ".git/objects"]) mkdirSync(join(clone, d), { recursive: true })
  for (const f of [".git/objects/ab", "a/.git/HEAD", "a/b.ts"]) writeFileSync(join(clone, f), "x\n")
  mkdirSync(join(clone, "c"))
  writeFileSync(join(clone, "c/.git"), "gitdir: elsewhere\n")
  assert.deepEqual([...readTree(clone, () => false).files.keys()], ["a/b.ts"])
})

test("nothing that was built, installed or drawn gets in, and no cache", () => {
  const strange = [...tree.files.keys()].filter((p) => /(^|\/)(?:node_modules|build|\.gradle|\.kotlin|gallery|scratch|\.idea)\//.test(p) || /\.(?:apk|aab|class|deb|dmg|hprof|msi|node|rpm|so|dylib|dll|exe|t?gz|zip)$/i.test(p))
  assert.deepEqual(strange, [])
  // Gradle's own small starter is the only program among them.
  assert.deepEqual([...tree.files.keys()].filter((p) => p.endsWith(".jar")), ["app/gradle/wrapper/gradle-wrapper.jar"])
  assert.deepEqual(tree.links, [])
})

test("what isn't text is known by its kind, and nothing is larger than a text or a font of ours", () => {
  for (const [path, read] of tree.files) {
    const bytes = read()
    assert.ok(bytes.length < MOST_BYTES, `${path}: ${bytes.length} bytes`)
    if (!NOT_TEXT.test(path)) assert.ok(!bytes.subarray(0, 8000).includes(0), `${path} isn't text`)
  }
})

test("no key, and no file that a key is kept in", () => {
  assert.deepEqual([...tree.files.keys()].filter((p) => /(^|\/)(?:\.env(?:\..*)?|local\.properties|keystore\.properties|\.netrc|\.npmrc\.local|id_(?:rsa|ed25519|ecdsa))$|\.(?:jks|key|keystore|p12|pem|pfx)$/.test(p)), [])
  for (const [path, read] of tree.files) if (!NOT_TEXT.test(path)) {
    // A whole one: its first line, and enough of what follows to be one.
    assert.doesNotMatch(read().toString("utf8"), /-----BEGIN [A-Z ]*PRIVATE KEY-----\s+[A-Za-z0-9+/=\s]{200,}/, path)
  }
})
