/** One name in one place: the older program's own names are in `src/older-program.ts` alone. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { TREE } from "./kit/scratch.ts"

const sources = ["nebrio", "package.json", "version.json", ...fs.readdirSync(path.join(TREE, "server/program/src")).map((f) => path.join("server/program/src", f))].map((f) => ({ f, text: fs.readFileSync(path.join(TREE, f), "utf8") }))

test("the older program's ports, service and folders are named in one file", () => {
  // Its ports stand there alone, so no copy of them stands here either.
  const ports = /\bPORTS = \[([\d, ]+)\]/.exec(sources.find((s) => s.f.endsWith("older-program.ts"))!.text)![1]!.split(",").map((p) => p.trim())
  const its = new RegExp(String.raw`\b(?:${ports.join("|")})\b|\bnebrio\.service\b|\.local\/(?:share|state)\/nebrio(?![-\w])|\bnebrio-relay\b`)
  assert.ok(sources.some((s) => s.f.endsWith("older-program.ts") && its.test(s.text)), "it is looked for by the right words")
  assert.deepEqual(sources.filter((s) => !s.f.endsWith("older-program.ts") && its.test(s.text)).map((s) => s.f), [])
})

test("every header of ours begins with x-nebrio-", () => {
  for (const { f, text } of sources) for (const [h] of text.matchAll(/["'`]x-[a-z-]+["'`]/g)) assert.match(h, /x-nebrio-/, f)
})
