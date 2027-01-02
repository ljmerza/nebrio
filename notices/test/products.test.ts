/** The definitions under products/, each on a small made-up build laid out as the real one is (app/packaging, package, container). The real ones are in real.test.ts. */
import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { readDefinitions, type Product } from "../src/definitions.ts"
import { main } from "../src/main.ts"
import { TREE } from "./places.ts"
import { FONT, LIMIT, MIT, NATIVE, WORK, folder, ownDefinitions, put, sum, zip, type Tree } from "./rig.ts"

const CLASS = Buffer.from("cafebabe00000041", "hex")
const PNG = Buffer.from("89504e470d0a1a0a00", "hex")
const MADE = "Made up for a test. Copyright 2000 Nobody\n"
const ALL = readDefinitions(WORK)
const under = (at: string, tree: Tree): Tree => Object.fromEntries(Object.entries(tree).map(([p, b]) => [`${at}/${p}`, b]))
const LETTERS = ["atkinson_hyperlegible_next", "cascadia_mono_bold", "cascadia_mono_regular", "noto_sans_bold", "noto_sans_regular", "plus_jakarta_sans"]
const FONTS: Tree = { ...Object.fromEntries(LETTERS.map((f) => [`atlas/fonts/${f}.ttf`, FONT])), "atlas/fonts/OFL-NotoSans.txt": "Copyright 2015 Google LLC. SIL Open Font License\n" }

const PTY = "node_modules/node-pty"
const HOST: Tree = {
  "package.json": "{}", "package-lock.json": "{}", "version.json": '{ "version": "1.0.0" }', "nebrio": "#!/bin/sh\n", "nb": "#!/bin/sh\n", "contract/package.json": "{}", "contract/ts/common.ts": "export {}\n",
  "server/conversations/src/guard.ts": "// after gitleaks\n", "server/program/src/main.ts": "export {}\n", "server/upkeep/releases.json": "{}", "server/box/src/door/endings.txt": "// by hand\nco.uk\n",
  [`${PTY}/package.json`]: '{"version":"1.1.0"}', [`${PTY}/LICENSE`]: MADE, [`${PTY}/src/unix/pty.cc`]: readFileSync(join(TREE, PTY, "src/unix/pty.cc")),
  ...Object.fromEntries(["build/Release", "prebuilds/darwin-arm64", "prebuilds/linux-arm64", "prebuilds/linux-x64"].map((d) => [`${PTY}/${d}/pty.node`, NATIVE])),
  "node_modules/@xterm/headless/package.json": '{"version":"6.0.0"}', "node_modules/@xterm/addon-serialize/package.json": '{"version":"0.14.0"}',
}
const LOCK = {
  "": { dependencies: { "node-pty": "1.1.0", "@xterm/headless": "6.0.0", "@xterm/addon-serialize": "0.14.0" } }, [PTY]: { version: "1.1.0", license: "MIT" },
  "node_modules/@xterm/headless": { version: "6.0.0", license: "MIT" }, "node_modules/@xterm/addon-serialize": { version: "0.14.0", license: "MIT" },
}
const NODE: Tree = {
  "bin/node": NATIVE, "LICENSE": "Node.js\nCopyright Node.js contributors. All rights reserved.\n",
  "include/node/node_version.h": "#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 24\n#define NODE_PATCH_VERSION 0\n",
}
const JAVA: Tree = { "release": 'JAVA_VERSION="21.0.13"\n', "lib/modules": "\0\0Temurin-21.0.13+9\0", "lib/libjvm.so": NATIVE, "legal/java.base/LICENSE": "GNU General Public License\nCopyright (c) 1995 Moon\n" }

/** A made-up part for each part of Gradle's that an entry speaks for, so that all entries are asked. */
type Made = { group: string; name: string; version: string; jar: Buffer }
const partsFor = (product: Product): Made[] =>
  product.byHand.map((id) => ALL.byHand.get(id)!).filter((h) => h.for?.startsWith("maven:")).map((h) => {
    const [group, rest] = h.for!.slice("maven:".length).replace(/\{([^,}]*)[^}]*\}/g, "$1").replace(/\*/g, "x").split(":")
    const [name, version] = rest!.split("@")
    // The one that holds copies of others' in it.
    const copies: Record<string, Buffer> = h.id === "androidx" ? { "androidx/compose/runtime/external/kotlinx/collections/immutable/A.class": CLASS, "androidx/emoji2/text/flatbuffer/Table.class": CLASS } : h.id === "jsr305" ? { "javax/annotation/concurrent/GuardedBy.class": CLASS } : {}
    return { group: group!, name: name!, version: version ?? "1.0", jar: zip({ [`${h.id}/A.class`]: CLASS, ...copies }) }
  })

