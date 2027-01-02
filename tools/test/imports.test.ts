import assert from "node:assert/strict"
import { test } from "node:test"
import { importsOf, packageOf } from "../imports.ts"

const names = (text: string): string[] => importsOf(text).found.map((f) => `${f.kind} ${f.target}`)

test("every way of importing is found, and told apart from imports of types", () => {
  assert.deepEqual(names(`
    import "one"
    import two from 'two'
    import { a, type B } from "three"
    import * as four from "four"
    import five, { from } from "five"
    import type { C } from "six"
    import type D from "seven"
    import type from "eight"
    export { e } from "nine"
    export * as ten from "ten"
    export type { F } from "eleven"
    const twelve = await import("twelve")
    type G = import("thirteen").H
    const fourteen = require("fourteen")
    import.meta.resolve("fifteen")
    new Worker(new URL("./sixteen.ts", import.meta.url))
  `), [
    "code one", "code two", "code three", "code four", "code five", "types six", "types seven", "code eight", "code nine", "code ten",
    "types eleven", "code twelve", "code thirteen", "code fourteen", "code fifteen", "path ./sixteen.ts",
  ])
})

test("what only looks like an import is none", () => {
  assert.deepEqual(names(`
    // import "comment"
    /* import "comment" */
    const text = 'import "text"'
    const long = \`import "template" \${ text + \`export * from "inner"\` }\`
    const expression = /import "expression['"]/
    export { text }
    export type { Long } ; const from = "no list"
    thing.import("method")
    const half = 4 / 2; const more = "a" / 2
    new URL("https://example.test", base)
  `), [])
})

test("an import inside a template's hole is found", () => {
  assert.deepEqual(names("const a = `x ${ { b: await import('./b.ts') }.b } y`; import c from './c.ts'"), ["code ./b.ts", "code ./c.ts"])
})

test("a target only known when the program runs is given with its line", () => {
  assert.deepEqual(importsOf("const a = 1\nawait import(`./${a}.ts`)\nrequire(a)").unreadable, [2, 3])
})

test("each target comes with its place in the text and its line", () => {
  const text = `const a = 1\nimport b from "./b.ts"\n`
  const [f] = importsOf(text).found
  assert.equal(text.slice(f!.from, f!.to), "./b.ts")
  assert.equal(f!.line, 2)
})

test("a file cut off in the middle ends the search and nothing else", () => {
  const text = "import a from \"./a.ts\"\nconst b = `x ${ import(\"./c.ts\") } y`\n/* z */ /re/"
  for (let end = 0; end <= text.length; end++) assert.ok(importsOf(text.slice(0, end)).found.length <= 2)
})

test("a name inside a package belongs to the package", () => {
  assert.equal(packageOf("ws/wrapper.mjs"), "ws")
  assert.equal(packageOf("@xterm/headless/typings"), "@xterm/headless")
})
