/**
 * What only the owner can say stands in three files, empty until then. Here made-up values are put into copies of the real files, and nothing else is
 * touched: from then on nothing of the owner's is missing anywhere, and what is built names them.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { readSettings } from "../src/settings.ts"
import { place, put, ROOT } from "./world.ts"

const SAYS = {
  "server/upkeep/releases.json": { repository: "quaver/orchard", number: 777_123 },
  "release/owner.json": { commitAddress: "priya@quaver.example", phoneCertificate: "ab".repeat(32) },
  "package/maker.json": { maintainer: "Priya Quaver <priya@quaver.example>" },
} as const
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>

test("filling in the owner's three files is all the owner has to do in the tree", async (t) => {
  const at = place(t, "filled")
  const take = (path: string): void => {
    mkdirSync(dirname(join(at, path)), { recursive: true })
    cpSync(join(ROOT, path), join(at, path), { recursive: true })
  }
  for (const p of ["contract/package.json", "contract/ts", "install/src", "notices/own-licence.json", "package.json", "package/node.json", "package/src", "server/upkeep", "version.json", ...Object.keys(SAYS)]) take(p)
  // The files ask for just these, so a new value of the owner's can't come unseen.
  for (const [path, says] of Object.entries(SAYS)) {
    assert.deepEqual(Object.keys(read(join(at, path))).filter((k) => k !== "about").sort(), Object.keys(says).sort(), path)
    put(join(at, path), `${JSON.stringify(says, null, 2)}\n`)
  }

  // Before a release nothing of the owner's is missing. The Node for the packages is nobody's to choose: a command with a network writes it down.
  const { settings, missing } = readSettings(at)
  assert.deepEqual(missing.filter((m) => !m.startsWith("package/node.json: ")), [])
  assert.equal(settings.licence, "MIT")
  assert.deepEqual([settings.repository, settings.number, settings.commitAddress, settings.phoneCertificate, settings.maintainer], ["quaver/orchard", 777_123, "priya@quaver.example", "ab".repeat(32), "Priya Quaver <priya@quaver.example>"])

  // The server looks there for its updates, both installers fetch from there, and the packages name who looks after them.
  const { releaseAddress } = (await import(pathToFileURL(join(at, "server/upkeep/src/upkeep/releases.ts")).href)) as typeof import("../../server/upkeep/src/upkeep/releases.ts")
  assert.deepEqual(releaseAddress(), SAYS["server/upkeep/releases.json"])
  execFileSync(process.execPath, [join(at, "install/src/make.ts"), join(at, "server/upkeep/releases.json"), join(at, "made")], { stdio: "pipe" })
  for (const name of ["install-desktop.sh", "install-host.sh"]) {
    const script = readFileSync(join(at, "made", name), "utf8")
    assert.ok(script.includes("quaver/orchard") && script.includes("777123"), name)
  }
})

test("no other file of the tree says who the owner's repository, number or address are", () => {
  // Whatever is filled in stands once: a second place would be forgotten.
  const filled = Object.entries(SAYS).flatMap(([path, says]) => Object.keys(says).map((k) => read(join(ROOT, path))[k])).filter((v): v is string => typeof v === "string" && v !== "")
  const where = new Set<string>()
  const look = (inside: string): void => {
    for (const e of readdirSync(join(ROOT, inside), { withFileTypes: true })) {
      const path = inside === "" ? e.name : `${inside}/${e.name}`
      if (e.isDirectory()) {
        if (!["build", "node_modules", "scratch", ".git", ".gradle", ".kotlin"].includes(e.name)) look(path)
      } else if (e.isFile() && !(path in SAYS) && /\.(json|kts?|md|m?ts|sh|xml|yml)$/.test(e.name)) {
        const text = readFileSync(join(ROOT, path), "utf8")
        for (const v of filled) if (text.includes(v)) where.add(path)
      }
    }
  }
  if (filled.length > 0) look("")
  assert.deepEqual([...where], [])
})
