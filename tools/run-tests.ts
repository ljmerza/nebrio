/**
 * npm test                 every test of the tree
 * npm test -- codec tools  only those of the parts or folders named
 *
 * No file holds the run up: a test ends after its limit, and a file that something keeps open after its last test is ended by `test-end.ts`.
 */
import { spawnSync } from "node:child_process"
import { availableParallelism } from "node:os"
import { join } from "node:path"
import { partNamed } from "./parts.ts"
import { TEST_END } from "./test-end.ts"
import { ROOT, serverTree } from "./tree.ts"

/** A test that hangs ends after 2 minutes: the longest there is, a clean install, takes seconds, and a busy computer some ten times that. */
const TEST_ENDS_AFTER_MS = 2 * 60 * 1000
/** Three files for every four processors. Most of a test's time is waiting, so about half the computer stays free for whoever works beside it. */
const AT_ONCE = Math.max(1, Math.floor((availableParallelism() * 3) / 4))

const wanted = process.argv.slice(2).map((name) => (partNamed(name) ? `server/${name}/` : `${name.replace(/\/$/, "")}/`))
const all = [...serverTree().files.keys()].filter((path) => path.endsWith(".test.ts"))
const empty = wanted.filter((w) => !all.some((path) => path.startsWith(w)))
if (empty.length || !all.length) {
  console.log(`No tests lie in ${empty.join(", ") || "the tree"}.`)
  process.exitCode = 1
} else {
  const chosen = all.filter((path) => !wanted.length || wanted.some((w) => path.startsWith(w)))
  const run = spawnSync(process.execPath, ["--import", TEST_END, "--test", `--test-timeout=${TEST_ENDS_AFTER_MS}`, `--test-concurrency=${AT_ONCE}`, ...chosen.map((path) => join(ROOT, path))], { cwd: ROOT, stdio: "inherit" })
  process.exitCode = run.status ?? 1
}
