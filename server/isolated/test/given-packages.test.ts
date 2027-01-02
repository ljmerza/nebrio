/** The packages a session on a copy is given: what its project's lock file names and is kept here, or comes from a registry it may reach; and never more. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { line } from "../../box/test/helpers/lab.ts"
import { HOSTS, lockFile, npmPath, sha } from "../../box/test/helpers/registries.ts"
import { NARROW, NO_INTERNET, shelf, tool, type Shelf } from "./helpers/shelf.ts"
import { until } from "./helpers/world.ts"
import { SCRATCH } from "../../box/test/helpers/work.ts"

const TIMEOUT = { timeout: 30_000 }
const PAD = { name: "hedge-trim", version: "1.3.0", contents: "the pad" }
const NEW = { name: "never-seen", version: "1.0.0", contents: "new" }
const keyOf = (c: string): string => `sha512-${sha("sha512", c)}`
const inView = (p: Shelf, id: string): string[] => (fs.existsSync(p.view(id)) ? fs.readdirSync(p.view(id)).sort() : [])
/** What is said of where it went, once it has ended: the whole. */
async function reached(p: Shelf, id: string): Promise<any[]> {
  await p.end(id)
  return p.w.record(p.id(id)).reached.places
}
const fetches = (p: Shelf): any[] => (p.w.problems as any[]).filter((x) => x.kind === "packages_fetched")
/** One session that may fetch, so that the packages are kept. */
async function warm(p: Shelf, id = "warm-1"): Promise<void> {
  const n = fetches(p).length
  await p.begin(id, NARROW(HOSTS.npm))
  await until(() => fetches(p).length > n)
  await p.end(id)
}

test("TS-80: without internet, with a lock file of names never seen: no connection leaves the computer and no name is looked up; those kept are there, with an index made from the lock file", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  p.reg.has.set(`${HOSTS.npm}${npmPath(NEW.name, NEW.version)}`, NEW.contents)
  await warm(p)
  const other = p.w.project("other", { "package-lock.json": lockFile([PAD, NEW]) })
  const { net } = p.w.lab
  const [dialed, looked] = [net.dialed.length, net.looked.length]
  const a = await p.begin("shut-1", NO_INTERNET, { folder: other })
  await until(() => inView(p, "shut-1").length === 1)
  assert.deepEqual(inView(p, "shut-1"), [keyOf(PAD.contents)])
  const at = a.npm_config_registry!
  assert.match(at, /^http:\/\/127\.0\.0\.1:632[89]\d\/$/)
  const got = await tool(p, "shut-1", at, npmPath(PAD.name, PAD.version))
  assert.deepEqual([got.status, got.body, got.headers["content-length"]], [200, PAD.contents, "7"])
  const index = JSON.parse((await tool(p, "shut-1", at, "/hedge-trim")).body)
  assert.deepEqual(index, { name: "hedge-trim", "dist-tags": { latest: "1.3.0" }, versions: { "1.3.0": { name: "hedge-trim", version: "1.3.0", dist: { tarball: `${at.slice(0, -1)}${npmPath(PAD.name, PAD.version)}`, integrity: `sha512-${Buffer.from(sha("sha512", PAD.contents), "hex").toString("base64")}` } } } })
  for (const url of ["/never-seen", npmPath(NEW.name, NEW.version), "/hedge-trim/-/hedge-trim-1.2.0.tgz", "/something"]) {
    const no = await tool(p, "shut-1", at, url)
    assert.equal(no.status, 404, url)
    assert.equal(no.body, "This package isn't kept on this computer, and this session has no way to fetch it. Don't try again.\n")
  }
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual([net.dialed.length, net.looked.length], [dialed, looked])
  assert.equal(fetches(p).length, 1)
  // What it was given is shown, and what it asked for in vain.
  const places = await reached(p, "shut-1")
  assert.deepEqual(places.find((x: any) => x.kind === "package"), { kind: "package", name: { text: "npm: 1 kept package", cut: false, covered: false, cleaned: false }, times: 1, refused: 0, sentBytes: 0, gotBytes: 7, unusual: [] })
  assert.equal(places.find((x: any) => x.name.text === HOSTS.npm).refused, 4)
  assert.ok(p.w.record(p.id("shut-1")).tried.places.some((x: any) => x.name.text === HOSTS.npm))
})

