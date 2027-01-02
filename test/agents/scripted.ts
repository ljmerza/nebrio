/** Subcommands that a play answers with prepared words: whatever an agent's program can be asked that no fake imitates. */
import { appendFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { Gates } from "./gates.ts"
import type { Play } from "./play.ts"

/** Runs the scripted command these words begin with, if there is one; it ends the process itself. */
export async function runScripted(play: Play, argv: string[], folder: string, gates: Gates): Promise<void> {
  const c = play.commands?.find((x) => x.args.every((a, i) => argv[i] === a))
  if (!c) return
  const keep = (text: string) => appendFileSync(join(folder, "given.jsonl"), JSON.stringify({ args: argv, text }) + "\n", { mode: 0o600 })
  if (c.readsInput) {
    let text = ""
    for await (const d of process.stdin.setEncoding("utf8")) text += d
    keep(text)
  }
  if (c.asks !== undefined) {
    process.stdout.write(c.asks)
    const lines = createInterface({ input: process.stdin })
    keep(await new Promise<string>((d) => lines.once("line", d).once("close", () => d(""))))
    lines.close()
  }
  if (c.until) await gates.pass(c.until)
  if (c.errors) process.stderr.write(c.errors + "\n")
  if (c.says) process.stdout.write(c.says + "\n")
  process.exit(c.exitCode ?? 0)
}

/** What stands in the program's place after an update that went astray. */
export function leaveAnother(path: string, words: string): void {
  writeFileSync(path, `#!/bin/sh\necho '${words.replaceAll("'", "'\\''")}'\n`)
}
