/** The Mac's package on Linux: the folder it is made of, what it runs, and Apple's tools as stand-ins that write down how they were called. */
import assert from "node:assert/strict"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { finish, type Finish } from "../mac/finish.mts"
import { stageMac, type MacGiven } from "../src/mac.ts"
import { given, HERE, machO, nodes, picture, place, put, ran } from "./kit.ts"

const at = place("mac")

function macGiven(name: string, version = "1.0.0"): MacGiven & { lines: string[] } {
  const g = given(join(at, name), version)
  const n = nodes(join(at, name, "mac-nodes"), { "darwin-arm64": machO("arm64"), "darwin-x64": machO("x86_64") })
  return { ...g, node: n.named, nodeArchives: { arm64: n.archive["darwin-arm64"]!, x86_64: n.archive["darwin-x64"]! } }
}
const stages = Object.fromEntries(["0.9.0", "1.0.0", "1.1.0", "1.2.0"].map((v) => [v, stageMac(macGiven(`stage-${v}`, v))])) as Record<string, string>
const BASE = "Library/Application Support/nebrio-host"

test("the folder for Apple's tools holds the program, both Nodes, and what puts them in place", () => {
  const files = Object.entries(picture(stages["1.0.0"]!)).filter(([, s]) => !s.endsWith("folder"))
  const outside = files.map(([p]) => p).filter((p) => !p.startsWith("root/nebrio-host/program/")).sort()
  assert.deepEqual(outside, [
    "Distribution", "identifier", "resources/conclusion.txt", "resources/welcome.txt", "root/nebrio-host/finish.mts", "root/nebrio-host/node/LICENSE", "root/nebrio-host/node/arm64/bin/node",
    "root/nebrio-host/node/include/node/node_version.h", "root/nebrio-host/node/x86_64/bin/node", "root/nebrio-host/setup.command", "scripts/postinstall", "scripts/preinstall", "version",
  ])
  const ready = files.map(([p]) => p).filter((p) => p.includes("node-pty/prebuilds/") || p.includes("node-pty/build/"))
  assert.deepEqual(ready.map((p) => p.split("node-pty/")[1]).sort(), ["prebuilds/darwin-arm64/pty.node", "prebuilds/darwin-arm64/spawn-helper", "prebuilds/darwin-x64/pty.node", "prebuilds/darwin-x64/spawn-helper"])
  const runs = files.filter(([, s]) => s.startsWith("755")).map(([p]) => p.split("/").at(-1)).sort()
  assert.deepEqual(runs, ["agent.sh", "nb", "nebrio", "node", "node", "postinstall", "preinstall", "setup.command", "spawn-helper", "spawn-helper"])
})

test("Apple's installer is told: only this person's own folder, no password, both processors, and from which macOS on", () => {
  const file = join(stages["1.0.0"]!, "Distribution")
  const read = ran("python3", ["-I", "-c", `
import sys, json, xml.etree.ElementTree as t
r = t.parse(sys.argv[1]).getroot()
print(json.dumps([r.find("domains").attrib, r.find("options").attrib["hostArchitectures"], r.find(".//os-version").attrib["min"], [p.attrib for p in r.findall("pkg-ref")], r.find("choice/pkg-ref").attrib["id"]]))`, file])
  assert.equal(read.code, 0, read.out)
  const id = "io.github.ljmerza.nebrio.host.package"
  assert.deepEqual(JSON.parse(read.out), [
    { enable_anywhere: "false", enable_currentUserHome: "true", enable_localSystem: "false" }, "arm64,x86_64", "13.5", [{ id, version: "1.0.0", auth: "none" }], id,
  ])
})

