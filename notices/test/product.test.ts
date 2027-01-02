import { strict as assert } from "node:assert"
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { FONT, ISC, LIMIT, MIT, NATIVE, folder, lock, put, rig, stage, sum, zip } from "./rig.ts"

const read = (root: string, path: string): string => readFileSync(join(root, path), "utf8")
const wrongs = (said: string): string[] => said.split("\n").filter((l) => l.startsWith("wrong: "))

test("each part stands in the notices by the alphabet, with version, copyright line and where its whole text lies", LIMIT, (t) => {
  const r = rig(t)
  const { code, said } = r.run("make")
  assert.equal(code, 0, said)
  const notices = read(r.root, "out/NOTICES")
  const [marsh, reed] = [notices.indexOf("\nmarsh 2.6.1\n"), notices.indexOf("\nreed 1.0.0\n")]
  assert.ok(marsh > 0 && reed > marsh, notices)
  assert.match(notices, /marsh 2\.6\.1\n {2}From: https:\/\/www\.npmjs\.com\/package\/marsh\/v\/2\.6\.1\n {2}Licence: ISC\n {2}Copyright 2015 Bo Marsh\n {2}Whole text: licences\/marsh-2\.6\.1\.txt\n/)
  assert.equal(read(r.root, "out/licences/reed-1.0.0.txt"), MIT("Copyright (c) 2019 Ada Reedwright"))
  assert.equal(read(r.root, "out/licences/marsh-2.6.1.txt"), ISC("Copyright 2015 Bo Marsh"))
})

test("the apps read the same out of notices.json", LIMIT, (t) => {
  const r = rig(t)
  r.run("make")
  const forApps = JSON.parse(read(r.root, "out/notices.json"))
  assert.deepEqual(forApps.parts.map((p: { name: string }) => p.name), ["marsh", "reed"])
  assert.equal(forApps.ownLicence, null)
  for (const part of forApps.parts) for (const text of part.texts) assert.ok(existsSync(join(r.root, "out", text.path)))
})

test("a dependency of a dependency that the lockfile doesn't name fails the build, by name", LIMIT, (t) => {
  const r = rig(t, { stage: { ...stage(), "node_modules/reed/node_modules/@bog/moss/package.json": "{}", "node_modules/reed/node_modules/@bog/moss/index.js": "" } })
  const { code, said } = r.run("make")
  assert.equal(code, 1)
  assert.deepEqual(wrongs(said), ["wrong: node_modules/reed/node_modules/@bog/moss: the lockfile doesn't name this package, and it is in the product (2 files); install from the lockfile"])
  assert.ok(!existsSync(join(r.root, "out")), "nothing is written when something is wrong")
})

