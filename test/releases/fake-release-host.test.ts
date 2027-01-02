import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { writeFileSync } from "node:fs"
import { request } from "node:https"
import type { IncomingHttpHeaders } from "node:http"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { cliRecords, newContext } from "../contract.ts"
import { folder } from "../folder.ts"
import { untar } from "./archive.ts"
import { FakeReleaseHost, HOSTS } from "./fake-release-host.ts"
import { makeRelease, sha256, versionCode } from "./made-up-release.ts"

const T = { timeout: 60_000 }

/** Fetches as a careful program would: the name's own certificate, no redirect followed. */
function get(h: FakeReleaseHost, address: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer; broke: boolean }> {
  const u = new URL(address)
  const place = h.lookup(u.hostname)
  if (!place) return Promise.reject(new Error(`no place for ${u.hostname}`))
  return new Promise((done, fail) => {
    request({ ...place, servername: u.hostname, ca: h.certificate.pem, path: u.pathname + u.search, headers: { host: u.hostname, ...headers }, agent: false }, (r) => {
      const parts: Buffer[] = []
      r.on("data", (d) => parts.push(d))
      r.on("error", () => {})
      r.on("close", () => done({ status: r.statusCode!, headers: r.headers, body: Buffer.concat(parts), broke: !r.complete }))
    }).on("error", fail).end()
  })
}
async function start(t: TestContext) {
  const h = await FakeReleaseHost.start()
  t.after(() => h.stop())
  return h
}
const API = `https://${HOSTS.api}`

test("a made-up release has each file the plan names, a manifest the contract takes, and right sums", T, () => {
  const r = makeRelease({ version: "1.1.4", leftOut: { "nebrio-desktop-1.1.4-windows-x86_64.msi": "It didn't pass." } })
  assert.equal(versionCode("1.1.4"), 1001004)
  assert.deepEqual(cliRecords["release.manifest"](r.manifest, "manifest", newContext("request")), r.manifest)
  for (const f of r.manifest.files) assert.equal(sha256(r.files.get(f.name)!), f.sha256)
  assert.equal(r.files.has("nebrio-desktop-1.1.4-windows-x86_64.msi"), false)
  assert.equal(r.files.get("SHA256SUMS")!.toString().trim().split("\n").length, r.manifest.files.length)
  assert.deepEqual(untar(r.files.get("nebrio-host-1.1.4.tar.gz")!).map((e) => e.path), ["nebrio-host-1.1.4/", "nebrio-host-1.1.4/version.json", "nebrio-host-1.1.4/main.mjs"])
})

test("the machine's own tar unpacks such an archive", T, async (t) => {
  const at = folder(t)
  writeFileSync(join(at, "a.tar.gz"), makeRelease({ version: "1.0.1" }).files.get("nebrio-host-1.0.1.tar.gz")!)
  await promisify(execFile)("tar", ["-xzf", "a.tar.gz"], { cwd: at })
  assert.equal((await promisify(execFile)(process.execPath, [join(at, "nebrio-host-1.0.1", "main.mjs")])).stdout, "1.0.1\n")
})

test("found by name, the files from the other host, the same answer again only by its mark", T, async (t) => {
  const h = await start(t)
  h.repository("priya/choirbook", 3120, makeRelease({ version: "1.0.0" }), makeRelease({ version: "1.1.0", notes: "Two things." }))
  const a = await get(h, `${API}/repos/priya/choirbook/releases/latest`)
  const latest = JSON.parse(String(a.body))
  assert.deepEqual([a.status, latest.tag_name, latest.body], [200, "v1.1.0", "Two things."])
  assert.equal((await get(h, `${API}/repos/priya/choirbook/releases/latest`, { "if-none-match": a.headers.etag! })).status, 304)
  assert.equal(JSON.parse(String((await get(h, `${API}/repos/priya/choirbook/releases?per_page=1&page=2`)).body))[0].tag_name, "v1.0.0")
  const asset = latest.assets.find((x: any) => x.name === "nebrio-release.json")
  for (const first of [asset.url, asset.browser_download_url]) {
    const go = await get(h, first)
    assert.equal(go.status, 302)
    assert.equal(new URL(go.headers.location!).hostname, HOSTS.files)
    assert.equal(JSON.parse(String((await get(h, go.headers.location!)).body)).version, "1.1.0")
  }
  assert.equal((await get(h, `${API}/repos/nobody/nothing/releases/latest`)).status, 404)
  assert.ok(h.asked.length > 5)
  await assert.rejects(get(h, "https://example.org/"), /no place/)
})

