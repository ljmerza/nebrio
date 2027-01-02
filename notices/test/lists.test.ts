/** Gradle's report, a system's packages, and the archives they come in. */
import { strict as assert } from "node:assert"
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { open } from "../src/files.ts"
import { readGradle } from "../src/gradle.ts"
import { readPom } from "../src/pom.ts"
import { writeTar } from "../src/tar.ts"
import { FONT, LIMIT, MIT, NATIVE, folder, put, rig, sum, tarGz, zip, type Rig, type Tree } from "./rig.ts"

const CLASS = Buffer.from("cafebabe00000041", "hex")
const APACHE = [{ name: "The Apache License", url: "https://www.apache.org/licenses/LICENSE-2.0.txt" }]
const TIDE = zip({ "org/tide/Tide.class": CLASS, "META-INF/NOTICE": "Tide\nCopyright 2021 The Tide Authors\n" })
const PEBBLE = zip({ "org/pebble/Pebble.class": CLASS, "META-INF/LICENSE.txt": MIT("Copyright (c) 2018 Eve Pebble") })

type Reported = { group: string; name: string; version: string; licences: object[]; needs: string[]; files: { path: string; sha256: string }[] }
const part = (name: string, jar: Buffer, over: Partial<Reported> = {}): Reported => ({ group: "org.example", name, version: "1.2.0", licences: APACHE, needs: [], files: [{ path: `files/${name}.jar`, sha256: sum(jar) }], ...over })
const TWO = [part("tide", TIDE, { needs: ["org.example:pebble:1.2.0"] }), part("pebble", PEBBLE, { licences: [{ name: "MIT" }] })]

/** An app as `built` holds it, and Gradle's report of `tide`, which needs `pebble`. */
function app(t: TestContext, built: Tree, parts: Reported[] = TWO, more: { over?: Tree; product?: object; jars?: Tree } = {}): Rig & { make: () => { code: number; said: string }; notices: () => string } {
  const r = rig(t, {
    stage: built,
    ...(more.over ? { over: more.over } : {}),
    product: { lists: ["gradle"], own: [{ paths: ["classes.dex", "res/**"], kinds: ["data", "picture", "text"], made: true, why: "Made by the build." }], ...more.product },
  })
  put(r.root, { "report.json": JSON.stringify({ form: "nebrio-resolved-1", configuration: "releaseRuntimeClasspath", parts }), "files/tide.jar": TIDE, "files/pebble.jar": PEBBLE, ...more.jars })
  return { ...r, make: () => r.run("make", "--gradle", join(r.root, "report.json")), notices: () => readFileSync(join(r.root, "out/NOTICES"), "utf8") }
}
const DEX = Buffer.from("6465780a30333500", "hex")

test("a phone app's parts come from Gradle's report: a shared licence's text stands in, a text the part brings is its own", LIMIT, (t) => {
  const r = app(t, { "classes.dex": DEX, "res/a.xml": "<a/>" })
  const { code, said } = r.make()
  assert.equal(code, 0, said)
  assert.match(r.notices(), /org\.example:pebble 1\.2\.0\n {2}Licence: MIT\n {2}Copyright \(c\) 2018 Eve Pebble\n/)
  assert.match(r.notices(), /org\.example:tide 1\.2\.0\n {2}Licence: Apache-2.0\n {2}Copyright 2021 The Tide Authors\n {2}Whole text: \S+\n {2}Whole text: \S+\n/)
})

test("an app is opened as the package it is", LIMIT, (t) => {
  const r = app(t, {})
  writeFileSync(join(r.root, "app.apk"), zip({ "classes.dex": DEX, "res/font/letters.ttf": FONT, "lib/arm64/fast.so": NATIVE }))
  const { code, said } = r.run("make", "--gradle", join(r.root, "report.json"), "--built", join(r.root, "app.apk"))
  assert.equal(code, 1)
  assert.match(said, /wrong: res\/font\/letters\.ttf: a font file/)
  assert.match(said, /wrong: lib\/arm64\/fast\.so: a native file/)
})

test("the jars of a desktop app are known by their sums, whatever the build calls them", LIMIT, (t) => {
  const good = app(t, { "app/tide-1a2b.jar": TIDE, "app/pebble-3c4d.jar": PEBBLE }).make()
  assert.equal(good.code, 0, good.said)
  const other = app(t, { "app/tide-1a2b.jar": zip({ "A.class": CLASS }) }).make()
  assert.equal(other.code, 1)
  assert.match(other.said, /wrong: app\/tide-1a2b\.jar: archive, and nobody accounts for it/)
})

