/**
 * The real products: the server's tree as its release packs it, and the apps as Gradle built them. Each comes out with every part named, and a dependency of a dependency,
 * a font and a native file put into it stop the build by name.
 */
import { strict as assert } from "node:assert"
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { test, type TestContext } from "node:test"
import { readDefinitions } from "../src/definitions.ts"
import { open } from "../src/files.ts"
import { main } from "../src/main.ts"
import { APP, TREE, built } from "./places.ts"
import { FONT, LIMIT, NATIVE, WORK, folder, put, sum, zip, type Tree } from "./rig.ts"

const read = (path: string): string => readFileSync(path, "utf8")
function run(product: string, at: string, out: string, ...more: string[]): { code: number; said: string; wrong: string[]; open: string[] } {
  const said: string[] = []
  const code = main(["make", product, "--built", at, "--version-file", join(TREE, "version.json"), "--out", out, ...more], (l) => said.push(l))
  return { code, said: said.join("\n"), wrong: said.filter((l) => l.startsWith("wrong: ")), open: said.filter((l) => l.startsWith("before a release: ")) }
}
/** What stays open whatever is done here: the list a release fetches, the runtime somebody pins. */
const OTHERS = /by-hand\/public-suffix-list\.json|by-hand\/appimage-runtime\.json: have app\/packaging name just this runtime/
/** Its notices hold each part of these lists, and nothing else is open. */
function whole(r: ReturnType<typeof run>, out: string, parts: readonly string[]): string {
  assert.equal(r.code, 0, r.said)
  assert.deepEqual(r.open.filter((l) => !OTHERS.test(l)), [])
  const notices = read(join(out, "NOTICES"))
  for (const name of parts) assert.ok(notices.includes(`\n${name}\n`), `${name} isn't in the notices`)
  for (const block of notices.split("\n\n").slice(5)) assert.match(block, /\n {2}Licence: \S[\s\S]*\n {2}\S[\s\S]*\n {2}Whole text/, block)
  return notices
}

// --- The server --------------------------------------------------------------------------------------------------------

async function server(root: string): Promise<string> {
  const { takeProgram } = (await import(pathToFileURL(join(TREE, "package/src/take.ts")).href)) as { takeProgram: (o: object) => void }
  const at = join(root, "host")
  // In the repository these lie among the server's own; the release packs from a copy without them too.
  const tree = join(root, "tree")
  for (const name of readdirSync(TREE)) if (![".git", ".github", "app", "docs", "node_modules", "notices", "release", "scratch"].includes(name)) cpSync(join(TREE, name), join(tree, name), { recursive: true })
  takeProgram({ server: tree, packages: TREE, to: at, system: "mac" })
  // The release lays the part for Linux there, built on an old one (release/src/archive.ts).
  for (const p of ["linux-x64", "linux-arm64"]) put(at, { [`node_modules/node-pty/prebuilds/${p}/pty.node`]: NATIVE })
  return at
}
const LISTS = ["--lock", join(TREE, "package-lock.json"), "--packages", TREE]

test("the server as a release packs it: whole, and a dependency of a dependency, a font and a native file are named", LIMIT, async (t) => {
  const root = folder(t)
  const at = await server(root)
  const lock = JSON.parse(read(join(TREE, "package-lock.json"))).packages as Record<string, { version: string; dev?: boolean }>
  const out = join(root, "out")
  const notices = whole(run("nebrio-host", at, out, ...LISTS), out, Object.entries(lock).filter(([p, e]) => p && !e.dev).map(([p, e]) => `${p.slice("node_modules/".length)} ${e.version}`))
  assert.doesNotMatch(notices, /typescript/i)
  put(at, { "node_modules/ws/node_modules/bufferutil/package.json": '{"version":"4.0.8"}', "server/way-in/src/letters.woff2": Buffer.from("wOF2"), "node_modules/ws/lib/mask.node": NATIVE })
  const { wrong } = run("nebrio-host", at, join(root, "b"), ...LISTS)
  assert.equal(wrong.length, 3, wrong.join("\n"))
  for (const named of ["node_modules/ws/lib/mask.node: a native file in ws 8.22.1", "node_modules/ws/node_modules/bufferutil: the lockfile doesn't name", "server/way-in/src/letters.woff2: a font file"]) assert.ok(wrong.some((l) => l.startsWith(`wrong: ${named}`)), named)
})

