/** Whether what sessions have running can be looked at, for `nebrio doctor`: tried on a process of our own, and never said to be fine when it isn't. */
import assert from "node:assert/strict"
import { chmodSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { readDoctorCheck, type DoctorCheck } from "../../../contract/ts/cli.ts"
import { newContext } from "../../../contract/ts/read.ts"
import { lookAtProcesses } from "../src/processes.ts"
import { tempDir } from "./kit.ts"

const LIMIT = { timeout: 60_000 }
const NODE = realpathSync(process.execPath)

/** As `doctor` would send it. */
const fits = (c: Omit<DoctorCheck, "id">): unknown => assert.doesNotThrow(() => readDoctorCheck({ id: "agents", ...c }, "check", newContext("write")))

test("on Linux a process's parent, beginning and real path are looked for where the system shows them", { ...LIMIT, skip: process.platform !== "linux" }, async (t) => {
  const seen = await lookAtProcesses({ platform: "linux" })
  assert.deepEqual([seen.state, seen.why], ["fine", undefined])
  fits(seen)
  // A computer that shows none of them.
  const not = await lookAtProcesses({ platform: "linux", proc: tempDir(t, "proc") })
  assert.equal(not.state, "warning")
  assert.ok(not.why)
  fits(not)
})

test("on a Mac its own `ps` is asked, and an answer that lacks something or is of another process counts as none", LIMIT, async (t) => {
  const root = tempDir(t, "ps")
  const ps = join(root, "ps")
  const answers = async (line: string, code = 0): Promise<string> => {
    writeFileSync(ps, `#!/bin/sh\n[ "$1 $2 $3 $4" = "-ww -o ppid=,lstart=,comm= -p" ] || exit 9\necho '${line}'\nexit ${code}\n`)
    chmodSync(ps, 0o755)
    return (await lookAtProcesses({ platform: "darwin", ps })).state as string
  }
  const began = "Thu Dec 24 10:00:00 2026"
  assert.equal(await answers(`  ${process.pid} ${began}     ${NODE}`), "fine")
  assert.equal(await answers(`  ${process.pid + 1} ${began} ${NODE}`), "warning", "somebody else's child")
  assert.equal(await answers(`  ${process.pid} ${began} /bin/sh`), "warning", "another file")
  assert.equal(await answers(`  ${process.pid} - ${NODE}`), "warning", "no beginning")
  assert.equal(await answers(`  ${process.pid} ${began} ${NODE}`, 1), "warning")
  assert.equal((await lookAtProcesses({ platform: "darwin", ps: join(root, "none") })).state, "warning")
})
