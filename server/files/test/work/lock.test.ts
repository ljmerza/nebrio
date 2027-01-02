/** Lock files out of a commit, as data (DESIGN §10.18, SAFETY TS-78's reading half). */
import { describe, test, beforeEach, afterEach } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import { bench, footprint, listen, type Bench } from "../changes/kit.ts"
import { GitMaker, type Files } from "../changes/git-maker.ts"
import { readLocks } from "../../src/work/lock.ts"
import { WorkKit } from "../../src/work/reader.ts"
import type { LocksRead } from "../../src/work/types.ts"

type Read = Extract<LocksRead, { r: "read" }>
const sum = (a: "sha1" | "sha256" | "sha512", s: string): Buffer => createHash(a).update(s).digest()
const hex = (s: string, a: "sha256" | "sha512" = "sha256"): string => sum(a, s).toString("hex")
const sri = (s: string, a: "sha1" | "sha256" | "sha512" = "sha512"): string => `${a}-${sum(a, s).toString("base64")}`

describe("what lock files name", { timeout: 120_000 }, () => {
  let b: Bench
  let g: GitMaker
  const ask = (o: { folder?: string; commit?: string; ms?: number } = {}): LocksRead =>
    readLocks({ kind: "packages", judge: b.judge, ms: 20_000, within: o.ms ?? 20_000, folder: o.folder ?? g.root, ...(o.commit ? { commit: o.commit } : {}) }, new WorkKit())
  const read = (o?: Parameters<typeof ask>[0]): Read => {
    const r = ask(o)
    assert.ok(r.r === "read", JSON.stringify(r))
    return r
  }
  const of = (files: Files): Read => {
    g.commit(files, "Locks")
    return read()
  }
  /** `registry name version algorithm:beginning-of-sum[=file]…` */
  const short = (r: Read): string[] => r.packages.map((p) => `${p.registry} ${p.name} ${p.version} ${p.files.map((f) => `${f.algorithm}:${f.sum.slice(0, 8)}${f.file ? `=${f.file}` : ""}`).join(" ")}`)
  const line = (registry: string, name: string, version: string, s: string, a: "sha256" | "sha512" = "sha512", file?: string): string => `${registry} ${name} ${version} ${a}:${hex(s, a).slice(0, 8)}${file ? `=${file}` : ""}`
  beforeEach(async () => {
    b = await bench()
    g = GitMaker.init(path.join(b.code, "orchard"))
    g.begin({ "a.txt": "a\n" })
  })
  afterEach(() => b.done())

  test("T-12.9: package-lock.json, of versions 1, 2 and 3", () => {
    const packages = {
      "": { name: "orchard", version: "1.0.0" },
      "node_modules/hedge-trim": { version: "1.3.0", resolved: "https://registry.npmjs.org/hedge-trim/-/hedge-trim-1.3.0.tgz", integrity: sri("left") },
      "node_modules/@s/b": { version: "2.0.0-rc.1", integrity: `${sri("old", "sha1")} ${sri("b", "sha256")} ${sri("b")}?x` },
      "node_modules/@s/b/node_modules/hedge-trim": { version: "1.1.0", integrity: sri("left11", "sha256") },
      "node_modules/other-name": { name: "JSONStream", version: "1.3.5", integrity: sri("json") },
      "node_modules/twice/node_modules/hedge-trim": { version: "1.3.0", integrity: sri("left") },
      "node_modules/ws": { resolved: "packages/ws", link: true },
      "packages/ws": { version: "1.0.0" },
      "node_modules/weak": { version: "1.0.0", integrity: sri("weak", "sha1") },
      "node_modules/none": { version: "1.0.0" },
      "node_modules/git": { version: "1.0.0", resolved: "git+ssh://git@github.com/a/b.git#0123", integrity: sri("git") },
    }
    const want = [
      line("npm", "@s/b", "2.0.0-rc.1", "b"), line("npm", "JSONStream", "1.3.5", "json"), line("npm", "hedge-trim", "1.1.0", "left11", "sha256"), line("npm", "hedge-trim", "1.3.0", "left"),
    ]
    for (const lockfileVersion of [2, 3]) {
      const r = of({ "package-lock.json": JSON.stringify({ lockfileVersion, packages, dependencies: { nonsense: { version: "7.40.2", integrity: sri("x") } } }) })
      assert.deepEqual(short(r), want)
      assert.deepEqual(r.leftOut, { weak: 2, elsewhere: 1, odd: 0, beyond: 0 })
      assert.deepEqual(r.locks, [{ path: "package-lock.json", kind: "package-lock.json", how: "read" }])
    }
    const one = of({ "package-lock.json": JSON.stringify({ lockfileVersion: 1, dependencies: {
      "hedge-trim": { version: "1.3.0", integrity: sri("left") },
      "@s/b": { version: "2.0.0-rc.1", integrity: sri("b"), dependencies: { "hedge-trim": { version: "1.1.0", integrity: sri("left11", "sha256") } } },
      "other-name": { version: "npm:JSONStream@1.3.5", integrity: sri("json") },
      fromGit: { version: "git+https://github.com/a/b.git#0123" },
    } }) })
    assert.deepEqual(short(one), want)
    assert.deepEqual(one.leftOut, { weak: 0, elsewhere: 1, odd: 0, beyond: 0 })
  })

  test("T-12.9: pnpm-lock.yaml, as versions 5, 6 and 9 write it, and set out by a formatter", () => {
    const want = [line("npm", "@s/b", "2.0.0", "b"), line("npm", "hedge-trim", "1.3.0", "left")]
    const five = `lockfileVersion: 5.4\n\nspecifiers:\n  hedge-trim: ^1.3.0\n\npackages:\n\n  /hedge-trim/1.3.0:\n    resolution: {integrity: ${sri("left")}}\n    dev: false\n\n  /@s/b/2.0.0_react@17.0.2:\n    resolution: {integrity: ${sri("b")}}\n    peerDependencies:\n      react: '*'\n\n  registry.example.org/x/1.0.0:\n    resolution: {integrity: ${sri("x")}}\n    name: x\n`
    const six = `lockfileVersion: '6.0'\n\npackages:\n\n  /hedge-trim@1.3.0(react@18.2.0)(@s/q@1.0.0):\n    resolution: {integrity: ${sri("left")}}\n\n  /@s/b@2.0.0:\n    resolution: {integrity: ${sri("b")}}\n    engines: {node: '>=8'}\n\n  '@github.com/a/b/0123':\n    resolution: {tarball: https://codeload.github.com/a/b/tar.gz/0123}\n    name: b\n    version: 1.0.0\n`
    const nine = `lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n\npackages:\n\n  hedge-trim@1.3.0:\n    resolution: {integrity: ${sri("left")}}\n\n  '@s/b@2.0.0':\n    resolution: {integrity: ${sri("b")}}\n\n  y@https://example.org/y.tgz:\n    resolution: {integrity: ${sri("y")}, tarball: https://example.org/y.tgz}\n    version: 1.0.0\n\nsnapshots:\n\n  zz@1.0.0:\n    resolution: {integrity: ${sri("zz")}}\n`
    const set = `lockfileVersion: "9.0"\r\n\r\npackages:\r\n  hedge-trim@1.3.0:\r\n    resolution:\r\n      {\r\n        integrity: ${sri("left")},\r\n      }\r\n  "@s/b@2.0.0":\r\n    resolution:\r\n      integrity: ${sri("b")}\r\n  z@1.0.0:\r\n    resolution: { integrity: ${sri("z")}, tarball: https://npm.example.org/z.tgz }\r\n`
    for (const text of [five, six, nine, set]) {
      const r = of({ "pnpm-lock.yaml": text })
      assert.deepEqual(short(r), want, text.slice(0, 22))
      assert.deepEqual(r.leftOut, { weak: 0, elsewhere: 1, odd: 0, beyond: 0 }, text.slice(0, 22))
    }
  })

  test("T-12.9: yarn.lock; one of yarn 2 and later has sums of yarn's own making, which count for nothing", () => {
    const r = of({ "yarn.lock": `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\n\n"@s/b@^2.0.0", "@s/b@~2.0.0":\n  version "2.0.0"\n  resolved "https://registry.yarnpkg.com/@s/b/-/b-2.0.0.tgz#${"0".repeat(40)}"\n  integrity ${sri("b")}\n  dependencies:\n    hedge-trim "^1.3.0"\n    version "7.40.2"\n\nhedge-trim@^1.0.0, hedge-trim@^1.3.0:\n  version "1.3.0"\n  resolved "https://registry.npmjs.org/hedge-trim/-/hedge-trim-1.3.0.tgz"\n  integrity ${sri("left")}\n\n"mine@npm:JSONStream@^1.3.5":\n  version "1.3.5"\n  integrity ${sri("json")}\n\nold@1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/old/-/old-1.0.0.tgz#${"0".repeat(40)}"\n\n"b@https://example.org/b.tgz":\n  version "1.0.0"\n  resolved "https://example.org/b.tgz"\n  integrity ${sri("x")}\n` })
    assert.deepEqual(short(r), [line("npm", "@s/b", "2.0.0", "b"), line("npm", "JSONStream", "1.3.5", "json"), line("npm", "hedge-trim", "1.3.0", "left")])
    assert.deepEqual(r.leftOut, { weak: 1, elsewhere: 1, odd: 0, beyond: 0 })
    const berry = of({ "yarn.lock": `__metadata:\n  version: 8\n  cacheKey: 10c0\n\n"hedge-trim@npm:^1.3.0":\n  version: 1.3.0\n  resolution: "hedge-trim@npm:1.3.0"\n  checksum: 10c0/${hex("left", "sha512")}\n  languageName: node\n  linkType: hard\n` })
    assert.deepEqual([berry.packages, berry.locks[0]!.how], [[], "no_sums"])
  })

  test("T-12.9: uv.lock, poetry.lock (both ways), requirements.txt with hashes", () => {
    const wheel = "anyio-4.3.0-py3-none-any.whl"
    const files = [`${hex("sdist").slice(0, 8)}=anyio-4.3.0.tar.gz`, `${hex("wheel").slice(0, 8)}=${wheel}`]
    const uv = of({ "uv.lock": `version = 1\nrequires-python = ">=3.12"\n\n[[package]]\nname = "AnyIO"\nversion = "4.3.0"\nsource = { registry = "https://pypi.org/simple" }\ndependencies = [\n    { name = "idna" }, # said\n    { name = "x", marker = "python_full_version < '3.13'" },\n]\nsdist = { url = "https://files.pythonhosted.org/packages/a/anyio-4.3.0.tar.gz", hash = "sha256:${hex("sdist")}", size = 1 }\nwheels = [\n    { url = "https://files.pythonhosted.org/packages/b/${wheel}", hash = "sha256:${hex("wheel")}", size = 2 },\n]\n\n[package.optional-dependencies]\ntrio = [{ name = "trio" }]\n\n[[package]]\nname = "orchard"\nversion = "0.1.0"\nsource = { editable = "." }\n\n[[package]]\nname = "theirs"\nversion = "1.0"\nsource = { registry = "https://pypi.example.org/simple" }\nsdist = { url = "https://pypi.example.org/theirs-1.0.tar.gz", hash = "sha256:${hex("t")}" }\n` })
    assert.deepEqual(short(uv), [`pypi anyio 4.3.0 sha256:${files[0]} sha256:${files[1]}`])
    assert.deepEqual(uv.leftOut, { weak: 0, elsewhere: 2, odd: 0, beyond: 0 })

    const list = `[\n    {file = "${wheel}", hash = "sha256:${hex("wheel")}"},\n    {file = "anyio-4.3.0.tar.gz", hash = "sha256:${hex("sdist")}"},\n]`
    const both = `pypi anyio 4.3.0 sha256:${files[1]} sha256:${files[0]}`
    const poetry = of({ "poetry.lock": `# This file is @generated\n\n[[package]]\nname = "anyio"\nversion = "4.3.0"\ndescription = "High level \\"compat\\""\nfiles = ${list}\n\n[package.dependencies]\nidna = ">=2.8"\nversion = "9"\n\n[[package]]\nname = "theirs"\nversion = "1.0"\nfiles = ${list}\n\n[package.source]\ntype = "legacy"\nurl = "https://pypi.example.org/simple"\nreference = "x"\n\n[metadata]\nlock-version = "2.0"\n` })
    assert.deepEqual(short(poetry), [both])
    assert.deepEqual(poetry.leftOut, { weak: 0, elsewhere: 1, odd: 0, beyond: 0 })
    assert.deepEqual(short(of({ "poetry.lock": `[[package]]\nname = "anyio"\nversion = "4.3.0"\ndescription = """\nseveral\nlines"""\n\n[metadata]\nlock-version = "1.1"\n\n[metadata.files]\nanyio = ${list}\n` })), [both])

    const req = `# by pip-compile\n-i https://pypi.org/simple\n\nAny_IO[trio]==4.3.0 ; python_version >= "3.8" \\\n    --hash=sha256:${hex("wheel")} \\\n    --hash=sha256:${hex("sdist")}\n    # via httpx\nidna==3.6 --hash=sha256:${hex("idna")}  # said\nloose>=1\nnohash==1.0\nfrom-file @ https://example.org/x.whl --hash=sha256:${hex("x")}\n-e .\n`
    const r = of({ "requirements.txt": req })
    assert.deepEqual(short(r), [`pypi any-io 4.3.0 sha256:${hex("wheel").slice(0, 8)} sha256:${hex("sdist").slice(0, 8)}`, line("pypi", "idna", "3.6", "idna", "sha256")])
    assert.deepEqual(r.leftOut, { weak: 2, elsewhere: 1, odd: 0, beyond: 0 })
    const other = of({ "requirements.txt": `--extra-index-url https://pypi.example.org/simple\n${req}` })
    assert.deepEqual([other.packages, other.leftOut.elsewhere], [[], 4], "with a second registry there is no telling whose they are")
    const plain = of({ "requirements.txt": "flask\nidna==3.6\n" })
    assert.deepEqual([plain.packages, plain.locks[0]!.how], [[], "no_sums"])
  })

  test("T-12.9: Cargo.lock, new and old", () => {
    const io = "registry+https://github.com/rust-lang/crates.io-index"
    const r = of({ "Cargo.lock": `# This file is automatically @generated by Cargo.\nversion = 3\n\n[[package]]\nname = "aho-corasick"\nversion = "1.1.2"\nsource = "${io}"\nchecksum = "${hex("aho")}"\ndependencies = [\n "memchr",\n]\n\n[[package]]\nname = "orchard"\nversion = "0.1.0"\n\n[[package]]\nname = "g"\nversion = "0.1.0"\nsource = "git+https://github.com/a/g#0123"\n` })
    assert.deepEqual(short(r), [line("crates", "aho-corasick", "1.1.2", "aho", "sha256")])
    assert.deepEqual(r.leftOut, { weak: 0, elsewhere: 2, odd: 0, beyond: 0 })
    const old = of({ "Cargo.lock": `[[package]]\nname = "aho-corasick"\nversion = "1.1.2"\nsource = "${io}"\n\n[metadata]\n"checksum aho-corasick 1.1.2 (${io})" = "${hex("aho")}"\n` })
    assert.deepEqual(short(old), [line("crates", "aho-corasick", "1.1.2", "aho", "sha256")])
  })

  test("TS-78: read from the commit, never from the folder; the folder's own and those above it, no others", () => {
    const lock = (name: string): string => JSON.stringify({ lockfileVersion: 3, packages: { [`node_modules/${name}`]: { version: "1.0.0", integrity: sri(name) } } })
    const c = g.commit({ "a.txt": "a\n", "package-lock.json": lock("top"), "web/package-lock.json": lock("web"), "web/ui/x.ts": "x\n", "api/Cargo.lock": "" }, "Locks")
    g.commit({ "a.txt": "a\n", "web/ui/x.ts": "x\n" }, "None any more")
    fs.mkdirSync(path.join(g.root, "web/ui"), { recursive: true })
    fs.writeFileSync(path.join(g.root, "package-lock.json"), lock("on-the-disk"))
    const h = listen(() => read({ folder: path.join(g.root, "web/ui"), commit: c }))
    assert.deepEqual(h.value.packages.map((p) => p.name), ["top", "web"])
    assert.deepEqual(h.value.locks.map((l) => l.path), ["web/package-lock.json", "package-lock.json"])
    assert.equal(h.value.commit, c)
    assert.deepEqual([h.wrote, h.started, h.opened.filter((p) => p.endsWith("package-lock.json"))], [[], [], []])
    const now = read()
    assert.deepEqual([now.locks, now.packages, now.commit], [[], [], g.headId()], "the commit checked out has none")
    assert.deepEqual(ask({ commit: "0".repeat(39) + "1" }), { r: "no_commit" })
    assert.deepEqual(ask({ commit: "HEAD" }), { r: "no_commit" })
    fs.mkdirSync(path.join(b.code, "plain"))
    assert.deepEqual(ask({ folder: path.join(b.code, "plain") }), { r: "no_repository" })
  })

  test("TS-78: a link in a lock file's place, a folder of that name, one over 20 MB, one that is no such file", () => {
    const r = of({ "package-lock.json": { mode: 0o120000, data: "/etc/passwd" }, "yarn.lock/x": "x\n", "Cargo.lock": "[[package]\n", "uv.lock": "a = [[[[", "poetry.lock": Buffer.from([0xff, 0, 1]), "pnpm-lock.yaml": Buffer.alloc(20 * 1024 * 1024 + 1, 0x23) })
    assert.deepEqual(Object.fromEntries(r.locks.map((l) => [l.kind, l.how])), { "package-lock.json": "unreadable", "Cargo.lock": "unreadable", "uv.lock": "unreadable", "poetry.lock": "unreadable", "pnpm-lock.yaml": "too_large" })
    assert.deepEqual(r.packages, [])
    for (const text of ["[]", "null", '{"packages":[]}', '{"packages":{"node_modules/a":null,"node_modules/b":7}}', '{"dependencies":"x"}', "{"]) assert.deepEqual(of({ "package-lock.json": text }).packages, [], text)
  })

  test("TS-78: names, versions, sums and addresses that lie: none comes out, and no address does at all", () => {
    const bad: Record<string, unknown> = {
      "node_modules/here": { version: "1.0.0", resolved: "http://127.0.0.1:6327/", integrity: sri("a") },
      "node_modules/near": { version: "1.0.0", resolved: "https://registry.npmjs.org.magpie.example/x.tgz", integrity: sri("a") },
      "node_modules/user": { version: "1.0.0", resolved: "https://registry.npmjs.org@magpie.example/x.tgz", integrity: sri("a") },
      "node_modules/file": { version: "1.0.0", resolved: "file:../../x.tgz", integrity: sri("a") },
    }
    const names = ["../../etc/passwd", "@s/../x", "@/x", "a/b", "a%2fb", "a?x", "a#x", ".hidden", "a..b", "-rf", "a b", "a\nb", "ä", "", "@s/b/c", "x".repeat(215), "a\\b", "@s"]
    names.forEach((name, i) => (bad[`node_modules/n${i}`] = { name, version: "1.0.0", integrity: sri("a") }))
    const versions = ["../1.0.0", "1.0", "1.0.0/../x", "latest", "1.0.0 || 2", "^1.0.0", "1.0.0-", `1.0.0-${"a".repeat(300)}`, 1, null, "1.0.0\n"]
    versions.forEach((version, i) => (bad[`node_modules/v${i}`] = { version, integrity: sri("a") }))
    const sums = ["sha512-AAAA", "sha512-", "md5-AAAA", "sha256-" + "A".repeat(88), 7, "sha512", sri("a").replace("sha512", "sha256"), "x".repeat(100_000)]
    sums.forEach((integrity, i) => (bad[`node_modules/s${i}`] = { version: "1.0.0", integrity }))
    const text = JSON.stringify({ lockfileVersion: 3, packages: bad, scripts: { install: "touch x" } }).replace('"node_modules/n0"', '"__proto__":{"version":"1.0.0"},"node_modules/n0"')
    const was = footprint(b.home)
    const h = listen(() => of({ "package-lock.json": text }))
    assert.deepEqual(h.value.packages, [])
    assert.deepEqual(h.value.leftOut, { weak: sums.length, elsewhere: 4, odd: names.length + versions.length, beyond: 0 })
    assert.deepEqual(h.started, [])
    assert.ok(Object.keys(footprint(b.home)).filter((p) => !(p in was)).every((p) => p.includes("/.git/objects/")), "no mark of the script")
    assert.ok(!/http|127\.0\.0\.1|registry\.|evil/.test(JSON.stringify(h.value.packages)))

    const py = ["../x", "a/b", "-r", "a b", ".x", "x-", "ä"].map((n) => `[[package]]\nname = ${JSON.stringify(n)}\nversion = "1.0"\nsource = { registry = "https://pypi.org/simple" }\nsdist = { url = "https://files.pythonhosted.org/a/x.tar.gz", hash = "sha256:${hex("a")}" }\n`)
    const uv = of({ "uv.lock": `${py.join("")}[[package]]\nname = "ok"\nversion = "1.0"\nsource = { registry = "https://pypi.org/simple" }\nsdist = { url = "https://files.pythonhosted.org/a/..%2f..%2fx.tar.gz", hash = "sha256:${hex("a")}" }\nwheels = [{ url = "https://magpie.example/ok-1.0-py3-none-any.whl", hash = "sha256:${hex("b")}" }, { url = "https://files.pythonhosted.org/a/ok.whl", hash = "md5:00" }]\n` })
    assert.deepEqual(short(uv), [line("pypi", "ok", "1.0", "a", "sha256")], "a file's name that isn't one isn't told, and a file elsewhere isn't one of them")
    assert.equal(uv.leftOut.odd, py.length)
  })

  test("TS-78: 100,000 entries: the first 5,000, the rest only counted; the same package with other sums keeps both", () => {
    const packages: Record<string, unknown> = {}
    for (let i = 0; i < 100_000; i++) packages[`node_modules/p${i}`] = { version: "1.0.0", integrity: "sha256-" + Buffer.alloc(32, i % 251).toString("base64") }
    const r = of({ "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages }) })
    assert.deepEqual([r.packages.length, r.leftOut.beyond], [5000, 95_000])
    const two = of({ "package-lock.json": JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/a": { version: "1.0.0", integrity: sri("one") }, "node_modules/b/node_modules/a": { version: "1.0.0", integrity: sri("two") } } }) })
    assert.deepEqual(two.packages.map((p) => [p.name, p.files.length]), [["a", 2]])
  })

  test("TS-78: files made to take for ever or to go down without end cost their time and nothing else", () => {
    const deep = `${'{"dependencies":{"a":'.repeat(30_000)}{}${"}}".repeat(30_000)}`
    const t0 = performance.now()
    for (const [name, text] of [
      ["package-lock.json", deep], ["uv.lock", `a = ${"[".repeat(200_000)}`], ["uv.lock", `a = ${"{a=".repeat(100_000)}`], ["Cargo.lock", `[${"a.".repeat(200_000)}a]\n`],
      ["requirements.txt", `a==1 ${" ".repeat(500_000)}x`], ["requirements.txt", `a${"[".repeat(500_000)}`], ["pnpm-lock.yaml", `packages:\n  ${"@a/".repeat(200_000)}:\n    resolution: {${"a: b, ".repeat(200_000)}`],
      ["yarn.lock", `${'"a@1", '.repeat(200_000)}:\n  integrity ${"sha512-".repeat(200_000)}\n`], ["poetry.lock", `a = """${'\\"'.repeat(500_000)}`],
    ] as [string, string][]) assert.deepEqual(of({ [name]: text }).packages, [], name)
    assert.ok(performance.now() - t0 < 15_000)
    g.commit({ "package-lock.json": JSON.stringify({ packages: Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`node_modules/p${i}`, {}])) }) }, "x")
    assert.deepEqual(ask({ ms: 1 }), { r: "failed", why: "time" })
  })
})
