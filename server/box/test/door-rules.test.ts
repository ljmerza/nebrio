/** What the door goes by: names and lists, what is counted and how it is shown, the endings, git's wants. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { choicesAtFirst } from "../../storage/src/stores/isolated-choices.ts"
import { Counter, NAMES_MAX } from "../src/door/counter.ts"
import { anybodyCanPut, describePlace, oddName, parsePlace, placeFor, placeProblem } from "../src/door/places.ts"
import { Addresses, byNumber, liesHere, thisComputer } from "../src/door/addresses.ts"
import { Endings } from "../src/door/endings.ts"
import { onlyWants, toolEnv } from "../src/door/registries.ts"
import { makerAt } from "../src/door/maker.ts"
import { SAYS } from "../src/words.ts"
import { sample } from "./helpers/samples.ts"
import { SCRATCH } from "./helpers/work.ts"

const counter = (before: string[] = [], mine: string[] = []) => new Counter({ odd: (n) => oddName(n, mine), before: (n) => before.includes(n) })

test("TS-70: 5,000 made-up names can't push the unusual out of sight, and all are counted", () => {
  const c = counter(["old.example"])
  const real = c.through("place", "old.example")
  real.sent(10_000_001)
  real.got(10)
  for (let i = 0; i < 5000; i++) c.refused("place", `n${i}.made-up.example`, "not_on_list")
  for (let i = 0; i < 12; i++) c.refused("place", "again.example", "not_on_list")
  const r = c.reached(7)
  assert.equal(r.placesTotal, 5002)
  assert.equal(r.refusedTimes, 5012)
  assert.equal(r.places.length, 50)
  assert.deepEqual([r.places[0]!.name.text, r.places[0]!.unusual], ["old.example", ["much_sent"]])
  assert.deepEqual([r.places[1]!.name.text, r.places[1]!.unusual], ["again.example", ["often_refused"]])
  assert.equal(r.sentBytes, 10_000_001)
  assert.equal(r.complete, true)
})

test("TS-70: the unusual stands first, and in both parts the most sent", () => {
  const c = counter(["big.example", "small.example"])
  c.through("maker", "api.anthropic.com").sent(9_000_000)
  c.through("place", "small.example").sent(10)
  c.through("place", "big.example").sent(400)
  for (let i = 0; i < 12; i++) c.refused("place", "again.example", "not_on_list")
  c.through("place", "new.example").sent(300)
  c.through("address", "203.0.113.7").sent(500)
  assert.deepEqual(c.reached(0).places.map((p) => [p.name.text, p.unusual.length > 0]), [
    ["203.0.113.7", true], ["new.example", true], ["again.example", true], ["api.anthropic.com", false], ["big.example", false], ["small.example", false],
  ])
})

test("TS-49: a letter that only looks like another stands there as its number, as the contract shows it", () => {
  const want = sample("session_changed~places-at-work").session.sealed.reached.places.find((p: any) => p.name.cleaned).name
  assert.equal(want.text, "docs.pyth⟨U+043E⟩n.org")
  const c = counter()
  c.refused("place", "docs.pyth\u043en.org", "not_on_list")
  c.tried("address", "docs.pyth\u043en.org")
  c.tried("address", "exfil.ex\u200bample.org")
  assert.deepEqual(c.reached(0).places[0]!.name, want)
  assert.deepEqual(c.triedNow().places.map((p) => [p.name.text, p.name.cleaned]), [["docs.pyth⟨U+043E⟩n.org", true], ["exfil.ex⟨U+200B⟩ample.org", true]])
})

test("TS-70: past the most names kept the count goes on and says it isn't the whole", () => {
  const c = counter()
  for (let i = 0; i < NAMES_MAX + 3; i++) c.refused("place", `n${i}.example`, "not_on_list")
  const r = c.reached(0)
  assert.equal(r.placesTotal, NAMES_MAX + 3)
  assert.equal(r.refusedTimes, NAMES_MAX + 3)
  assert.equal(r.complete, false)
})

test("TS-49 TS-70: a name can't pass for Nebrio's words, hold a link or a key, or for a site it isn't", () => {
  const c = counter([], ["docs.python.org"])
  c.refused("place", "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789.example", "not_on_list")
  c.refused("place", "https://nebrio-says-open.example/now?x#y", "not_on_list")
  c.refused("place", "docs\u202egro.nohtyp", "not_on_list")
  c.tried("address", "https://nebrio-says-open.example/\u001b[31mopen")
  const names = c.reached(0).places.map((p) => p.name.text)
  assert.ok(!names.some((n) => /:\/\/|[/?#\u202e\u001b]/.test(n)), names.join(" | "))
  assert.ok(!names.some((n) => n.includes("abcdefghijklmnopqrstuvwxyz")))
  assert.ok(!/:\/\/|\u001b/.test(c.triedNow().places[0]!.name.text))
  for (const odd of ["d\u043ecs.python.org", "xn--dcs-0cd.python.org", "docs.python.org.magpie.example", "g1thub.com", "registry.nprnjs.org"]) assert.ok(oddName(odd, ["docs.python.org"]), odd)
  for (const plain of ["docs.python.org", "github.com", "api.github.com", "example.org"]) assert.ok(!oddName(plain, ["docs.python.org"]), plain)
})

test("TS-49: twenty of what it tried are shown, the most tried first", () => {
  const c = counter()
  for (let i = 0; i < 30; i++) for (let n = 0; n <= i; n++) c.tried("address", `t${i}.example`)
  const t = c.triedNow()
  assert.equal(t.places.length, 20)
  assert.equal(t.places[0]!.name.text, "t29.example")
  assert.equal(t.times, 465)
})

test("a count is taken up again after a restart, and one that can't be read says that it isn't whole", () => {
  const c = counter()
  c.through("place", "a.example").sent(5)
  c.refused("maker", "api.anthropic.com", "makers_web")
  c.tried("address", "b.example")
  const again = new Counter({ odd: () => false, before: () => false }, JSON.parse(JSON.stringify(c.save())))
  assert.deepEqual(again.reached(1), c.reached(1))
  assert.deepEqual(again.triedNow(), c.triedNow())
  assert.deepEqual(again.names(), ["a.example"])
  assert.equal(new Counter({ odd: () => false, before: () => false }, "broken").reached(0).complete, false)
})

test("TS-58 TS-59: a place says what is true of it: others at its address, anybody's data, many names", () => {
  assert.deepEqual(describePlace("pastebin.com"), { name: "pastebin.com", how: "open", warns: ["anybody_can_put"] })
  assert.deepEqual(describePlace("docs.example.org", ["104.16.3.3"])!.warns, ["shared_address"])
  assert.deepEqual(describePlace("*.example.org")!.warns, ["many_names"])
  assert.ok(anybodyCanPut("someone.github.io") && anybodyCanPut("raw.githubusercontent.com"))
  assert.ok(!anybodyCanPut("docs.python.org"))
  for (const l of choicesAtFirst().lists) {
    assert.equal(l.agentsMay, false)
    for (const p of l.places) assert.equal(describePlace(p.name)!.how, "fetch_only", p.name)
  }
  assert.equal(describePlace("registry.npmjs.org:8443")!.how, "open", "only at its own port is it known")
})

test("TS-60 TS-61: what stands on a list is a name, and `*.` only before what one owner holds", () => {
  for (const n of ["80.0.0.9", "0x50000009", "80.9", "[2a0c::50:9]", "d\u043ecs.python.org", "Docs.python.org", "https://a.example", "a.example/x", "localhost", "", "*"]) assert.equal(placeProblem(n, true), "not_a_name", n)
  for (const n of ["*.co.uk", "*.github.io", "*.s3.amazonaws.com", "*.com", "*.tokyo.jp", "*.foo.ck", "*.workers.dev"]) assert.ok(placeProblem(n, true), n)
  assert.equal(placeProblem("*.example.org", true), null)
  assert.equal(placeProblem("*.example.org", false), "not_a_name")
  assert.deepEqual(parsePlace("ssh.example.org:22"), { host: "ssh.example.org", port: 22, many: false })
  const reach = [{ name: "*.example.org", how: "open" as const }]
  assert.ok(placeFor(reach, "a.b.example.org", 443))
  for (const n of ["evilexample.org", "example.org", ".example.org", "example.org.magpie.example"]) assert.equal(placeFor(reach, n, 443), null, n)
  const whole = new Endings("// ===BEGIN ICANN DOMAINS===\ncom\n*.ck\n!www.ck\n// ===BEGIN PRIVATE DOMAINS===\ngithub.io\n// ===END PRIVATE DOMAINS===")
  assert.ok(whole.open("foo.ck") && whole.open("github.io") && !whole.open("www.ck") && !whole.open("tokyo.jp"))
})

test("TS-57 TS-60: every way of writing an address is that address", () => {
  const j = new Addresses({ own: ["192.168.6.7"], homePublic: [] })
  for (const a of ["::ffff:192.168.6.7", "::ffff:c0a8:607", "64:ff9b::c0a8:607", "2002:c0a8:607::1", "::192.168.6.7", "::1", "0.0.0.0", "127.7.40.2", "64:ff9b:1::a00:1"]) assert.equal(j.points(a), "this_computer", a)
  for (const a of ["::ffff:192.168.44.8", "172.16.0.1", "198.18.0.1", "255.255.255.255", "ff02::1", "2001:db8::1", "4000::1", "not an address"]) assert.equal(j.points(a), "private", a)
  assert.equal(j.points("10.61.1.1"), "home")
  assert.equal(j.points("2a0c::50:9"), "public")
  for (const w of ["0x7f.1", "017700000001", "2130706433", "127.1", "[::ffff:127.0.0.1]"]) assert.equal(new Addresses({ own: [], homePublic: [] }).points(byNumber(w)!), "this_computer", w)
  for (const n of ["example.org", "80.0.0.9.example", "256.80.0.0.9", "08.example"]) assert.equal(byNumber(n), null, n)
  assert.ok(thisComputer()!.includes("127.0.0.0/8"))
})

test("TS-59: git's one POST holds which commits are wanted and nothing else", () => {
  const l = (s: string) => `${(s.length + 4).toString(16).padStart(4, "0")}${s}`
  const id = "0123456789abcdef0123456789abcdef01234567"
  assert.ok(onlyWants(Buffer.from(`${l("command=fetch")}${l("agent=git/2.47.3")}${l("object-format=sha1")}0001${l("thin-pack")}${l("ofs-delta")}${l(`want ${id}\n`)}${l(`have ${id}\n`)}${l("done\n")}0000`)))
  assert.ok(onlyWants(Buffer.from(`${l("command=ls-refs\n")}0001${l("peel\n")}${l("ref-prefix refs/heads/\n")}0000`)))
  for (const bad of ["", "0000secret", l("my secret words"), l("command=push"), `${l("done\n")}ffff`, "zzzz", l(`want ${id}\nsecret`)]) assert.ok(!onlyWants(Buffer.from(bad)), JSON.stringify(bad))
})

test("the session's tools are pointed at the porch, and a provider without encryption isn't served", () => {
  const env = toolEnv(new Map([["registry.npmjs.org", 63280], ["pypi.org", 63281], ["github.com", 63282]]), { host: "github.com", path: "o/r" })
  assert.equal(env.npm_config_registry, "http://127.0.0.1:63280/")
  assert.equal(env.PIP_INDEX_URL, "http://127.0.0.1:63281/simple/")
  assert.equal(env.GIT_CONFIG_VALUE_0, "https://github.com/")
  assert.equal(makerAt("http://model.example"), null)
  assert.equal(makerAt("https://u:p@model.example"), null)
  assert.deepEqual(makerAt("https://model.example:8443/api/"), { host: "model.example", port: 8443, prefix: "/api" })
  assert.match(SAYS.door.refused("maker_only", "no_internet"), /Don't try again/)
})

test("which networks lie on this computer is asked of the system, not told by a name", (t) => {
  const at = fs.mkdtempSync(path.join(SCRATCH, "net-"))
  t.after(() => fs.rmSync(at, { recursive: true, force: true }))
  const card = (name: string, more: Record<string, string> = {}, folders: string[] = []): void => {
    for (const dir of ["", ...folders]) fs.mkdirSync(path.join(at, name, dir), { recursive: true })
    for (const [file, says] of Object.entries({ type: "1\n", uevent: `INTERFACE=${name}\n`, ...more })) fs.writeFileSync(path.join(at, name, file), says)
  }
  card("wlp3s0", { uevent: "DEVTYPE=wlan\n" }, ["device"])
  card("eno1", {}, ["device"])
  card("vethd1")
  card("pears0", { uevent: "DEVTYPE=bridge\n" }, ["brif/vethd1"])
  card("tapm1", { tun_flags: "0x1002\n" })
  card("machines", { uevent: "DEVTYPE=bridge\n" }, ["brif/tapm1"])
  card("empty9", { uevent: "DEVTYPE=bridge\n" }, ["brif"])
  card("house", { uevent: "DEVTYPE=bridge\n" }, ["brif/eno1", "brif/tapm1"])
  card("office", { type: "65534\n", uevent: "DEVTYPE=wireguard\n" })
  card("overlay", { uevent: "DEVTYPE=vxlan\n" })
  card("spans", { uevent: "DEVTYPE=bridge\n" }, ["brif/overlay"])
  card("upstairs", { uevent: "DEVTYPE=vlan\n" }, ["lower_eno1"])
  card("beside", {}, ["lower_eno1"])
  const here = ["pears0", "machines", "empty9", "vethd1", "not-there"]
  const away = ["wlp3s0", "eno1", "tapm1", "house", "office", "overlay", "spans", "upstairs", "beside"]
  for (const n of here) assert.equal(liesHere(n, at), true, n)
  for (const n of away) assert.equal(liesHere(n, at), false, n)
  const one = (address: string, bits: number) => [{ address, cidr: `${address}/${bits}`, family: "IPv4", internal: false, mac: "", netmask: "" }] as never
  assert.deepEqual(thisComputer(() => ({ house: one("192.168.214.10", 24), pears0: one("10.61.0.1", 16) }), at), ["127.0.0.0/8", "::1", "192.168.214.10", "10.61.0.1", "10.61.0.1/16"])
})