test("the image, laid out by its recipe from the real tree: whole, and node-pty's parts for Windows must be left out of it", LIMIT, (t) => {
  const root = folder(t)
  const at = join(root, "image")
  const program = "opt/nebrio-host/program"
  // What the build may see (Dockerfile.dockerignore) and leaves in the image, and what `npm ci` brings.
  const seen = read(join(TREE, "container/Dockerfile.dockerignore")).split("\n").filter((l) => /^!(?!notices\/)/.test(l)).map((l) => l.slice(1))
  for (const f of seen) cpSync(join(TREE, f), join(at, program, f), { recursive: true, filter: (from) => !/\/server\/[^/]+\/(test|scratch)$/.test(from) })
  for (const p of ["@xterm", "node-addon-api", "node-pty", "ws"]) cpSync(join(TREE, "node_modules", p), join(at, program, "node_modules", p), { recursive: true, dereference: true })
  const asked = (JSON.parse(read(join(WORK, "products/image.json"))) as { system: object }).system
  put(at, {
    "usr/local/bin/node": NATIVE, "usr/local/LICENSE": "Copyright Node.js contributors. All rights reserved.\n", "usr/local/include/node/node_version.h": "#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 24\n#define NODE_PATCH_VERSION 0\n",
    "var/lib/dpkg/status": Object.keys(asked).map((n) => `Package: ${n}\nStatus: install ok installed\nPriority: optional\nArchitecture: all\nVersion: 1\n`).join("\n"),
    ...Object.assign({}, ...Object.keys(asked).map((n): Tree => ({ [`var/lib/dpkg/info/${n}.list`]: `/usr/share/doc/${n}/copyright\n`, [`usr/share/doc/${n}/copyright`]: "Copyright: 2001 Gil\nLicense: MIT\n" }))),
  })
  const lock = ["--lock", join(TREE, "package-lock.json")]
  const npms = join(at, program, "node_modules/.package-lock.json")
  put(at, { [`${program}/node_modules/.package-lock.json`]: "{}" })
  const windows = ["deps", "third_party", "prebuilds/win32-arm64", "prebuilds/win32-x64"].map((d) => join(at, program, "node_modules/node-pty", d))
  put(windows[1]!, { "conpty/a.dll": NATIVE })
  assert.match(run("nebrio-host-image", at, join(root, "a"), ...lock).said, /wrong: opt\/nebrio-host\/program\/node_modules\/node-pty\/.*: must not be shipped/)
  // The recipe takes out just these, and npm's own list of what it put in.
  const out = /rm -r (.*?) \\?\n/.exec(read(join(TREE, "container/Dockerfile")).replaceAll("prebuilds/win32-*", "prebuilds/win32-arm64 node_modules/node-pty/prebuilds/win32-x64"))![1]!
  assert.deepEqual(out.trim().split(" ").sort(), [npms, ...windows].map((d) => d.slice(join(at, program).length + 1)).sort())
  for (const d of [npms, ...windows]) rmSync(d, { recursive: true, force: true })
  whole(run("nebrio-host-image", at, join(root, "b"), ...lock), join(root, "b"), ["Node.js 24.24.0", "ripgrep 1", "ws 8.22.1"])
})

// --- The apps ----------------------------------------------------------------------------------------------------------

type Report = { form: string; configuration: string; parts: { group: string; name: string; version: string; licences: { name: string }[]; needs: string[]; files: { path: string; sha256: string }[] }[] }
const named = (report: string): string[] => (JSON.parse(read(report)) as Report).parts.filter((p) => p.files.length).map((p) => `${p.group}:${p.name} ${p.version}`)
/** Gradle's report with one part more, which another one needs, and without its licence: a dependency of a dependency nobody has looked at. */
function oneMore(root: string, report: string): string {
  const jar = zip({ "A.class": Buffer.from("cafebabe00000041", "hex") })
  const more = JSON.parse(read(report)) as Report
  more.parts.find((p) => p.name === "okio-jvm")!.needs.push("org.stranger:tide:1.0")
  more.parts.push({ group: "org.stranger", name: "tide", version: "1.0", licences: [], needs: [], files: [{ path: join(root, "tide.jar"), sha256: sum(jar) }] })
  put(root, { "tide.jar": jar, "more.json": JSON.stringify(more) })
  return join(root, "more.json")
}
const STRANGER = /^wrong: org\.stranger:tide 1\.0 \(needed by com\.squareup\.okio:okio-jvm\): names no licence/

