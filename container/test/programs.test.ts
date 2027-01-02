/** What runs beside the server in a container, each by itself: getting the volume ready, giving the address, looking whether it is well. */
import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { giveAddress, phoneAddress, STARTS_WITHIN_MS } from "../address.ts"
import { health } from "../healthy.ts"
import type { Told } from "../own.ts"
import { mountPoints, prepare, SILENT_MS, type Inputs } from "../prepare.ts"
import { read } from "./kit/recipe.ts"
import { folder, TREE } from "./kit/tree.ts"

const LIMIT = { timeout: 180_000 }
/** Nobody can write in the folder while `run` runs. */
async function shut(at: string, run: () => Promise<void>): Promise<void> {
  chmodSync(at, 0o500)
  try {
    await run()
  } finally {
    chmodSync(at, 0o700)
  }
}
const mount = (...at: string[]): string => at.map((p) => `36 35 98:0 /x ${p} rw,noatime master:1 - ext4 /dev/root rw\n`).join("")

function volume(t: TestContext, more: Partial<Inputs> = {}): Inputs & { said: string[] } {
  const at = folder(t)
  const data = path.join(at, "data")
  mkdirSync(path.join(data, "state"), { recursive: true })
  const said: string[] = []
  let now = 1_800_000_000_000
  return { data, state: path.join(data, "state"), home: path.join(data, "home"), projects: path.join(at, "projects"), ports: "", uid: 1000, host: "kettle", alone: true, mounts: mount(data), say: (w) => void said.push(w), now: () => now, wait: async (ms) => void (now += ms), said, ...more }
}

// ---- the volume
test("mount points are read with their blanks", () => {
  assert.deepEqual([...mountPoints(mount("/data", "/my\\040folder"))], ["/data", "/my folder"])
})

test("a new volume gets a home and a folder for projects that only its user can open, and no key", LIMIT, async (t) => {
  const v = volume(t)
  assert.equal(await prepare(v), true)
  assert.deepEqual(v.said, [])
  for (const d of ["home", "projects"]) assert.equal(statSync(path.join(v.data, d)).mode & 0o777, 0o700)
  assert.match(readFileSync(path.join(v.home, ".config/user-dirs.dirs"), "utf8"), new RegExp(`^XDG_PROJECTS_DIR="${v.data}/projects"$`, "m"))
  for (const f of ["devices.json", "identity", "settings.json"]) assert.ok(!existsSync(path.join(v.state, f)), f)
})

