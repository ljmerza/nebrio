import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { ROOT } from "../tree.ts"
import { checkout, place, plainEnvironment } from "./made-up.ts"
import { npm, registryOf, type PackageFacts, type Registry } from "./registry.ts"

/** Packing and unpacking the type check's program takes most of it: some seconds here, and up to ten times that on a busy computer. */
const INSTALLING = { timeout: 300_000 }

type Locked = Record<string, Record<string, unknown>>
const nameOf = (path: string): string => path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length)

/** A package that can be had and that the lockfile doesn't know. */
const UNLOCKED: PackageFacts = { name: "made-up", version: "1.0.0" }

async function rig(t: TestContext): Promise<{ at: string; tree: string; registry: Registry }> {
  const at = place(t)
  const locked = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8")).packages as Locked
  const facts = Object.entries(locked).filter(([path]) => path).map(([path, entry]) => ({ ...entry, name: nameOf(path) }) as unknown as PackageFacts)
  const registry = await registryOf([...facts, UNLOCKED], join(ROOT, "node_modules"))
  t.after(() => registry.close())
  const tree = checkout(join(at, "tree"), false)
  // The archives made here aren't the published ones, so the published ones' fingerprints can't fit them.
  const lock = JSON.parse(readFileSync(join(tree, "package-lock.json"), "utf8")) as { packages: Locked }
  for (const entry of Object.values(lock.packages)) delete entry.integrity
  writeFileSync(join(tree, "package-lock.json"), JSON.stringify(lock, null, 2))
  return { at, tree, registry }
}

test("R-3: a clean checkout installs from the lockfile without a network once the packages are there, and holds", INSTALLING, async (t) => {
  const { at, tree, registry } = await rig(t)
  const lockBefore = readFileSync(join(tree, "package-lock.json"), "utf8")
  // Building the native part needs a compiler and isn't what is tried here.
  await npm(at, ["ci", "--ignore-scripts"], tree, registry.address)
  assert.ok(registry.asked.length > 0)
  await registry.close()
  rmSync(join(tree, "node_modules"), { recursive: true })

  await npm(at, ["ci", "--ignore-scripts", "--offline"], tree, registry.address)
  assert.equal(readFileSync(join(tree, "package-lock.json"), "utf8"), lockBefore)
  const { packages } = JSON.parse(lockBefore) as { packages: Locked }
  for (const [path, entry] of Object.entries(packages)) {
    if (!path || entry.optional) continue
    assert.equal(JSON.parse(readFileSync(join(tree, path, "package.json"), "utf8")).version, entry.version, path)
  }
  const check = spawnSync(process.execPath, ["tools/check.ts"], { cwd: tree, encoding: "utf8", env: plainEnvironment() })
  assert.equal(check.status, 0, check.stdout + check.stderr)
})

test("R-3: the lockfile and the manifest must fit, or nothing is installed", INSTALLING, async (t) => {
  const { at, tree, registry } = await rig(t)
  const manifest = JSON.parse(readFileSync(join(tree, "package.json"), "utf8"))
  manifest.dependencies[UNLOCKED.name] = UNLOCKED.version
  writeFileSync(join(tree, "package.json"), JSON.stringify(manifest))
  await assert.rejects(npm(at, ["ci", "--ignore-scripts"], tree, registry.address), /Missing: made-up@1\.0\.0 from lock file/)
  assert.ok(!existsSync(join(tree, "node_modules/ws")))
})

test("R-3: a package that isn't what its fingerprint says is not installed", INSTALLING, async (t) => {
  const { at, tree, registry } = await rig(t)
  const lock = JSON.parse(readFileSync(join(tree, "package-lock.json"), "utf8"))
  lock.packages["node_modules/ws"].integrity = `sha512-${Buffer.alloc(64).toString("base64")}`
  writeFileSync(join(tree, "package-lock.json"), JSON.stringify(lock))
  await assert.rejects(npm(at, ["ci", "--ignore-scripts"], tree, registry.address), /EINTEGRITY/)
})

test("R-3: a Node older than the manifest names is refused", INSTALLING, async (t) => {
  const { at, tree, registry } = await rig(t)
  const text = readFileSync(join(tree, "package.json"), "utf8")
  assert.match(text, /"node": ">=24"/)
  // This Node can't be made older, so the manifest asks for one that is newer than any.
  for (const name of ["package.json", "package-lock.json"]) {
    writeFileSync(join(tree, name), readFileSync(join(tree, name), "utf8").replace(">=24", ">=999"))
  }
  await assert.rejects(npm(at, ["ci", "--ignore-scripts"], tree, registry.address), /EBADENGINE/)
})