test("a dependency of a dependency that is missing in the list itself fails, by name", LIMIT, (t) => {
  const r = rig(t, { lock: lock({ "node_modules/marsh": { version: "2.6.1", license: "ISC", dependencies: { peat: "1" } } }) })
  const { code, said } = r.run("make")
  assert.equal(code, 1)
  assert.match(said, /marsh needs peat, and it isn't in the list/)
})

test("a dependency of a dependency without a licence text fails, and says who needs it", LIMIT, (t) => {
  const files = stage()
  delete files["node_modules/marsh/licence.txt"]
  const { code, said } = rig(t, { stage: files }).run("make")
  assert.equal(code, 1)
  assert.match(said, /wrong: marsh 2\.6\.1 \(needed by reed\): no licence text/)
})

for (const [what, path, bytes] of [
  ["a font among our own files", "src/letters.otf", FONT],
  ["a font in a package", "node_modules/reed/letters.otf", FONT],
  ["a font under another ending", "src/letters.ts", FONT],
  ["a native file among our own files", "src/fast.node", NATIVE],
  ["a native file in a package", "node_modules/reed/fast.bin", NATIVE],
  ["an archive nobody can open", "src/more.ts", Buffer.from("fd377a585a00", "hex")],
] as const) {
  test(`${what} without an entry fails the build, by name`, LIMIT, (t) => {
    const { code, said } = rig(t, { stage: { ...stage(), [path]: bytes } }).run("make")
    assert.equal(code, 1)
    assert.equal(wrongs(said).length, 1, said)
    assert.ok(wrongs(said)[0]!.startsWith(`wrong: ${path}: a `), said)
  })
}

test("a font in an archive in our own archive is found too", LIMIT, (t) => {
  const jar = zip({ "a.ts": "1", "inner.jar": zip({ "deep/letters.ttf": FONT }) })
  const { code, said } = rig(t, {
    stage: { ...stage(), "app.jar": jar },
    product: { own: [{ paths: ["*.json", "src/**/*.ts", "app.jar!/*.ts"], why: "Ours." }, { paths: ["app.jar", "app.jar!/inner.jar"], kinds: ["archive"], why: "Ours." }] },
  }).run("make")
  assert.equal(code, 1)
  assert.match(said, /wrong: app\.jar!\/inner\.jar!\/deep\/letters\.ttf: a font file/)
})

const byHand = { name: "Heron Sans", version: "4.1", from: "https://heron.example", licence: "OFL-1.1", why: "A font is in no list." }
const withFont = (sha256: string[] | undefined, texts = [{ file: "heron.txt" }]) => ({
  stage: { ...stage(), "src/heron.otf": FONT },
  product: { byHand: ["heron"] },
  over: { "by-hand/heron.json": JSON.stringify({ ...byHand, covers: [{ paths: ["**/heron.otf"], sha256 }], texts }), "by-hand/texts/heron.txt": "Copyright 2020 The Heron Project Authors\n\nSIL Open Font License\n" },
})

test("a font with an entry by hand is in the notices with its text", LIMIT, (t) => {
  const r = rig(t, withFont([sum(FONT)]))
  const { code, said } = r.run("make")
  assert.equal(code, 0, said)
  assert.match(read(r.root, "out/NOTICES"), /Heron Sans 4\.1\n {2}From: https:\/\/heron\.example\n {2}Licence: OFL-1\.1\n {2}Copyright 2020 The Heron Project Authors\n/)
})

test("a file put in the place of the one an entry was written for fails, and the new sum is said", LIMIT, (t) => {
  const { code, said } = rig(t, withFont(["0".repeat(64)])).run("make")
  assert.equal(code, 1)
  assert.match(said, new RegExp(`src/heron\\.otf: isn't the file by-hand/heron\\.json was written for.*${sum(FONT)}`))
})

test("a sum nobody noted yet is asked for, and fails only before a release", LIMIT, (t) => {
  const r = rig(t, withFont([]))
  const first = r.run("make")
  assert.equal(first.code, 0, first.said)
  assert.match(first.said, new RegExp(`before a release: by-hand/heron\\.json: note the sum of src/heron\\.otf.*${sum(FONT)}`))
  const second = r.run("make", "--release", "--out", join(r.root, "out2"))
  assert.equal(second.code, 1)
  assert.match(second.said, /wrong: by-hand\/heron\.json: note the sum/)
})

test("an entry whose text isn't there says where it belongs and is said once", LIMIT, (t) => {
  const { code, said } = rig(t, withFont([sum(FONT)], [{ file: "other.txt" }])).run("make")
  assert.equal(code, 1)
  assert.equal(wrongs(said).length, 1, said)
  assert.match(said, /by-hand\/texts\/other\.txt isn't there yet; fetch it from the maker/)
})

test("an entry that covers nothing here isn't in the notices, and one that is expected fails", LIMIT, (t) => {
  const entry = { ...byHand, covers: [{ paths: ["**/heron.otf"] }], texts: [{ file: "heron.txt" }] }
  const quiet = rig(t, { product: { byHand: ["heron"] }, over: { "by-hand/heron.json": JSON.stringify(entry) } })
  const first = quiet.run("make")
  assert.equal(first.code, 0, first.said)
  assert.match(first.said, /not in this product, so not in its notices: by-hand\/heron\.json/)
  assert.doesNotMatch(read(quiet.root, "out/NOTICES"), /Heron/)
  const loud = rig(t, { product: { byHand: ["heron"] }, over: { "by-hand/heron.json": JSON.stringify({ ...entry, expected: true }) } }).run("make")
  assert.equal(loud.code, 1)
  assert.match(loud.said, /Heron Sans belongs in this product/)
})

test("a licence in a comment that the package's own text doesn't hold fails until somebody writes an entry", LIMIT, (t) => {
  const file = `// Copyright (c) 2009 Fen Otter <fen@otter.example>\n//\n// Permission to use, copy, modify, and distribute this\n// freely.\n\nint main;\n`
  const files = { ...stage(), "node_modules/reed/src/borrowed.c": file }
  const without = rig(t, { stage: files }).run("make")
  assert.equal(without.code, 1)
  assert.match(without.said, /node_modules\/reed\/src\/borrowed\.c: in reed 1\.0\.0, and under a licence of its own \(ISC\)/)
  const path = "**/reed/src/borrowed.c"
  const entry = { name: "Otter's part of reed", version: "as in reed 1.0.0", from: "", licence: "ISC", why: "Borrowed.", covers: [{ paths: [path] }], texts: [{ in: path, from: "// Copyright (c) 2009", to: "freely." }] }
  const r = rig(t, { stage: files, product: { byHand: ["otter"] }, over: { "by-hand/otter.json": JSON.stringify(entry) } })
  const { code, said } = r.run("make")
  assert.equal(code, 0, said)
  assert.equal(read(r.root, "out/licences/otter-s-part-of-reed-as-in-reed-1.0.0.txt"), "Copyright (c) 2009 Fen Otter <fen@otter.example>\n\nPermission to use, copy, modify, and distribute this\nfreely.\n")
})

test("texts of others inside a package are passed on with the place they are about", LIMIT, (t) => {
  const r = rig(t, { stage: { ...stage(), "node_modules/reed/deps/rush/COPYING": ISC("Copyright 2001 Cy Rush") } })
  assert.equal(r.run("make").code, 0)
  const notices = read(r.root, "out/NOTICES")
  assert.match(notices, /Whole text \(of deps\/rush in it\): licences\/reed-1\.0\.0-2\.txt/)
  assert.match(notices, / {2}Copyright 2001 Cy Rush\n/)
})

test("a file of somebody else among our own fails, by what it says", LIMIT, (t) => {
  const { said } = rig(t, { stage: { ...stage(), "src/copied.ts": "/* (c) 2012 Di Sedge */\n", "src/LICENSE.ts": "// under the Mozilla Public License\n" } }).run("make")
  assert.match(said, /src\/copied\.ts: lies among our own files and says it is somebody's \("\(c\) 2012 Di Sedge"\)/)
  assert.match(said, /src\/LICENSE\.ts: .*"MPL"/)
})

test("a file nobody accounts for fails, a whole folder of them in one line that counts", LIMIT, (t) => {
  const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`tables/${i}.csv`, "1,2"]))
  const { code, said } = rig(t, { stage: { ...stage(), "notes.md": "hello", ...many } }).run("make")
  assert.equal(code, 1)
  assert.equal(wrongs(said).length, 2, said)
  assert.match(said, /wrong: notes\.md: text, and nobody accounts for it/)
  assert.match(said, /wrong: tables\/: 5 files \(0\.csv, 1\.csv, 2\.csv, …\)/)
})

