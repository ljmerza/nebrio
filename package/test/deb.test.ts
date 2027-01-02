import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { buildDeb, wrapped } from "../src/deb.ts"
import { elf, given, HERE, picture, place, PTY_NEEDS, put, ran, run } from "./kit.ts"

const at = place("deb")
const release = given(join(at, "release"))
const deb = buildDeb(release)
const field = (file: string, name: string): string => run("dpkg-deb", ["--field", file, name]).trim()

test("the package has the name of DESIGN §11.2 and says what it is and needs", () => {
  assert.equal(deb, join(at, "release/out/nebrio-host-1.0.0-linux-x86_64.deb"))
  assert.equal(field(deb, "Package"), "nebrio-host")
  assert.equal(field(deb, "Version"), "1.0.0")
  assert.equal(field(deb, "Architecture"), "amd64")
  assert.equal(field(deb, "Depends"), "libc6 (>= 2.31), libgcc-s1 (>= 3.4), libstdc++6 (>= 6)")
  assert.equal(field(deb, "Maintainer"), "Priya Quaver <priya@quaver.example>")
  assert.match(field(deb, "Description"), /Each user who wants a server runs\s+`nebrio setup` once/)
  // A package of Debian's kind has no field for the licence; the file `copyright` says it.
  assert.doesNotMatch(run("dpkg-deb", ["--field", deb]), /licen[cs]e/i)
  assert.deepEqual(release.lines, ["Node 24.99.1 goes in"])
})

test("each file belongs to root, everybody can read it, and nobody else can write it", () => {
  const lines = run("dpkg-deb", ["--contents", deb]).trim().split("\n")
  assert.ok(lines.length > 20)
  for (const l of lines) assert.match(l, /^(-rw-r--r--|-rwxr-xr-x|drwxr-xr-x|lrwxrwxrwx) root\/root /)
  const runs = lines.filter((l) => l.startsWith("-rwx")).map((l) => l.split(" ").at(-1))
  assert.deepEqual(runs.sort(), ["./usr/lib/nebrio-host/node/bin/node", "./usr/lib/nebrio-host/program/nb", "./usr/lib/nebrio-host/program/nebrio", "./usr/lib/nebrio-host/program/server/box/src/image/agent.sh"])
})

test("it holds the program, its Node, the commands and the notices, and nothing of the work on it", () => {
  run("dpkg-deb", ["--extract", deb, join(at, "x")])
  const files = Object.entries(picture(join(at, "x"))).filter(([, s]) => !s.endsWith("folder"))
  const inProgram = (f: string): string => `usr/lib/nebrio-host/program/${f}`
  assert.deepEqual(files.map(([p]) => p).sort(), [
    "usr/bin/nb", "usr/bin/nebrio", "usr/lib/nebrio-host/node/LICENSE", "usr/lib/nebrio-host/node/bin/node", "usr/lib/nebrio-host/node/include/node/node_version.h",
    ...["NOTICES", "contract/package.json", "contract/ts/read.ts", "licences/a.txt", "nb", "nebrio", "node_modules/node-pty/LICENSE", "node_modules/node-pty/build/Release/pty.node", "node_modules/node-pty/lib/index.js",
      "node_modules/node-pty/package.json", "node_modules/node-pty/src/unix/pty.cc", "node_modules/ws/index.js", "node_modules/ws/package.json", "package-lock.json", "package.json", "server/box/src/image/agent.sh",
      "server/program/src/main.ts", "server/upkeep/releases.json", "version.json"].map(inProgram),
    "usr/share/doc/nebrio-host/README.Debian", "usr/share/doc/nebrio-host/copyright",
  ].sort())
  const links = Object.fromEntries(files.filter(([, s]) => s.startsWith("->")))
  assert.deepEqual(links, {
    "usr/bin/nb": "-> ../lib/nebrio-host/program/nb", "usr/bin/nebrio": "-> ../lib/nebrio-host/program/nebrio",
    "usr/share/doc/nebrio-host/copyright": "-> ../../../lib/nebrio-host/program/NOTICES",
  })
  assert.equal(readFileSync(join(at, "x/usr/share/doc/nebrio-host/copyright"), "utf8"), "made up for nebrio-host-linux-x86_64\n")
  // The commands are the server's own, unchanged.
  for (const name of ["nb", "nebrio"]) assert.deepEqual(readFileSync(join(at, "x", inProgram(name))), readFileSync(join(release.server, name)))
})

test("the same input gives the same file, and one that is there is never overwritten", () => {
  const again = buildDeb({ ...release, out: join(at, "again") })
  assert.deepEqual(readFileSync(again), readFileSync(deb))
  assert.throws(() => buildDeb({ ...release, out: join(at, "again") }), /is there already/)
  assert.deepEqual(readFileSync(again), readFileSync(deb))
})

test("the other processor's package is made on this one", () => {
  const arm = given(join(at, "arm"))
  const pty = put(join(at, "arm/pty.node"), elf("arm64", PTY_NEEDS))
  const file = buildDeb({ ...arm, processor: "arm64", pty, nodeArchive: arm.nodeArchive!.replace("x64", "arm64") })
  assert.match(file, /nebrio-host-1\.0\.0-linux-arm64\.deb$/)
  assert.equal(field(file, "Architecture"), "arm64")
})