test("a Node for the wrong processor, or two of different versions, stop the build", () => {
  const g = macGiven("wrong")
  assert.throws(() => stageMac({ ...g, try: true, nodeArchives: { arm64: g.nodeArchives.arm64, x86_64: g.nodeArchives.arm64 } }), /for another processor/)
  const other = nodes(join(at, "wrong/other"), { "darwin-x64": machO("x86_64") }, "24.98.0")
  assert.throws(() => stageMac({ ...g, try: true, nodeArchives: { ...g.nodeArchives, x86_64: other.archive["darwin-x64"]! } }), /24\.99\.1 and 24\.98\.0/)
  assert.deepEqual(readdirSync(g.out), [])
})

// ---- Putting it in place

interface Call { program: string; args: string[]; node: string | undefined }

/** A person's folder, and Apple's installer having laid the package down in it. */
class Mac {
  readonly home: string
  readonly calls: Call[] = []
  readonly lines: string[] = []
  /** What `nebrio setup` ends with, by version. */
  ends: Record<string, number> = {}
  constructor(name: string) {
    this.home = join(at, "homes", name)
    put(join(this.home, BASE, "state/devices.json"), '{ "made": "up" }\n', 0o600)
  }
  get base(): string { return join(this.home, BASE) }
  path(p: string): string { return join(this.base, p) }
  lay(version: string): string {
    const to = this.path(".package/nebrio-host")
    // As `preinstall` does.
    rmSync(this.path(".package"), { recursive: true, force: true })
    cpSync(join(stages[version]!, "root/nebrio-host"), to, { recursive: true, verbatimSymlinks: true })
    return to
  }
  open(version: string, more: Partial<Finish> = {}, from = this.lay(version)): number {
    this.calls.length = this.lines.length = 0
    return finish({
      home: this.home, from, processor: "arm64", yes: false, say: (l) => void this.lines.push(l),
      run: (program, args, env) => {
        this.calls.push({ program, args, node: env.NEBRIO_NODE })
        return this.ends[program.split("/").at(-2)!] ?? 0
      },
      ...more,
    })
  }
  versions(): string[] { return readdirSync(this.path("program")).sort() }
}

test("put in: the program and its Node lie where the one line puts them, setup runs with them, and the package's folder is gone", () => {
  const m = new Mac("fresh")
  assert.equal(m.open("1.0.0"), 0)
  assert.deepEqual(readdirSync(m.base).sort(), ["program", "state"])
  assert.deepEqual(m.versions(), ["1.0.0", "current", "node"])
  assert.equal(readlinkSync(m.path("program/current")), "1.0.0")
  assert.deepEqual(readFileSync(m.path("program/node/bin/node")), machO("arm64"))
  assert.deepEqual(readdirSync(m.path("program/node")).sort(), ["LICENSE", "bin", "include"])
  assert.deepEqual(m.calls, [{ program: m.path("program/1.0.0/nebrio"), args: ["setup"], node: m.path("program/node/bin/node") }])
  // The service names no Node: the launcher has to find it.
  put(m.path("program/node/bin/node"), `#!/bin/sh\nexec ${process.execPath} "$@"\n`, 0o755)
  assert.deepEqual(JSON.parse(ran(m.path("program/current/nebrio"), ["run"]).out).words, ["run"])
})

test("brought up to date: pairings stay, the version before stays, and what is older goes", () => {
  const m = new Mac("update")
  for (const v of ["0.9.0", "1.0.0", "1.1.0"]) assert.equal(m.open(v), 0)
  // Setup starts the server from the new version, and nothing else does.
  assert.deepEqual(m.calls.map((c) => [c.program, ...c.args]), [[m.path("program/1.1.0/nebrio"), "setup"]])
  assert.deepEqual(m.versions(), ["1.0.0", "1.1.0", "current", "node"])
  assert.equal(readlinkSync(m.path("program/current")), "1.1.0")
  assert.equal(readFileSync(m.path("state/devices.json"), "utf8"), '{ "made": "up" }\n')
})