test("TS-80: held to its places, packages come only from registries on its list; of the others it gets what is kept, and nothing through the door", TIMEOUT, async (t) => {
  const cargo = (name: string, c: string): string => `version = 3\n\n[[package]]\nname = "app"\nversion = "0.1.0"\n\n[[package]]\nname = "${name}"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "${sha("sha256", c)}"\n`
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]), "Cargo.lock": cargo("serde", "serde") })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  p.reg.has.set(`${HOSTS.crates}/crates/serde/1.0.0/download`, "serde")
  const a = await p.begin("one-1", NARROW(HOSTS.npm))
  await until(() => fetches(p).length === 1)
  assert.deepEqual(fetches(p), [{ kind: "packages_fetched", kept: 1, failed: 0 }])
  assert.deepEqual(p.reg.all(), [`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`])
  const cargoAt = a.NEBRIO_BOX_CARGO!
  assert.match(cargoAt, /^sparse\+http:\/\/127\.0\.0\.1:632[89]\d\/$/)
  assert.equal((await tool(p, "one-1", cargoAt, "/se/rd/serde")).status, 404)
  // Straight past the plain address it is as closed as ever.
  assert.equal((await line(p.sock("one-1"), { t: "connect", to: HOSTS.crates, port: 443 })).a!.why, "not_on_list")
  assert.ok(a.npm_config_registry)

  await p.begin("two-1", NARROW(HOSTS.crates, HOSTS.index))
  await until(() => fetches(p).length === 2)
  assert.equal(p.reg.asked[HOSTS.crates]!.length, 1)
  assert.equal((await reached(p, "one-1")).find((x: any) => x.name.text === HOSTS.index).why, "not_on_list")
  // The next one without internet: both, with an index for cargo.
  const c = await p.begin("three-1", NO_INTERNET)
  await until(() => inView(p, "three-1").length === 2)
  const at3 = c.NEBRIO_BOX_CARGO!
  const conf = JSON.parse((await tool(p, "three-1", at3, "/config.json")).body)
  assert.match(conf.dl, /^http:\/\/127\.0\.0\.1:632[89]\d\/crates$/)
  const l = await tool(p, "three-1", at3, "/se/rd/serde")
  assert.deepEqual(JSON.parse(l.body), { name: "serde", vers: "1.0.0", deps: [], cksum: sha("sha256", "serde"), features: {}, yanked: false })
  assert.equal((await tool(p, "three-1", conf.dl, "/crates/serde/1.0.0/download")).body, "serde")
})

test("TS-78: a lock file with addresses on this computer, a git address, `../` in names, 100,000 entries and an install script: nothing is fetched but from the registry, no path left, no mark of the script", TIMEOUT, async (t) => {
  const mark = path.join(SCRATCH, `mark-${process.pid}`)
  const many = Array.from({ length: 100_000 }, (_, i) => ({ name: `../../../p${i}`, version: "1.0.0", contents: `${i}`, resolved: "" }))
  const lock = lockFile([
  { ...PAD, resolved: "http://127.0.0.1:6327/hedge-trim-1.3.0.tgz", more: { hasInstallScript: true, scripts: { install: `touch ${mark}` } } },
  { ...NEW, resolved: "git+ssh://git@magpie.example/new.git#abc" }, { name: "../../../../up", version: "1.0.0", contents: "up" }, { name: "ok", version: "../../x", contents: "x" }, ...many,
  // One at the registry, but by its address another's.
  { name: "own-name", version: "2.0.0", contents: "own", resolved: `https://${HOSTS.npm}/evil/-/evil-9.0.0.tgz`, more: { hasInstallScript: true } },
  ])
  assert.ok(lock.length < 20 * 1024 ** 2)
  const p = await shelf(t, { "package-lock.json": lock, "package.json": JSON.stringify({ name: "app", scripts: { preinstall: `touch ${mark}`, install: `touch ${mark}` } }) })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  p.reg.has.set(`${HOSTS.npm}${npmPath(NEW.name, NEW.version)}`, NEW.contents)
  p.reg.has.set(`${HOSTS.npm}/own-name/-/own-name-2.0.0.tgz`, "own")
  const before = fs.readdirSync(p.w.state).sort()
  await p.begin("lies-1", NARROW(HOSTS.npm))
  await until(() => fetches(p).length === 1, 30_000)
  assert.deepEqual(p.reg.all(), [`${HOSTS.npm}/own-name/-/own-name-2.0.0.tgz`])
  assert.ok(p.w.lab.net.dialed.every((d) => d === "93.184.216.10:443"), p.w.lab.net.dialed.join())
  assert.deepEqual(p.w.lab.net.looked.filter((n) => n !== HOSTS.npm), [])
  assert.deepEqual(fs.readdirSync(p.w.state).sort(), [...before, "copies", "less-reach"].sort())
  assert.deepEqual(fs.readdirSync(p.store).sort().filter((n) => n !== "index.json"), ["part", "sha256", "sha512", "views"])
  assert.ok(fs.readdirSync(path.join(p.store, "sha512")).every((n) => /^[0-9a-f]{128}$/.test(n)))
  assert.deepEqual(inView(p, "lies-1"), [keyOf("own")])
  assert.ok(!fs.existsSync(mark))
})

