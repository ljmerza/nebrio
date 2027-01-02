/**
 * The AppImage, on a stand-in for its makers' small program (kit.ts). The real one can't be had without a network; `try/` has the same steps with it.
 */
import assert from "node:assert/strict"
import { appendFileSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { buildAppImage, elfEnd } from "../src/appimage.ts"
import { sumOf } from "../src/files.ts"
import type { RuntimeNamed } from "../src/runtime.ts"
import { Computer, DATE, ended, given, HANDLER, LINK, MAKER, must, OLDER, olderFiles, Person, picture, place, put, quit, ran, REAL, standInRuntime, well } from "./kit.ts"

const at = place("appimage")
const runtime = standInRuntime(at)
const named: RuntimeNamed = { version: "20250101", sums: { x86_64: sumOf(readFileSync(runtime)) } }
/** A made-up app whose launcher says how it was started. */
function telling(name: string, version = "1.0.0") {
  const g = given(join(at, name), "linux", "x86_64", version)
  const launcher = join(g.app, "bin/nebrio-desktop")
  const c = put(join(at, name, "launcher.c"), `#include <stdio.h>
#include <stdlib.h>
int main(int n, char **a) { printf("%s\\n%s\\n%s\\n", "${version}", getenv("NEBRIO_DESKTOP_LAUNCHER"), getenv("NEBRIO_DESKTOP_APPDIR")); for (int i = 1; i < n; i++) puts(a[i]); return 7; }
`)
  must("gcc", ["-static", "-s", "-o", launcher, c])
  return g
}
const first = telling("first")
const made = buildAppImage({ ...first, runtime, named })

test("one file that starts the app from any folder and by any path, with its words as they were given and its answer", () => {
  assert.match(made, /\/nebrio-desktop-1\.0\.0-linux-x86_64\.AppImage$/)
  const tmp = join(at, "tmp one")
  mkdirSync(tmp)
  const by = (path: string, args: string[], cwd: string) => {
    const r = ran(path, args, { TMPDIR: tmp }, cwd)
    assert.equal(r.code, 7, r.out)
    return r.out.trimEnd().split("\n")
  }
  const words = ["nebrio://join#a b", "", "--hidden", "*"]
  const [version, launcher, folder, ...got] = by(made, words, at)
  assert.deepEqual([version, launcher, got], ["1.0.0", made, words])
  assert.ok(folder!.startsWith(join(tmp, ".mount_")))
  // A link to it: what starts it tomorrow is the file.
  mkdirSync(join(at, "a place"))
  symlinkSync(made, join(at, "a place/Nebrio"))
  assert.equal(by("./Nebrio", [], join(at, "a place"))[1], made)
})

test("unpacked by the one line it starts by the path that stays, also out of another AppImage's surroundings", () => {
  const app = join(at, "lib app")
  mkdirSync(join(app, "1.0.0"), { recursive: true })
  well(ran(made, ["--appimage-extract"], {}, join(app, "1.0.0")))
  renameSync(join(app, "1.0.0/squashfs-root"), join(app, "1.0.0/app"))
  symlinkSync("1.0.0/app", join(app, "current"))
  const started = join(app, "current/AppRun")
  const real = join(app, "1.0.0/app")
  for (const env of [{}, { APPIMAGE: "/elsewhere/Other.AppImage", APPDIR: "/elsewhere/mount" }, { APPIMAGE: "/elsewhere/Other.AppImage", APPDIR: at }] as Record<string, string>[]) {
    assert.deepEqual(ran(started, ["x"], env).out.trimEnd().split("\n"), ["1.0.0", started, real, "x"])
  }
  assert.deepEqual(ran("current/AppRun", [], {}, app).out.trimEnd().split("\n").slice(1), [started, real])
  // With no program of the system's at all: the page's words need none but a shell.
  assert.equal(ran(started, [], { PATH: "/nowhere" }).code, 7)
})

test("what lies in it: the app, its notices, its icon and an entry for whoever puts it into the menus", () => {
  const out = join(at, "looked at")
  must("unsquashfs", ["-no-progress", "-no-xattrs", "-offset", String(elfEnd(readFileSync(runtime))), "-dest", out, made])
  assert.deepEqual(readdirSync(out).sort(), [".DirIcon", "AppRun", "nebrio-desktop.desktop", "nebrio-desktop.png", "usr"])
  assert.equal(well(ran("desktop-file-validate", [join(out, "nebrio-desktop.desktop")])), "")
  const entry = readFileSync(join(out, "nebrio-desktop.desktop"), "utf8")
  assert.match(entry, /^Exec=AppRun %u$/m)
  assert.match(entry, /^MimeType=x-scheme-handler\/nebrio;$/m)
  assert.doesNotMatch(entry, /@|\/opt\//)
  assert.equal(readFileSync(join(out, "usr/lib/app/resources/notices/NOTICES"), "utf8"), "made up for nebrio-desktop-linux-x86_64-AppImage\n")
  assert.deepEqual(readFileSync(join(out, ".DirIcon")), readFileSync(join(REAL, "lib/nebrio-desktop.png")))
})

test("the same input gives the same file, and only the runtime that is named goes in", () => {
  const bytes = readFileSync(made)
  rmSync(made)
  assert.deepEqual(readFileSync(buildAppImage({ ...first, runtime, named })), bytes)
  rmSync(made)
  const other = join(at, "other-runtime")
  const wrong = (change: () => void, says: RegExp, n = named): void => {
    copyFileSync(runtime, other)
    change()
    assert.throws(() => buildAppImage({ ...first, runtime: other, named: n }), says)
  }
  wrong(() => {}, /isn't the runtime that runtime\.json names: it names none yet/, { version: "", sums: {} })
  wrong(() => {}, /isn't the runtime that runtime\.json names$/, { version: "1", sums: { x86_64: "0".repeat(64), arm64: named.sums.x86_64! } })
  wrong(() => appendFileSync(other, "x"), /something behind it already, or is cut/)
  wrong(() => writeFileSync(other, readFileSync(runtime).subarray(0, -40)), /is cut/)
  wrong(() => writeFileSync(other, "#!/bin/sh\n"), /isn't an AppImage runtime/)
  const bytes2 = readFileSync(runtime)
  wrong(() => writeFileSync(other, Buffer.concat([bytes2.subarray(0, 18), Buffer.from([183, 0]), bytes2.subarray(20)])), /is for arm64, and the app for x86_64/)
  assert.ok(!existsSync(made) && readdirSync(first.out).join() === "notices")
})

test("TS-30 TS-31 CS-6 T-6.6 T-9.7 the real app out of an AppImage: links are its own once it was started, a new file in its place keeps the keys, and without it they are the older app's again", async () => {
  const c = new Computer(join(at, "computer"))
  const me = await Person.at(join(at, "me"), c)
  const { home, env, eyes } = me
  after(() => ran("pkill", ["-KILL", "-f", join(at, "me/tmp/.mount_")]))
  for (const [f, text] of Object.entries(olderFiles(join(c.root, `opt/${OLDER.name}/bin/older`)))) put(join(c.root, f), text, text.startsWith("#!") ? 0o755 : 0o644)
  well(ran("update-desktop-database", [join(c.root, "usr/share/applications")]))
  well(ran("xdg-mime", ["default", OLDER.entry, HANDLER], env))
  const older = picture(join(c.root, "opt"))

  const g = { app: REAL, out: join(at, "real"), try: true, date: DATE, maintainer: MAKER, say: () => {} }
  const file = join(home, "Applications/Nebrio.AppImage")
  mkdirSync(join(home, "Applications"))
  const built = buildAppImage({ ...g, runtime, named })
  cpSync(built, file)
  chmodSync(file, 0o755)
  assert.equal(me.chosen(), OLDER.entry)
  const app = me.start(file, [])
  await eyes.shows("The link from that computer")
  assert.equal(me.chosen(), "nebrio-desktop-links.desktop")
  const entry = readFileSync(join(home, ".local/share/applications/nebrio-desktop-links.desktop"), "utf8")
  assert.match(entry, new RegExp(`^Exec=${file} %u$`, "m"), "the file, and not the folder of this one start")
  await ended(me.press(LINK))
  await eyes.shows("Did you ask for this pairing?")
  await quit(app)

  const kept = picture(join(home, ".local/share/nebrio-desktop"))
  rmSync(file)
  // In the bin or gone: the entry it left names a program that isn't there, and the system passes over it.
  assert.equal(me.chosen(), OLDER.entry)
  cpSync(built, file)
  assert.equal(me.chosen(), "nebrio-desktop-links.desktop")
  assert.deepEqual(picture(join(home, ".local/share/nebrio-desktop")), kept)
  rmSync(file)
  await ended(me.press("nebrio://join#older"))
  await eyes.until("opened by the older app", () => existsSync(join(home, "older-opened")), 20)
  assert.deepEqual(picture(join(c.root, "opt")), older)
})
