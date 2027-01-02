/**
 * Programs of other systems, as far as the packages use them, strict where the real ones are: `rpmbuild` and `rpm2cpio`; Apple's `ditto`, `codesign`, `xcrun`
 * and `hdiutil`; WiX's `candle.exe` and `light.exe`, and `signtool.exe`. Each writes down how it was called. What they hold true is written from the tools'
 * own manuals; only the build service can say whether the real ones agree.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { put } from "./kit.ts"

const HEAD = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path"), { execFileSync, spawnSync } = require("node:child_process"), { createHash } = require("node:crypto")
const me = path.basename(process.argv[1]), args = process.argv.slice(2), state = path.join(path.dirname(process.argv[1]), "../state")
fs.appendFileSync(path.join(state, "calls"), JSON.stringify([me, ...args]) + "\\n")
const fail = (why) => { console.error(me + ": " + why); process.exit(1) }
const after = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] }
const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => [path.join(d, f.name), ...(f.isDirectory() ? all(path.join(d, f.name)) : [])]).sort()
const sum = (b) => createHash("sha256").update(b).digest("hex")
`

const RPMBUILD = `
if (args[0] !== "-bb") fail("only binary packages")
const macros = { "%": "%" }
args.forEach((a, i) => { if (args[i - 1] === "--define") { const [name, ...value] = a.split(" "); macros[name] = value.join(" ") } })
macros._sourcedir = macros._topdir + "/SOURCES"
macros.buildroot = macros._topdir + "/BUILDROOT"
const expand = (s) => s.replace(/%%|%\\{(\\w+)\\}/g, (all, name) => all === "%%" ? "%" : macros[name] ?? fail("no macro " + name))
const parts = { "": [] }
let part = ""
for (const line of fs.readFileSync(args.at(-1), "utf8").split("\\n")) {
  const g = /^%global (\\w+) (.*)$/.exec(line)
  const s = /^%(description|install|files|post|postun)$/.exec(line)
  if (g) macros[g[1]] = g[2]
  else if (s) parts[part = s[1]] = []
  else if (/^%(?!defattr|dir)/.test(line)) fail("unknown: " + line)
  else parts[part].push(line)
}
const tags = parts[""].filter((l) => l.trim() && !l.startsWith("#")).map((l) => /^(\\w+): (\\S.*)$/.exec(l) ?? fail("no tag: " + l)).map((m) => [m[1], expand(m[2])])
for (const t of ["Name", "Version", "Release", "Summary", "License"]) if (tags.filter(([n]) => n === t).length !== 1) fail("one " + t + " is needed")
for (const [n, v] of tags) if (n === "Version" && v.includes("-")) fail("no - in a version")
fs.mkdirSync(macros.buildroot)
execFileSync("sh", ["-e", "-c", expand(parts.install.join("\\n"))])
const taken = new Set()
for (let l of parts.files.map(expand).filter((l) => l && !l.startsWith("#") && !l.startsWith("%defattr"))) {
  const alone = l.startsWith("%dir ")
  l = l.replace("%dir ", "")
  const at = macros.buildroot + l
  if (!/^\\/[^\\s*?[\\]{}]+$/.test(l) || !fs.lstatSync(at, { throwIfNoEntry: false })) fail("File not found: " + l)
  taken.add(at)
  if (!alone && fs.lstatSync(at).isDirectory()) all(at).forEach((f) => taken.add(f))
}
const left = all(macros.buildroot).filter((f) => !taken.has(f) && !fs.lstatSync(f).isDirectory())
if (left.length) fail("Installed (but unpackaged) file(s) found: " + left.join(" "))
const cpio = execFileSync("cpio", ["--create", "--format=newc", "--quiet", "--owner=0:0"], { cwd: macros.buildroot, input: [...taken].sort().map((f) => "." + f.slice(macros.buildroot.length)).join("\\n") + "\\n", maxBuffer: 1 << 28 })
fs.mkdirSync(macros._rpmdir)
fs.writeFileSync(path.join(macros._rpmdir, macros._rpmfilename), cpio)
fs.writeFileSync(path.join(state, "rpm.json"), JSON.stringify({ tags, macros, target: after("--target"), about: expand(parts.description.join("\\n")), post: expand(parts.post.join("\\n")), postun: expand(parts.postun.join("\\n")), epoch: process.env.SOURCE_DATE_EPOCH }))
`

/** Seals lie in the file's end or in the bundle's own place, as far as it matters here: they break when something is changed after them. */
const APPLE = `
const program = (f) => fs.lstatSync(f).isFile() && fs.readFileSync(f).subarray(0, 4).toString("hex") === "cffaedfe"
const SEAL = "\\nSEAL "
const sealOf = (f) => { const t = fs.readFileSync(f, "latin1"), i = t.lastIndexOf(SEAL); return i < 0 ? undefined : JSON.parse(t.slice(i + SEAL.length).split("\\n")[0]) }
const bundleSeal = (d) => path.join(d.endsWith(".app") ? path.join(d, "Contents") : path.join(d, "Contents"), "_CodeSignature/CodeResources")
const stapled = (d) => path.join(d, "Contents/CodeResources")
const hash = (d) => sum(all(d).filter((f) => f !== bundleSeal(d) && f !== stapled(d)).map((f) => { const s = fs.lstatSync(f); return f.slice(d.length) + " " + (s.isSymbolicLink() ? fs.readlinkSync(f) : s.isFile() ? sum(fs.readFileSync(f)) : "") }).join("\\n"))
const verify = (at) => {
  if (!fs.statSync(at).isDirectory()) return sealOf(at) ?? fail(at + ": code object is not signed at all")
  if (!fs.existsSync(bundleSeal(at))) fail(at + ": code object is not signed at all")
  const s = JSON.parse(fs.readFileSync(bundleSeal(at), "utf8"))
  if (s.hash !== hash(at)) fail(at + ": a sealed resource is missing or invalid")
  for (const f of all(at).filter(program)) if (sealOf(f)?.who !== s.who) fail(f + ": not signed by the same")
  return s
}
`
const DITTO = `
if (args[0] === "-c") { if (!args.includes("-k") || !args.includes("--keepParent")) fail("not so"); const [from, to] = args.slice(-2); execFileSync("tar", ["-cf", to, "-C", path.dirname(from), path.basename(from)]) }
else { if (args.length !== 2) fail("two folders"); fs.mkdirSync(args[1], { recursive: true }); execFileSync("cp", ["-a", args[0] + "/.", args[1]]) }
`
const CODESIGN = `${APPLE}
const at = args.at(-1)
if (args[0] === "--verify") { verify(at); process.exit(0) }
const who = after("--sign") ?? fail("no --sign")
if (who !== "-" && !fs.readFileSync(path.join(state, "keychain"), "utf8").split("\\n").includes(who)) fail(who + ": no identity found")
const seal = { who, hardened: after("--options") === "runtime", timed: args.includes("--timestamp"), rights: after("--entitlements") !== undefined }
if (seal.rights) execFileSync("python3", ["-c", "import plistlib,sys; plistlib.load(open(sys.argv[1],'rb'))", after("--entitlements")])
const sealFile = (f) => { const t = fs.readFileSync(f), i = /\\nSEAL [^\\n]*\\n$/.exec(t.toString("latin1"))?.index ?? -1; fs.writeFileSync(f, Buffer.concat([i < 0 ? t : t.subarray(0, i), Buffer.from(SEAL + JSON.stringify(seal) + "\\n")])) }
if (fs.statSync(at).isDirectory()) {
  const main = path.join(at, "Contents/MacOS", path.basename(at, ".app"))
  if (fs.existsSync(main)) sealFile(main)
  if (fs.existsSync(path.join(at, "Contents/runtime")) && !fs.existsSync(bundleSeal(path.join(at, "Contents/runtime")))) fail(at + ": nested code is not signed at all: Contents/runtime")
  for (const f of all(at).filter(program)) if (sealOf(f)?.who !== who) fail(f + ": code object is not signed at all, in " + at)
  fs.mkdirSync(path.dirname(bundleSeal(at)), { recursive: true })
  fs.writeFileSync(bundleSeal(at), JSON.stringify({ ...seal, hash: hash(at) }))
} else sealFile(at)
`
const XCRUN = `${APPLE}
const tickets = path.join(state, "tickets")
const known = () => fs.existsSync(tickets) ? fs.readFileSync(tickets, "utf8").split("\\n") : []
if (args[0] === "notarytool" && args[1] === "submit") {
  if (after("--keychain-profile") !== "nebrio-notary" || !args.includes("--wait")) fail("no profile, or not waited for")
  const at = args[2], inside = fs.mkdtempSync(path.join(state, "looked-at-"))
  execFileSync("tar", ["-xf", at, "-C", inside])
  const apps = fs.readdirSync(inside).filter((f) => f.endsWith(".app")).map((f) => path.join(inside, f))
  if (apps.length !== 1) fail("no app in it")
  const s = verify(apps[0])
  for (const x of [s, ...all(apps[0]).filter(program).map(sealOf)]) if (x.who === "-" || !x.hardened || !x.timed) fail("status: Invalid")
  fs.appendFileSync(tickets, (at.endsWith(".dmg") ? sum(fs.readFileSync(at)) : s.hash) + "\\n")
  fs.rmSync(inside, { recursive: true })
} else if (args[0] === "stapler" && args[1] === "staple") {
  const at = args[2]
  if (fs.statSync(at).isDirectory()) { if (!known().includes(verify(at).hash)) fail("no ticket"); fs.writeFileSync(stapled(at), "ticket\\n") }
  else { if (!known().includes(sum(fs.readFileSync(at)))) fail("no ticket"); fs.appendFileSync(at, "TICKET\\n") }
} else fail("unknown " + args[0])
`
const HDIUTIL = `
if (args[0] === "create") {
  const to = args.at(-1)
  if (fs.existsSync(to) || after("-format") !== "UDZO" || after("-fs") !== "HFS+") fail("not so")
  execFileSync("tar", ["-cf", to, "-C", after("-srcfolder"), "."])
  fs.writeFileSync(path.join(state, "volume"), after("-volname"))
} else if (args[0] === "attach") {
  const at = after("-mountpoint")
  if (!args.includes("-readonly") || !fs.existsSync(at)) fail("not so")
  execFileSync("tar", ["-xf", args.at(-1), "-C", at])
  fs.writeFileSync(path.join(state, "mounted"), at)
} else if (args[0] === "detach") {
  if (fs.readFileSync(path.join(state, "mounted"), "utf8") !== args.at(-1)) fail("not mounted")
  for (const f of fs.readdirSync(args.at(-1))) fs.rmSync(path.join(args.at(-1), f), { recursive: true })
  fs.rmSync(path.join(state, "mounted"))
} else fail("unknown " + args[0])
`