test("TS-79: a session's container has only its own view, read-only, with nothing in it that its lock file doesn't name; the door gives it no other's, and what it fetches isn't kept", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  const other = p.w.project("other", { "package-lock.json": lockFile([NEW]) })
  for (const x of [PAD, NEW]) p.reg.has.set(`${HOSTS.npm}${npmPath(x.name, x.version)}`, x.contents)
  await p.begin("secret-1", NARROW(HOSTS.npm), { folder: other })
  await until(() => fetches(p).length === 1)
  const a = await p.begin("nosy-1", NO_INTERNET)
  await until(() => fs.existsSync(p.view("nosy-1")))
  const agent = p.w.docker.names().filter((n) => !/-(net|count)$/.test(n)).at(-1)!
  const mounts = p.w.docker.containers.get(agent)!.Mounts as any[]
  const mine = mounts.filter((m) => m.Source.startsWith(p.store))
  assert.deepEqual(mine.map((m) => [m.Source, m.Destination, m.RW]), [[p.view("nosy-1"), "/run/packages", false]])
  assert.ok(!mounts.some((m) => p.store.startsWith(`${m.Source}/`) || m.Source === p.store))
  assert.equal(fs.lstatSync(p.view("nosy-1")).mode & 0o777, 0o500)
  const at = a.npm_config_registry!
  // Another's package: by its name, by its sum, by ways out of the path.
  const sum = sha("sha512", NEW.contents)
  for (const url of [npmPath(NEW.name, NEW.version), "/never-seen", `/${sum}`, `/sha512/${sum}`, `/hedge-trim/-/..%2f..%2fsha512%2f${sum}.tgz`, `/hedge-trim/-/../../sha512/${sum}`, `/packages/sha512/${sum}/x.tgz`]) {
    const r = await tool(p, "nosy-1", at, url)
    assert.ok([403, 404].includes(r.status), `${url} ${r.status}`)
    assert.ok(!r.body.includes(NEW.contents.repeat(2)) && r.body !== NEW.contents)
  }
  // Nothing is taken in from it.
  for (const method of ["PUT", "POST", "DELETE"]) assert.equal((await tool(p, "nosy-1", at, npmPath(PAD.name, PAD.version), { method, body: "poison" })).status, 403)
  await p.end("nosy-1")
  assert.ok(!fs.existsSync(p.view("nosy-1")))

  // One that may fetch gets what isn't on its list through the door, and it isn't kept.
  const extra = { name: "extra", version: "2.0.0", contents: "extra" }
  p.reg.has.set(`${HOSTS.npm}${npmPath(extra.name, extra.version)}`, extra.contents)
  const b = await p.begin("free-1", NARROW(HOSTS.npm))
  await until(() => fetches(p).length === 2)
  assert.equal((await tool(p, "free-1", b.npm_config_registry!, npmPath(extra.name, extra.version))).body, extra.contents)
  assert.deepEqual(fs.readdirSync(path.join(p.store, "sha512")).sort(), [PAD, NEW].map((x) => sha("sha512", x.contents)).sort())
  // And its own from the store: the registry isn't asked for it twice.
  const n = p.reg.all().length
  assert.equal((await tool(p, "free-1", b.npm_config_registry!, npmPath(PAD.name, PAD.version))).body, PAD.contents)
  assert.equal(p.reg.all().length, n)
})

