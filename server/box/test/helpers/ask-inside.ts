/** Really runs image/ask.py on a made-up agent that asks as `how` says, and gives what it prints. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import type { TestContext } from "node:test"
import { FOLDER, whatToAsk } from "../../src/first-questions.ts"
import { SCRATCH, WORK } from "./work.ts"

let n = 0
export function printed(t: TestContext, how: object = {}): string {
  const dir = path.join(SCRATCH, `ask-${process.pid}-${n++}`)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const program = path.join(dir, "made-up")
  fs.mkdirSync(path.join(dir, "tmp"), { recursive: true })
  fs.copyFileSync(path.join(WORK, "test", "helpers", "first-questions-agent.py"), program)
  fs.chmodSync(program, 0o755)
  fs.writeFileSync(path.join(dir, "how.json"), JSON.stringify(how))
  // The folder it is asked about lies in this part's own, not where the container has it.
  const folder = path.join(dir, "the-folder")
  const ask = JSON.stringify({ ...whatToAsk(program), quiet: 0.3 }).replaceAll(FOLDER, folder)
  const r = spawnSync("python3", ["-I", path.join(WORK, "src", "image", "ask.py")], { encoding: "utf8", timeout: 60_000, env: { PATH: "/usr/bin:/bin", TMPDIR: path.join(dir, "tmp"), NEBRIO_BOX_ASK: ask } })
  assert.equal(r.status, 0, r.stderr)
  // Each screen is there as the terminal's own bytes, in base64.
  const v = JSON.parse(r.stdout, (k, x) => (typeof x === "string" && k !== "version" && /^\d+$/.test(k) ? Buffer.from(Buffer.from(x, "base64").toString("utf8").replaceAll(folder, FOLDER)).toString("base64") : x))
  return JSON.stringify(v)
}