test("PROTOCOL §11.10: the ports are the usual row at first, the pair the owner names for a second container, and stay when nobody names any", LIMIT, async (t) => {
  const v = volume(t)
  const row = (): number[] => Object.values(JSON.parse(readFileSync(path.join(v.state, "program.json"), "utf8")).ports)
  assert.equal(await prepare(v), true)
  assert.deepEqual(row(), [6327, 6328, 6329])
  v.ports = "6330-6331"
  assert.equal(await prepare(v), true)
  assert.deepEqual(row(), [6330, 6331, 6332])
  assert.match(v.said[0]!, /had the ports 6327 and 6328 and has 6330 and 6331 now\. .*pair them again/)
  v.ports = ""
  const was = readFileSync(path.join(v.state, "program.json"), "utf8")
  assert.equal(await prepare(v), true)
  assert.equal(readFileSync(path.join(v.state, "program.json"), "utf8"), was)
  // Damaged: read from what was written beside it, never another row.
  writeFileSync(path.join(v.state, "program.json"), "{")
  assert.equal(await prepare(v), true)
  assert.deepEqual(row(), [6330, 6331, 6332])
  assert.equal(v.said.length, 1)
  for (const bad of ["6330", "6330-6332", "65535-65536", "80-81", "a-b"]) {
    const w = volume(t, { ports: bad })
    assert.equal(await prepare(w), false, bad)
    assert.match(w.said[0]!, /NEBRIO_PORTS isn't a pair of ports/)
    assert.ok(!existsSync(path.join(w.state, "program.json")))
  }
})

test("a mounted folder of the computer is where projects lie, and is said when it came too late or can't be written", LIMIT, async (t) => {
  const v = volume(t)
  mkdirSync(v.projects)
  v.mounts = mount(v.data, v.projects)
  assert.equal(await prepare(v), true)
  assert.match(readFileSync(path.join(v.home, ".config/user-dirs.dirs"), "utf8"), new RegExp(`"${v.projects}"`))
  assert.ok(!existsSync(path.join(v.data, "projects")))
  assert.deepEqual(v.said, [])

  writeFileSync(path.join(v.state, "settings.json"), JSON.stringify({ projectsFolder: "/data/projects" }))
  await shut(v.projects, async () => assert.equal(await prepare(v), true))
  assert.match(v.said[0]!, /projects are in \/data\/projects since its first start/)
  assert.match(v.said[1]!, /can't be written by user 1000.*--build-arg USER_ID=\d+/)
})

test("what a person already wrote into their folders stays", LIMIT, async (t) => {
  const v = volume(t)
  mkdirSync(path.join(v.home, ".config"), { recursive: true })
  writeFileSync(path.join(v.home, ".config/user-dirs.dirs"), "mine\n")
  writeFileSync(path.join(v.state, "settings.json"), "{}")
  assert.equal(await prepare(v), true)
  assert.equal(readFileSync(path.join(v.home, ".config/user-dirs.dirs"), "utf8"), "mine\n")
})

test("it stops, and says what to do: as root, without a volume, and where it can't write", LIMIT, async (t) => {
  const root = volume(t, { uid: 0 })
  assert.equal(await prepare(root), false)
  assert.match(root.said[0]!, /started as root.*USER_ID/)
  const none = volume(t, { mounts: mount("/", "/projects") })
  assert.equal(await prepare(none), false)
  assert.match(none.said[0]!, /nothing is mounted at .*-v nebrio-host-data:/)
  const theirs = volume(t)
  await shut(theirs.data, async () => assert.equal(await prepare(theirs), false))
  assert.match(theirs.said[0]!, /can't be written \(EACCES\)\. It belongs to user \d+, and this image runs as 1000\./)
  for (const v of [root, none, theirs]) assert.equal(v.said.length, 1)
})

// ---- a lock that a killed container left
const lock = (v: Inputs, host: string, age: number): string => {
  const f = path.join(v.state, "server.lock")
  writeFileSync(f, JSON.stringify({ pid: 20, host, startedAt: 1, token: "t" }))
  utimesSync(f, (v.now() - age) / 1000, (v.now() - age) / 1000)
  return f
}

test("the silence that is waited for is the server's own", () => {
  assert.match(read(path.join(TREE, "server/program/src/lock.ts")), new RegExp(`^const SILENT_MS = ${String(SILENT_MS / 1000)}_000$`, "m"))
})

test("a lock of this container's own name was left by a killed one and goes; without the volume's lock it is waited for", LIMIT, async (t) => {
  const v = volume(t)
  const f = lock(v, "kettle", 1_000)
  const before = v.now()
  assert.equal(await prepare(v), true)
  assert.ok(!existsSync(f))
  assert.equal(v.now(), before)

  const unsure = volume(t, { alone: false })
  const g = lock(unsure, "kettle", 1_000)
  const then = unsure.now()
  assert.equal(await prepare(unsure), true)
  assert.ok(existsSync(g))
  assert.ok(unsure.now() - then >= SILENT_MS - 1_000)
})

test("a lock of another name is given until it is silent, and one that is still touched is left to the server", LIMIT, async (t) => {
  const v = volume(t)
  const f = lock(v, "other", 25_000)
  const before = v.now()
  assert.equal(await prepare(v), true)
  assert.ok(v.now() - before >= 5_000 && v.now() - before <= 6_000)
  assert.ok(existsSync(f))
  assert.match(v.said[0]!, /held this volume a moment ago/)

  const w = volume(t)
  lock(w, "other", 0)
  const passes = w.wait
  w.wait = async (ms) => (await passes(ms), void lock(w, "other", 0))
  const then = w.now()
  assert.equal(await prepare(w), true)
  assert.equal(w.now() - then, SILENT_MS)
})

// ---- the address for phones
test("an address is a host with or without a port", () => {
  assert.equal(phoneAddress(" 192.168.6.41 "), "192.168.6.41:6327")
  assert.equal(phoneAddress("attic-box.vpn.example:7327"), "attic-box.vpn.example:7327")
  assert.equal(phoneAddress("fd00::20"), "[fd00::20]:6327")
  assert.equal(phoneAddress("[fd00::20]:7327"), "[fd00::20]:7327")
  assert.equal(phoneAddress("192.168.6.41", 6330), "192.168.6.41:6330")
  for (const s of ["", "192.168.6.41:0", "192.168.6.41:70000", "[attic-box]", "[fd00::20", "a b", "https://attic-box", "x;y"]) assert.equal(phoneAddress(s), null, s)
})

const answer = (o: { state?: string; pid?: number; wayIn?: string; statedAddress?: string | null } = {}): Told => ({
  code: 0, err: "",
  out: `${JSON.stringify({ running: true, server: { ok: true, status: { version: "1.0.0", pid: o.pid ?? 9, state: o.state ?? "/data" } }, wayIn: { ok: true, wayIn: { kind: o.wayIn ?? "off" }, statedAddress: o.statedAddress ?? null } })}\n`,
})
const silent: Told = { code: 70, out: '{"refused":{}}\n', err: "" }

function owner(answers: (words: string) => Told): { said: string[]; ran: string[]; i: Parameters<typeof giveAddress>[0] } {
  const said: string[] = []
  const ran: string[] = []
  let now = 0
  return { said, ran, i: { said: "192.168.6.41", port: 6327, run: async (w) => (ran.push(w.join(" ")), answers(w.join(" "))), say: (w) => void said.push(w), now: () => now, wait: async (ms) => void (now += ms) } }
}

test("CS-20: once the server answers the way in is opened and the address given, in this order", LIMIT, async () => {
  let looks = 0
  const o = owner((w) => (w === "status --json" ? (++looks < 3 ? silent : answer()) : { code: 0, out: "", err: "" }))
  assert.equal(await giveAddress(o.i), true)
  assert.deepEqual(o.ran, ["status --json", "status --json", "status --json", "way-in on", "way-in address 192.168.6.41:6327"])
  assert.match(o.said[0]!, /phones are given 192\.168\.6\.41:6327/)
})

test("CS-20: a way in that the owner closed stays closed: an address that was given isn't given again", LIMIT, async () => {
  const o = owner(() => answer({ wayIn: "off", statedAddress: "192.168.6.41:6327" }))
  assert.equal(await giveAddress(o.i), true)
  assert.deepEqual(o.ran, ["status --json"])
})

test("an address that isn't one opens nothing", LIMIT, async () => {
  const o = owner(() => answer())
  assert.equal(await giveAddress({ ...o.i, said: "https://192.168.6.41" }), false)
  assert.deepEqual(o.ran, [])
  assert.match(o.said[0]!, /NEBRIO_PHONE_ADDRESS isn't an address/)
})

test("a refusal of the server is passed on, and the address isn't given, so that the next start tries again", LIMIT, async () => {
  const o = owner((w) => (w === "status --json" ? answer() : { code: 1, out: "", err: "nebrio: The port is taken.\n" }))
  assert.equal(await giveAddress(o.i), false)
  assert.deepEqual(o.ran, ["status --json", "way-in on"])
  assert.match(o.said[0]!, /`nebrio way-in on` says: nebrio: The port is taken\./)
})

test("a server that never answers is given up", LIMIT, async () => {
  const o = owner(() => silent)
  assert.equal(await giveAddress(o.i), false)
  assert.equal(o.ran.length, STARTS_WITHIN_MS / 1_000 + 1)
  assert.match(o.said[0]!, /doesn't answer/)
})

// ---- is it well?
function kept(t: TestContext, l: string | null = JSON.stringify({ pid: 9, host: "kettle", token: "t" })): string {
  const data = folder(t)
  if (l !== null) writeFileSync(path.join(data, "server.lock"), l)
  return data
}
const look = (data: string, told: Told) => health({ state: data, host: "kettle", run: async () => told })

test("healthy: the server answers and holds its volume; the way in is said apart", LIMIT, async (t) => {
  const data = kept(t)
  for (const [wayIn, says] of [["on", "Phones can come in."], ["off", "The way in for phones is off."], ["failed", "The way in for phones couldn't be opened; `nebrio status` says why."]]) {
    assert.deepEqual(await look(data, answer({ state: data, wayIn: wayIn! })), { good: true, says: `Nebrio 1.0.0 answers and holds its volume. ${says}` })
  }
  // Written in a way that isn't known here: that isn't the server's fault.
  assert.equal((await look(kept(t, "held"), answer({ state: data }))).good, false)
  const other = kept(t, "held")
  assert.equal((await look(other, answer({ state: other }))).good, true)
})

test("not healthy: no answer, half an answer, a state elsewhere, a volume that is another's, gone or shut", LIMIT, async (t) => {
  const data = kept(t)
  const says = async (d: string, a: Told): Promise<string> => {
    const h = await look(d, a)
    assert.equal(h.good, false)
    return h.says
  }
  assert.match(await says(data, silent), /doesn't answer/)
  assert.match(await says(data, { ...answer({ state: data }), code: 1 }), /doesn't answer/)
  assert.match(await says(data, { code: null, out: "", err: "" }), /doesn't answer/)
  assert.match(await says(data, { code: 0, out: "what?", err: "" }), /doesn't answer/)
  assert.match(await says(data, answer({ state: "/elsewhere" })), /outside the volume/)
  assert.match(await says(data, answer({ state: data, pid: 10 })), /Another server/)
  const theirs = kept(t, JSON.stringify({ pid: 9, host: "pan", token: "t" }))
  assert.match(await says(theirs, answer({ state: theirs })), /Another server/)
  const gone = kept(t, null)
  assert.match(await says(gone, answer({ state: gone })), /isn't the one it was started on/)
  await shut(data, async () => assert.match(await says(data, answer({ state: data })), /can't be written \(EACCES\)/))
})
