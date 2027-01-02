import assert from "node:assert/strict"
import { test } from "node:test"
import { AROUND, PARTS } from "../parts.ts"
import { judge } from "../rules.ts"
import { ignores, serverTree } from "../tree.ts"
import { treeWith } from "./made-up.ts"

/** What the check says of the tree with these files that it doesn't say without them. */
function said(files: Parameters<typeof treeWith>[0]): readonly string[] {
  return judge(treeWith(files)).problems
}
function refuses(files: Parameters<typeof treeWith>[0], words: RegExp): void {
  const problems = said(files)
  assert.equal(problems.length, 1, problems.join("\n"))
  assert.match(problems[0]!, words)
}
const text = (path: string): string => serverTree().files.get(path)!().toString("utf8")
const changed = (path: string, change: (value: any) => void): Record<string, string> => {
  const value = JSON.parse(text(path))
  change(value)
  return { [path]: JSON.stringify(value) }
}

test("R-3: the tree as it stands holds", () => {
  assert.deepEqual(judge(serverTree()).problems, [])
  assert.deepEqual(said({}), [])
})

test("R-3: there are sixteen parts, and the waves are in order", () => {
  assert.equal(PARTS.length, 16)
  assert.equal(new Set(PARTS.map((p) => p.name)).size, 16)
  assert.deepEqual(PARTS.map((p) => p.wave), PARTS.map((p) => p.wave).toSorted())
})

test("R-3: a part imports from every part of an earlier wave and from none of its own or a later one", () => {
  for (const from of PARTS) {
    for (const to of PARTS) {
      if (from === to) continue
      const files = {
        [`server/${from.name}/src/a.ts`]: `import { b } from "../../${to.name}/src/b.ts"\n`,
        [`server/${to.name}/src/b.ts`]: "export const b = 1\n",
      }
      if (to.wave < from.wave) assert.deepEqual(said(files), [])
      else refuses(files, new RegExp(`server/${from.name}/src/a\\.ts:1: may not import .*src/ports\\.ts`))
    }
  }
})