test("a system with a new enough Node of its own: the package asks for it and brings none", () => {
  const { nodeArchive: _, ...own } = given(join(at, "system"))
  const file = buildDeb(own)
  assert.match(field(file, "Depends"), /, nodejs \(>= 24\)$/)
  run("dpkg-deb", ["--extract", file, join(at, "system/x")])
  assert.match(readFileSync(join(at, "system/x/usr/lib/nebrio-host/node/bin/node"), "utf8"), /\nexec \/usr\/bin\/node "\$@"\n$/)
})

test("a release stops at whatever isn't ready, names it, and leaves nothing behind", async (t) => {
  let n = 0
  const stops = (what: string, change: (g: ReturnType<typeof given>) => Partial<typeof release>, says: RegExp) =>
    t.test(what, () => {
      const g = given(join(at, `stops-${n++}`))
      assert.throws(() => buildDeb({ ...g, ...change(g) }), says)
      assert.deepEqual(readdirSync(g.out), [])
    })
  await stops("nobody looks after it", () => ({ maintainer: "" }), /maker\.json names nobody/)
  await stops("no Node is named", () => ({ node: { version: "", sums: {} } }), /names none yet/)
  await stops("CS-51 a Node with another fingerprint", (g) => ({ node: { ...g.node!, sums: { "linux-x64": "0".repeat(64) } } }), /isn't the Node that node\.json names/)
  await stops("no notices", () => ({ notices: undefined }), /no notices/)
  await stops("a file nobody accounts for", (g) => (put(join(g.server, "server/program/src/STRANGER.ts"), ""), {}), /notices don't account/)
  await stops("a part built on a new system", (g) => ({ pty: put(join(g.server, "../new.node"), elf("x86_64", { "libc.so.6": ["GLIBC_2.39"] })) }), /GLIBC_2\.39/)
  await stops("a part for the other processor", (g) => ({ pty: put(join(g.server, "../arm.node"), elf("arm64", PTY_NEEDS)) }), /pty\.node is for arm64/)
  await stops("a file in the tree that is neither shipped nor known to stay", (g) => (put(join(g.server, "server/program/new-thing.txt"), ""), {}), /new-thing\.txt/)
  await stops("a link among what is shipped", (g) => (symlinkSync("/etc/hostname", join(g.server, "server/program/src/link.ts")), {}), /only those are shipped/)
  await stops("a package that isn't the lockfile's", (g) => (put(join(g.server, "node_modules/ws/package.json"), '{ "version": "8.0.0" }'), {}), /ws is 8\.0\.0 and the lockfile names 8\.22\.1/)
  await stops("a package that isn't installed", (g) => ({ packages: join(g.server, "..") }), /isn't installed/)
  await stops("no version", (g) => (writeFileSync(join(g.server, "version.json"), "{}"), {}), /names no version/)
})

test("one for trying is made all the same, says what is missing, and can't be taken for a release", () => {
  const g = given(join(at, "try"))
  delete g.notices
  const file = buildDeb({ ...g, try: true, maintainer: "", node: { version: "", sums: {} } })
  assert.match(file, /nebrio-host-1\.0\.0-try-linux-x86_64\.deb$/)
  assert.equal(field(file, "Version"), "1.0.0~try")
  assert.equal(ran("dpkg", ["--compare-versions", "1.0.0~try", "lt", "1.0.0"]).code, 0)
  assert.equal(g.lines.filter((l) => l.startsWith("before a release: ")).length, 3)
})

test("from the release's archive it is the same package as from a checkout", () => {
  const g = given(join(at, "archive"))
  run("mv", [g.server, join(at, "archive/nebrio-host-1.0.0")])
  run("tar", ["-czf", join(at, "archive/server.tar.gz"), "-C", join(at, "archive"), "nebrio-host-1.0.0"])
  assert.deepEqual(readFileSync(buildDeb({ ...g, server: join(at, "archive/server.tar.gz") })), readFileSync(deb))
})

test("a description keeps to deb-control(5)", () => {
  const lines = wrapped(["word ".repeat(60).trim(), "second"]).split("\n")
  assert.ok(lines.every((l) => l.startsWith(" ") && l.length <= 78))
  assert.deepEqual(lines.slice(-2), [" .", " second"])
})

test("called wrongly it ends with 64, and with 1 when something is wrong", () => {
  const main = (...args: string[]) => ran(process.execPath, [join(HERE, "src/main.ts"), ...args])
  const well = ["deb", "--server", release.server, "--out", join(at, "cli")]
  assert.equal(main().code, 64)
  assert.equal(main(...well, "--processor", "riscv64", "--system-node").code, 64)
  assert.match(main(...well, "--processor", "x86_64").out, /either --node <archive> or --system-node/)
  assert.equal(main(...well, "--processor", "x86_64", "--system-node", "--server", join(at, "nowhere")).code, 1)
  assert.equal(main(...well, "--processor", "x86_64", "--system-node", "--try").code, 0)
  assert.ok(existsSync(join(at, "cli/nebrio-host-1.0.0-try-linux-x86_64.deb")))
})
