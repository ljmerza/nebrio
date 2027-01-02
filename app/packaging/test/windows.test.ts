/** The Windows installer: its source held against the rules, built and signed on stand-ins for WiX and signtool (stand-ins.ts), and run on a made-up Windows. */
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { filesIn } from "../src/files.ts"
import { buildMsi, guid, wxs } from "../src/msi.ts"
import { UPGRADE_CODE } from "../src/numbers.ts"
import { given, place } from "./kit.ts"
import { substitutes } from "./stand-ins.ts"
import { holds, MadeUpWindows } from "./systems.ts"

const at = place("windows")
const tools = substitutes(at, "candle.exe", "light.exe", "signtool.exe")
delete process.env.WIX
const KEYS = { NEBRIO_WINDOWS_KEY: "C0FFEE", NEBRIO_WINDOWS_TIME: "http://time.example/stamp" }
interface Opened { product: Record<string, string>; files: Record<string, { id: string; bytes: string }> }
const open = (file: string): Opened => JSON.parse(readFileSync(file, "utf8").split("\nSIGNED")[0]!) as Opened

const first = given(join(at, "first"), "windows")
const made = buildMsi(first, {})

test("every file of the app once, below the person's own programs, with its notices; its name, version and maker", () => {
  assert.match(made.file, /\/nebrio-desktop-1\.0\.0-windows-x86_64\.msi$/)
  assert.equal(made.signed, false)
  const { product, files } = open(made.file)
  assert.deepEqual([product.Name, product.Version, product.Manufacturer, product.UpgradeCode, product.Id], ["Nebrio", "1.0.0", "Priya Larkspur", UPGRADE_CODE.toUpperCase(), "*"])
  const app = "LocalAppDataFolder/Programs/Nebrio/"
  assert.deepEqual(Object.keys(files).sort(), [...filesIn(first.app), "app/resources/notices/NOTICES", "app/resources/notices/licences/a.txt"].map((f) => app + f).sort())
  for (const f of filesIn(first.app)) assert.deepEqual(Buffer.from(files[app + f]!.bytes, "base64"), readFileSync(join(first.app, f)), f)
})

test("what stays the same from version to version, and names that mean something to XML or WiX", () => {
  const of = (version: string, files: string[]): string => wxs({ version, maker: 'A & "B" <C>', folder: "C:/x $y", files })
  const one = of("1.0.0", ["Nebrio.exe", "app/a.jar"])
  const two = of("1.1.0", ["Nebrio.exe", "app/a.jar", "app/b & c$(d).jar", "z/z.txt"])
  const guids = (s: string): string[] => [...s.matchAll(/Component Id="([^"]+)" Guid="([^"]+)"/g)].map((m) => m[2]!)
  assert.ok(guids(one).length === 3 && guids(one).every((g) => guids(two).includes(g)))
  assert.equal(guid("app"), guid("app"))
  assert.notEqual(guid("app"), guid("App"))
  assert.match(guid("app"), /^[0-9A-F]{8}-[0-9A-F]{4}-5[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/)
  assert.match(two, /Source="C:\\x \$\$y\\app\\b &amp; c\$\$\(d\)\.jar"/)
  assert.match(two, /Manufacturer="A &amp; &quot;B&quot; &lt;C&gt;"/)
  assert.throws(() => of("1.0.0", ["app/a.jar"]), /has no Nebrio\.exe/)
})

test("it asks for no administrator, and starts nothing but the app itself, for the links", () => {
  const s = wxs({ version: "1.0.0", maker: "x", folder: "x", files: ["Nebrio.exe"] })
  assert.match(s, /InstallScope="perUser"/)
  assert.deepEqual([...s.matchAll(/ExeCommand="([^"]*)"/g)].map((m) => m[1]), ["--take-links", "--leave"])
  assert.equal([...s.matchAll(/<CustomAction /g)].length, [...s.matchAll(/Impersonate="yes" Return="ignore"/g)].length)
  assert.doesNotMatch(s, /HKLM|ProgramFiles|RegistrySearch|util:|ServiceInstall/)
})

test("signed: the app and the installer, with the time; half the keys or another processor make nothing", () => {
  const g = given(join(at, "signed"), "windows")
  const signed = buildMsi(g, KEYS)
  assert.equal(signed.signed, true)
  assert.match(readFileSync(signed.file, "latin1"), /\nSIGNED $/)
  assert.match(Buffer.from(open(signed.file).files["LocalAppDataFolder/Programs/Nebrio/Nebrio.exe"]!.bytes, "base64").toString("latin1"), /\nSIGNED $/)
  assert.ok(tools.calls().some(([p, what]) => p === "signtool.exe" && what === "verify"))
  const h = given(join(at, "half"), "windows")
  assert.throws(() => buildMsi(h, { NEBRIO_WINDOWS_KEY: "C0FFEE" }), /both NEBRIO_WINDOWS_KEY and NEBRIO_WINDOWS_TIME, or neither/)
  assert.throws(() => buildMsi(h, { ...KEYS, NEBRIO_WINDOWS_KEY: "BAD" }), /signtool\.exe failed/)
  assert.throws(() => buildMsi(given(join(at, "arm"), "windows", "arm64"), {}), /for x86_64 alone/)
  assert.deepEqual(existsSync(h.out) ? readdirSync(h.out) : [], [])
})

test("the links: taken when it comes, kept over an update, given back when it goes, and an older version doesn't go over a newer", () => {
  const newer = buildMsi(given(join(at, "newer"), "windows", "x86_64", "1.1.0"), {})
  const w = new MadeUpWindows(join(at, "local"))
  const KEY = "HKCU\\Software\\Classes\\nebrio\\shell\\open\\command\\"
  w.registry.set(KEY, "older")
  assert.equal(w.run("msiexec.exe", ["/i", made.file]).code, 0)
  assert.match(w.registry.get(KEY)!, /Programs\\Nebrio\\Nebrio\.exe" "%1"$/)
  assert.equal(w.registry.get("before"), "older")
  w.registry.set("starts with the computer", "yes")
  assert.equal(w.run("msiexec.exe", ["/i", newer.file]).code, 0)
  assert.equal(w.registry.get("before"), "older", "an update isn't a removal")
  assert.equal(w.registry.get("starts with the computer"), "yes")
  assert.notEqual(w.run("msiexec.exe", ["/i", made.file]).code, 0)
  assert.equal(w.run("msiexec.exe", ["/x", newer.file]).code, 0)
  assert.equal(w.registry.get(KEY), "older")
  assert.ok(!w.registry.has("starts with the computer"))
  assert.ok(!existsSync(join(at, "local/Programs/Nebrio")))
  assert.deepEqual([holds("NOT REMOVE", {}), holds("NOT REMOVE", { REMOVE: "ALL" }), holds('REMOVE~="ALL" AND NOT UPGRADINGPRODUCTCODE', { REMOVE: "all" })], [true, false, true])
})