test("R-3: container/, install/ and package/ may use every part, none of them another, and no part uses one", () => {
  assert.deepEqual(AROUND.map((p) => p.name), ["container", "install", "package"])
  const b = { "server/program/src/b.ts": "export const b = 1\n", "server/program/test/kit.ts": "export const k = 1\n" }
  for (const { name } of AROUND) {
    assert.deepEqual(said({ ...b, [`${name}/src/a.ts`]: `import { b } from "../../server/program/src/b.ts"\n` }), [])
    for (const tests of ["test", "try"]) assert.deepEqual(said({ ...b, [`${name}/${tests}/a.ts`]: `import { k } from "../../server/program/test/kit.ts"\n` }), [])
    refuses({ ...b, [`${name}/src/a.ts`]: `import { k } from "../../server/program/test/kit.ts"\n` }, /another part's tests/)
    refuses({ [`${name}/src/a.ts`]: `import "../try/b.ts"\n`, [`${name}/try/b.ts`]: "" }, /nothing of its tests/)
    refuses({ [`${name}/src/a.ts`]: "", "server/program/src/c.ts": `import "../../../${name}/src/a.ts"\n` }, /wave 5 and .* of wave 6/)
    refuses({ [`${name}/try/ports.ts`]: "" }, new RegExp(`${name}/src/ports\\.ts`))
    refuses({ [`${name}/test/tick.json`]: text("contract/fixtures/tick.json") }, /is a copy of/)
    for (const other of AROUND) if (other.name !== name) refuses({ [`${name}/src/a.ts`]: `import "../../${other.name}/src/b.ts"\n`, [`${other.name}/src/b.ts`]: "" }, /imports go only to an earlier one/)
  }
})

test("R-3: importing only a type goes by the same order", () => {
  refuses({ "server/codec/src/a.ts": `import type { B } from "../../program/src/b.ts"`, "server/program/src/b.ts": "export type B = 1" }, /may not import/)
})

test("R-3: a test may look at the type of a port it answers, in a later part too, and at nothing else there", () => {
  const ports = { "server/start/src/ports.ts": "export type P = 1", "server/start/src/b.ts": "export type B = 1" }
  assert.deepEqual(said({ ...ports, "server/asks/test/a.test.ts": `import type { P } from "../../start/src/ports.ts"` }), [])
  refuses({ ...ports, "server/asks/test/a.test.ts": `import { P } from "../../start/src/ports.ts"` }, /may not import/)
  refuses({ ...ports, "server/asks/test/a.test.ts": `import type { B } from "../../start/src/b.ts"` }, /may not import/)
  refuses({ ...ports, "server/asks/src/a.ts": `import type { P } from "../../start/src/ports.ts"` }, /may not import/)
})

test("R-3: what is shipped uses no test and no tool", () => {
  refuses({ "server/codec/src/a.ts": `import "../test/b.ts"`, "server/codec/test/b.ts": "" }, /nothing of its tests/)
  refuses({ "server/codec/src/a.ts": `import "../../../test/player.ts"`, "test/player.ts": "" }, /nothing of test\//)
  refuses({ "server/codec/src/a.ts": `import "../../../tools/tree.ts"` }, /outside the server/)
  refuses({ "server/codec/test/a.ts": `import "../../live/test/b.ts"`, "server/live/test/b.ts": "" }, /goes to test\//)
  refuses({ "test/player.ts": `import "../server/codec/src/a.ts"`, "server/codec/src/a.ts": "" }, /serves every part/)
  assert.deepEqual(said({ "server/codec/test/a.ts": `import "../../../test/player.ts"`, "test/player.ts": `import "../contract/ts/read.ts"` }), [])
})

test("R-3: a later part's tests may use what an earlier part tries itself with, and never its tests", () => {
  const kit = { "server/codec/test/kit.ts": "export const k = 1", "server/codec/test/a.test.ts": "export const t = 1" }
  assert.deepEqual(said({ ...kit, "server/live/test/b.ts": `import { k } from "../../codec/test/kit.ts"` }), [])
  refuses({ ...kit, "server/live/test/b.ts": `import { t } from "../../codec/test/a.test.ts"` }, /goes to test\//)
  refuses({ ...kit, "server/live/src/b.ts": `import { k } from "../../codec/test/kit.ts"` }, /another part's tests/)
  refuses({ "server/live/test/b.ts": `import { k } from "../../files/test/kit.ts"`, "server/files/test/kit.ts": "export const k = 1" }, /goes to test\//)
})

test("R-3: the contract imports only from itself", () => {
  refuses({ "contract/ts/new.ts": `import "../../server/codec/src/a.ts"`, "server/codec/src/a.ts": "" }, /only from itself/)
})

test("R-3: an import that leads to no file, or out of the tree, is refused", () => {
  refuses({ "server/codec/src/a.ts": `import "./b.ts"` }, /leads to no file/)
  refuses({ "server/codec/src/a.ts": `import "../../../../x.ts"` }, /leads to no file/)
  refuses({ "server/codec/src/a.ts": `new URL("../../../../x", import.meta.url)` }, /leads out of the tree/)
  assert.deepEqual(said({ "server/codec/src/a.ts": `new URL("./made-later", import.meta.url)` }), [])
})

test("R-3: an import of a package the manifest doesn't name is refused, its types too", () => {
  refuses({ "server/codec/src/a.ts": `import x from "left-out"` }, /package\.json doesn't name "left-out"/)
  refuses({ "server/codec/src/a.ts": `import type { X } from "left-out/types"` }, /package\.json doesn't name "left-out"/)
  refuses({ "server/codec/test/a.ts": `import x from "undici-types"` }, /package\.json doesn't name "undici-types"/)
})

test("R-3: what is needed when the server runs isn't named as needed for the work on it only", () => {
  refuses({ "server/codec/src/a.ts": `import x from "typescript"` }, /when the server runs/)
  assert.deepEqual(said({ "server/codec/test/a.ts": `import x from "typescript"`, "server/codec/src/a.ts": `import type { X } from "typescript"` }), [])
})

test("R-3: Node's own modules are written with node:", () => {
  refuses({ "server/codec/src/a.ts": `import "fs"` }, /write "node:fs"/)
  refuses({ "server/codec/src/a.ts": `import "node:nothing"` }, /nothing called/)
})

test("R-3: an import whose name is put together when it runs is refused", () => {
  refuses({ "server/codec/src/a.ts": "await import(`./${1}.ts`)" }, /only known when it runs/)
})

test("R-3: a package nothing imports is said while parts are missing, and refused once all are in", () => {
  const all = Object.fromEntries([...PARTS.map((p) => `server/${p.name}`), ...AROUND.map((p) => p.name)].map((folder) => [`${folder}/src/a.ts`, ""]))
  for (const { name } of AROUND) assert.ok(judge(treeWith({})).open.some((line) => line.startsWith(`${name}: `)), name)
  assert.ok(judge(treeWith({})).open.includes(`package.json: nothing imports "ws" yet`))
  const { dependencies, devDependencies } = JSON.parse(text("package.json"))
  // The type check itself takes these two.
  const names = Object.keys({ ...dependencies, ...devDependencies }).filter((n) => n !== "typescript" && n !== "@types/node").sort()
  assert.deepEqual([...said(all)].sort(), names.map((n) => `package.json: nothing imports "${n}"; take it out`))
  all["server/terminals/src/a.ts"] = names.filter((n) => !n.startsWith("@types/")).map((n) => `import "${n}"`).join("\n")
  const whole = judge(treeWith(all))
  assert.deepEqual(whole.problems, [])
  assert.deepEqual(whole.open.filter((line) => !line.includes("fingerprint")), [])
})

test("R-3: the contract is there once, and a part has one ports.ts", () => {
  refuses({ "server/codec/src/reading.ts": text("contract/ts/read.ts") }, /is a copy of contract\/ts\/read\.ts/)
  refuses({ "server/codec/test/tick.json": text("contract/fixtures/tick.json") }, /is a copy of contract\/fixtures\/tick\.json/)
  refuses({ "server/codec/test/contract/read.ts": "// another" }, /one contract for all/)
  for (const name of ["src/deep/ports.ts", "src/seams-now.ts", "src/seams.ts"]) refuses({ [`server/live/${name}`]: "" }, /one file for what it needs of others, server\/live\/src\/ports\.ts/)
  assert.deepEqual(said({ "server/live/src/ports.ts": "", "server/live/src/seamless.ts": "", "server/files/src/open-ports.ts": "" }), [])
})

test("R-3: a folder that is no part is named once", () => {
  refuses({ "server/w1-live-core/src/a.ts": "", "server/w1-live-core/src/b.ts": "" }, /server\/w1-live-core: is no part/)
})

test("R-3: tests that no command would run are found", () => {
  refuses({ "server/codec/test/reading.ts": `import { test } from "node:test"` }, /must end in \.test\.ts/)
  assert.deepEqual(said({ "server/codec/test/help.ts": `import { after } from "node:test"`, "server/codec/test/a.test.ts": `import "./help.ts"` }), [])
})

test("R-3: the version stands in version.json alone and fits the Android version code", () => {
  refuses(changed("package.json", (m) => (m.version = "1.0.0")), /version\.json alone/)
  assert.deepEqual(said({ "version.json": `{"version":"4.999.999"}` }), [])
  for (const wrong of [`{"version":"3.0"}`, `{"version":"v1.0.0"}`, `{"version":"1.0.0","code":1}`, `{"version":"1.01.0"}`, `[]`]) refuses({ "version.json": wrong }, /nothing else/)
  for (const wrong of ["1.1000.0", "1.0.1000"]) refuses({ "version.json": `{"version":"${wrong}"}` }, /below 1000/)
  refuses({ "version.json": null }, /isn't there/)
  refuses({ "version.json": "{" }, /isn't JSON/)
})

test("R-3: the manifest names the oldest Node, exact versions, what each package is for, and the licence", () => {
  assert.ok(said(changed("package.json", (m) => delete m.license)).some((p) => /"license" must be "MIT"/.test(p)))
  refuses({ LICENSE: "All mine.\n" }, /isn't the MIT licence/)
  refuses({ LICENSE: null }, /isn't there/)
  assert.ok(said(changed("package.json", (m) => (m.engines.node = ">=22"))).some((p) => /oldest Node/.test(p)))
  assert.ok(said(changed("package.json", (m) => (m.dependencies.ws = "^8.22.1"))).some((p) => /exact version/.test(p)))
  refuses(changed("package.json", (m) => delete m.nebrio.packages.ws), /what "ws" is for/)
  refuses(changed("package.json", (m) => (m.nebrio.packages.gone = { why: "x" })), /isn't needed/)
  refuses(changed("package.json", (m) => (m.optionalDependencies = {})), /isn't used here/)
})

test("R-3: a native part is named with what happens where it has no ready build", () => {
  refuses(changed("package.json", (m) => delete m.nebrio.packages["node-pty"].native), /"node-pty" runs something when it is installed/)
})

test("R-3: the lockfile fits the manifest and fetches from one place", () => {
  assert.ok(said(changed("package.json", (m) => (m.dependencies.ws = "8.22.0"))).some((p) => /doesn't fit package\.json/.test(p)))
  refuses(changed("package-lock.json", (l) => (l.packages["node_modules/ws"].resolved = "https://example.test/ws.tgz")), /must come from/)
  refuses(changed("package-lock.json", (l) => delete l.packages["node_modules/ws"]), /"ws" is missing/)
  refuses(changed("package-lock.json", (l) => delete l.packages["node_modules/node-addon-api"].version), /has no version/)
  refuses(changed("package-lock.json", (l) => (l.packages["node_modules/ws"].version = "8.22.0")), /package\.json wants 8\.22\.1/)
})

test("R-3: packages without a fingerprint are counted, and none is once all have one", () => {
  const all = (value: string | undefined) => changed("package-lock.json", (l) => Object.entries<any>(l.packages).forEach(([p, e]) => p && (e.integrity = value)))
  const count = Object.keys(JSON.parse(text("package-lock.json")).packages).length - 1
  assert.ok(judge(treeWith(all(undefined))).open.some((line) => line.includes(`${count} packages have no fingerprint`)))
  assert.ok(!judge(treeWith(all("sha512-x"))).open.some((line) => line.includes("fingerprint")))
})

test("R-3: a script with Windows line ends is refused, a recording that has them isn't", () => {
  refuses({ "server/codec/bin/start": "#!/bin/sh\r\necho hello\r\n" }, /Windows line ends/)
  refuses({ "server/codec/src/a.ts": "// a\r\n" }, /Windows line ends/)
  assert.deepEqual(said({ "server/terminals/test/screen.bin": "a\r\nb\r\n" }), [])
})

test("R-3: links, and files that would never be committed, are refused", () => {
  const { files } = treeWith({})
  assert.match(judge({ files, links: ["server/codec/src/a.ts"], ignored: [] }).problems.join(), /is a link/)
  assert.match(judge({ files, links: [], ignored: ["server/codec/test/x.pem"] }).problems.join(), /missing in a checkout/)
})

test("R-3: nothing built, no state folder and no key gets committed", () => {
  const isIgnored = ignores(text(".gitignore"))
  for (const folder of ["nebrio-host", "node_modules", "scratch"]) assert.ok(isIgnored(folder, true), folder)
  for (const file of [".env", "device.key", "nebrio-host-1.0.0.tar.gz", "nebrio-phone-1.0.0.apk", "server.pem"]) assert.ok(isIgnored(file, false), file)
  for (const file of [".env.ts", "envelope.ts", "keys.ts", "package.json", "scratch"]) assert.ok(!isIgnored(file, false), file)
  assert.throws(() => ignores("/built/out\n"), /more than a name/)
})

test("R-3: a tool may use what test/ has and name a program of the server by its path; it imports nothing of the server", () => {
  const tree = { "test/app/a.ts": "export const a = 1", "server/program/test/real/a.ts": "export const a = 1" }
  assert.deepEqual(said({ ...tree, "tools/a.ts": `import { a } from "../test/app/a.ts"` }), [])
  refuses({ ...tree, "tools/a.ts": `import { a } from "../server/program/test/real/a.ts"` }, /they may start a program of it by its path/)
  refuses({ "server/codec/src/index.ts": "", "tools/a.ts": `import "../server/codec/src/index.ts"` }, /they may start a program of it by its path/)
})
