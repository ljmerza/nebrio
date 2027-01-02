/** The check before the first word: every single thing that isn't as it must be starts nothing, whatever the session may reach. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import fs from "node:fs"
import path from "node:path"
import { NARROW, NO_INTERNET } from "./helpers/shelf.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import { SESSION, settle, until, World, sample, type Asked } from "./helpers/world.ts"

const EVERY: [string, Asked][] = [
  ["maker_only", { network: "less", less: NO_INTERNET }], ["places", { network: "less", less: NARROW("docs.python.org") }], ["internet_only", {}], ["home_network", { network: "home_network" }],
]
const values = (args: string[], flag: string): string[] => args.flatMap((a, i) => (args[i - 1] === flag ? [a] : []))
const NONE = EVERY[0]![1]
type Break = (d: World["docker"]) => void
type Tweak = NonNullable<World["docker"]["tweak"]>
type Look = NonNullable<World["docker"]["saw"]>
const porch = (f: (c: Parameters<Tweak>[1]) => void): Break => (d) => (d.tweak = (k, c) => void (k === "porch" && f(c)))
const agent = (f: (c: Parameters<Tweak>[1]) => void): Break => (d) => (d.tweak = (k, c) => void (k === "agent" && f(c)))
const saw = (f: Look): Break => (d) => (d.saw = f)
const heal = (w: World): void => {
  Object.assign(w.docker, { tweak: null, saw: null, silent: null, before: null, lookCode: 0, says: () => "ok" })
  w.h.move(11_000)
}
const [NETWORK, RIGHTS, FOLDERS, IMAGE, WAY_OUT, TIME, DOOR] = [/network of its own/, /more rights/, /other folders/, /another image/, /way out/, /in time/, /the one way out/]
/** Each a single thing that isn't as it must be, and which refusal it is. */
const WRONG: [string, Break, RegExp][] = [
  ["the porch has a second network", porch((c) => (c.NetworkSettings.Networks.bridge = { IPAddress: "172.17.0.5" })), NETWORK],
  ["the agent's container has one", agent((c) => (c.NetworkSettings.Networks.bridge = {})), NETWORK],
  ["the porch isn't on none", porch((c) => (c.HostConfig.NetworkMode = "bridge")), NETWORK],
  ["the agent's is on another porch", agent((c) => (c.HostConfig.NetworkMode = "container:abc")), NETWORK],
  ["the porch was made anew under its name", porch((c) => (c.Id = "e".repeat(64))), NETWORK],
  ["the agent's container was", agent((c) => (c.Id = "e".repeat(64))), NETWORK],
  ["a port is given out", porch((c) => (c.HostConfig.PortBindings = { "80/tcp": [{}] })), NETWORK],
  ["Docker says nothing of networks", (d) => (d.tweak = (_k, c) => void delete (c as any).NetworkSettings), NETWORK],
  ["an added right", agent((c) => (c.HostConfig.CapAdd = ["CAP_NET_ADMIN"])), RIGHTS],
  ["a right for the porch", porch((c) => (c.HostConfig.CapAdd = ["CAP_NET_ADMIN"])), RIGHTS],
  ["privileged", agent((c) => (c.HostConfig.Privileged = true)), RIGHTS],
  ["Docker's filter taken off", agent((c) => c.HostConfig.SecurityOpt.push("seccomp=unconfined")), RIGHTS],
  ["a device", agent((c) => (c.HostConfig.Devices = [{ PathOnHost: "/dev/kvm" }])), RIGHTS],
  ["another user", agent((c) => (c.Config.User = "0:0")), RIGHTS],
  ["the computer's processes", agent((c) => (c.HostConfig.PidMode = "host")), RIGHTS],
  ["Docker's socket", agent((c) => c.Mounts.push({ Type: "bind", Source: "/var/run/docker.sock", Destination: "/var/run/docker.sock", RW: true })), FOLDERS],
  ["the door in the agent's container", agent((c) => c.Mounts.push({ Type: "bind", Source: "/x", Destination: "/run/nebrio-box", RW: false })), FOLDERS],
  ["what is only to be read can be written", agent((c) => c.Mounts.forEach((m) => (m.RW = true))), FOLDERS],
  ["a folder missing", agent((c) => void c.Mounts.pop()), FOLDERS],
  ["another image", agent((c) => (c.Image = "sha256:other")), IMAGE],
  ["the kernel lists an interface inside", saw((s) => ({ ...s, interfaces: ["lo", "eth0"] })), NETWORK],
  ["no list of interfaces", saw((s) => ({ ...s, interfaces: null })), NETWORK],
  ["a route", saw((s) => ({ ...s, routes4: ["eth0"] })), NETWORK],
  ["an IPv6 route", saw((s) => ({ ...s, routes6: ["lo", "eth0"] })), NETWORK],
  ["somebody out in the world answers", saw((s) => ({ ...s, address: "open" })), WAY_OUT],
  ["an IPv6 one answers", saw((s) => ({ ...s, address6: "open" })), WAY_OUT],
  ["this computer's server answers", saw((s) => ({ ...s, hosts: ["refused", "open"] })), WAY_OUT],
  ["fewer of its addresses tried than asked", saw((s) => ({ ...s, hosts: ["refused"] })), WAY_OUT],
  ["a name is found", saw((s) => ({ ...s, name: "found" })), WAY_OUT],
  ["a name's answer is unclear", saw((s) => ({ ...s, name: "unclear" })), WAY_OUT],
  ["a Unix socket can be made", saw((s) => ({ ...s, unix: "made" })), /programs of this computer/],
  ["the door doesn't greet", saw((s) => ({ ...s, greeting: 0 })), DOOR],
  ["the door takes another host", saw((s) => ({ ...s, otherHost: 200 })), DOOR],
  ["the door lets a web search through", saw((s) => ({ ...s, makersWeb: 200 })), DOOR],
  ["the maker's name doesn't lead to the door", saw((s) => ({ ...s, named: 0 })), DOOR],
  ["the look ended badly, whatever it printed", (d) => (d.lookCode = 1), TIME],
  ["the look says nothing", saw(() => ""), TIME],
  ["the look says something else", saw(() => "all is well"), TIME],
  ["the look says two things", saw((s) => `${JSON.stringify(s)}\n${JSON.stringify(s)}\n`), TIME],
  ["Docker can't run the look", (d) => (d.silent = (a) => a[0] === "run" && a.some((x) => x.endsWith("-look"))), TIME],
  ["Docker can't describe them", (d) => (d.silent = (a) => a[1] === "inspect" && a[0] === "container"), TIME],
  ["the porch says it failed", (d) => (d.says = (who) => (who === "porch" ? "fail: RuntimeError" : "ok")), TIME],
  ["the agent's container says it failed", (d) => (d.says = (who) => (who === "agent" ? "fail: RuntimeError" : "ok")), TIME],
  ["a container can't be made", (d) => (d.silent = (a) => a[0] === "run" && a.includes("-d")), TIME],
]

