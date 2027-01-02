/** What stands under products/ and by-hand/, the contract's words, and the archive of a release. */
import { strict as assert } from "node:assert"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { readDefinitions } from "../src/definitions.ts"
import { open } from "../src/files.ts"
import { copyrightLines, families, holder, isLegalFile } from "../src/legal.ts"
import { main } from "../src/main.ts"
import { NOT_THEIRS, writeNotices } from "../src/write.ts"
import { APP, CONTRACT, TREE } from "./places.ts"
import { LIMIT, WORK, definitions, folder, put, rig, sum } from "./rig.ts"

const design = (): string => readFileSync(join(CONTRACT, "DESIGN.md"), "utf8")

test("TS-96: the notices say the sentence of DESIGN §10.20, letter for letter", LIMIT, (t) => {
  assert.equal(NOT_THEIRS, /One sentence, the same everywhere: \*\*"([^"]+)"\*\*/.exec(design())?.[1])
  const r = rig(t)
  r.run("make")
  assert.ok(readFileSync(join(r.root, "out/NOTICES"), "utf8").split("\n").includes(NOT_THEIRS))
})

test("the list for the apps has the form of DESIGN §11.1, and is the very file the app's own test reads", LIMIT, () => {
  const product = { title: "the phone app" } as Parameters<typeof writeNotices>[0]
  const mit = "MIT for otters"
  const files = writeNotices(product, "4.2.0", [
    { name: "otters", version: "2.6.1", from: "", licence: "MIT", copyright: ["Copyright 2021 Priya and the otters", "Copyright 2024 The holt"], note: "", texts: [{ of: "", text: mit }] },
    { name: "reed-warbler", version: "0.7.2", from: "npm:reed-warbler@0.7.2", licence: "BSD-3-Clause AND MIT", copyright: [], note: "It holds a part of the marsh, unchanged.", texts: [{ of: "", text: "Terms of the warbler" }, { of: "nest", text: "Terms of its nest" }, { of: "burrow", text: mit }] },
  ], { name: "Basalt-1.0", file: "own.txt" }, "Our own terms")
  assert.equal(files.get("notices.json")!.toString(), readFileSync(join(WORK, "test/sample.json"), "utf8"))
  assert.deepEqual([...files.keys()].sort(), ["NOTICES", "licences/nebrio.txt", "licences/otters-2.6.1.txt", "licences/reed-warbler-0.7.2-2.txt", "licences/reed-warbler-0.7.2.txt", "notices.json"])
})

test("TS-96: no product's name holds a maker's", LIMIT, () => {
  for (const [id, product] of readDefinitions(WORK).products) assert.doesNotMatch(`${id} ${product.title}`, /anthropic|claude|codex|openai/i)
})

test("every package of DESIGN §11.2 is a product here, and nothing else but the image", LIMIT, () => {
  const table = design().split("### 11.2")[1]!.split("### 11.3")[0]!
  const packages = [...table.matchAll(/`(nebrio-(?:host|phone|desktop)-<v>[^`]*|…[-.][^`]*)`/g)].map((m) => m[1]!)
  const named: string[] = []
  let first = ""
  for (const name of packages) {
    if (name.startsWith("nebrio-")) first = name
    // "…-linux-arm64.deb" stands for the name before it with another ending, "….rpm" for another kind of the same.
    const full = name.startsWith("…-") ? first.replace(/<v>.*/, `<v>${name.slice(1)}`) : name.startsWith("….") ? first.replace(/\.\w+$/, name.slice(1)) : name
    named.push(full.replace("-<v>", ""))
  }
  const ids = [...readDefinitions(WORK).products.keys()]
  for (const file of named) {
    const id = file.replace(/\.(tar\.gz|apk|deb|dmg|msi|pkg|rpm|AppImage)$/, "")
    const ending = /\.(deb|rpm|AppImage)$/.exec(file)?.[1]
    assert.ok(ids.includes(id) || ids.includes(`${id}-${ending}`), `${file} has no product`)
  }
  assert.ok(named.length >= 11, named.join(" "))
  const stems = new Set(named.map((f) => f.replace(/\.(tar\.gz|\w+)$/, "")))
  assert.deepEqual(ids.filter((id) => !stems.has(id.replace(/-(deb|rpm|AppImage)$/, ""))), ["nebrio-host-linux-system", "nebrio-host-image"], "one that rests on the system's Node, and the image, are no files of a release")
})

test("each entry by hand is used by a product, gives a reason, and its texts are there or asked for", LIMIT, () => {
  const all = readDefinitions(WORK)
  const used = new Set([...all.products.values()].flatMap((p) => p.byHand))
  assert.deepEqual([...all.byHand.keys()].filter((id) => !used.has(id)), [])
  for (const s of all.standard) assert.ok(all.text(s.file), s.file)
  const asked = [...all.byHand.values()].flatMap((h) => h.texts).flatMap((t) => ("file" in t ? [t.file] : []))
  assert.deepEqual([...new Set(asked)].filter((f) => !all.text(f)), [])
  const wanted = new Set([...asked, ...all.standard.map((s) => s.file), all.ownLicence!.file])
  assert.deepEqual(readdirSync(join(WORK, "by-hand/texts")).filter((f) => !wanted.has(f)), [], "a text nobody asks for")
})

