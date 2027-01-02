/** A test file that leaves something open can't hold the run up, whatever became of its tests. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { ROOT } from "../tree.ts"
import { PLACE } from "../../test/place.ts"

test("a file whose failed test left a hundred listeners open is ended and named, and the other files' results stand", (t) => {
  const dir = mkdtempSync(join(PLACE, "end-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, "left.test.ts"), `import net from "node:net"\nimport { test } from "node:test"\ntest("fails", () => {\n  for (let i = 0; i < 100; i++) net.createServer().listen(0, "127.0.0.1")\n  throw new Error("as meant")\n})\n`)
  writeFileSync(join(dir, "fine.test.ts"), `import { test } from "node:test"\ntest("fine", () => {})\n`)
  const { NODE_TEST_CONTEXT: _inside, ...env } = process.env
  const run = spawnSync(process.execPath, ["--import", join(ROOT, "tools/test-end.ts"), "--test", "--test-reporter=spec", join(dir, "left.test.ts"), join(dir, "fine.test.ts")], {
    cwd: ROOT, encoding: "utf8", env: { ...env, NEBRIO_TEST_END_MS: "300" }, timeout: 60_000,
  })
  assert.equal(run.status, 1, run.stdout + run.stderr)
  assert.match(run.stdout, /still open: .*TCPServerWrap \(100\)/)
  assert.match(run.stdout, /✔ fine/)
  assert.match(run.stdout, /ℹ fail 1/)
})
