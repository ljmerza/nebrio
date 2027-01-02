/** Where updates come from: one repository by its number, on GitHub's own hosts, with files that are exactly the ones named. */
import assert from "node:assert/strict"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { MANIFEST_FILE, fileForPhone, serverArchive } from "../src/names.ts"
import { githubReleases, releaseAddress } from "../src/upkeep/releases.ts"
import { sample, tempDir, WORK } from "./kit.ts"
import { FakeGithub, HOME, sha256 } from "./release-kit.ts"

test("a release is read with its two files, as its manifest names them", async (t) => {
  const g = new FakeGithub()
  g.publish("1.1.0")
  const found = await g.source.latest()
  assert.equal(found.kind, "release")
  const { release } = found as Extract<typeof found, { kind: "release" }>
  assert.deepEqual([release.version, release.server.name, release.app.name], ["1.1.0", "nebrio-host-1.1.0.tar.gz", "nebrio-phone-1.1.0.apk"])
  const to = join(tempDir(t, "rel"), "server")
  assert.equal(await g.source.fetch(release.server, to), "ok")
  assert.equal(sha256(readFileSync(to)), release.server.sha256)
  assert.ok(g.asked.every((u) => u.startsWith("https://")))
})

test("the names of a release's files are those of the contract's sample", () => {
  const m = sample("release.manifest")
  const name = (kind: string) => m.files.find((f: { kind: string }) => f.kind === kind).name
  assert.deepEqual([serverArchive(m.version), fileForPhone(m.version)], [name("server"), name("phone_app")])
})

test("T-9.4: a server of version 2 finds none of the files it takes up in a release", () => {
  for (const tag of ["1.0.0", "v1.0.0"]) {
    const looksFor = [`nebrio-${tag}.json`, `nebrio-${tag}.apk`, `nebrio-client-${tag}-android.apk`, `nebrio-server-${tag}-linux.tar.gz`]
    for (const n of [MANIFEST_FILE, serverArchive("1.0.0"), fileForPhone("1.0.0")]) assert.ok(!looksFor.includes(n), n)
  }
})

test("a release without one of its files, a preview, or none at all is no release", async () => {
  for (const without of [/release\.json/, /host/, /phone/]) {
    const g = new FakeGithub()
    g.publish("1.1.0", { without })
    assert.deepEqual(await g.source.latest(), { kind: "none" }, String(without))
  }
  const g = new FakeGithub()
  assert.deepEqual(await g.source.latest(), { kind: "none" })
  g.publish("1.1.0", { tag: "v1.1.0-beta.1" })
  assert.deepEqual(await g.source.latest(), { kind: "none" })
})

test("CS-51: a file that isn't the one named is not kept, and neither is a longer or a shorter one", async (t) => {
  const g = new FakeGithub()
  g.publish("1.1.0", { lie: true })
  const found = await g.source.latest()
  const { release } = found as Extract<typeof found, { kind: "release" }>
  const to = join(tempDir(t, "rel"), "server")
  assert.equal(await g.source.fetch(release.server, to), "bad_release")
  assert.equal(existsSync(to), false)
  for (const by of [-1, 1]) {
    assert.equal(await g.source.fetch({ ...release.app, size: release.app.size + by }, to), "bad_release")
    assert.equal(existsSync(to), false)
  }
})

test("a manifest that tells of another version than its release is a bad release", async () => {
  const g = new FakeGithub()
  g.publish("1.1.0", { manifestVersion: "1.2.0" })
  assert.deepEqual(await g.source.latest(), { kind: "bad_release", release: "1.1.0" })
})

test("TS-124, CS-51: a repository of the same name with another number, another host, or an address without TLS: bad, and nothing kept", async (t) => {
  const g = new FakeGithub()
  g.publish("1.1.0")
  const { release } = (await g.source.latest()) as Extract<Awaited<ReturnType<typeof g.source.latest>>, { kind: "release" }>
  const to = join(tempDir(t, "rel"), "file")
  const leads: [string, string][] = [
    ["another number", `https://release-assets.githubusercontent.com/github-production-release-asset/${HOME.number + 1}/x`],
    ["another repository's page", "https://api.github.com/repositories/12/releases/assets/1"],
    ["a name alone", `https://github.com/${HOME.repository}/releases/download/x`],
    ["another host", "https://github.com.quaver.example/file"],
    ["no TLS", `http://release-assets.githubusercontent.com/github-production-release-asset/${HOME.number}/x`],
  ]
  for (const [what, where] of leads) {
    g.leads = () => where
    g.asked = []
    assert.equal(await g.source.fetch(release.server, to), "bad_release", what)
    assert.ok(!g.asked.includes(where), `${what}: not even asked`)
    assert.equal(existsSync(to), false, what)
  }
  g.leads = null
  g.number = 5
  assert.deepEqual(await g.source.latest(), { kind: "bad_release" })
})

test("an address that leads on without end is a bad one", async (t) => {
  const g = new FakeGithub()
  g.publish("1.1.0")
  const found = (await g.source.latest()) as any
  g.leads = (a) => `https://api.github.com/repositories/${HOME.number}/releases/assets/${a.id}`
  assert.equal(await g.source.fetch(found.release.server, join(tempDir(t, "rel"), "x")), "bad_release")
})

test("no connection is said as such, and isn't a bad release", async () => {
  const g = new FakeGithub()
  g.down = true
  assert.deepEqual(await g.source.latest(), { kind: "no_connection" })
  assert.equal(await g.source.notes(), null)
  const busy = githubReleases(HOME, { fetch: (async () => new Response("later", { status: 503 })) as typeof fetch })
  assert.deepEqual(await busy.latest(), { kind: "no_connection" })
})

test("the address is one setting with the repository's name and number; without both there is none", (t) => {
  const file = join(tempDir(t, "rel"), "releases.json")
  const read = (v: unknown) => (writeFileSync(file, JSON.stringify(v)), releaseAddress(file))
  assert.deepEqual(read(HOME), HOME)
  assert.equal(read({ repository: "priya/nebrio", number: 0 }), null)
  assert.equal(read({ repository: "https://quaver.example/a", number: 4 }), null)
  // Before the owner has named one.
  assert.equal(read({ repository: "", number: 0 }), null)
  // The one in the tree, whichever it is: what the file says, or none while it says nothing.
  const own = JSON.parse(readFileSync(join(WORK, "releases.json"), "utf8")) as { repository: string; number: number }
  assert.deepEqual(releaseAddress(), own.repository === "" ? null : own)
})
