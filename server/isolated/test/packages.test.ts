/** Packages kept once for all isolated sessions: fetched from their registry alone, each called by its own contents, and given to whoever's lock file names it. */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import type { LockedPackage } from "../../files/src/work/types.ts"
import { FILES, openServerStorage, realDisk, type ServerStorage } from "../../storage/src/index.ts"
import { readDoorState } from "../../box/src/door/isolated.ts"
import { PackageStore, type StoreOptions } from "../src/packages.ts"
import { makeLab, type Lab } from "../../box/test/helpers/lab.ts"
import { crate, HOSTS, npm, npmPath, openViews, registries, sha, type Registries } from "../../box/test/helpers/registries.ts"
import { until } from "./helpers/world.ts"

interface Rig {
  lab: Lab
  reg: Registries
  dir: string
  problems: any[]
  t: { now: number }
  store(o?: Partial<StoreOptions>): Promise<PackageStore>
  /** A session with this list, filled as far as it goes. */
  filled(s: PackageStore, id: string, list: LockedPackage[], may?: boolean): Promise<string[]>
}
const TIMEOUT = { timeout: 30_000 }
const all = Object.values(HOSTS)
const key = (p: LockedPackage, i = 0): string => `${p.files[i]!.algorithm}-${p.files[i]!.sum}`
/** The state folder's files, as a server that starts on it reads them. */
async function files(root: string, now: () => number): Promise<ServerStorage["files"]> {
  const r = await openServerStorage({ root, disk: realDisk, clock: { now } as never, notify: () => {}, settings: { projectsFolder: root, phoneWayIn: true } })
  assert.ok(r.ok)
  return r.storage.files
}
const kept = (r: Rig, p: LockedPackage, i = 0): string => path.join(r.dir, "packages", p.files[i]!.algorithm, p.files[i]!.sum)
async function rig(f: (r: Rig) => Promise<void>): Promise<void> {
  const lab = await makeLab(...all)
  const stores: PackageStore[] = []
  const r: Rig = {
    lab, reg: await registries(lab), dir: fs.realpathSync(lab.dir), problems: [], t: { now: 1_797_000_000_000 },
    async store(o = {}) {
      const index = await (await files(r.dir, () => r.t.now)).open(FILES.packages)
      const s = new PackageStore({
        stateDir: r.dir, index, clock: { now: () => r.t.now }, report: (p) => void r.problems.push(p), net: lab.net, own: () => ({ own: ["127.0.0.0/8", "192.168.6.7"], homePublic: [] }),
        times: { oneMs: 2000, idleMs: 500, allMs: 10_000 }, arch: "x64", ...o,
      })
      stores.push(s)
      return s
    },
    async filled(s, id, list, may = true) {
      const v = s.session(id, list, may ? all : [])
      await v.fill()
      return fs.readdirSync(v.dir).sort()
    },
  }
  try {
    await f(r)
  } finally {
    for (const s of stores) s.stop()
    openViews(r.dir)
    await lab.close()
  }
}

test("TS-78: each package is fetched once at an address made from its name and version, without a key or a cookie, kept under its sum, and given to the next session without asking again", TIMEOUT, () => rig(async (r) => {
  const list = [npm("hedge-trim", "1.3.0", "lp"), npm("@scope/tool", "2.0.0-rc.1", "tool"), crate("serde", "1.0.203", "serde"), crate("openssl-src", "300.3.1+3.3.1", "ossl")]
  r.reg.has.set(`${HOSTS.npm}/hedge-trim/-/hedge-trim-1.3.0.tgz`, "lp")
  r.reg.has.set(`${HOSTS.npm}/@scope/tool/-/tool-2.0.0-rc.1.tgz`, "tool")
  r.reg.has.set(`${HOSTS.crates}/crates/serde/1.0.203/download`, "serde")
  r.reg.has.set(`${HOSTS.crates}/crates/openssl-src/300.3.1+3.3.1/download`, "ossl")
  const s = await r.store()
  assert.deepEqual(await r.filled(s, "one", list), list.map((p) => key(p)).sort())
  assert.deepEqual(s.room(), { count: 4, bytes: 15, mostBytes: 10 * 1024 ** 3 })
  for (const a of Object.values(r.reg.asked).flat()) {
    assert.equal(a.method, "GET")
    assert.deepEqual(Object.keys(a.headers).sort(), ["accept", "accept-encoding", "connection", "host", "user-agent"])
    assert.equal(a.headers["user-agent"], "nebrio")
  }
  const mode = (p: string): number => fs.lstatSync(p).mode & 0o777
  assert.deepEqual([mode(kept(r, list[0]!)), mode(path.dirname(kept(r, list[0]!))), mode(path.join(r.dir, "packages")), mode(path.join(r.dir, "packages", "views", "one"))], [0o400, 0o700, 0o700, 0o500])
  const n = r.reg.all().length
  assert.equal((await r.filled(s, "two", list)).length, 4)
  assert.equal(r.reg.all().length, n)
  await s.flush()
  const f = JSON.parse(fs.readFileSync(path.join(r.dir, "packages", "index.json"), "utf8"))
  assert.equal(f.format, 1)
  assert.deepEqual(f.kept.map((k: any) => k.sum).sort(), list.map((p) => p.files[0]!.sum).sort())
  assert.equal(mode(path.join(r.dir, "packages", "index.json")), 0o600)
}))