test("a native file inside a resolved jar needs an entry", LIMIT, (t) => {
  const jar = zip({ "libfast.so": NATIVE, "LICENSE": MIT("Copyright 2020 Fay") })
  const parts = [part("fast", jar)]
  const without = app(t, { "app/fast.jar": jar }, parts, { jars: { "files/fast.jar": jar } }).make()
  assert.match(without.said, /wrong: app\/fast\.jar!\/libfast\.so: a native file in org\.example:fast 1\.2\.0/)
  const entry = { for: "maven:org.example:fast@1.2.0", why: "Compiled from its own source.", covers: [{ paths: ["**/fast*.jar!/libfast.so"] }] }
  const withIt = app(t, { "app/fast.jar": jar }, parts, { jars: { "files/fast.jar": jar }, product: { byHand: ["fast"] }, over: { "by-hand/fast.json": JSON.stringify(entry) } }).make()
  assert.equal(withIt.code, 0, withIt.said)
})

test("a part without a text whose licence differs from holder to holder fails", LIMIT, (t) => {
  const jar = zip({ "A.class": CLASS })
  const { said } = app(t, { "classes.dex": DEX }, [part("bare", jar, { licences: [{ name: "MIT" }] })], { jars: { "files/bare.jar": jar } }).make()
  assert.match(said, /wrong: org\.example:bare 1\.2\.0: no licence text/)
})

test("a part that nobody is named for fails until an entry names them", LIMIT, (t) => {
  const jar = zip({ "A.class": CLASS })
  const parts = [part("bare", jar)]
  assert.match(app(t, { "classes.dex": DEX }, parts, { jars: { "files/bare.jar": jar } }).make().said, /bare 1\.2\.0: nothing in it says whose it is/)
  const r = app(t, { "classes.dex": DEX }, parts, { jars: { "files/bare.jar": jar }, product: { byHand: ["bare"] }, over: { "by-hand/bare.json": JSON.stringify({ for: "maven:org.example:*", why: "It names nobody.", copyright: ["Copyright The Bare Project"] }) } })
  const { code, said } = r.make()
  assert.equal(code, 0, said)
  assert.match(r.notices(), /Copyright The Bare Project/)
})