test("the phone's app as Gradle built it: whole, and a dependency of a dependency, a font and a native file are named", built, (t) => {
  const root = folder(t)
  const apk = join(APP, "phone/build/outputs/apk/release/phone-release-unsigned.apk")
  const report = join(APP, "phone/build/notices/resolved.json")
  const out = join(root, "out")
  whole(run("nebrio-phone", apk, out, "--gradle", report), out, [...named(report), "libyuv in CameraX as in androidx.camera:camera-core 1.6.2", "FlatBuffers in emoji2 1.12.0", "Cascadia Mono 2407.024"])
  // What Android packed, with two files more.
  const at = join(root, "apk")
  for (const [path, file] of open(apk)) put(at, { [path]: file.read() })
  put(at, { "res/font/letters.ttf": FONT, "lib/arm64-v8a/libfast.so": NATIVE })
  const { wrong } = run("nebrio-phone", at, join(root, "b"), "--gradle", oneMore(root, report))
  for (const w of [/^wrong: res\/font\/letters\.ttf: a font file/, /^wrong: lib\/arm64-v8a\/libfast\.so: a native file/, STRANGER]) assert.ok(wrong.some((l) => w.test(l)), `${w}\n${wrong.join("\n")}`)
  assert.ok(wrong.every((l) => /letters\.ttf|libfast\.so|org\.stranger:tide/.test(l)), wrong.join("\n"))
})

const REAL = join(APP, "desktop/build/compose/binaries/main/app/nebrio-desktop")
const RESOLVED = join(APP, "desktop/build/resolved.json")
/** The app's folder as each package lays it out (app/packaging/src). The jars and Java are the real ones; another system's own programs are made up. */
const DESKTOPS: Record<string, (t: TestContext) => { at: string; app: string }> = {
  "nebrio-desktop-linux-x86_64-deb": (t) => laid(t, "opt/nebrio-desktop/lib/app", "opt/nebrio-desktop/lib/runtime", { "usr/share/applications/nebrio-desktop.desktop": "[Desktop Entry]\n", "usr/share/doc/nebrio-desktop/README.Debian": "x" }, "opt/nebrio-desktop"),
  "nebrio-desktop-linux-x86_64-AppImage": (t) => laid(t, "usr/lib/app", "usr/lib/runtime", { "AppRun": "#!/bin/sh\n", "nebrio-desktop.desktop": "[Desktop Entry]\n" }, "usr"),
  "nebrio-desktop-mac-arm64": (t) => laid(t, "Nebrio.app/Contents/app", "Nebrio.app/Contents/runtime/Contents/Home", { "Nebrio.app/Contents/app/libskiko-macos-arm64.dylib": NATIVE, "Nebrio.app/Contents/MacOS/Nebrio": NATIVE, "Nebrio.app/Contents/Info.plist": "<plist/>" }),
  "nebrio-desktop-windows-x86_64": (t) => laid(t, "app", "runtime", { "app/skiko-windows-x64.dll": NATIVE, "app/icudtl.dat": "\0", "Nebrio.exe": NATIVE }),
}
function laid(t: TestContext, app: string, java: string, more: Tree, all?: string): { at: string; app: string } {
  const at = folder(t)
  if (all !== undefined) cpSync(REAL, join(at, all), { recursive: true })
  else {
    cpSync(join(REAL, "lib/app"), join(at, app), { recursive: true, filter: (f) => !/\.so(\.sha256)?$/.test(f) })
    cpSync(join(REAL, "lib/runtime"), join(at, java), { recursive: true })
  }
  put(at, more)
  return { at, app }
}
/** What Skia is built with in Skiko's library, by system, as found in the built files; and what is linked into the AppImage's runtime. */
const EVERYWHERE = ["Adobe DNG SDK", "Expat", "HarfBuzz", "ICU", "Wuffs", "libjpeg-turbo", "libpng", "libwebp", "piex", "zlib"]
const INSIDE: Record<string, string[]> = { linux: [...EVERYWHERE, "FreeType"], mac: [...EVERYWHERE, "SpiderSymbol"], windows: [...EVERYWHERE, "D3D12 Memory Allocator", "SPIRV-Cross"] }
const RUNTIME = ["Zstandard", "libfuse", "mimalloc", "musl", "squashfuse", "zlib"]
const partsIn = (notices: string, whole: string): string[] => [...notices.matchAll(new RegExp(`^(.+) in ${whole} \\S.*$`, "gm"))].map((m) => m[1]!).sort()