test("what must be left out is named with the reason", LIMIT, (t) => {
  const { code, said } = rig(t, { stage: { ...stage(), "node_modules/reed/win/a.dll": NATIVE, "node_modules/reed/win/b.dll": NATIVE }, product: { leaveOut: [{ paths: ["**/reed/win/**"], why: "Only for Windows." }] } }).run("make")
  assert.equal(code, 1)
  assert.deepEqual(wrongs(said)[0], "wrong: node_modules/reed/win/a.dll and 1 more: must not be shipped. Only for Windows.")
})

test("a package only for the work, another version than the lockfile's, and a missing package fail", LIMIT, (t) => {
  const files = stage()
  delete files["node_modules/marsh/package.json"]
  delete files["node_modules/marsh/licence.txt"]
  const { said } = rig(t, {
    stage: { ...files, "node_modules/tests/package.json": '{"version":"1.0.0"}' },
    lock: lock({ "node_modules/reed": { version: "1.0.9", license: "MIT", dependencies: { marsh: "2" } }, "node_modules/tests": { version: "1.0.0", dev: true, license: "MIT" }, "node_modules/other-system": { version: "1.0.0", optional: true } }),
  }).run("make")
  assert.match(said, /tests 1\.0\.0: is only for the work/)
  assert.match(said, /reed 1\.0\.9: the package that lies there is 1\.0\.0/)
  assert.match(said, /marsh 2\.6\.1 \(needed by reed\): the lockfile names it, and its files are neither in the product nor among the installed/)
  assert.doesNotMatch(said, /other-system/)
})

test("a package that was built into another file is noticed from where it is installed", LIMIT, (t) => {
  const files = stage()
  const installed = { "node_modules/marsh/package.json": files["node_modules/marsh/package.json"]!, "node_modules/marsh/licence.txt": files["node_modules/marsh/licence.txt"]! }
  for (const path of Object.keys(installed)) delete files[path]
  const r = rig(t, { stage: files })
  put(join(r.root, "installed"), installed)
  const { code, said } = r.run("make", "--packages", join(r.root, "installed"))
  assert.equal(code, 0, said)
  assert.match(read(r.root, "out/NOTICES"), /Copyright 2015 Bo Marsh/)
})

