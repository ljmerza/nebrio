/** Which AppImage runtime goes in: pinned once by version and sums, and fetched by them alone. From a server of the test's own. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { after, test } from "node:test"
import { sumOf } from "../src/files.ts"
import { RUNTIME_BYTES } from "../src/numbers.ts"
import { fetchRuntime, pin, runtimeName } from "../src/runtime.ts"
import { HERE, place, put, ran } from "./kit.ts"

const at = place("runtime")
const files = new Map<string, Buffer>()
const server = createServer((q, a) => {
  const f = files.get(q.url!)
  a.writeHead(f ? 200 : 404).end(f)
})
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
after(() => server.close())
const from = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const made = (words: string): Buffer => Buffer.concat([Buffer.from("\x7fELF\x02\x01\x01\x00AI\x02", "latin1"), Buffer.from(words)])
files.set("/20250101/runtime-aarch64", made("arm"))
files.set("/20250101/runtime-x86_64", made("intel"))

test("a version is pinned with the sums of both processors, and only those files are taken from then on", async () => {
  const file = put(join(at, "runtime.json"), "{}")
  const named = await pin("20250101", from, file)
  assert.deepEqual(named, { version: "20250101", sums: { arm64: sumOf(made("arm")), x86_64: sumOf(made("intel")) } })
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), named)
  const got = await fetchRuntime("arm64", join(at, "got"), from, named)
  assert.equal(got, join(at, "got", runtimeName("arm64")))
  assert.deepEqual(readFileSync(got), made("arm"))
  assert.equal(statSync(got).mode & 0o777, 0o755)
  await assert.rejects(fetchRuntime("arm64", join(at, "got"), from, named), /there already/)
  files.set("/20250101/runtime-x86_64", made("changed since"))
  await assert.rejects(fetchRuntime("x86_64", join(at, "other"), from, named), /isn't the file that runtime\.json names\. Nothing was kept/)
  assert.ok(!existsSync(join(at, "other")))
})

test("no moving version, nothing that isn't a runtime, nothing too large, and nothing before one is pinned", async () => {
  const file = put(join(at, "kept.json"), "{}")
  await assert.rejects(pin("continuous", from, file), /no version that stays the same/)
  await assert.rejects(pin("20240101", from, file), /404/)
  files.set("/2/runtime-aarch64", Buffer.from("<html>sign in</html>"))
  await assert.rejects(pin("2", from, file), /isn't an AppImage runtime/)
  files.set("/3/runtime-aarch64", Buffer.concat([made(""), Buffer.alloc(RUNTIME_BYTES)]))
  await assert.rejects(pin("3", from, file), /isn't an AppImage runtime/)
  assert.equal(readFileSync(file, "utf8"), "{}")
  await assert.rejects(fetchRuntime("arm64", join(at, "none"), from, { version: "", sums: {} }), /names no version yet/)
  assert.ok(!readdirSync(at).includes("none"))
  assert.equal(ran(process.execPath, [join(HERE, "src/runtime.ts"), "fetch", "sparc", at]).code, 64)
})