/** Reads the source with a real XML reader into plain objects, and holds it against the rules of Windows Installer that `light` holds it against. */
const CANDLE = `
const out = after("-out"), source = args.at(-1)
if (after("-arch") !== "x64") fail("-arch")
fs.writeFileSync(out, execFileSync("python3", ["-c", \`
import sys, json, xml.etree.ElementTree as E
def node(e): return {"tag": e.tag.split("}")[1], "at": dict(e.attrib), "text": (e.text or "").strip(), "in": [node(c) for c in e]}
r = E.parse(sys.argv[1]).getroot()
assert r.tag == "{http://schemas.microsoft.com/wix/2006/wi}Wix"
print(json.dumps(node(r)))
\`, source]))
`
const LIGHT = `
if (after("-out") === undefined || !args.includes("-spdb")) fail("not so")
const wix = JSON.parse(fs.readFileSync(args.at(-1), "utf8"))
const flat = (n) => [n, ...n.in.flatMap(flat)]
const nodes = flat(wix), of = (tag) => nodes.filter((n) => n.tag === tag)
const ids = nodes.filter((n) => !n.tag.endsWith("Ref") && n.at.Id && n.at.Id !== "*").map((n) => [["Directory", "Component", "File", "CustomAction", "Property", "Icon"].includes(n.tag) ? n.tag : "other", n.at.Id])
for (const [tag, id] of ids) {
  if (!/^[A-Za-z_][\\w.]{0,71}$/.test(id)) fail("LGHT0014: not an identifier: " + id)
  if (ids.filter(([t, i]) => t === tag && i === id).length > 1) fail("LGHT0091: duplicate symbol " + id)
}
const refs = of("ComponentRef").map((n) => n.at.Id)
const guids = of("Component").map((c) => c.at.Guid)
if (new Set(guids).size !== guids.length || guids.some((g) => !/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(g))) fail("ICE08: a GUID twice, or none")
const files = {}
const dirs = (n, below, person) => {
  for (const c of n.in) {
    if (c.tag === "Directory") { const inPerson = person || c.at.Id === "LocalAppDataFolder"; dirs(c, c.at.Id === "TARGETDIR" ? below : below + (c.at.Name ?? c.at.Id) + "/", inPerson); if (inPerson && c.at.Id !== "LocalAppDataFolder" && !of("RemoveFolder").some((r) => (r.at.Directory ?? "") === c.at.Id || c.in.some((k) => k.tag === "Component" && k.in.includes(r) && !r.at.Directory))) fail("ICE64: the folder " + c.at.Id + " is in the person's profile and isn't taken out") }
    else if (c.tag === "Component") {
      if (!refs.includes(c.at.Id)) fail("ICE21: component " + c.at.Id + " isn't in a feature")
      const keys = c.in.filter((k) => k.at.KeyPath === "yes")
      if (keys.length !== 1 || keys[0].tag !== "RegistryValue" || keys[0].at.Root !== "HKCU") fail("ICE38: " + c.at.Id + " has to be known by a value in HKCU")
      for (const f of c.in.filter((k) => k.tag === "File")) {
        const at = f.at.Source.replaceAll("$$", "$")
        if (!fs.existsSync(at)) fail("LGHT0103: the system cannot find the file " + at)
        const to = below + f.at.Name
        if (files[to]) fail("ICE30: " + to + " twice")
        files[to] = { id: f.at.Id, bytes: fs.readFileSync(at).toString("base64") }
      }
    }
  }
}
of("Product").forEach((p) => dirs(p, "", false))
for (const c of of("CustomAction")) if (!of("File").some((f) => f.at.Id === c.at.FileKey)) fail("LGHT0094: unresolved " + c.at.FileKey)
for (const i of of("Icon")) if (!fs.existsSync(i.at.SourceFile.replaceAll("$$", "$"))) fail("no icon")
fs.writeFileSync(after("-out"), JSON.stringify({ product: of("Product")[0].at, wix, files }))
`
const SIGNTOOL = `
const at = args.at(-1), text = fs.readFileSync(at, "latin1")
if (args[0] === "verify") { if (!args.includes("/pa") || !text.includes("\\nSIGNED ")) fail("No signature found."); process.exit(0) }
if (args[0] !== "sign" || after("/sha1") !== "C0FFEE" || after("/fd") !== "SHA256" || after("/td") !== "SHA256" || !/^https?:/.test(after("/tr"))) fail("not so")
fs.appendFileSync(at, "\\nSIGNED ")
`

const PROGRAMS: Record<string, string> = {
  rpmbuild: RPMBUILD, rpm2cpio: `process.stdout.write(fs.readFileSync(args[0]))`,
  ditto: DITTO, codesign: CODESIGN, xcrun: XCRUN, hdiutil: HDIUTIL, "candle.exe": CANDLE, "light.exe": LIGHT, "signtool.exe": SIGNTOOL,
}

export interface Substitutes { bin: string; state: string; calls: () => string[][]; read: (name: string) => string }

/** Puts them on this test's own PATH, before all others. */
export function substitutes(at: string, ...names: string[]): Substitutes {
  const [bin, state] = [join(at, "stand-ins/bin"), join(at, "stand-ins/state")]
  mkdirSync(state, { recursive: true })
  put(join(state, "keychain"), "Developer ID Application: Priya Larkspur (A1B2C3D4E5)\n")
  put(join(at, "stand-ins/package.json"), '{ "type": "commonjs" }\n')
  for (const n of names) put(join(bin, n), HEAD + PROGRAMS[n]!, 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  const read = (name: string): string => (existsSync(join(state, name)) ? readFileSync(join(state, name), "utf8") : "")
  return { bin, state, read, calls: () => read("calls").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) }
}