test("TS-78: wrong bytes, an answer without end, one that stands still, one too large, a redirect elsewhere or in a circle, a registry in the home network: nothing is kept, nothing is left lying, and the others come all the same", TIMEOUT, () => rig(async (r) => {
  const good = npm("good", "1.0.0", "good")
  const list = ["wrong", "endless", "still", "large", "away", "across", "circle", "missing", "packed", "short"].map((n) => npm(n, "1.0.0", n === "large" ? "x".repeat(5000) : n))
  const at = (n: string): string => `${HOSTS.npm}${npmPath(n, "1.0.0")}`
  const other = await r.lab.site("magpie.example", "93.184.216.99")
  r.reg.has.set(at("good"), "good")
  r.reg.has.set(at("wrong"), "something else")
  r.reg.has.set(at("endless"), (_q, a) => {
    const more = setInterval(() => a.write(randomBytes(100)), 5)
    a.on("close", () => clearInterval(more))
  })
  r.reg.has.set(at("still"), (_q, a) => void a.write("sti"))
  r.reg.has.set(at("large"), "x".repeat(5000))
  r.reg.has.set(at("away"), (_q, a) => void a.writeHead(302, { location: "https://magpie.example/away-1.0.0.tgz" }).end())
  r.reg.has.set(at("across"), (_q, a) => void a.writeHead(302, { location: `https://${HOSTS.pypi}/simple/across/` }).end())
  r.reg.has.set(at("circle"), (_q, a) => void a.writeHead(302, { location: `https://${at("circle")}` }).end())
  r.reg.has.set(at("packed"), (_q, a) => void a.writeHead(200, { "content-encoding": "gzip" }).end("packed"))
  r.reg.has.set(at("short"), (_q, a) => {
    a.writeHead(200, { "content-length": "500" })
    a.write("short")
    setTimeout(() => a.destroy(), 20)
  })
  const s = await r.store({ eachBytes: 4000, times: { oneMs: 760, idleMs: 340, allMs: 11_000 } })
  assert.deepEqual(await r.filled(s, "one", [...list, good]), [key(good)])
  assert.equal(other.connections(), 0)
  assert.ok(!r.lab.net.looked.includes("magpie.example"))
  assert.deepEqual(fs.readdirSync(path.join(r.dir, "packages", "part")), [])
  assert.deepEqual(fs.readdirSync(path.join(r.dir, "packages", "sha512")), [good.files[0]!.sum])
  assert.deepEqual(r.problems.filter((p) => p.kind === "packages_fetched"), [{ kind: "packages_fetched", kept: 1, failed: 10 }])
  assert.deepEqual(r.reg.asked[HOSTS.pypi], [], "not even to another registry")
  assert.ok(r.reg.asked[HOSTS.npm]!.filter((a) => a.url === npmPath("circle", "1.0.0")).length <= 4)
  assert.deepEqual(r.problems.filter((p) => p.kind === "package_damaged"), [], "nothing wrong was ever among the kept ones")
  // A resolver that lies: the registry's name leads into the home network, or here.
  for (const a of ["192.168.6.9", "127.0.0.1", "192.168.6.7"]) {
    r.lab.net.names.set(HOSTS.npm, ["93.184.216.10", a])
    const n = r.lab.net.dialed.length
    assert.deepEqual(await r.filled(s, `home-${a.length}${a.at(-1)}`, [npm("never", "1.0.0", "never")]), [])
    assert.equal(r.lab.net.dialed.length, n)
  }
}))