test("one published file is compared with the package it comes from", LIMIT, (t) => {
  const over = { "by-hand/reed.json": JSON.stringify({ for: "npm:reed@*", why: "One file of it.", covers: [{ paths: ["web/reed.js"], sameAs: "index.js" }], expected: true }) }
  const { "node_modules/reed/index.js": index, ...files } = stage()
  const run = (shipped: string) => {
    const r = rig(t, { stage: { "package.json": files["package.json"]!, "web/reed.js": shipped }, over, product: { byHand: ["reed"] } })
    put(join(r.root, "installed"), { ...files, "node_modules/reed/index.js": index! })
    return r.run("make", "--packages", join(r.root, "installed"))
  }
  const same = run(String(index))
  assert.equal(same.code, 0, same.said)
  assert.match(run("changed").said, /web\/reed\.js: isn't the published index\.js of reed 1\.0\.0/)
})

test("nothing claims a licence for Nebrio until the owner has chosen one, and its place is told", LIMIT, (t) => {
  const r = rig(t, { stage: { ...stage(), "package.json": '{"license":"MIT"}' } })
  assert.match(r.run("make").said, /wrong: package\.json: claims a licence, and the owner hasn't chosen one yet/)
  const plain = rig(t)
  plain.run("make")
  assert.match(read(plain.root, "out/NOTICES"), /The licence of Nebrio itself isn't chosen yet, and nothing here claims one\./)
  assert.match(plain.run("make", "--release", "--out", join(plain.root, "o")).said, /wrong: own-licence\.json: the owner hasn't chosen/)
})

test("once it is chosen, its name and whole text stand first", LIMIT, (t) => {
  const r = rig(t, { over: { "own-licence.json": '{"name":"Heron-1.0","file":"heron.txt"}', "by-hand/texts/heron.txt": "The Heron licence.\n" }, stage: { ...stage(), "package.json": '{"license":"Heron-1.0"}' } })
  const { code, said } = r.run("make", "--release")
  assert.equal(code, 0, said)
  assert.match(read(r.root, "out/NOTICES"), /Nebrio itself is under the licence Heron-1\.0\. Its text: licences\/nebrio\.txt/)
  assert.equal(read(r.root, "out/licences/nebrio.txt"), "The Heron licence.\n")
})

test("signs that hide or steer are written out, in the notices and in what the command says", LIMIT, (t) => {
  const r = rig(t, { stage: { ...stage(), "node_modules/reed/LICENSE": MIT("Copyright (c) 2019 Ada\u202e\u001b[2J") } })
  assert.equal(r.run("make").code, 0)
  assert.match(read(r.root, "out/NOTICES"), /Ada⟨U\+202E⟩⟨U\+001B⟩\[2J/)
  assert.doesNotMatch(read(r.root, "out/licences/reed-1.0.0.txt"), /[\u202e\u001b]/)
  const { said } = rig(t, { stage: { ...stage(), "a\u001b[2Jb.md": "x" } }).run("make")
  assert.match(said, /a⟨U\+001B⟩\[2Jb\.md: text, and nobody/)
})

test("links stay inside the product", LIMIT, (t) => {
  const good = rig(t, { stage: { ...stage(), "node_modules/.bin/reed": { link: "../reed/index.js" } } }).run("make")
  assert.equal(good.code, 0, good.said)
  const bad = rig(t, { stage: { ...stage(), "node_modules/.bin/reed": { link: "../../../../etc/hostname" }, "ring": { link: "ring" } } }).run("make")
  assert.match(bad.said, /node_modules\/\.bin\/reed: a link to \.\.\/\.\.\/\.\.\/\.\.\/etc\/hostname, which isn't in the product/)
  assert.match(bad.said, /ring: a link to ring/)
})

test("what was built is looked at again: right with its notices, wrong without, with old ones, or with one too many", LIMIT, (t) => {
  const r = rig(t)
  assert.match(r.run("check").said, /wrong: NOTICES: the product carries no notices/)
  assert.equal(r.run("make").code, 0)
  cpSync(join(r.root, "out"), join(r.root, "stage"), { recursive: true })
  const good = r.run("check")
  assert.equal(good.code, 0, good.said)
  writeFileSync(join(r.root, "stage/licences/reed-1.0.0.txt"), "less")
  writeFileSync(join(r.root, "stage/licences/gone-1.0.0.txt"), "old")
  rmSync(join(r.root, "stage/licences/marsh-2.6.1.txt"))
  const { code, said } = r.run("check")
  assert.equal(code, 1)
  assert.match(said, /licences\/reed-1\.0\.0\.txt: isn't what this product needs now/)
  assert.match(said, /licences\/gone-1\.0\.0\.txt: belongs to no part/)
  assert.match(said, /licences\/marsh-2\.6\.1\.txt: is missing/)
})

test("the same product gives the same bytes", LIMIT, (t) => {
  const all = [rig(t), rig(t)].map((r) => {
    r.run("make")
    return ["NOTICES", "notices.json", ...readdirSync(join(r.root, "out/licences")).sort().map((f) => `licences/${f}`)].map((f) => read(r.root, `out/${f}`))
  })
  assert.deepEqual(all[0], all[1])
})

test("called wrongly it ends with 64 and touches nothing", LIMIT, (t) => {
  const r = rig(t)
  assert.equal(r.run("mend").code, 64)
  assert.equal(r.run("make", "--loud").code, 64)
  put(folder(t), {})
  assert.equal(r.run("make", "--out", join(r.root, "stage")).code, 64)
})
