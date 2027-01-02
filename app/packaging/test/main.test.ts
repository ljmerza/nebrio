/** The program itself: its words, its answers, and what it says of packages nobody signed. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { given, HERE, must, place, ran, well } from "./kit.ts"
import { substitutes } from "./stand-ins.ts"

const at = place("main")
const tools = substitutes(at, "ditto", "codesign", "hdiutil", "candle.exe", "light.exe")
const go = (args: string[], env: Record<string, string> = {}) => ran(process.execPath, [join(HERE, "src/main.ts"), ...args], { PATH: `${tools.bin}:/usr/bin:/bin`, SOURCE_DATE_EPOCH: "1797152400", ...env })
const words = (g: ReturnType<typeof given>): string[] => ["--app", g.app, "--out", g.out, "--version-file", g.versionFile!, "--notices", g.notices!, "--gradle", g.gradle!]

test("called wrongly it answers 64 and makes nothing", () => {
  const g = given(join(at, "wrong"), "linux")
  for (const args of [[], ["zip", ...words(g)], ["deb"], ["deb", "--out", g.out], ["appimage", ...words(g)], ["deb", ...words(g), "more"], ["deb", "--what"], ["unsigned"], ["unsigned", "nebrio_1.0.0_arm64.deb"], ["constructor", ...words(g)]]) {
    assert.equal(go(args).code, 64, args.join(" "))
  }
  assert.equal(go(["deb", ...words(g)], { SOURCE_DATE_EPOCH: "yesterday" }).code, 64)
  assert.ok(!existsSync(g.out))
})

test("a release without somebody who looks after it is stopped and says who has to say; a try is made", () => {
  const g = given(join(at, "deb"), "linux")
  const r = go(["deb", ...words(g)])
  // The owner has named nobody yet; once they have, this package is made (package/maker.json).
  const named = (JSON.parse(readFileSync(join(HERE, "../../package/maker.json"), "utf8")) as { maintainer: string }).maintainer !== ""
  assert.equal(r.code, named ? 0 : 1)
  if (!named) assert.match(r.out, /maker\.json names nobody/)
  const tried = well(go(["deb", "--try", ...words(g)])).trim().split("\n").at(-1)!
  assert.equal(tried, join(g.out, "nebrio-desktop-1.0.0-try-linux-x86_64.deb"))
  assert.match(must("dpkg-deb", ["--contents", tried]), /2026-12-13/)
})

test("unsigned is said by name: by the build, and in the release's notes for each system with what a person can do", () => {
  const mac = given(join(at, "mac"), "mac", "arm64")
  const lines = well(go(["dmg", ...words(mac)])).trim().split("\n")
  assert.deepEqual(lines.slice(-2), [join(mac.out, "nebrio-desktop-1.0.0-mac-arm64.dmg"), "unsigned"])
  const windows = given(join(at, "windows"), "windows")
  assert.equal(well(go(["msi", "--try", ...words(windows)])).trim().split("\n").at(-1), "unsigned")
  const names = ["nebrio-desktop-1.0.0-mac-arm64.dmg", "nebrio-desktop-1.0.0-windows-x86_64.msi", "nebrio-desktop-1.0.0-linux-arm64.AppImage"]
  const said = well(go(["unsigned", ...names])).trim().split("\n")
  names.forEach((n, i) => assert.ok(said[i]!.startsWith(`${n}: `) && said[i]!.includes("SHA256SUMS"), said[i]))
  // The line to paste lets in the file whose sum is right, and touches nothing otherwise. (A Mac's two programs, stood in for.)
  const line = /and paste: (.+) If it answers OK/.exec(said[0]!)![1]!
  const own = join(at, "own-programs"), there = join(at, "downloads"), let_in = join(there, "let-in")
  for (const d of [own, there]) mkdirSync(d, { recursive: true })
  writeFileSync(join(own, "shasum"), '#!/bin/sh\n[ "$1 $2 $3" = "-a 256 -c" ] && exec sha256sum -c\n', { mode: 0o755 })
  writeFileSync(join(own, "xattr"), '#!/bin/sh\necho "$@" > let-in\n', { mode: 0o755 })
  const paste = () => spawnSync("sh", ["-c", line], { cwd: there, encoding: "utf8", env: { PATH: `${own}:${process.env.PATH}` } })
  writeFileSync(join(there, names[0]!), "the image")
  writeFileSync(join(there, "SHA256SUMS"), `${createHash("sha256").update("another").digest("hex")}  ${names[0]}\n`)
  assert.notEqual(paste().status, 0)
  assert.ok(!existsSync(let_in))
  writeFileSync(join(there, "SHA256SUMS"), `${"0".repeat(64)}  ${names[1]}\n${createHash("sha256").update("the image").digest("hex")}  ${names[0]}\n`)
  assert.equal(paste().status, 0)
  assert.equal(readFileSync(let_in, "utf8"), `-d com.apple.quarantine ${names[0]}\n`)
  assert.match(said[1]!, /Run anyway/)
  assert.deepEqual(readdirSync(mac.out).sort(), ["nebrio-desktop-1.0.0-mac-arm64.dmg", "notices"])
  // Its notices lie beside it, where the release takes them from.
  assert.deepEqual(readdirSync(join(mac.out, "notices/nebrio-desktop-mac-arm64")).sort(), ["NOTICES", "licences"])
})