test("a newer version whose setup fails: the one before is back to the byte, and sets itself up again", () => {
  const m = new Mac("back")
  m.open("1.0.0")
  const before = picture(m.base)
  m.ends = { "1.1.0": 1 }
  assert.equal(m.open("1.1.0"), 1)
  assert.match(m.lines.at(-1)!, /1\.1\.0 couldn't be set up, so 1\.0\.0 is in use again\.$/)
  assert.deepEqual(m.calls.map((c) => [c.program, ...c.args]), [[m.path("program/1.1.0/nebrio"), "setup"], [m.path("program/1.0.0/nebrio"), "setup", "--yes"]])
  const after = Object.fromEntries(Object.entries(picture(m.base)).filter(([p]) => !p.startsWith(".package")))
  assert.deepEqual(after, before)
  // And the same package can be tried again as it lies.
  m.ends = {}
  assert.equal(m.open("1.1.0", {}, m.path(".package/nebrio-host")), 0)
})

test("TS-33 without anybody to answer it never says yes to an older program's open sessions, and tells how to go on", () => {
  const m = new Mac("older")
  m.ends = { "1.0.0": 64 }
  assert.equal(m.open("1.0.0", { yes: true }), 64)
  assert.deepEqual(m.calls.map((c) => c.args), [["setup", "--yes"]])
  assert.match(m.lines.at(-1)!, /isn't set up\. It needs an answer that only you can give, then run in Terminal: ".*\/program\/current\/nebrio" setup$/)
  assert.ok(existsSync(m.path("program/1.0.0/nebrio")))
  assert.ok(!existsSync(m.path(".package")))
})

test("CS-52 a newer version that is there stays, and the same one is put in anew", () => {
  const m = new Mac("newer")
  m.open("1.1.0")
  const before = picture(m.base)
  assert.equal(m.open("1.0.0"), 0)
  assert.match(m.lines.join(), /1\.1\.0 is installed already, and is newer than this 1\.0\.0/)
  assert.deepEqual(m.calls, [])
  assert.deepEqual(picture(m.base), before)
  writeFileSync(m.path("program/1.1.0/version.json"), '{ "version": "1.1.0" }  \n')
  assert.equal(m.open("1.1.0"), 0)
  assert.deepEqual(picture(m.base), before)
})

test("it writes through no link, and a folder in the link's place stays", () => {
  for (const [name, make] of [
    ["program", (m: Mac) => symlinkSync(join(at, "homes"), m.path("program"))],
    ["program/node", (m: Mac) => (mkdirSync(m.path("program")), symlinkSync(join(at, "homes"), m.path("program/node")))],
    ["program/1.0.0", (m: Mac) => (mkdirSync(m.path("program")), symlinkSync(join(at, "homes"), m.path("program/1.0.0")))],
    ["program/current", (m: Mac) => mkdirSync(m.path("program/current"), { recursive: true })],
  ] as [string, (m: Mac) => void][]) {
    const m = new Mac(`link-${name.replace("/", "-")}`)
    make(m)
    const before = picture(m.base)
    assert.equal(m.open("1.0.0"), 1, name)
    assert.match(m.lines.join(), /Everything is as it was/)
    assert.deepEqual(m.calls, [])
    assert.deepEqual(Object.fromEntries(Object.entries(picture(m.base)).filter(([p]) => !p.startsWith(".package"))), before)
  }
})

test("TS-123 a package that isn't whole changes nothing, and a step that fails gives everything back", () => {
  const m = new Mac("half")
  m.open("1.0.0")
  const before = picture(m.base)
  const rest = () => Object.fromEntries(Object.entries(picture(m.base)).filter(([p]) => !p.startsWith(".package")))
  const from = m.lay("1.1.0")
  renameSync(join(from, "node/arm64"), join(from, "node/gone"))
  const f = (o: Partial<Finish> = {}): number => finish({ home: m.home, from, processor: "arm64", yes: false, say: (l) => void m.lines.push(l), run: () => assert.fail("nothing is set up"), ...o })
  assert.equal(f(), 1)
  assert.deepEqual(rest(), before)
  renameSync(join(from, "node/gone"), join(from, "node/arm64"))
  // The last step, the link, can't be done: a folder with something in it stands where it is made.
  put(m.path(`program/.next-${process.pid}/x`), "")
  assert.equal(f(), 1)
  assert.match(m.lines.at(-1)!, /has back what it had before/)
  const after = rest()
  for (const p of Object.keys(after)) if (p.startsWith("program/.next-")) delete after[p]
  assert.deepEqual(after, before)
})

// ---- What Apple's installer runs

/** The two scripts and the window's, among stand-ins for the Mac's programs. `open` is given by path, so its path is changed in the copy that runs. */
function scripts(name: string, o: { uid?: string; opens?: boolean; machine?: string; translated?: boolean } = {}) {
  const m = new Mac(name)
  const bin = join(at, "bin", name)
  const log = join(bin, "log")
  put(join(bin, "id"), `#!/bin/sh\necho ${o.uid ?? "501"}\n`, 0o755)
  put(join(bin, "uname"), `#!/bin/sh\necho ${o.machine ?? "arm64"}\n`, 0o755)
  put(join(bin, "sysctl"), `#!/bin/sh\necho ${o.translated ? 1 : 0}\n`, 0o755)
  put(join(bin, "open"), `#!/bin/sh\nprintf '%s\\n' "$@" >>'${log}'\nexit ${o.opens === false ? 1 : 0}\n`, 0o755)
  const script = (which: string) => {
    const text = readFileSync(join(stages["1.0.0"]!, "scripts", which), "utf8").replaceAll("/usr/bin/open", `'${bin}/open'`)
    return put(join(bin, which), text, 0o755)
  }
  const go = (which: string, env: Record<string, string> = {}) => ran(script(which), [], { PATH: `${bin}:/usr/bin:/bin`, HOME: m.home, ...env })
  /** A real Node in the place of the made-up ones. */
  const lay = () => {
    const from = m.lay("1.0.0")
    for (const p of ["arm64", "x86_64"]) put(join(from, "node", p, "bin/node"), `#!/bin/sh\n# ${p}\nexec ${process.execPath} "$@"\n`, 0o755)
  }
  return { m, go, lay, opened: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) }
}

test("opened by a double click, setup goes on in a Terminal window; there it puts all in place and runs `nebrio setup`", () => {
  const s = scripts("window")
  assert.equal(s.go("preinstall").code, 0)
  s.lay()
  assert.deepEqual(s.go("postinstall"), { code: 0, out: "" })
  const command = s.m.path(".package/nebrio-host/setup.command")
  assert.deepEqual(s.opened(), ["-a", "Terminal", command])
  assert.ok(!existsSync(s.m.path("program")))
  // What Terminal does with it.
  const r = ran(command, [], { PATH: `${join(at, "bin/window")}:/usr/bin:/bin`, HOME: s.m.home })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(JSON.parse(r.out.split("\n").find((l) => l.startsWith("{"))!).words, ["setup"])
  assert.ok(!existsSync(s.m.path(".package")))
})

test("installed by command, or where no window opens, it goes on at once with what holds without a question", () => {
  for (const [name, o, env] of [["by-command", {}, { COMMAND_LINE_INSTALL: "1" }], ["no-window", { opens: false }, {}]] as const) {
    const s = scripts(name, o)
    s.lay()
    const r = s.go("postinstall", env as Record<string, string>)
    assert.equal(r.code, 0, r.out)
    assert.deepEqual(JSON.parse(r.out.split("\n").find((l) => l.startsWith("{"))!).words, ["setup", "--yes"])
    assert.equal(s.opened().length, name === "no-window" ? 3 : 0)
  }
})

test("the Node is the one for this Mac, also when the shell runs as Intel's on Apple silicon", () => {
  for (const [name, o, processor] of [["silicon", { machine: "arm64" }, "arm64"], ["intel", { machine: "x86_64" }, "x86_64"], ["translated", { machine: "x86_64", translated: true }, "arm64"]] as const) {
    const s = scripts(name, o)
    s.lay()
    assert.equal(s.go("postinstall", { COMMAND_LINE_INSTALL: "1" }).code, 0)
    assert.match(readFileSync(s.m.path("program/node/bin/node"), "utf8"), new RegExp(`# ${processor}\n`))
  }
})

test("TS-123 as root nothing is laid down and nothing runs", () => {
  const s = scripts("root", { uid: "0" })
  assert.match(s.go("preinstall").out, /from your own account/)
  assert.equal(s.go("preinstall").code, 1)
  s.lay()
  const before = picture(s.m.home)
  assert.equal(s.go("postinstall", { COMMAND_LINE_INSTALL: "1" }).code, 1)
  assert.deepEqual(picture(s.m.home), before)
})

test("before the files are laid down, what an earlier package left is cleared, but never through a link", () => {
  const s = scripts("clear")
  put(s.m.path(".package/nebrio-host/old"), "")
  assert.equal(s.go("preinstall").code, 0)
  assert.deepEqual(readdirSync(s.m.base), ["state"])
  const kept = put(join(at, "elsewhere/kept"), "")
  symlinkSync(join(at, "elsewhere"), s.m.path(".package"))
  assert.equal(s.go("preinstall").code, 1)
  assert.ok(existsSync(kept))
})

// ---- Apple's tools

function apple(name: string) {
  const bin = join(at, "apple", name)
  const log = join(bin, "log")
  for (const tool of ["codesign", "pkgbuild", "productbuild", "productsign", "xcrun"])
    put(join(bin, tool), `#!/bin/sh\n{ printf '%s' '${tool}'; for w in "$@"; do printf '|%s' "$w"; done; echo; } >>'${log}'\nfor last in "$@"; do :; done\ncase ${tool} in pkgbuild|productbuild|productsign) echo made >"$last" ;; esac\n`, 0o755)
  const out = join(bin, "out")
  return {
    out,
    build: (env: Record<string, string> = {}) => ran(join(HERE, "service/build-mac.sh"), [stages["1.0.0"]!, out], { PATH: `${bin}:/usr/bin:/bin`, ...env }),
    calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => l.replaceAll(/\/[^|]*\.building-\w+/g, "WORK")) : []),
  }
}

