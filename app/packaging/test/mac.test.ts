/** The Mac's disk image, on stand-ins for Apple's tools (stand-ins.ts): the order of seals, the notary's look, and what an unsigned one says. */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { buildMac } from "../src/mac.ts"
import { given, machO, must, place, put } from "./kit.ts"
import { substitutes } from "./stand-ins.ts"

const at = place("mac")
const tools = substitutes(at, "ditto", "codesign", "xcrun", "hdiutil")
const KEYS = { NEBRIO_MAC_PROGRAM_KEY: "Developer ID Application: Priya Larkspur (A1B2C3D4E5)", NEBRIO_MAC_NOTARY: "nebrio-notary" }

function opened(dmg: string, name: string): string {
  const to = join(at, name)
  mkdirSync(to)
  must("tar", ["-xf", dmg, "-C", to])
  return to
}
function app(name: string, processor: "arm64" | "x86_64" = "arm64") {
  const g = given(join(at, name), "mac", processor)
  put(join(g.app, "Contents/runtime/Contents/MacOS/libjli.dylib"), machO(processor), 0o755)
  put(join(g.app, "Contents/app/libskiko-macos.dylib"), machO(processor))
  symlinkSync("LICENSE", join(g.app, "Contents/runtime/Contents/Home/legal/java.desktop/COPYRIGHT"))
  return g
}

test("unsigned: sealed without a name so that it starts, and said by name before anything is opened", () => {
  const made = buildMac(app("plain"), {})
  assert.match(made.file, /\/nebrio-desktop-1\.0\.0-mac-arm64\.dmg$/)
  assert.equal(made.signed, false)
  assert.equal(tools.read("volume"), "Nebrio 1.0.0")
  const disk = opened(made.file, "plain-disk")
  assert.deepEqual(readdirSync(disk).sort(), ["Applications", "Nebrio.app", "Opening Nebrio on this Mac.txt"])
  assert.equal(readlinkSync(join(disk, "Applications")), "/Applications")
  const page = readFileSync(join(disk, "Opening Nebrio on this Mac.txt"), "utf8")
  assert.match(page, /^nebrio-desktop-1\.0\.0-mac-arm64\.dmg: Apple hasn't signed it/)
  assert.match(page, /shasum -a 256 -c && xattr -d com\.apple\.quarantine 'nebrio-desktop-1\.0\.0-mac-arm64\.dmg'/)
  assert.match(page, /SHA256SUMS/)
  assert.match(page, /drag Nebrio onto Applications: it is started from there/)
  assert.equal(readFileSync(join(disk, "Nebrio.app/Contents/app/resources/notices/NOTICES"), "utf8"), "made up for nebrio-desktop-mac-arm64\n")
  assert.equal(readlinkSync(join(disk, "Nebrio.app/Contents/runtime/Contents/Home/legal/java.desktop/COPYRIGHT")), "LICENSE")
  assert.ok(!tools.calls().some(([p]) => p === "xcrun"))
  assert.equal(tools.read("mounted"), "", "nothing stays mounted")
})

test("signed: from the inside out, hardened and timed, looked at by the notary, and its answer on the app and on the image", () => {
  const made = buildMac(app("keys", "x86_64"), KEYS)
  assert.equal(made.signed, true)
  assert.match(made.file, /-mac-x86_64\.dmg$/)
  const disk = opened(made.file, "keys-disk")
  assert.deepEqual(readdirSync(disk).sort(), ["Applications", "Nebrio.app"])
  assert.ok(existsSync(join(disk, "Nebrio.app/Contents/CodeResources")), "the notary's answer is on the app")
  assert.match(readFileSync(made.file, "latin1").slice(-300), /SEAL .*A1B2C3D4E5.*\nTICKET\n$/)
  must("codesign", ["--verify", "--deep", "--strict", join(disk, "Nebrio.app")])
})

test("half the keys, a key that isn't there, or a notary that says no: nothing is made", () => {
  const g = app("no")
  const { NEBRIO_MAC_NOTARY: _, ...half } = KEYS
  assert.throws(() => buildMac(g, half), /both NEBRIO_MAC_PROGRAM_KEY and NEBRIO_MAC_NOTARY, or neither/)
  assert.throws(() => buildMac(g, { ...KEYS, NEBRIO_MAC_PROGRAM_KEY: "Nobody" }), /codesign failed: .*no identity found/)
  assert.throws(() => buildMac(g, { ...KEYS, NEBRIO_MAC_NOTARY: "other" }), /xcrun failed/)
  assert.deepEqual(existsSync(g.out) ? readdirSync(g.out) : [], [])
  assert.throws(() => buildMac(given(join(at, "linux"), "linux"), {}), /isn't the app as Gradle builds it for mac/)
})

test("the rights it asks for are those the app needs, and no more", () => {
  const rights = readFileSync(new URL("../mac/entitlements.plist", import.meta.url), "utf8")
  assert.deepEqual([...rights.matchAll(/<key>([^<]+)<\/key><true\/>/g)].map((m) => m[1]), [
    "com.apple.security.cs.allow-jit", "com.apple.security.cs.allow-unsigned-executable-memory", "com.apple.security.cs.disable-library-validation", "com.apple.security.device.audio-input",
  ])
})