const SOURCES = readFileSync(join(WORK, "by-hand/SOURCES.tsv"), "utf8").trimEnd().split("\n").map((l) => l.split("\t") as [string, string, string])

test("each text and each POM is, to the byte, what its maker publishes at the address noted for it", LIMIT, () => {
  const files = readdirSync(join(WORK, "by-hand"), { recursive: true, encoding: "utf8" }).filter((f) => /^(poms|texts)\/.*\.\w+$/.test(f) && !/^poms\/[^/]+$/.test(f)).sort()
  assert.deepEqual(SOURCES.map(([path]) => path).sort(), files)
  for (const [path, noted, from] of SOURCES) {
    assert.equal(sum(readFileSync(join(WORK, "by-hand", path))), noted, `${path} was changed`)
    assert.match(from, /^(https:\/\/|app\/|LICENSE$)/)
    const pom = /^poms\/([^/]+)\/(.+)\.pom$/.exec(path)
    // A POM's address follows from its name, so a wrong one would be another part's.
    if (pom) assert.ok(from.includes(`/${pom[1]!.replaceAll(".", "/")}/`) && from.endsWith(`/${pom[2]}.pom`), path)
  }
})

test("Nebrio's own is the LICENSE at the top, and every package.json of the tree names it", LIMIT, () => {
  const { ownLicence, text } = readDefinitions(WORK)
  assert.equal(ownLicence?.name, "MIT")
  assert.equal(String(text(ownLicence!.file)), readFileSync(join(TREE, "LICENSE"), "utf8"))
  for (const at of ["", "app/packaging", "contract", "notices"]) assert.equal(JSON.parse(readFileSync(join(TREE, at, "package.json"), "utf8")).license, "MIT", at)
})

test("where a licence asks for a sentence of its own, the notices have it", LIMIT, () => {
  const { byHand, text } = readDefinitions(WORK)
  const flat = (s: string): string => s.replace(/\s+/g, " ")
  // FTL.TXT gives the sentence with a place for the year; the year is the last one in freetype.h at the version used.
  const freetype = byHand.get("skia-freetype")!
  const asked = /"""(.*?)"""/s.exec(String(text("freetype-FTL.txt")))![1]!
  assert.equal(freetype.note, flat(asked).trim().replace("<year>", "2026"))
  assert.match(String(freetype.version), /^2\.14\.2 /)
  assert.ok(flat(String(text("libjpeg-turbo-README.ijg"))).includes(byHand.get("skia-libjpeg-turbo")!.note!.replace(/^This/, "this").replace(/\.$/, "")))
})

test("the fonts' licences are the ones that lie with the fonts in the app", LIMIT, () => {
  for (const [path, , from] of SOURCES.filter(([, , f]) => f.startsWith("app/"))) assert.deepEqual(readFileSync(join(WORK, "by-hand", path)), readFileSync(join(APP, from.slice("app/".length))), path)
})

test("the AppImage runtime that is packed is the one the entry was written for", LIMIT, () => {
  const { version } = JSON.parse(readFileSync(join(APP, "packaging/runtime.json"), "utf8")) as { version: string }
  const entry = readDefinitions(WORK).byHand.get("appimage-runtime")!
  if (version === "") assert.match(entry.open, new RegExp(`pin ${String(entry.version)}`), "nobody has pinned one, so the entry has to stay open")
  else {
    assert.equal(version, entry.version, "app/packaging/runtime.json names another; look at its parts and licences again")
    assert.equal(entry.open, "")
  }
})

test("the image's packages and files are those its recipe puts in", LIMIT, () => {
  const recipe = readFileSync(join(TREE, "container/Dockerfile"), "utf8")
  const image = readDefinitions(WORK).products.get("nebrio-host-image")!
  const named = /--no-install-recommends (ca-certificates [^$]*)\$\{PACKAGES\}/.exec(recipe)![1]!.trim().split(" ")
  assert.deepEqual([...image.system.keys()].filter((p) => !image.systemOnSome.has(p)).sort(), named.sort())
  assert.match(recipe, /^FROM node:24-trixie-slim AS node$/m)
  assert.ok(recipe.includes(`/${image.notices} `) || recipe.includes(`/${image.notices}\n`), image.notices)
  const seen = readFileSync(join(TREE, "container/Dockerfile.dockerignore"), "utf8").split("\n").filter((l) => l.startsWith("!container/")).map((l) => l.slice(1))
  const ours = image.own.flatMap((o) => o.paths).join(" ")
  for (const f of seen) assert.match(ours, new RegExp(`program/container/[^ ]*${/(\w+)\.\w+$/.exec(f)![1]}`), f)
})