const app = (parts: readonly Made[]): Tree => ({
  "desktop-1a2b3c.jar": zip({ "nebrio/Main.class": CLASS, "META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n" }), "look-desktop-ffd568.jar": zip({ ...FONTS, "atlas/icon/nebrio.png": PNG } as Record<string, Buffer>),
  "skiko-awt-runtime-linux-x64-0.1-ab.jar": zip({ "META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n" }), "nebrio-desktop.cfg": "[Application]\n",
  ...Object.fromEntries(parts.map((p, i) => [`${p.name}-${p.version}-${i}.jar`, p.jar])),
})
const DPKG = (name: string): Tree => ({ [`var/lib/dpkg/info/${name}.list`]: `/usr/bin/${name}\n/usr/share/doc/${name}/copyright\n`, [`usr/bin/${name}`]: NATIVE, [`usr/share/doc/${name}/copyright`]: MADE })
const IMAGE = ALL.products.get("nebrio-host-image")!
/** As in the real one on x86-64 (looked at 2026-12-30): without what is there on some processors only, and with Debian's gzip, whose file points at a licence that isn't there. */
const ASKED = [...IMAGE.system.keys()].filter((p) => !IMAGE.systemOnSome.has(p))
const GZIP: Tree = {
  ...DPKG("gzip"), "usr/share/doc/gzip/copyright": `${MADE}License: GFDL-1.3+-no-invariant\n See /usr/share/common-licenses/GFDL-3.\n`,
  "usr/share/common-licenses/GFDL-1.3": MADE, "usr/share/common-licenses/GFDL": { link: "GFDL-1.3" },
  "var/lib/dpkg/info/base-files.list": "/usr/share/common-licenses/GFDL-1.3\n/usr/share/common-licenses/GFDL\n/usr/share/doc/base-files/copyright\n", "usr/share/doc/base-files/copyright": MADE,
}

const LAID: Record<string, (parts: readonly Made[]) => Tree> = {
  "nebrio-phone": () => ({
    "AndroidManifest.xml": "\0", "classes.dex": "dex\n035\0", "resources.arsc": "\0", "res/a.png": PNG, "META-INF/services/x": "y",
    ...under("assets", { "PublicSuffixDatabase.list": "\0", ...FONTS, "atlas/icon/nebrio_icon_ground.xml": "<v/>" }),
    ...Object.fromEntries(["androidx.graphics.path", "image_processing_util_jni", "surface_util_jni"].map((n) => [`lib/arm64-v8a/lib${n}.so`, NATIVE])),
  }),
  "nebrio-desktop-linux-arm64-deb": (p) => ({ ...under("opt/nebrio-desktop", { ...under("lib/app", { ...app(p), "libskiko-linux-arm64.so": NATIVE, "libskiko-linux-arm64.so.sha256": "0" }), ...under("lib/runtime", JAVA), "bin/nebrio-desktop": NATIVE, "lib/libapplauncher.so": NATIVE, "lib/nebrio-desktop.png": PNG }), "usr/share/applications/nebrio-desktop.desktop": "[Desktop Entry]\n" }),
  "nebrio-desktop-linux-x86_64-AppImage": (p) => ({ ...under("usr", { ...under("lib/app", { ...app(p), "libskiko-linux-x64.so": NATIVE }), ...under("lib/runtime", JAVA), "bin/nebrio-desktop": NATIVE, "lib/libapplauncher.so": NATIVE }), "AppRun": "#!/bin/sh\n", "nebrio-desktop.desktop": "[Desktop Entry]\n", ".DirIcon": PNG, "nebrio-desktop.png": PNG }),
  "nebrio-desktop-mac-arm64": (p) => under("Nebrio.app/Contents", { ...under("app", { ...app(p), "libskiko-macos-arm64.dylib": NATIVE }), ...under("runtime/Contents/Home", JAVA), "runtime/Contents/MacOS/libjli.dylib": NATIVE, "Info.plist": "<plist/>", "PkgInfo": "APPL", "MacOS/Nebrio": NATIVE, "Resources/Nebrio.icns": "icns\0" }),
  "nebrio-desktop-windows-x86_64": (p) => ({ ...under("app", { ...app(p), "skiko-windows-x64.dll": NATIVE, "icudtl.dat": "\0" }), ...under("runtime", JAVA), "Nebrio.exe": NATIVE, "Nebrio.ico": Buffer.from("00000100", "hex") }),
  "nebrio-host": () => HOST,
  "nebrio-host-linux-x86_64": () => ({ ...under("usr/lib/nebrio-host", { ...under("program", HOST), ...under("node", NODE) }), "usr/bin/nebrio": { link: "../lib/nebrio-host/program/nebrio" }, "usr/share/doc/nebrio-host/README.Debian": "x" }),
  "nebrio-host-linux-system": () => ({ ...under("usr/lib/nebrio-host", { ...under("program", HOST), "node/bin/node": "#!/bin/sh\n" }) }),
  "nebrio-host-mac": () => ({ ...under("nebrio-host.pkg/Payload/nebrio-host", { ...under("program", HOST), ...under("node", NODE), "finish.mts": "x", "setup.command": "x" }), "Distribution": "<xml/>", "nebrio-host.pkg/PackageInfo": "<xml/>", "nebrio-host.pkg/Bom": "BOM\0", "nebrio-host.pkg/Scripts/postinstall": "#!/bin/sh\n" }),
  "nebrio-host-image": () => ({
    ...under("opt/nebrio-host/program", { ...HOST, ".npmrc": "x", "container/first.sh": "#!/bin/sh\n", "container/own.ts": "x", "server/box/NOTES.md": "x", [`${PTY}/build/Release/obj.target/pty/src/unix/pty.o`]: NATIVE }), ...under("usr/local", { ...NODE, "bin/docker-entrypoint.sh": "#!/bin/sh\n", "lib/node_modules/npm/LICENSE": MADE }),
    "opt/yarn-v1.22.22/package.json": '{ "version": "1.22.22" }', "opt/yarn-v1.22.22/LICENSE": MADE, "etc/hostname": "box\n",
    "opt/nebrio-agents/claude-code.sha256": "0", "opt/nebrio-agents/claude-code/lib/node_modules/@anthropic-ai/claude-code/package.json": '{ "version": "2.0.1" }', "opt/nebrio-agents/claude-code/lib/node_modules/@anthropic-ai/claude-code/x": NATIVE,
    "opt/nebrio-agents/codex/lib/node_modules/@openai/codex/package.json": '{ "version": "1.2.3" }',
    "var/lib/dpkg/status": [...ASKED.map((n) => [n, "optional"]), ["base-files", "required"], ["gzip", "required"]].map(([n, p]) => `Package: ${n}\nStatus: install ok installed\nPriority: ${p}\nArchitecture: all\nVersion: 1\n`).join("\n"),
    ...Object.assign({}, ...ASKED.map(DPKG)), ...GZIP,
  }),
}

