import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { CONTRACT } from "./contract.ts"

const run = promisify(execFile)

test("the contract's own check passes where the contract lies", { timeout: 60_000 }, async () => {
  const { stdout } = await run(process.execPath, [join(CONTRACT, "check.ts")], { cwd: CONTRACT, timeout: 50_000 })
  assert.match(stdout, /check passed/)
})