test("a mistake in a definition is told with its place", LIMIT, (t) => {
  const wrong = (over: Record<string, string>, product = {}): (() => unknown) => () => readDefinitions(definitions(folder(t), over, product))
  assert.throws(wrong({ "by-hand/x.json": '{"for":"npm:x@1","why":"y","sha":1}' }), /by-hand\/x\.json: "sha" isn't known/)
  assert.throws(wrong({ "by-hand/x.json": '{"for":"npm:x@1"}' }), /"why" must be words/)
  assert.throws(wrong({}, { own: [{ paths: ["a"], kinds: ["font"], why: "ours" }] }), /a font is never ours by its place alone/)
  assert.throws(wrong({}, { byHand: ["y"] }), /by-hand\/y\.json isn't there/)
  assert.throws(wrong({ "own-licence.json": '{"name":null,"file":"a.txt"}' }), /has a text and no name/)
})

test("lines that name a holder are found, and those that only speak of copyright aren't", LIMIT, () => {
  const text = [
    "Copyright (c) 2011 Ann Alder", " * Copyright 2012-2014, Ben Birch (MIT License)", "// (c) 2015 Cleo Cedar", "© 2016 Dan Dogwood", "Copyright Contributors to the Elm project",
    "The above copyright notice and this permission notice shall be included", "Copyright [yyyy] [name of copyright owner]", "Copyright (c) <year> <owner>", "COPYRIGHT HOLDERS BE LIABLE", "copyright and related rights", "copyright or license text in that file.", "copyright on the Program, and are irrevocable", "© Somebody Inc. All rights reserved.", "(c) You must cause any modified files",
  ].join("\n")
  assert.deepEqual(copyrightLines(text), ["Copyright (c) 2011 Ann Alder", "Copyright 2012-2014, Ben Birch (MIT License)", "(c) 2015 Cleo Cedar", "© 2016 Dan Dogwood", "Copyright Contributors to the Elm project", "© Somebody Inc. All rights reserved."])
  assert.deepEqual([...families("// Permission to use, copy, modify, and\n// distribute this")], ["ISC"])
  for (const yes of ["a/License.txt", "COPYING.LESSER", "legal/java.base/ASSEMBLY_EXCEPTION", "LICENSE", "MIT-LICENSE", "NOTICE.txt", "ThirdPartyNoticeText.txt"]) assert.ok(isLegalFile(yes), yes)
  for (const no of ["license.js", "licensing.ts", "README.md", "src/noticeboard.txt"]) assert.ok(!isLegalFile(no), no)
})

test("a holder named again with other years, a licence or an address in brackets counts once", LIMIT, () => {
  const same = ["Copyright (c) 2012-2015, Ann Alder (https://alder.example/)", "Copyright (c) 2013, Ann Alder (MIT License).", "© 2020 Ann Alder <ann@alder.example>. All rights reserved."]
  assert.deepEqual(new Set(same.map(holder)), new Set(["ann alder"]))
  assert.notEqual(holder("Copyright 2012 Ann Alder, Ben Birch"), "ann alder")
})

test("one archive holds the notices of all, the same bytes each time, and says when one is missing", LIMIT, (t) => {
  const r = rig(t)
  r.run("make")
  const out = join(r.root, "out")
  const bundle = (to: string, ...more: string[]) => {
    const said: string[] = []
    const code = main(["bundle", "--definitions", join(r.root, "defs"), "--version-file", join(r.root, "version.json"), "--out", join(r.root, to), ...more], (l) => said.push(l))
    return { code, said: said.join("\n") }
  }
  assert.equal(bundle("one", `kiosk=${out}`).code, 0)
  assert.equal(bundle("two", `kiosk=${out}`).code, 0)
  const [one, two] = ["one", "two"].map((d) => readFileSync(join(r.root, d, "NOTICES-1.0.0.tar.gz")))
  assert.ok(one!.equals(two!))
  assert.deepEqual([...open(join(r.root, "one/NOTICES-1.0.0.tar.gz"), "NOTICES-1.0.0").keys()], ["kiosk/NOTICES", "kiosk/licences/marsh-2.6.1.txt", "kiosk/licences/reed-1.0.0.txt", "kiosk/notices.json"])
  const missing = bundle("three")
  assert.equal(missing.code, 1)
  assert.match(missing.said, /nothing was given for kiosk/)
  assert.equal(bundle("four", "--left-out", "kiosk").code, 0)
  assert.equal(bundle("five", `boat=${out}`).code, 64)
  put(r.root, { "version.json": '{ "version": "1.0.1" }' })
  assert.match(bundle("six", `kiosk=${out}`).said, /another version's or another product's/)
})