test("a report that isn't whole, isn't of this form, or speaks of another file is refused", LIMIT, (t) => {
  assert.match(app(t, { "classes.dex": DEX }, [TWO[0]!]).make().said, /org\.example:tide:1\.2\.0 needs org\.example:pebble:1\.2\.0, and it isn't in the list/)
  assert.match(app(t, { "classes.dex": DEX }, [...TWO, part("tide", TIDE)]).make().said, /names a part twice/)
  assert.match(app(t, { "classes.dex": DEX }, TWO, { jars: { "files/pebble.jar": TIDE } }).make().said, /pebble\.jar isn't the file Gradle resolved any more/)
  const root = put(folder(t), { "a.json": '{"form":"other"}', "b.json": JSON.stringify({ form: "nebrio-resolved-1", configuration: "c", parts: [{ ...TWO[1], licence: "MIT" }] }) })
  assert.throws(() => readGradle(join(root, "a.json")), /isn't of the form "nebrio-resolved-1"/)
  assert.throws(() => readGradle(join(root, "b.json")), /part 1 has "licence", which this form doesn't know/)
})

test("a list the product has nothing of, and one that is missing, are refused", LIMIT, (t) => {
  const phone = app(t, { "classes.dex": DEX })
  assert.match(phone.run("make").said, /has parts Gradle resolved; give Gradle's report/)
  assert.match(phone.run("make", "--gradle", join(phone.root, "report.json"), "--lock", join(phone.root, "lock.json")).said, /has no packages of npm; leave the lockfile out/)
})

const POM = (inside: string): string => `<?xml version="1.0"?>\n<!-- <licenses/> --><project xmlns="http://maven.apache.org/POM/4.0.0">${inside}</project>`
const LICENCE = "<licenses><license><name>Heron &amp; Sons 1</name><url>https://www.apache.org/licenses/LICENSE-2.0.txt</url></license></licenses>"
const PARENT = "<parent><groupId>org.nest</groupId><artifactId>nest</artifactId><version>7</version></parent>"

test("a POM is read for what stands at the top of its project, and nothing else", LIMIT, () => {
  const pom = readPom(POM(`${PARENT}<url>https://x.example/\${name}</url><dependencies><dependency><licenses><license><name>Not its own</name></license></licenses></dependency></dependencies>`), "a.pom")
  assert.deepEqual(pom, { licences: [], url: "", parent: { group: "org.nest", name: "nest", version: "7" } })
  assert.deepEqual(readPom(POM(LICENCE), "b.pom").licences, [{ name: "Heron & Sons 1", url: "https://www.apache.org/licenses/LICENSE-2.0.txt" }])
  for (const broken of ["<!DOCTYPE x><project></project>", "<html></html>", "<project>", "<project><licenses></project>"]) assert.throws(() => readPom(broken, "c.pom"), /c\.pom/)
})

const BARE = { licences: [] }
const AUK = "Copyright 2011 Auk\n"
test("a licence Gradle couldn't have is taken from the POM the part brings, from one kept here, or from a parent of it; without any it is named", LIMIT, (t) => {
  const [inside, kept] = [zip({ "A.class": CLASS, "NOTICE": AUK, "META-INF/maven/org.example/inside/pom.xml": POM(LICENCE) }), zip({ "B.class": CLASS, "NOTICE": AUK })]
  const run = (over: Tree) => {
    const r = app(t, { "classes.dex": DEX }, [part("inside", inside, BARE), part("kept", kept, BARE)], { jars: { "files/inside.jar": inside, "files/kept.jar": kept }, over })
    return { ...r.make(), r }
  }
  const { code, said, r } = run({ "by-hand/poms/org.example/kept-1.2.0.pom": POM(PARENT), "by-hand/poms/org.nest/nest-7.pom": POM(`<url>https://nest.example</url>${LICENCE}`) })
  assert.equal(code, 0, said)
  assert.match(r.notices(), /org\.example:inside 1\.2\.0\n {2}Licence: Apache-2\.0\n/)
  assert.match(r.notices(), /org\.example:kept 1\.2\.0\n {2}From: https:\/\/nest\.example\n {2}Licence: Apache-2\.0\n/)
  const without = run({ "by-hand/poms/org.example/kept-1.2.0.pom": POM(PARENT) }).said
  assert.match(without, /wrong: org\.example:kept 1\.2\.0: names no licence/)
  assert.doesNotMatch(without, /wrong: org\.example:inside/)
})

test("a whole text that is the same for everybody names its licence, and one that differs in a word doesn't", LIMIT, (t) => {
  const run = (text: string) => {
    const jar = zip({ "A.class": CLASS, "NOTICE": AUK, "LICENSE.txt": text })
    const r = app(t, { "classes.dex": DEX }, [part("told", jar, BARE)], { jars: { "files/told.jar": jar } })
    return { ...r.make(), r }
  }
  const same = run("Apache License\n  Terms for\n  everyone.\n")
  assert.equal(same.code, 0, same.said)
  assert.match(same.r.notices(), /told 1\.2\.0\n {2}Licence: Apache-2\.0\n/)
  assert.match(run("Apache License\n\nTerms for no one.\n").said, /told 1\.2\.0: names no licence/)
})

test("a copy of somebody else's in a part has its own entry, whether the part lies in the product or was built into it", LIMIT, (t) => {
  const jar = zip({ "A.class": CLASS, "NOTICE": AUK, "shaded/rail/Rail.class": CLASS })
  const entry = { name: "Rail in Auk", version: "2", from: "", licence: "Apache-2.0", why: "A copy.", expected: true, covers: [{ paths: ["**/shaded/rail/**"] }], texts: [{ file: "Apache.txt" }], copyright: ["Copyright 2003 Rail"] }
  for (const built of [{ "classes.dex": DEX }, { "app/auk.jar": jar }] as Tree[]) {
    const r = app(t, built, [part("auk", jar)], { jars: { "files/auk.jar": jar }, product: { byHand: ["rail"] }, over: { "by-hand/rail.json": JSON.stringify(entry) } })
    const { code, said } = r.make()
    assert.equal(code, 0, said)
    assert.match(r.notices(), /Rail in Auk 2\n {2}Licence: Apache-2\.0\n {2}Copyright 2003 Rail\n/)
  }
  const gone = zip({ "A.class": CLASS, "NOTICE": AUK })
  const { said } = app(t, { "classes.dex": DEX }, [part("auk", gone)], { jars: { "files/auk.jar": gone }, product: { byHand: ["rail"] }, over: { "by-hand/rail.json": JSON.stringify(entry) } }).make()
  assert.match(said, /wrong: by-hand\/rail\.json: Rail in Auk belongs in this product, and nothing in it matches/)
})

test("an entry for one version stops the build when another version comes", LIMIT, (t) => {
  const { said } = app(t, { "classes.dex": DEX }, TWO, { product: { byHand: ["tide"] }, over: { "by-hand/tide.json": JSON.stringify({ for: "maven:org.example:tide@1.1.0", why: "Looked at." }) } }).make()
  assert.match(said, /wrong: by-hand\/tide\.json: speaks for maven:org\.example:tide@1\.1\.0, and the lists name another version/)
})

const dpkg = (name: string, more: string): string => `Package: ${name}\nStatus: install ok installed\nArchitecture: amd64\nVersion: 1.0-1\n${more}\n`
function image(over: Record<string, string> = {}, status = ""): Record<string, string> {
  return {
    "var/lib/dpkg/status": [dpkg("base-things", "Essential: yes\nPriority: required"), dpkg("wader", "Priority: optional\nDepends: libmud (>= 1) | libsilt"), dpkg("libmud", "Priority: optional"), status].join("\n"),
    "var/lib/dpkg/info/base-things.list": "/.\n/etc\n/usr/bin/true\n/usr/share/common-licenses/GPL-2\n/usr/share/doc/base-things/copyright",
    "var/lib/dpkg/info/libmud:amd64.list": "/lib/libmud.so\n/usr/share/doc/libmud/copyright",
    "var/lib/dpkg/info/wader.list": "/usr/bin/wader\n/usr/share/doc/wader/copyright",
    "usr/bin/true": "\x7fELF\0", "usr/bin/wader": "\x7fELF\0", "usr/lib/libmud.so": "\x7fELF\0",
    "usr/share/common-licenses/GPL-2": "GNU General Public License, version 2\n",
    ...Object.fromEntries(["base-things", "libmud", "wader"].map((p) => [`usr/share/doc/${p}/copyright`, `Files: *\nCopyright: 2001 Gil\nLicense: GPL-2\n See /usr/share/common-licenses/GPL-2.\n`])),
    ...over,
  }
}
const SYSTEM = { lists: ["system"], own: [{ paths: ["var/lib/dpkg/**"], kinds: ["data", "text"], made: true, why: "dpkg's books." }] }

test("an image's system packages are noticed from the system's own books, once somebody said why they are there", LIMIT, (t) => {
  const r = rig(t, { stage: { ...image(), "lib": { link: "usr/lib" } }, product: { ...SYSTEM, system: { wader: "The server wades." } } })
  const { code, said } = r.run("make")
  assert.equal(code, 0, said)
  assert.match(readFileSync(join(r.root, "out/NOTICES"), "utf8"), /libmud 1\.0-1\n {2}From: the system's package source\n {2}Licence: GPL-2\n/)
  const without = rig(t, { stage: { ...image(), "lib": { link: "usr/lib" } }, product: SYSTEM }).run("make")
  assert.equal(without.code, 1)
  assert.match(without.said, /wrong: wader 1\.0-1: nobody says why this package is in the image/)
  assert.doesNotMatch(without.said, /wrong: (libmud|base-things)/)
})

test("a pointer of Debian's that leads nowhere is followed to the text its file names; any other stops the build", LIMIT, (t) => {
  const DOC = "usr/share/doc/wader/copyright"
  const slip = "License: GFDL-1.3+-no-invariant\n The text is in /usr/share/common-licenses/GFDL-3.\n"
  const texts = { "var/lib/dpkg/info/base-things.list": "/usr/bin/true\n/usr/share/common-licenses/GPL-2\n/usr/share/common-licenses/GFDL-1.3\n/usr/share/common-licenses/GFDL\n/usr/share/doc/base-things/copyright", "usr/share/common-licenses/GFDL-1.3": "GNU Free Documentation License, Version 1.3\n", "usr/share/common-licenses/GFDL": { link: "GFDL-1.3" } } as never as Record<string, string>
  const product = { ...SYSTEM, system: { wader: "The server wades." } }
  const make = (copyright: string, more: Record<string, string> = texts) => {
    const r = rig(t, { stage: { ...image({ [DOC]: copyright, ...more }), "lib": { link: "usr/lib" } }, product })
    return { ...r.run("make"), root: r.root }
  }
  const good = make(slip)
  assert.equal(good.code, 0, good.said)
  assert.ok(readdirSync(join(good.root, "out/licences")).some((f) => readFileSync(join(good.root, "out/licences", f), "utf8").startsWith("GNU Free Documentation License, Version 1.3")))
  const WRONG = /wrong: wader: it points at the licence GFDL-3, which isn't in the image/
  assert.match(make("License: GPL-2\n See /usr/share/common-licenses/GFDL-3.\n").said, WRONG, "it names no licence that would be meant")
  assert.match(make(slip, {}).said, WRONG, "the meant one isn't there either")
})

test("a system package that is there on some processors only is missed on none", LIMIT, (t) => {
  const make = (product: object) => rig(t, { stage: { ...image(), "lib": { link: "usr/lib" } }, product: { ...SYSTEM, ...product } }).run("make")
  const both = make({ system: { wader: "The server wades." }, systemOnSome: { heron: "Where the water is deep." } })
  assert.equal(both.code, 0, both.said)
  assert.match(make({ system: { heron: "x", wader: "y" } }).said, /wrong: heron: products\/ gives a reason for this system package, and it isn't in the image/)
  assert.equal(make({ systemOnSome: { wader: "The server wades." } }).code, 0, "where it is there, that is its reason")
})

test("a package the image's owner asked for is said when the notices are made, and only an image has such", LIMIT, (t) => {
  const r = rig(t, { stage: { ...image(), "lib": { link: "usr/lib" } }, product: SYSTEM })
  const asked = r.run("make", "--asked", "wader")
  assert.equal(asked.code, 0, asked.said)
  assert.match(r.run("make", "--asked", "wader heron", "--out", join(r.root, "b")).said, /wrong: heron: was asked for, and it isn't in the image/)
  assert.match(rig(t).run("make", "--asked", "wader").said, /leave --asked out/)
})

test("a file in an image that no system package owns fails, and so does a package without its text", LIMIT, (t) => {
  const { "usr/share/doc/libmud/copyright": _, ...rest } = image({ "usr/local/bin/stranger": "\x7fELF\0" })
  const { said } = rig(t, { stage: { ...rest, "lib": { link: "usr/lib" } }, product: { ...SYSTEM, system: { wader: "Wades." } } }).run("make")
  assert.match(said, /wrong: usr\/local\/bin\/stranger: a native file/)
  assert.match(said, /wrong: libmud 1\.0-1 \(needed by wader\): no licence text/)
})

test("a folder, a tar file, a packed one and a zip file with the same in them open the same", LIMIT, (t) => {
  const long = `${"a-long-folder/".repeat(9)}file.txt`
  const tree = { "top/one.txt": "1", [`top/${long}`]: "2".repeat(700) }
  const root = put(folder(t), Object.fromEntries(Object.entries(tree).map(([p, b]) => [`dir/${p}`, b])))
  writeFileSync(join(root, "a.tar"), writeTar(new Map(Object.entries(tree).map(([p, b]) => [p, Buffer.from(b)]))))
  writeFileSync(join(root, "a.tar.gz"), tarGz(tree))
  writeFileSync(join(root, "a.zip"), zip(tree))
  const seen = ["dir", "a.tar", "a.tar.gz", "a.zip"].map((name) => [...open(join(root, name), "top")].map(([path, f]) => [path, f.read().toString()]))
  for (const one of seen) assert.deepEqual(one, [[long, "2".repeat(700)], ["one.txt", "1"]])
})

test("a broken, cut or doubled archive is refused and never half read", LIMIT, (t) => {
  const root = folder(t)
  const opens = (name: string, bytes: Buffer) => () => {
    writeFileSync(join(root, name), bytes)
    for (const file of open(join(root, name)).values()) file.read()
  }
  const whole = writeTar(new Map([["a", Buffer.alloc(600, 1)]]))
  assert.throws(opens("a.tar", whole.subarray(0, 700)), /cut off/)
  assert.throws(opens("b.tar", whole.subarray(0, 1536)), /cut off/)
  const bent = Buffer.from(whole)
  bent[0] = 0x62
  assert.throws(opens("c.tar", bent), /doesn't fit its sum/)
  const z = zip({ "a.txt": "some words that are packed" })
  assert.throws(opens("a.zip", z.subarray(0, z.length - 30)), /list at the end/)
  const other = Buffer.from(z)
  other.writeUInt32LE(7, other.length - 22 - 51 + 16)
  assert.throws(opens("b.zip", other), /doesn't fit its sum/)
  const twice = zip({ "a.txt": "1", "b.txt": "2" })
  const name = twice.indexOf("b.txt", twice.indexOf("504b0102", 0, "hex"))
  twice.write("a", name)
  assert.throws(opens("c.zip", twice), /a\.txt is in it twice/)
  assert.throws(opens("app.rpm", z), /rpm2cpio/)
})

test("an archive that holds archives without end stops", LIMIT, (t) => {
  let inner = zip({ "a.ts": "1" })
  for (let i = 0; i < 9; i++) inner = zip({ "in.jar": inner })
  const { said } = rig(t, { stage: { "in.jar": inner }, product: { lists: [], own: [{ paths: ["**/in.jar"], kinds: ["archive"], why: "Ours." }] } }).run("make")
  assert.match(said, /lies 4 archives deep/)
})