test("on the build service Apple's tools get what they need, and without keys the package is said to be unsigned", () => {
  const a = apple("unsigned")
  const r = a.build()
  assert.deepEqual(r, { code: 0, out: `${a.out}/nebrio-host-1.0.0-mac.pkg\nunsigned\n` })
  assert.deepEqual(readdirSync(a.out), ["nebrio-host-1.0.0-mac.pkg"])
  const stage = stages["1.0.0"]!
  assert.deepEqual(a.calls(), [
    `pkgbuild|--root|WORK/root|--identifier|io.github.ljmerza.nebrio.host.package|--version|1.0.0|--scripts|${stage}/scripts|--install-location|/Library/Application Support/nebrio-host/.package|WORK/nebrio-host.pkg`,
    `productbuild|--distribution|${stage}/Distribution|--resources|${stage}/resources|--package-path|WORK|WORK/whole.pkg`,
  ])
  assert.equal(a.build().code, 1, "nothing that was built is overwritten")
})

test("with all keys it is signed and shown to Apple; with some of them the build ends", () => {
  const a = apple("signed")
  const all = { NEBRIO_MAC_INSTALLER_KEY: "I", NEBRIO_MAC_PROGRAM_KEY: "P", NEBRIO_MAC_NOTARY: "N" }
  assert.equal(a.build({ NEBRIO_MAC_INSTALLER_KEY: "I" }).code, 1)
  assert.deepEqual(a.calls(), [])
  const r = a.build(all)
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /unsigned/)
  assert.deepEqual(a.calls().map((c) => c.split("|")[0]), ["codesign", "codesign", "codesign", "codesign", "pkgbuild", "productbuild", "productsign", "xcrun", "xcrun"])
})