test("the versions noted for Skia's parts are those the real library says", built, () => {
  const library = readFileSync(join(REAL, "lib/app/libskiko-linux-x64.so"))
  const entries = readDefinitions(WORK).byHand
  const says: Record<string, (v: string) => string> = {
    "skia-expat": (v) => `expat_${v}`, "skia-harfbuzz": (v) => `\0${v}\0`, "skia-icu": (v) => `\0${v}\0`, "skia-libjpeg-turbo": (v) => `libjpeg-turbo version ${v} `, "skia-libpng": (v) => `\0${v}\0`, "skia-zlib": (v) => v,
  }
  for (const [id, words] of Object.entries(says)) assert.ok(library.includes(words(String(entries.get(id)!.version))), `${id}: ${String(entries.get(id)!.version)} isn't in the library`)
})

for (const [product, lay] of Object.entries(DESKTOPS))
  test(`${product}, with the real app's jars and Java: whole, and a dependency of a dependency, a font and a native file are named`, built, (t) => {
    const { at, app } = lay(t)
    const root = folder(t)
    const out = join(root, "out")
    const notices = whole(run(product, at, out, "--gradle", RESOLVED), out, [...named(RESOLVED).filter((n) => product.includes("linux") || !n.includes("linux-x64")), "Noto Sans 2.004"])
    assert.match(notices, /^Java runtime \(OpenJDK, built by Eclipse Temurin\) \d+\.\S+\+\d+$/m)
    assert.deepEqual(partsIn(notices, "Skia"), [...INSIDE[product.split("-")[2]!]!].sort())
    assert.deepEqual(partsIn(notices, "the AppImage runtime"), product.endsWith("AppImage") ? RUNTIME : [])
    if (product.endsWith("AppImage")) assert.match(notices, /^AppImage runtime \S+$/m)
    const flat = notices.replace(/\s+/g, " ")
    assert.ok(flat.includes("This software is based in part on the work of the Independent JPEG Group."))
    assert.equal(flat.includes("Portions of this software are copyright © 2026 The FreeType Project (https://freetype.org). All rights reserved."), product.includes("linux"))
    mkdirSync(join(at, app), { recursive: true })
    writeFileSync(join(at, app, "tide-1.0-aa.jar"), zip({ "A.class": Buffer.from("cafebabe00000041", "hex") }))
    put(join(at, app), { "letters.otf": FONT, "libfast.so": NATIVE })
    const { wrong } = run(product, at, join(root, "b"), "--gradle", RESOLVED)
    for (const w of [`${app}/letters.otf: a font file`, `${app}/libfast.so: a native file`, `${app}/tide-1.0-aa.jar: archive, and nobody accounts for it`]) assert.ok(wrong.some((l) => l.startsWith(`wrong: ${w}`)), `${w}\n${wrong.join("\n")}`)
    assert.equal(wrong.length, 3, wrong.join("\n"))
    assert.ok(run(product, at, join(root, "c"), "--gradle", oneMore(root, RESOLVED)).wrong.some((l) => STRANGER.test(l)))
  })

test("another Skiko brings another Skia with parts nobody has looked at, so it stops the build", built, (t) => {
  const root = folder(t)
  const report = JSON.parse(read(RESOLVED)) as Report
  for (const p of report.parts) if (p.group === "org.jetbrains.skiko") p.version = "0.151.0"
  put(root, { "newer.json": JSON.stringify(report) })
  const { at } = DESKTOPS["nebrio-desktop-linux-x86_64-deb"]!(t)
  assert.match(run("nebrio-desktop-linux-x86_64-deb", at, join(root, "out"), "--gradle", join(root, "newer.json")).said, /^wrong: by-hand\/skiko\.json: speaks for maven:org\.jetbrains\.skiko:\*@0\.150\.1, and the lists name another version/m)
})
