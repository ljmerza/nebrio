import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { makeInstallers, readReleasesPlace } from "../src/make.ts"
import { PLACE } from "../../test/place.ts"
import { readyBuilds } from "../src/ports.ts"

const here = fileURLToPath(new URL("..", import.meta.url))

test("the command writes both installers, ready to run and with the address from releases.json", { timeout: 180_000 }, (t) => {
  const folder = mkdtempSync(join(PLACE, "make-"))
  t.after(() => rmSync(folder, { recursive: true }))
  writeFileSync(join(folder, "releases.json"), '{ "repository": "quaver/nebrio-made-up", "number": 730016 }')
  const made = spawnSync(process.execPath, [join(here, "src/make.ts"), join(folder, "releases.json"), join(folder, "out")], { encoding: "utf8" })
  assert.equal(made.status, 0, made.stderr)
  assert.deepEqual(readdirSync(join(folder, "out")).sort(), ["install-desktop.sh", "install-host.sh"])
  const text = readFileSync(join(folder, "out/install-host.sh"), "utf8")
  assert.equal(statSync(join(folder, "out/install-host.sh")).mode & 0o777, 0o755)
  assert.match(text, /^RELEASES_NUMBER='730016'$/m)
  // What only made-up systems have is empty in what is shipped, and no variable from outside can set it.
  assert.match(text, /^SYSTEM_ROOT=''$/m)
  assert.equal(text.match(/SYSTEM_ROOT=/g)?.length, 1)
})

test("a releases.json that isn't one is refused, and an empty one makes an installer that knows no address", () => {
  for (const text of ["{}", '{"repository":"x","number":1}', '{"repository":"a/b","number":0}', '{"repository":"a/$(ls)","number":1}', '{"repository":"a/b","number":1.5}', "null"]) {
    assert.throws(() => readReleasesPlace(text))
  }
  assert.match(makeInstallers({ releases: readReleasesPlace('{"repository":"","number":0}') })["install-host.sh"], /^RELEASES_NUMBER=''$/m)
})

test("the scripts have Unix line ends and no tabs, and names of the older program stand in their one part alone", () => {
  const parts = join(here, "src/parts")
  for (const name of readdirSync(parts)) {
    const text = readFileSync(join(parts, name), "utf8")
    assert.doesNotMatch(text, /[\r\t]/, name)
    if (name !== "older.sh") assert.doesNotMatch(text, /nebrio-server|nebrio-client|Nebrio Client|nebrio\.daemon|nebrio\.service|share\/nebrio"/, name)
  }
})

test("the systems with ready native parts are those node-pty brings them for", () => {
  const brought = readdirSync(join(here, "../node_modules/node-pty/prebuilds")).filter((name) => name.startsWith("darwin") || name.startsWith("linux"))
  assert.deepEqual(brought.map((name) => name.replace("darwin", "mac").replace("x64", "x86_64")).sort(), [...readyBuilds].sort())
})