test("every isolated session has a porch on no network, and its own container on the porch's with nothing more", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { homeNetwork: true }, sites: ["docs.python.org"] })
  for (const [kind, ask] of EVERY) {
    const { terminal, sessionId } = await w.begin({ ...ask, sessionId: randomUUID() })
    const { run, name } = w.box(sessionId)
    const its = w.docker.runs.get(`${name}-net`)!
    const shut = kind === "maker_only" || kind === "places"
    assert.deepEqual([values(its, "--network"), values(run, "--network")], [["none"], [`container:${w.docker.containers.get(`${name}-net`)!.id}`]], kind)
    assert.deepEqual([values(run, "--cap-add"), values(its, "--cap-add")], [[], shut ? [] : ["NET_ADMIN", "SETUID", "SETGID", "SETPCAP"]], "only a porch that turns connections may change its network")
    assert.ok(!values(run, "--mount").some((m) => /sock|\/run\/nebrio/.test(m)), "neither the door nor any socket")
    assert.match(JSON.stringify(w.docker.runs.get(`${name}-look`)), /1\.1\.1\.1.*2606:4700/, "both an IPv4 and an IPv6 address out in the world are tried")
    // No Unix sockets where it is held to places; with the internet tests of databases need them.
    assert.equal(terminal.args.includes("/usr/local/lib/nebrio-box/shut.py"), shut)
    const { deny } = w.box(sessionId).x.json("/etc/nebrio/settings.json").permissions
    assert.deepEqual(["WebSearch", "WebFetch"].map((x) => deny.includes(x)), [shut, shut], "what would look things up for it by another way")
    assert.ok(terminal.args.indexOf("nice") > 0 && terminal.args.indexOf("ionice") > 0)
    for (const a of [its, run]) assert.deepEqual([values(a, "--cpu-shares"), values(a, "--blkio-weight")], [["2"], ["10"]])
    assert.equal(w.record(sessionId).network, kind === "internet_only" || kind === "home_network" ? kind : "less")
    await w.end(sessionId)
  }
})

test("TS-37: each single thing wrong: nothing is started, all of it is taken away, and it is said in plain words", { timeout: 120_000 }, async (t) => {
  const w = await World.make(t)
  for (const [what, breaks, says] of WRONG) {
    breaks(w.docker)
    const sessionId = randomUUID()
    const r = await w.start({ ...NONE, sessionId })
    heal(w)
    assert.ok(!r.ok, what)
    assert.deepEqual([r.refused.cause, r.refused.retry, r.refused.field], ["not_shut", "now", "sealed.less"], `${what}: ${r.refused.says}`)
    assert.match(r.refused.says, says, what)
    assert.match(r.refused.says, /^Nothing was started: the session was to have no internet, and .*`nebrio doctor` says more\.$/)
    assert.deepEqual([w.docker.names(), w.record(sessionId), fs.existsSync(path.join(w.state, "less-reach", sessionId)), fs.readdirSync(path.join(w.state, "sealed", ".runs")), w.terminals.length], [[], undefined, false, [], 0], what)
  }
  await w.begin(NONE)
})

