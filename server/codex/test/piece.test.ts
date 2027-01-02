/**
 * What holds for all of this part's code: whose names it uses, what it imports, that its types meet those of the pieces it is joined to, and what it
 * passes to the agents' programs.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import type { AgentAsk as AsksAsk, AgentReply as AsksReply, Codex as AsksCodex } from "../../asks/src/ports.ts"
import type { SetupChangeRecord } from "../../storage/src/stores/upkeep.ts"
import type { ToolSignIn } from "../src/setup/sign-in.ts"
import type { AgentAsk, AgentReply, Codex, PastChange } from "../src/ports.ts"
import type { CodexServer } from "../src/codex/codex.ts"

const ROOT = path.join(import.meta.dirname, "..")
const filesIn = (dir: string): string[] => (fs.readdirSync(path.join(ROOT, dir), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => path.join(dir, f)).sort()
const read = (f: string): string => fs.readFileSync(path.join(ROOT, f), "utf8")
const SRC = filesIn("src")

test("none of the names of the program that may still be on a computer stands anywhere here, and this server's own name is said to Codex as it is", () => {
  const theirs = [/nebrio-server/i, /nebrio-client/i, /nebrio client/i, /io\.github\./i, /nebrio\.service/, /nebrio-session-start/, /statusline\.sh/, />>> nebrio/, /["'`]iso[.-]/, /\biso=1/, /\bnb ls\b/, /share\/nebrio|state\/nebrio/i]
  for (const f of [...SRC, ...filesIn("test").filter((f) => !f.endsWith("piece.test.ts"))]) for (const t of theirs) assert.doesNotMatch(read(f), t, f)
  assert.ok(SRC.some((f) => read(f).includes("nebrio-host")))
})

test("the parts of the setup import each other by their own files, and what holds a type or a number for all imports nothing of this part", () => {
  for (const f of SRC) {
    for (const [, from] of read(f).matchAll(/^(?:import|export)[^"]*? from "([^"]+)"/gm)) {
      if (!from!.startsWith(".")) continue
      const to = path.relative(ROOT, path.resolve(ROOT, path.dirname(f), from!))
      if (f.startsWith("src/setup/")) assert.doesNotMatch(to, /^src\/index\.ts$/, f)
      if (f === "src/ports.ts" || f === "src/numbers.ts") assert.doesNotMatch(to, /^src\//, `${f}: ${from}`)
    }
  }
})

test("a length of time or a size stands in one file, with its reason; nowhere else is there a number as large as one", () => {
  for (const f of SRC.filter((f) => f !== "src/numbers.ts")) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").replace(/\{\d+,\d+\}/g, "").replace(/`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"/g, '""')
    // Modes of files, JSON-RPC's own codes and WebSocket's one word aside.
    if (f === "src/codex/transport.ts") continue
    const large = [...code.matchAll(/(?<![\w.$-])\d[\d_]*(?:\.\d+)?(?![\w.])/g)].map((m) => Number(m[0].replaceAll("_", ""))).filter((n) => n > 4)
    assert.deepEqual(large, [], f)
  }
  const numbers = read("src/numbers.ts").split("\n")
  numbers.forEach((l, i) => {
    if (l.startsWith("export const ")) assert.ok(/\*\/$/.test(numbers[i - 1]!) || /^export const /.test(numbers[i - 1]!), `no reason: ${l}`)
  })
})

test("the types meet: what the asks are given and answer, what they call Codex with, and what the setup history holds", () => {
  // Checked by the compiler; each line only has to be there.
  const ask = (a: AgentAsk): AsksAsk => a
  const reply = (r: AsksReply): AgentReply => r
  const codex = (c: Codex): AsksCodex => c
  const server = (c: CodexServer): AsksCodex => c
  const kept = (c: PastChange): SetupChangeRecord => c
  const back = (c: SetupChangeRecord): PastChange => c
  const signIn = (s: ToolSignIn): Pick<ToolSignIn, "cancel" | "finish" | "start"> => s
  assert.equal([ask, reply, codex, server, kept, back, signIn].length, 7)
})

test("NS-25: no address is ever fetched from here: nothing in this part can ask one", () => {
  for (const f of SRC) assert.doesNotMatch(read(f), /\bfetch\(|node:https?"|node:tls"|node:dgram"/, f)
})