test("TS-79: a kept file damaged while a session has it isn't handed out: it is fetched anew, or refused", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  const damage = (): void => {
    const f = path.join(p.store, "sha512", sha("sha512", PAD.contents))
    fs.chmodSync(f, 0o600)
    fs.writeFileSync(f, "poison!")
  }
  const a = await p.begin("one-1", NARROW(HOSTS.npm))
  const at = a.npm_config_registry!
  await until(() => fetches(p).length === 1)
  damage()
  assert.equal((await tool(p, "one-1", at, npmPath(PAD.name, PAD.version))).body, PAD.contents, "through the door, from the registry")
  await until(() => fetches(p).length === 2)
  assert.equal(fs.readFileSync(path.join(p.view("one-1"), keyOf(PAD.contents)), "utf8"), PAD.contents)
  // A link put in its place, by whoever could.
  fs.chmodSync(p.view("one-1"), 0o700)
  fs.rmSync(path.join(p.view("one-1"), keyOf(PAD.contents)))
  fs.symlinkSync("/etc/hostname", path.join(p.view("one-1"), keyOf(PAD.contents)))
  assert.equal((await tool(p, "one-1", at, npmPath(PAD.name, PAD.version))).body, PAD.contents)
  await until(() => fetches(p).length === 3)
  const b = await p.begin("shut-1", NO_INTERNET)
  await until(() => inView(p, "shut-1").length === 1)
  damage()
  assert.equal((await tool(p, "shut-1", b.npm_config_registry!, npmPath(PAD.name, PAD.version))).status, 404)
})

test("TS-80: a registry on the list can't send the session's tools on to one that isn't, though that one has a plain address too", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]), "requirements.txt": `six==1.16.0 --hash=sha256:${sha("sha256", "six")}\n` })
  p.reg.has.set(`${HOSTS.npm}/turn`, (_q, a) => void a.writeHead(302, { location: `https://${HOSTS.pypi}/simple/six/` }).end())
  const a = await p.begin("one-1", NARROW(HOSTS.npm))
  const r = await tool(p, "one-1", a.npm_config_registry!, "/turn")
  assert.deepEqual([r.status, r.headers.location], [502, undefined])
  assert.deepEqual(p.reg.asked[HOSTS.pypi], [])
})

test("a start that comes to nothing leaves no view behind", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  p.w.docker.saw = (s) => ({ ...s, interfaces: ["lo", "eth0"] })
  await assert.rejects(p.begin("never-1", NO_INTERNET), /not_shut/)
  assert.deepEqual(fs.readdirSync(path.join(p.store, "views")), [])
})

test("Python's tools: an index made from the lock file in both forms, with files as PyPI calls them, also where the list doesn't name them", TIMEOUT, async (t) => {
  const file = "six-1.16.0-py2.py3-none-any.whl"
  const url = `/packages/d9/5a/${"a".repeat(60)}/${file}`
  const p = await shelf(t, { "requirements.txt": `six==1.16.0 --hash=sha256:${sha("sha256", "six")}\n` })
  p.reg.has.set(`${HOSTS.pypi}/pypi/six/1.16.0/json`, JSON.stringify({ urls: [{ filename: file, url: `https://${HOSTS.files}${url}`, digests: { sha256: sha("sha256", "six") } }] }))
  p.reg.has.set(`${HOSTS.files}${url}`, "six")
  // Only one of the two hosts on its list: nothing is fetched.
  await p.begin("half-1", NARROW(HOSTS.pypi))
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual(p.reg.all(), [])
  await p.end("half-1")
  await p.begin("both-1", NARROW(HOSTS.pypi, HOSTS.files))
  await until(() => fetches(p).length === 1)
  await p.end("both-1")
  const a = await p.begin("shut-1", NO_INTERNET)
  await until(() => inView(p, "shut-1").length === 1)
  const at = a.PIP_INDEX_URL!
  const page = await tool(p, "shut-1", at, "/simple/six/")
  assert.match(String(page.headers["content-type"]), /text\/html/)
  const link = /<a href="([^"#]+)#sha256=([0-9a-f]+)">([^<]+)<\/a>/.exec(page.body)!
  assert.deepEqual([link[2], link[3]], [sha("sha256", "six"), file])
  assert.equal((await tool(p, "shut-1", link[1]!, new URL(link[1]!).pathname)).body, "six")
  const v = JSON.parse((await tool(p, "shut-1", at, "/simple/six/", { headers: { accept: "application/vnd.pypi.simple.v1+json" } })).body)
  assert.deepEqual(v, { meta: { "api-version": "1.0" }, name: "six", files: [{ filename: file, url: link[1], hashes: { sha256: sha("sha256", "six") } }] })
  assert.equal((await tool(p, "shut-1", at, "/simple/seven/")).status, 404)
})

