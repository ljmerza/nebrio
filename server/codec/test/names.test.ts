/** The program goes by its own names: none of those the older Nebrio has, which may be on the same computer. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { listSamples, loadSample } from "../src/testing/index.ts"

/** The names the older program gives to services, packages, files, marks and ports. The phone's app id is Nebrio's own and stays. */
const NOT_OURS = [
  /nebrio-server/, /nebrio-client/i, /Nebrio Client/, /nebrio-session-start/, /statusline\.sh/, /ljmerza\.nebrio\.daemon/, /\biso=1\b/,
  /\biso\.(?:server|kind|run)\b/, /nebrio shared terminals/, /[/"]nebrio\.service\b/, /share\/nebrio(?![-\w])/, /state\/nebrio(?![-\w])/,
]

test("no code of this part has a name of the older program", () => {
  const root = new URL("../src/", import.meta.url)
  for (const f of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(new URL(f, root), "utf8")
    for (const name of NOT_OURS) assert.doesNotMatch(text, name, f)
  }
})

test("no message has one, but where the installer names what it found of that program", () => {
  for (const s of listSamples()) {
    if (s.base === "cli.setup.older" || s.base === "cli.install.found") continue
    for (const name of NOT_OURS) assert.doesNotMatch(loadSample(s.name).text, name, s.name)
  }
})