test("a rename leads to the same number; a name somebody else took is another number", T, async (t) => {
  const h = await start(t)
  h.repository("priya/choirbook", 3120, makeRelease({ version: "1.0.0" }))
  h.rename("priya/choirbook", "quaver/choirbook")
  const go = await get(h, `${API}/repos/priya/choirbook/releases/latest`)
  assert.deepEqual([go.status, go.headers.location], [301, `${API}/repositories/3120/releases/latest`])
  assert.equal(JSON.parse(String((await get(h, go.headers.location!)).body)).tag_name, "v1.0.0")
  h.takeName("priya/choirbook", 3121, makeRelease({ version: "9.0.0" }))
  assert.equal(JSON.parse(String((await get(h, `${API}/repos/priya/choirbook`)).body)).id, 3121)
  h.sends = { status: 301, location: `https://${HOSTS.elsewhere}/repositories/3120/releases/latest` }
  assert.equal(new URL((await get(h, `${API}/repos/quaver/choirbook/releases/latest`)).headers.location!).hostname, HOSTS.elsewhere)
})

test("files that go wrong: other bytes, a break, a wait, no end, a refusal; and a limit", T, async (t) => {
  const h = await start(t)
  const r = makeRelease({ version: "1.0.0" })
  h.repository("priya/choirbook", 3120, r)
  const name = "nebrio-host-1.0.0.tar.gz"
  const at = `https://${HOSTS.files}/3120/v1.0.0/${name}`
  const right = r.files.get(name)!
  h.faults.set(name, { other: true })
  const other = (await get(h, at)).body
  assert.equal(other.length, right.length)
  assert.notEqual(sha256(other), sha256(right))
  h.faults.set(name, { cutAt: 40 })
  const cut = await get(h, at)
  assert.deepEqual([cut.broke, cut.body.length], [true, 40])
  let go!: () => void
  h.faults.set(name, { waits: new Promise<void>((d) => (go = d)) })
  let done = false
  const slow = get(h, at).then((x) => ((done = true), x))
  while (h.asked.length < 3) await new Promise((d) => setTimeout(d, 5))
  await new Promise((d) => setTimeout(d, 30)) // long enough for a whole one to have come
  assert.equal(done, false)
  go()
  assert.ok((await slow).body.equals(right))
  h.faults.set(name, { endless: true })
  let n = 0
  await new Promise<void>((d) => {
    const q = request({ ...h.lookup(HOSTS.files)!, servername: HOSTS.files, ca: h.certificate.pem, path: new URL(at).pathname, agent: false }, (x) => x.on("data", (b) => (n += b.length) > 20 * right.length + 200_000 && q.destroy()).on("error", () => {}).on("close", d))
    q.on("error", () => {}).end()
  })
  assert.ok(n > right.length)
  h.faults.set(name, { status: 503 })
  assert.equal((await get(h, at)).status, 503)
  h.refusesUntil = 1_797_152_400
  const limited = await get(h, `${API}/repos/priya/choirbook/releases/latest`)
  assert.deepEqual([limited.status, limited.headers["x-ratelimit-reset"]], [403, "1797152400"])
})

test("a made-up Node.js with its sums", T, async (t) => {
  const h = await start(t)
  h.node("v24.99.0", ["linux-x64"])
  const base = `https://${HOSTS.node}/dist/v24.99.0`
  const [sum, name] = String((await get(h, `${base}/SHASUMS256.txt`)).body).trim().split("  ")
  assert.equal(sha256((await get(h, `${base}/${name}`)).body), sum)
})