function make(t: TestContext, id: string, more: Tree = {}): { code: number; said: string; root: string } {
  const root = folder(t)
  const product = ALL.products.get(id)!
  const parts = partsFor(product)
  ownDefinitions(join(root, "defs"), MADE)
  const lists = product.lists
  put(root, {
    "lock.json": JSON.stringify({ lockfileVersion: 3, packages: LOCK }), "version.json": '{ "version": "1.0.0" }', ...Object.fromEntries(parts.map((p, i) => [`files/${i}.jar`, p.jar])),
    "report.json": JSON.stringify({ form: "nebrio-resolved-1", configuration: "runtime", parts: parts.map((p, i) => ({ group: p.group, name: p.name, version: p.version, licences: [{ name: "Apache-2.0" }], needs: [], files: [{ path: `files/${i}.jar`, sha256: sum(p.jar) }] })) }),
  })
  put(join(root, "built"), { ...LAID[id]!(parts), ...more })
  const said: string[] = []
  const code = main(
    ["make", id, "--definitions", join(root, "defs"), "--built", join(root, "built"), "--version-file", join(root, "version.json"), "--out", join(root, "out"),
      ...(lists.includes("npm") ? ["--lock", join(root, "lock.json")] : []), ...(lists.includes("gradle") ? ["--gradle", join(root, "report.json")] : [])],
    (line) => said.push(line),
  )
  return { code, said: said.join("\n"), root }
}

