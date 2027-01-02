/**
 * node release/test/run.ts [part of a file's name…] [--name=<part of a test's title>]     the types and the tests of the release; all of them, when nothing is named
 *
 * In the repository it runs right there. Where the release lies by itself, beside the folders it is to be joined with (`tree`, `notices`), it lays them together in a
 * scratch folder first, as the repository's top is, and runs there. Nothing beside it is changed. What it needs: Linux, Node 24, a JDK, Android's build tools
 * (`ANDROID_HOME`), dpkg-deb, zip.
 */
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"

const top = resolve(import.meta.dirname, "../..")
let root = top
if (!existsSync(join(top, "server"))) {
  const beside = resolve(top, "..")
  root = join(beside, "scratch/repo")
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  const lay = (from: string, to: string): void => cpSync(from, to, { recursive: true, verbatimSymlinks: true, filter: (p) => !/\/(node_modules|scratch)$/.test(p) })
  lay(join(beside, "tree"), root)
  lay(join(beside, "notices"), join(root, "notices"))
  for (const name of readdirSync(top)) lay(join(top, name), join(root, name))
  symlinkSync(join(beside, "tree/node_modules"), join(root, "node_modules"))
}

/** A whole run takes 15 s; twelve times that on a busy computer. No test takes longer than its own limit, this one only ends what hangs. */
const LONGEST = 180_000
/** Every whole run starts four jobs at once by itself. */
const AT_ONCE = 1
const name = process.argv.find((a) => a.startsWith("--name="))
const wanted = process.argv.slice(2).filter((a) => a !== name)
const tests = readdirSync(join(root, "release/test")).filter((f) => f.endsWith(".test.ts") && (wanted.length === 0 || wanted.some((w) => f.includes(w)))).map((f) => join(root, "release/test", f))
const types = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", join(root, "release")], { stdio: "inherit" }).status
if (types !== 0) console.error("The types are wrong.")
const run = spawnSync(process.execPath, ["--test", ...(name ? [`--test-name-pattern=${name.slice(7)}`] : []), `--test-concurrency=${AT_ONCE}`, `--test-timeout=${LONGEST}`, ...tests], { cwd: root, stdio: "inherit" })
process.exitCode = types === 0 && run.status === 0 ? 0 : 1
