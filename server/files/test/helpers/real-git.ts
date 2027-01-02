/** The real git, for the tests that hold our own writing against it: in the tests only, and without anybody's settings. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import * as fs from "node:fs"

/** Where a system keeps it: by its full path (TS-71), so that nothing of another name's is run. */
const GIT = ["/usr/bin/git", "/usr/local/bin/git"].find((p) => {
  try {
    fs.accessSync(p, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
})

/** Why a test that needs it is skipped; false where it may run. */
export const noGit = GIT === undefined && "git may not be run here"

export function git(folder: string, ...args: string[]): string {
  const r = spawnSync(GIT!, args, { cwd: folder, encoding: "utf8", env: { HOME: folder, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", LC_ALL: "C" } })
  assert.equal(r.status, 0, `git ${args[0]}: ${r.stderr}`)
  return r.stdout
}