const NAMES: Record<string, RegExp[]> = {
  desktop: [/^Java runtime \(OpenJDK, built by Eclipse Temurin\) 21\.0\.13\+9$/m, /^Skia in Skiko /m, /^Noto Sans 2\.004$/m, /^kotlinx\.collections\.immutable in Compose /m, /^org\.json:json /m],
  host: [/^node-pty 1\.1\.0$/m, /^@xterm\/headless 6\.0\.0$/m, /^Part of tmux in node-pty /m],
  phone: [/^Atkinson Hyperlegible Next 2\.001$/m, /^Plus Jakarta Sans 2\.071$/m, /^libyuv in CameraX /m, /^FlatBuffers in emoji2 1\.12\.0$/m, /^Public Suffix List in OkHttp /m],
}
for (const id of Object.keys(LAID)) {
  test(`${id}: everything a build of it holds is accounted for, and a font put into it isn't`, LIMIT, (t) => {
    const { code, said, root } = make(t, id)
    assert.equal(code, 0, said)
    const notices = readFileSync(join(root, "out/NOTICES"), "utf8")
    for (const name of NAMES[id.split("-")[1]!]!) assert.match(notices, name)
    if (/linux-x86_64$|mac$|image$/.test(id)) assert.match(notices, /^Node\.js 24\.24\.0$/m)
    if (id.endsWith("AppImage")) assert.match(notices, /^AppImage runtime /m)
    if (id.endsWith("image")) for (const name of [/^Claude Code 2\.0\.1$/m, /^Codex 1\.2\.3$/m, /^Yarn 1\.22\.22$/m, /^Start script of Node's image /m]) assert.match(notices, name)
    const main = Object.keys(LAID[id]!([])).find((p) => /(classes\.dex|\.cfg|package\.json)$/.test(p))!
    const strange = `${main.slice(0, main.lastIndexOf("/") + 1)}Strange.otf`
    const second = make(t, id, { [strange]: FONT })
    assert.equal(second.code, 1)
    assert.ok(second.said.includes(`wrong: ${strange}: a font file`), second.said)
  })
}

test("whatever the image's recipe takes away again is missed by nobody, and named when it stays", LIMIT, (t) => {
  // The real files (looked at 2026-12-30) by their real kinds: a packed record, a list, a mark of nothing, a script.
  const left: Tree = {
    "opt/nebrio-host/program/node_modules/.package-lock.json": "{}", "run/adduser": "", "usr/sbin/policy-rc.d": "#!/bin/sh\nexit 101\n",
    "var/log/apt/eipp.log.xz": Buffer.from("fd377a585a00", "hex"), "var/log/dpkg.log": "installed git\n",
  }
  const { code, said } = make(t, "nebrio-host-image", left)
  assert.equal(code, 1)
  for (const path of Object.keys(left)) assert.ok(said.includes(`wrong: ${path}`), path)
})

test("each product, or one made of the same, was tried", LIMIT, () => {
  const tried = new Set(Object.keys(LAID).map((id) => ALL.products.get(id)))
  assert.deepEqual([...ALL.products].filter(([, p]) => !tried.has(p)).map(([id]) => id), [])
})

test("the Java runtime's entry speaks for its own folder, and not for one of that name in a jar or elsewhere", LIMIT, (t) => {
  const { said } = make(t, "nebrio-desktop-linux-arm64-deb", { "opt/nebrio-desktop/lib/app/look-desktop-0000ab.jar": zip({ "compose/runtime/letters.ttf": FONT }), "opt/nebrio-desktop/lib/app/runtime/fast.so": NATIVE })
  assert.match(said, /wrong: opt\/nebrio-desktop\/lib\/app\/look-desktop-0000ab\.jar!\/compose\/runtime\/letters\.ttf: a font file/)
  assert.match(said, /wrong: opt\/nebrio-desktop\/lib\/app\/runtime\/fast\.so: a native file/)
})

test("another maker's Java runtime stops the build", LIMIT, (t) => {
  const { code, said } = make(t, "nebrio-desktop-linux-arm64-deb", { "opt/nebrio-desktop/lib/runtime/lib/modules": "\0Somebody-21.0.13+9\0" })
  assert.equal(code, 1)
  assert.match(said, /wrong: by-hand\/java-runtime\.json: its version can't be read/)
})

test("the server's own short list of endings is ours, and the public one in its place has its notice and its version", LIMIT, (t) => {
  const short = make(t, "nebrio-host")
  assert.match(short.said, /before a release: by-hand\/public-suffix-list\.json: Public Suffix List comes in with a release, and this was built without it/)
  assert.doesNotMatch(readFileSync(join(short.root, "out/NOTICES"), "utf8"), /Public Suffix List/)
  const whole = make(t, "nebrio-host", { "server/box/src/door/endings.txt": "// This Source Code Form is subject to the terms of the Mozilla Public License\n// VERSION: 2026-12-01_07-00-00_UTC\nco.uk\n" })
  assert.equal(whole.code, 0, whole.said)
  assert.doesNotMatch(whole.said, /public-suffix-list/)
  assert.match(readFileSync(join(whole.root, "out/NOTICES"), "utf8"), /^Public Suffix List 2026-12-01_07-00-00_UTC\n.*\n {2}Licence: MPL-2\.0$/m)
})