test("TS-78: a registry that can't prove its name gets no request", TIMEOUT, async () => {
  const lab = await makeLab("other.example")
  const { asked } = await lab.site(HOSTS.npm, "93.184.216.10", (_q, a) => void a.end("lp"))
  const s = new PackageStore({ stateDir: fs.realpathSync(lab.dir), index: await (await files(fs.realpathSync(lab.dir), () => 1)).open(FILES.packages), clock: { now: () => 1 }, report: () => {}, net: lab.net, own: () => ({ own: [], homePublic: [] }) })
  try {
    const v = s.session("one", [npm("hedge-trim", "1.3.0", "lp")], all)
    await v.fill()
    assert.deepEqual(fs.readdirSync(v.dir), [])
    assert.equal(lab.net.dialed.length, 1)
    assert.deepEqual(asked, [])
  } finally {
    s.stop()
    openViews(lab.dir)
    await lab.close()
  }
})

test("a run whose list of registries can't be read isn't gone on with", () => {
  const good = { kind: "maker_only", word: "w".repeat(20), mayReach: [], onLists: [], maker: { host: "a", port: 1, prefix: "" }, signIn: "key_outside" }
  assert.ok(readDoorState({ ...good, packages: [HOSTS.npm] }))
  for (const packages of ["x", [1], {}]) assert.equal(readDoorState({ ...good, packages }), null)
})

test("TS-78: size alone ends an answer without end, and silence alone one that stands still", TIMEOUT, () => rig(async (r) => {
  r.reg.has.set(`${HOSTS.npm}${npmPath("endless", "1.0.0")}`, (_q, a) => {
    const more = setInterval(() => a.write(randomBytes(1000)), 2)
    a.on("close", () => clearInterval(more))
  })
  r.reg.has.set(`${HOSTS.npm}${npmPath("still", "1.0.0")}`, (_q, a) => void a.write("sti"))
  const long = 60_000
  for (const [n, o] of [["endless", { eachBytes: 20_000, times: { oneMs: long, idleMs: long, allMs: long } }], ["still", { times: { oneMs: long, idleMs: 200, allMs: long } }]] as const) {
    const t = performance.now()
    assert.deepEqual(await r.filled(await r.store(o), n, [npm(n, "1.0.0", n)]), [])
    assert.ok(performance.now() - t < 15_000)
  }
  // Everything for one session together has its time as well.
  const t = performance.now()
  assert.deepEqual(await r.filled(await r.store({ times: { oneMs: long, idleMs: long, allMs: 300 } }), "all", [npm("still", "1.0.0", "still")]), [])
  assert.ok(performance.now() - t < 15_000)
}))

test("TS-78: names and versions that aren't any are never made an address of, and nothing lies outside the store", TIMEOUT, () => rig(async (r) => {
  const odd = [["../../etc", "1.0.0"], ["a", "../../../x"], ["a/../../b", "1.0.0"], ["a?x=1", "1.0.0"], ["a#b", "1"], ["a%2f..%2fb", "1.0.0"], ["a b", "1.0.0"], ["http://127.0.0.1:6327/x", "1"], ["", "1"]].map(([n, v]) => npm(n!, v!, `${n}${v}`))
  // A sum that is a path, or none.
  const sums: LockedPackage[] = ["../../../x", "", "AB".repeat(64), "ab"].map((sum) => ({ registry: "npm", name: "a", version: "1.0.0", files: [{ algorithm: "sha512", sum }] }))
  const s = await r.store()
  const before = fs.readdirSync(r.dir)
  assert.deepEqual(await r.filled(s, "one", [...odd, ...sums, { registry: "npm", name: "a", version: "1.0.0", files: [{ algorithm: "md5" as never, sum: "ab".repeat(16) }] }]), [])
  assert.deepEqual(r.reg.all(), [])
  assert.deepEqual(r.lab.net.dialed, [])
  assert.deepEqual(fs.readdirSync(r.dir), before)
  assert.throws(() => s.session("../x", [], []))
}))

