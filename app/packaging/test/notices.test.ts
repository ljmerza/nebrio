/**
 * The notices, by the notices' own tool out of the real app: everything in each package is accounted for by name, and what isn't stops a release. What texts
 * are still wanted is the notices' own matter, and isn't looked at here.
 */
import assert from "node:assert/strict"
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { copyFolder } from "../src/files.ts"
import { checkNotices, makeNotices, type NoticesOf } from "../src/notices.ts"
import { APP, elf, machO, NOTICES, pe, place, put, REAL, RESOLVED } from "./kit.ts"

const at = place("notices")
const versionFile = put(join(at, "version.json"), '{ "version": "1.0.0" }\n')
function of(product: string): NoticesOf {
  return { tool: NOTICES, product, gradle: RESOLVED, versionFile, release: false }
}
/** The real app's jars and Java, laid out as on another system, with that system's own libraries made up. */
function laidOut(name: string, app: string, java: string, natives: Record<string, Buffer>): string {
  const root = join(at, "built", name)
  copyFolder(join(REAL, "lib/app"), join(root, app))
  copyFolder(join(REAL, "lib/runtime"), join(root, java))
  for (const f of readdirSync(join(root, app))) if (f.endsWith(".so") || f.endsWith(".sha256")) rmSync(join(root, app, f))
  for (const [f, bytes] of Object.entries(natives)) put(join(root, f), bytes)
  return root
}
const BUILT: Record<string, () => string> = {
  "nebrio-desktop-linux-x86_64-deb": () => {
    const root = join(at, "built/deb")
    copyFolder(REAL, join(root, "opt/nebrio-desktop"))
    put(join(root, "usr/share/applications/nebrio-desktop.desktop"), "[Desktop Entry]\n")
    put(join(root, "usr/share/doc/nebrio-desktop/README.Debian"), "x\n")
    cpSync(join(REAL, "lib/nebrio-desktop.png"), join(root, "usr/share/icons/hicolor/512x512/apps/nebrio-desktop.png"))
    return root
  },
  "nebrio-desktop-linux-x86_64-AppImage": () => {
    const root = join(at, "built/image")
    copyFolder(REAL, join(root, "usr"))
    put(join(root, "AppRun"), "#!/bin/sh\n", 0o755)
    put(join(root, "nebrio-desktop.desktop"), "[Desktop Entry]\n")
    for (const f of ["nebrio-desktop.png", ".DirIcon"]) cpSync(join(REAL, "lib/nebrio-desktop.png"), join(root, f))
    return root
  },
  "nebrio-desktop-mac-arm64": () => laidOut("mac", "Nebrio.app/Contents/app", "Nebrio.app/Contents/runtime/Contents/Home", {
    "Nebrio.app/Contents/app/libskiko-macos-arm64.dylib": machO("arm64"), "Nebrio.app/Contents/MacOS/Nebrio": machO("arm64"), "Nebrio.app/Contents/Info.plist": Buffer.from("<plist/>"),
    "Nebrio.app/Contents/PkgInfo": Buffer.from("APPL????"), "Nebrio.app/Contents/Resources/Nebrio.icns": readFileSync(join(APP, "look/icon/nebrio-desktop.icns")),
    "Nebrio.app/Contents/runtime/Contents/MacOS/libjli.dylib": machO("arm64"), "Nebrio.app/Contents/runtime/Contents/Info.plist": Buffer.from("<plist/>"),
  }),
  "nebrio-desktop-windows-x86_64": () => laidOut("windows", "app", "runtime", {
    "app/skiko-windows-x64.dll": pe("x86_64"), "app/icudtl.dat": Buffer.from("made up"), "Nebrio.exe": pe("x86_64"), "Nebrio.ico": readFileSync(join(APP, "look/icon/nebrio-desktop.ico")),
  }),
}

for (const [product, build] of Object.entries(BUILT)) test(`${product}: every file in it is accounted for by name, and a stranger is named`, () => {
  const built = build()
  const o = of(product)
  const made = makeNotices(o, built, join(at, "out", product))
  assert.deepEqual(made.lines.filter((l) => /accounts for it/.test(l)), [])
  assert.ok(!made.lines.some((l) => /isn't resolved|no product|not a product/.test(l)), made.lines.join("\n"))
  put(join(built, "opt/nebrio-desktop/lib/app/stranger.so"), elf("x86_64"))
  const again = checkNotices(o, built)
  assert.equal(again.well, false)
  assert.ok(again.lines.some((l) => /stranger\.so.*accounts for it/.test(l)), again.lines.slice(0, 5).join("\n"))
})
