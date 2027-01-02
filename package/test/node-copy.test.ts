/** The Node a package brings, from a made-up nodejs.org on this computer's own address. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { fetchNode, NODE_FILE, pin, readList, readNamed, sumOf, SYSTEMS } from "../src/node-copy.ts"
import { place } from "./kit.ts"

const at = place("node")
const bytes = Buffer.from("made up")
const list = (version: string, systems: readonly string[] = SYSTEMS): string =>
  [...systems, "linux-ppc64le"].map((s) => `${sumOf(bytes)}  node-v${version}-${s}.tar.gz\n${"1".repeat(64)}  node-v${version}-${s}.tar.xz\n`).join("")

const pages: Record<string, string | Buffer> = { "/latest-v24.x/SHASUMS256.txt": list("24.99.1"), "/v24.99.1/node-v24.99.1-linux-x64.tar.gz": bytes, "/v24.99.2/node-v24.99.2-linux-x64.tar.gz": "another" }
const host = createServer((q, r) => {
  if (q.url === "/moved/SHASUMS256.txt") return void r.writeHead(302, { location: "/latest-v24.x/SHASUMS256.txt" }).end()
  const page = pages[q.url!]
  r.writeHead(page === undefined ? 404 : 200).end(page)
})
let from = ""
before(async () => {
  await new Promise<void>((r) => host.listen(0, "127.0.0.1", r))
  from = `http://127.0.0.1:${(host.address() as AddressInfo).port}`
})
after(() => new Promise((r) => (host.closeAllConnections(), host.close(r))))
const limit = { timeout: 60_000 }

test("naming a Node writes its version and the four fingerprints its makers publish", limit, async () => {
  const file = join(at, "node.json")
  await pin(undefined, from, file)
  assert.deepEqual(readNamed(file), { version: "24.99.1", sums: Object.fromEntries(SYSTEMS.map((s) => [s, sumOf(bytes)])) })
  await assert.rejects(pin("nowhere", from, file), /answered 404/)
  await assert.rejects(pin("moved", from, file))
  assert.equal(readNamed(file).version, "24.99.1")
})

test("a list without one of the systems, or of another Node, isn't taken", () => {
  assert.throws(() => readList(list("24.99.1", SYSTEMS.slice(1))), /each system/)
  assert.throws(() => readList(list("26.1.0")), /brings 24/)
  assert.throws(() => readList("<html>"), /each system/)
})

test("CS-51 only the file with the named fingerprint is kept", limit, async () => {
  const sums = { "linux-x64": sumOf(bytes) }
  const well = await fetchNode("linux-x64", join(at, "well"), from, { version: "24.99.1", sums })
  assert.deepEqual(readFileSync(well), bytes)
  await assert.rejects(fetchNode("linux-x64", join(at, "bad"), from, { version: "24.99.2", sums }), /names the fingerprint .+ Nothing of it was kept\. What its makers name stands in .+\/v24\.99\.2\/SHASUMS256\.txt$/)
  assert.ok(!existsSync(join(at, "bad")))
  await assert.rejects(fetchNode("linux-arm64", join(at, "bad"), from, { version: "24.99.1", sums }), /names no Node yet/)
  assert.deepEqual(readdirSync(join(at, "well")), ["node-v24.99.1-linux-x64.tar.gz"])
})

test("node.json here is empty or whole", () => {
  const named = readNamed(NODE_FILE)
  if (named.version === "") assert.deepEqual(named.sums, {})
  else for (const s of SYSTEMS) assert.match(named.sums[s] ?? "", /^[0-9a-f]{64}$/)
})