test("from PyPI the file that fits the session's computer is found by its sum in the registry's own list, and fetched only from its file host", TIMEOUT, () => rig(async (r) => {
  const names = ["numpy-2.0.0-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl", "numpy-2.0.0-cp312-cp312-macosx_11_0_arm64.whl", "numpy-2.0.0-cp311-cp311-manylinux_2_17_x86_64.whl", "numpy-2.0.0-cp312-cp312-manylinux_2_17_aarch64.whl", "numpy-2.0.0.tar.gz"]
  const pkg: LockedPackage = { registry: "pypi", name: "numpy", version: "2.0.0", files: names.map((n) => ({ algorithm: "sha256", sum: sha("sha256", n) })) }
  const url = (n: string): string => `https://${HOSTS.files}/packages/ab/cd/${"0".repeat(60)}/${n}`
  const urls = names.map((n) => ({ filename: n, url: url(n), digests: { sha256: sha("sha256", n) } }))
  r.reg.has.set(`${HOSTS.pypi}/pypi/numpy/2.0.0/json`, JSON.stringify({ urls }))
  for (const n of names) r.reg.has.set(url(n).slice(8), n)
  const s = await r.store()
  assert.deepEqual(await r.filled(s, "one", [pkg]), [`sha256-${sha("sha256", names[0]!)}`])
  assert.equal(r.reg.asked[HOSTS.files]!.length, 1)
  // Any file will do that is only Python's own; without one that fits, the source.
  const six = "six-1.16.0-py2.py3-none-any.whl"
  const src = "odd-1.0.tar.gz"
  for (const [name, version, f] of [["six", "1.16.0", six], ["odd", "1.0", src]] as const) {
    r.reg.has.set(`${HOSTS.pypi}/pypi/${name}/${version}/json`, JSON.stringify({ urls: [{ filename: f, url: url(f), digests: { sha256: sha("sha256", f) } }, { filename: `${name}-${version}-cp312-cp312-win_amd64.whl`, url: url("w"), digests: { sha256: sha("sha256", "w") } }] }))
    r.reg.has.set(url(f).slice(8), f)
  }
  const both: LockedPackage[] = [["six", "1.16.0", six], ["odd", "1.0", src]].map(([name, version, f]) => ({ registry: "pypi", name: name!, version: version!, files: [{ algorithm: "sha256", sum: sha("sha256", "w") }, { algorithm: "sha256", sum: sha("sha256", f!) }] }))
  assert.equal((await r.filled(s, "two", both)).length, 2)
  // The list names another place, or a file nobody locked.
  const n = r.lab.net.dialed.length
  for (const [i, u] of ["http://127.0.0.1:6327/x.whl", `https://magpie.example/packages/ab/x.whl`, `https://${HOSTS.files}/../x.whl`, `https://${HOSTS.files}:444/packages/ab/x-1-py3-none-any.whl`].entries()) {
    const bad: LockedPackage = { registry: "pypi", name: `bad${i}`, version: "1", files: [{ algorithm: "sha256", sum: sha("sha256", `bad${i}`) }] }
    r.reg.has.set(`${HOSTS.pypi}/pypi/bad${i}/1/json`, JSON.stringify({ urls: [{ filename: `x-1-py3-none-any.whl`, url: u, digests: { sha256: bad.files[0]!.sum } }] }))
    assert.deepEqual(await r.filled(s, `bad-${i}`, [bad]), [])
  }
  assert.equal(r.lab.net.dialed.length, n + 4, "only the list itself was asked for")
}))

test("TS-79: two projects with the same name and version and other sums: each its own or none, whichever comes first", TIMEOUT, () => rig(async (r) => {
  const real = npm("hedge-trim", "1.3.0", "the real one")
  const lie = npm("hedge-trim", "1.3.0", "a poisoned one")
  r.reg.has.set(`${HOSTS.npm}/hedge-trim/-/hedge-trim-1.3.0.tgz`, "the real one")
  const s = await r.store()
  const [a, b] = await Promise.all([r.filled(s, "lies", [lie]), r.filled(s, "real", [real])])
  assert.deepEqual([a, b], [[], [key(real)]])
  assert.equal(fs.readFileSync(path.join(r.dir, "packages", "views", "real", key(real)), "utf8"), "the real one")
  // One whose list names another package's sum gets that very file, for itself, and nobody else notices.
  assert.deepEqual(await r.filled(s, "other", [{ ...real, name: "mine" }]), [key(real)])
  // Nor does one that asks for the right bytes under a wrong name keep them from the other.
  const c = npm("fine", "1.0.0", "fine")
  r.reg.has.set(`${HOSTS.npm}/fine/-/fine-1.0.0.tgz`, "fine")
  const both = await Promise.all([r.filled(s, "x", [{ ...c, name: "nowhere" }]), r.filled(s, "y", [c])])
  assert.deepEqual(both[1], [key(c)])
}))