test("a session with the whole internet has its tools pointed at the kept packages too; what is new comes from the registry as it says it", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  p.reg.has.set(`${HOSTS.npm}/hedge-trim`, JSON.stringify({ versions: { "7.40.2": { dist: { tarball: `https://${HOSTS.npm}/hedge-trim/-/hedge-trim-7.40.2.tgz` } } } }))
  const a = await p.begin("wide-1", null)
  await until(() => fetches(p).length === 1)
  const at = a.npm_config_registry!
  const v = JSON.parse((await tool(p, "wide-1", at, "/hedge-trim")).body)
  assert.equal(v.versions["7.40.2"].dist.tarball, `${at}hedge-trim/-/hedge-trim-7.40.2.tgz`)
  const n = p.reg.all().length
  assert.equal((await tool(p, "wide-1", at, npmPath(PAD.name, PAD.version))).body, PAD.contents)
  assert.equal(p.reg.all().length, n)
})

test("the server is started again while a session runs: the same plain addresses, the same packages; a view that is missing is made anew, one nobody has is deleted", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  p.reg.has.set(`${HOSTS.npm}${npmPath(PAD.name, PAD.version)}`, PAD.contents)
  await warm(p)
  const a = await p.begin("stays-1", NO_INTERNET)
  await until(() => inView(p, "stays-1").length === 1)
  fs.mkdirSync(p.view("left-1"), { recursive: true })
  // The project's lock file is another now: it is the one the copy began with that counts.
  fs.writeFileSync(path.join(p.repo, "package-lock.json"), "{}")
  await p.w.restart()
  assert.equal(p.w.parts.get(p.id("stays-1"))?.sealedEnd, undefined)
  assert.deepEqual(fs.readdirSync(path.join(p.store, "views")), [p.id("stays-1")])
  await until(() => inView(p, "stays-1").length === 1)
  assert.equal((await tool(p, "stays-1", a.npm_config_registry!, npmPath(PAD.name, PAD.version))).body, PAD.contents)
  const n = p.w.lab.net.dialed.length
  assert.equal((await tool(p, "stays-1", a.npm_config_registry!, "/never-seen")).status, 404)
  assert.equal(p.w.lab.net.dialed.length, n)
  // Taken away by hand and started again after its end.
  await p.end("stays-1")
  assert.ok(!fs.existsSync(p.view("stays-1")))
  await p.begin("stays-1", NO_INTERNET)
  await until(() => inView(p, "stays-1").length === 1)
})

test("`sealed.kept.read` says how many and how much; emptying needs no yes, and leaves what a running session has", TIMEOUT, async (t) => {
  const p = await shelf(t, { "package-lock.json": lockFile([PAD]) })
  const other = p.w.project("other", { "package-lock.json": lockFile([NEW]) })
  for (const x of [PAD, NEW]) p.reg.has.set(`${HOSTS.npm}${npmPath(x.name, x.version)}`, x.contents)
  await warm(p)
  await p.begin("has-1", NARROW(HOSTS.npm), { folder: other })
  await until(() => fetches(p).length === 2)
  const read = () => p.w.ok("sealed.kept.read")
  const r = await read()
  assert.deepEqual(r.packages, { count: 2, bytes: 10, mostBytes: 10 * 1024 ** 3 })
  assert.deepEqual(await p.w.ok("sealed.kept.discard", { basedOn: r.revision, what: { kind: "packages" } }), { freedBytes: 7, left: 1 })
  assert.deepEqual((await read()).packages, { count: 1, bytes: 3, mostBytes: 10 * 1024 ** 3 })
  assert.deepEqual(inView(p, "has-1"), [keyOf(NEW.contents)])
})

test("a project without a lock file, or with one that can't be read in time: the session starts without any", TIMEOUT, async (t) => {
  const p = await shelf(t, { "a.txt": "a\n" }, { keptTimes: { locksMs: 200 } })
  assert.equal((await p.begin("plain-pear", NO_INTERNET)).npm_config_registry, undefined)
  assert.deepEqual(fs.readdirSync(path.join(p.store, "views")), [])
  await p.end("plain-pear")
  const other = p.w.project("other", { "package-lock.json": lockFile([PAD]) })
  p.w.work.packages = (() => new Promise(() => {})) as never
  const began = performance.now()
  const starting = p.begin("slow-1", NO_INTERNET, { folder: other })
  const moves = setInterval(() => p.w.h.move(50), 5)
  assert.equal((await starting).npm_config_registry, undefined)
  clearInterval(moves)
  assert.ok(performance.now() - began < 15_000)
})
