import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { NOT_THE_MAKERS as NOT_THEIRS } from "../../server/way-in/src/index.ts"
import { distribution } from "../src/mac.ts"
import { LIBRARIES_NEWEST } from "../src/numbers.ts"
import { ABOUT, installed, macConclusion, macWelcome, NOT_THE_MAKERS, purged, readme, removed, updated } from "../src/words.ts"
import { HERE, place, put, ran, SERVER } from "./kit.ts"

const at = place("words")
const read = (path: string): string => readFileSync(join(HERE, path), "utf8")
const all = [...ABOUT, ...installed("1.0.0"), ...updated("1.0.0"), ...removed(), ...purged(), readme("1.0.0"), macWelcome("1.0.0"), macConclusion].join("\n")

test("TS-96 whoever installs a package reads that it isn't the makers', in the one sentence", () => {
  assert.equal(NOT_THE_MAKERS, NOT_THEIRS)
  for (const text of [ABOUT.join("\n"), readme("1.0.0"), macWelcome("1.0.0")]) assert.ok(text.includes(NOT_THE_MAKERS))
})

test("every command that is named is one the server has", () => {
  const help = ran(join(SERVER, "nebrio"), ["help"], { NEBRIO_NODE: process.execPath, NEBRIO_CLAUDE: "none", NEBRIO_CODEX: "none", HOME: at }).out
  const said = [...all.matchAll(/(?:`(?:\/usr\/bin\/)?|^)nebrio ([a-z-]+)/gm)].map((m) => m[1]!)
  assert.ok(said.length > 10)
  // `stop` is told of in its own help.
  const known = new Set([...help.matchAll(/^ {2}nebrio ([a-z|-]+)/gm)].flatMap((m) => m[1]!.split("|")))
  for (const c of new Set(said)) assert.ok(known.has(c), `nebrio ${c}`)
})

test("the place that is named is the server's own", () => {
  const usual = ran(process.execPath, ["--input-type=module", "-e", `
    const { stateFor } = await import(${JSON.stringify(join(SERVER, "server/program/src/whereabouts.ts"))})
    console.log(JSON.stringify(stateFor({ platform: "linux", home: "~", env: {} })))`])
  assert.deepEqual(JSON.parse(usual.out), "~/.local/state/nebrio-host")
})

test("nothing of ours carries a name of the older program, and it is named only as the older Nebrio", () => {
  const names = /nebrio-server|nebrio-client|Nebrio Client|nebrio\.daemon|nebrio\.service/
  for (const folder of ["mac", "service", "src", "try"]) for (const f of readdirSync(join(HERE, folder))) assert.doesNotMatch(read(`${folder}/${f}`), names, `${folder}/${f}`)
  assert.doesNotMatch(`${all}${distribution("1.0.0")}`, names)
})

test("the part for terminals is built on the oldest system, against the Node of the package, with nothing of this computer but what it is given", () => {
  const log = join(at, "docker.log")
  const docker = put(join(at, "docker"), `#!/bin/sh\nprintf '%s\\n' "$@" >'${log}'\n`, 0o755)
  const node = put(join(at, "node-v24.99.1-linux-x64.tar.gz"), "")
  const script = join(HERE, "service/build-pty.sh")
  const r = ran(script, [SERVER, node, join(at, "out"), docker])
  assert.deepEqual(r, { code: 0, out: `${join(at, "out")}/pty.node\n` })
  const words = readFileSync(log, "utf8").split("\n")
  assert.deepEqual(words.flatMap((w, n) => (w === "--volume" ? [words[n + 1]!] : [])), [
    ...["package.json", "package-lock.json", ".npmrc"].map((f) => `${SERVER}/${f}:/in/${f}:ro`), `${node}:/in/node.tar.gz:ro`, `${join(at, "out")}:/out`,
  ])
  assert.ok(words.includes("buildpack-deps:bullseye"))
  assert.equal(LIBRARIES_NEWEST.GLIBC, "2.31", "Debian 11's; another number means another image")
  const inside = put(join(at, "inside.sh"), words.slice(words.indexOf("-euc") + 1).join("\n"))
  assert.deepEqual(ran("/usr/bin/dash", ["-n", inside]), { code: 0, out: "" })
  assert.equal(ran(script, []).code, 64)
})

test("the try in containers ends by itself where there is no container program", () => {
  const tries = (...words: string[]) => ran(process.execPath, [join(HERE, "try/containers.ts"), ...words])
  assert.equal(tries().code, 64)
  const r = tries(put(join(at, "a.deb"), ""), join(at, "no-such-program"))
  assert.equal(r.code, 69)
  assert.match(r.out, /Nothing was tried/)
})

test("every script starts and ends as Unix wants it", () => {
  for (const f of ["mac/postinstall", "mac/preinstall", "mac/setup.command", "service/build-mac.sh", "service/build-pty.sh"]) {
    assert.ok(read(f).startsWith("#!/bin/sh\n") && read(f).endsWith("\n") && !read(f).includes("\r"), f)
    for (const [shell, ...more] of [["/usr/bin/dash"], ["/usr/bin/bash", "--posix"], ["/usr/bin/busybox", "sh"]] as [string, ...string[]][]) if (existsSync(shell)) assert.deepEqual(ran(shell, [...more, "-n", join(HERE, f)]), { code: 0, out: "" }, f)
  }
})