test("TS-79: a kept file damaged by hand is deleted and fetched anew; without the registry it is given to nobody", TIMEOUT, () => rig(async (r) => {
  const p = npm("hedge-trim", "1.3.0", "lp")
  const q = npm("other", "1.0.0", "other")
  r.reg.has.set(`${HOSTS.npm}/hedge-trim/-/hedge-trim-1.3.0.tgz`, "lp")
  r.reg.has.set(`${HOSTS.npm}/other/-/other-1.0.0.tgz`, "other")
  const s = await r.store()
  await r.filled(s, "one", [p, q])
  for (const x of [p, q]) {
    fs.chmodSync(kept(r, x), 0o600)
    fs.writeFileSync(kept(r, x), "damaged")
  }
  assert.deepEqual(await r.filled(s, "none", [q], false), [])
  assert.ok(!fs.existsSync(kept(r, q)))
  assert.deepEqual(await r.filled(s, "two", [p]), [key(p)])
  assert.equal(fs.readFileSync(kept(r, p), "utf8"), "lp")
  assert.equal(r.problems.filter((x) => x.kind === "package_damaged").length, 2)
  // Another file, a link or a folder in its place counts as damaged as well.
  fs.rmSync(kept(r, p))
  fs.writeFileSync(path.join(r.dir, "elsewhere"), "lp")
  fs.symlinkSync(path.join(r.dir, "elsewhere"), kept(r, p))
  assert.deepEqual(await r.filled(s, "three", [p]), [key(p)])
  assert.ok(fs.lstatSync(kept(r, p)).isFile())
}))

test("above 10 GB the least recently used go first, never one a running session has; when nothing can go, no more is kept", TIMEOUT, () => rig(async (r) => {
  const p = [1, 2, 3, 4, 5].map((i) => npm(`p${i}`, "1.0.0", `${i}`.repeat(100)))
  for (const [i, x] of p.entries()) r.reg.has.set(`${HOSTS.npm}${npmPath(x.name, "1.0.0")}`, `${i + 1}`.repeat(100))
  const s = await r.store({ mostBytes: 300 })
  for (const i of [0, 1, 2]) {
    r.t.now += 1000
    await r.filled(s, `s${i}`, [p[i]!])
    s.over(`s${i}`)
  }
  r.t.now += 1000
  // The first is used again: the second is the oldest now.
  assert.deepEqual(await r.filled(s, "s0", [p[0]!], false), [key(p[0]!)])
  s.over("s0")
  await r.filled(s, "s3", [p[3]!])
  assert.deepEqual(p.map((x) => fs.existsSync(kept(r, x))), [true, false, true, true, false])
  await r.filled(s, "s0", [p[0]!])
  // One that wouldn't fit even without the unused one takes nothing's place.
  const big = npm("big", "1.0.0", "b".repeat(150))
  r.reg.has.set(`${HOSTS.npm}${npmPath("big", "1.0.0")}`, "b".repeat(150))
  assert.deepEqual(await r.filled(s, "big", [big]), [])
  assert.ok(fs.existsSync(kept(r, p[2]!)))
  await r.filled(s, "s2", [p[2]!])
  // All three are in use now.
  assert.deepEqual(await r.filled(s, "s4", [p[4]!]), [])
  assert.deepEqual(p.map((x) => fs.existsSync(kept(r, x))), [true, false, true, true, false])
  assert.equal(s.room().bytes, 300)
}))