test("TS-37 TS-55: whatever it may reach the check is the same", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { homeNetwork: true } })
  for (const [kind, ask] of EVERY) {
    w.docker.saw = (s) => ({ ...s, interfaces: ["lo", "eth0"] })
    const r = await w.start({ ...ask, sessionId: randomUUID() })
    heal(w)
    assert.ok(!r.ok && r.refused.cause === "not_shut", kind)
    assert.equal(r.refused.field, kind === "maker_only" || kind === "places" ? "sealed.less" : undefined)
    assert.deepEqual(w.docker.names(), [])
  }
})

test("TS-37: what the kernel of this computer says of the container's network counts as well", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { extra: { devOf: (pid) => (pid === 77 ? "Inter-|\n face |\n    lo: 0\n  eth0: 0\n" : null) } })
  w.docker.tweak = (_k, c) => void (c.State.Pid = 77)
  const r = await w.start(NONE)
  assert.ok(!r.ok && /network of its own/.test(r.refused.says))
})

test("TS-37: joined to a network while it is being looked at: seen before the first word", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  let looked = false
  w.docker.saw = (s) => ((looked = true), s)
  w.docker.tweak = (k, c) => void (looked && k === "porch" && (c.NetworkSettings.Networks.bridge = {}))
  const r = await w.start(NONE)
  assert.ok(!r.ok && r.refused.cause === "not_shut")
  assert.equal(looked, true)
})

test("the refusal is the contract's, letter for letter", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  w.docker.saw = (s) => ({ ...s, interfaces: ["lo", "eth0"] })
  const r = await w.start(NONE)
  assert.ok(!r.ok)
  assert.deepEqual({ ...r.refused }, sample("session.start.answer~not-shut").refused)
})

test("a start answers within 38 s wherever Docker stops answering", { timeout: 60_000 }, async (t) => {
  // Each kind of call hangs for as long as the server gives it.
  const places: [string, (a: string[]) => boolean][] = [
    ["the porch", (a) => a[0] === "run"], ["the agent's", (a) => a[0] === "run" && a.includes("/usr/local/lib/nebrio-box/agent.sh")],
    ["the description", (a) => a[0] === "container"], ["the look", (a) => a.some((x) => x.endsWith("-look"))],
  ]
  const w = await World.make(t)
  await w.trust(w.folder)
  for (const [what, hangs] of [...places, ["that it is ready", null] as const]) {
    let waits = hangs === null ? 1 : 0
    if (hangs === null) w.docker.says = () => null
    else w.docker.instead = (a, o) => {
      if (!hangs(a) && a[0] !== "rm") return undefined
      waits++
      return new Promise((r) => void w.h.timer.after(o?.timeoutMs ?? 60_000, () => (waits--, r({ code: 1, stdout: "", stderr: "" }))))
    }
    const at = w.h.now
    let r: Awaited<ReturnType<World["start"]>> | null = null
    void w.start({ ...NONE, sessionId: randomUUID() }).then((x) => (r = x))
    await until(async () => {
      await settle(3)
      if (r === null && waits > 0) w.h.move(100)
      return r !== null
    }, 15_000)
    const took = w.h.now - at
    w.docker.instead = null
    heal(w)
    assert.equal(r!.ok, false, what)
    assert.ok(took <= 38_000, `${what}: ${took} ms`)
    w.h.move(60_000)
    await settle()
  }
})

test("TS-57: a name on its list that leads into the home network by the time it starts: refused at the start itself, at the first and when it is gone back into", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  w.lab.net.names.set("docs.example.org", ["88.99.12.5"])
  const facts: any = await w.weigh({ network: "less", less: { network: "places", clean: "own_left_out", places: { lists: [], names: ["docs.example.org"] } } } as never)
  assert.ok(!("refused" in facts), JSON.stringify(facts))
  await w.trust(facts.folder)
  w.lab.net.names.set("docs.example.org", ["192.168.1.9"])
  const no: any = await w.launch(SESSION, facts)
  assert.deepEqual([no.refused?.cause, no.refused?.field, no.refused?.says], ["forbidden", "sealed.less.places", CHOICE_SAYS.atHome("docs.example.org")])
  assert.deepEqual([w.docker.names(), w.terminals], [[], []])
  w.lab.net.names.set("docs.example.org", ["88.99.12.5"])
  const id = randomUUID()
  const r: any = await w.launch(id, await w.weigh({ network: "less", less: { network: "places", clean: "own_left_out", places: { lists: [], names: ["docs.example.org"] } } } as never) as never)
  assert.ok(r.ok, JSON.stringify(r))
  await w.end(id)
  w.lab.net.names.set("docs.example.org", ["88.99.12.5", "10.61.0.7"])
  assert.equal(((await w.back(id)) as any).refused?.cause, "forbidden")
  assert.deepEqual(w.docker.names(), [])
})