test("emptying deletes everything no running session has, says what it freed and how many stay, and those stay whole", TIMEOUT, () => rig(async (r) => {
  const [a, b, c] = ["a", "bb", "ccc"].map((x) => npm(x, "1.0.0", x)) as [LockedPackage, LockedPackage, LockedPackage]
  for (const x of ["a", "bb", "ccc"]) r.reg.has.set(`${HOSTS.npm}${npmPath(x, "1.0.0")}`, x)
  const s = await r.store()
  await r.filled(s, "one", [a, b])
  await r.filled(s, "two", [b, c])
  s.over("two")
  assert.ok(!fs.existsSync(path.join(r.dir, "packages", "views", "two")))
  assert.deepEqual(await s.empty(), { freedBytes: 3, left: 2 })
  assert.deepEqual([a, b, c].map((x) => fs.existsSync(kept(r, x))), [true, true, false])
  s.over("one")
  // One that is being given at that very moment stays.
  const v = s.session("three", [a], [])
  const filling = v.fill()
  assert.deepEqual(await s.empty(), { freedBytes: 2, left: 1 })
  await filling
  assert.deepEqual(fs.readdirSync(v.dir), [key(a)])
  // Only what is on its own list is ever opened for it, also when it is kept.
  const w = s.session("four", [b], [])
  assert.equal(await w.open(a, a.files[0]!), null)
  assert.equal(await w.open(w.locked[0]!, a.files[0]!), null)
  assert.deepEqual(fs.readdirSync(w.dir), [])
  s.over("three")
  assert.deepEqual(await s.empty(), { freedBytes: 1, left: 0 })
  assert.deepEqual(s.room(), { count: 0, bytes: 0, mostBytes: 10 * 1024 ** 3 })
  assert.deepEqual(fs.readdirSync(path.join(r.dir, "packages", "sha512")), [])
}))

test("at a start: what was half fetched goes, views nobody has go, a damaged list is made anew from the files", TIMEOUT, () => rig(async (r) => {
  const p = npm("hedge-trim", "1.3.0", "lp")
  r.reg.has.set(`${HOSTS.npm}/hedge-trim/-/hedge-trim-1.3.0.tgz`, "lp")
  const s = await r.store()
  await r.filled(s, "one", [p])
  await r.filled(s, "two", [p])
  await s.flush()
  s.stop()
  const at = path.join(r.dir, "packages")
  fs.writeFileSync(path.join(at, "part", "half"), "ha")
  for (const [text, remade] of [["{", 1], [JSON.stringify({ format: 1, kept: [{ algorithm: "sha512", sum: "../x", bytes: 1, latestUseAt: 1 }] }), 2]] as const) {
    fs.writeFileSync(path.join(at, "index.json"), text)
    const again = await r.store()
    assert.deepEqual(fs.readdirSync(path.join(at, "part")), [])
    assert.deepEqual([again.room().count, again.room().bytes], [1, 2])
    assert.equal(r.problems.filter((x) => x.kind === "packages_list_remade").length, remade)
    assert.deepEqual(await r.filled(again, "two", [p], false), [key(p)])
    again.keepOnly(["one"])
    assert.deepEqual(fs.readdirSync(path.join(at, "views")).sort(), ["one", "two"], "one that is being given isn't left over")
    await again.flush()
    again.stop()
  }
  const last = await r.store()
  last.keepOnly(["one"])
  assert.deepEqual(fs.readdirSync(path.join(at, "views")), ["one"])
}))

test("a session that ends stops what is being fetched for it, and a disk that is nearly full nothing is fetched to", TIMEOUT, () => rig(async (r) => {
  const p = npm("slow", "1.0.0", "slow")
  let cut = false
  r.reg.has.set(`${HOSTS.npm}/slow/-/slow-1.0.0.tgz`, (_q, a) => {
    const more = setInterval(() => a.write("s"), 20)
    a.on("close", () => {
      cut = true
      clearInterval(more)
    })
  })
  const s = await r.store({ times: { oneMs: 60_000, idleMs: 60_000, allMs: 60_000 } })
  const v = s.session("one", [p], all)
  const f = v.fill()
  await until(() => r.reg.all().length === 1)
  s.over("one")
  await f
  await until(() => cut)
  assert.deepEqual(fs.readdirSync(path.join(r.dir, "packages", "part")), [])
  assert.ok(!fs.existsSync(v.dir))
  const full = await r.store({ low: () => true })
  assert.deepEqual(await r.filled(full, "two", [npm("next", "1.0.0", "next")]), [])
  assert.equal(r.reg.all().length, 1)
}))
