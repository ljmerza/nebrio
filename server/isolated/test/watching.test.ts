/** While a session runs: whether it is still shut as it was, what it reached, and what a server that starts again finds. */
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import fs from "node:fs"
import path from "node:path"
import { ASK, line, siteAsk, toMaker } from "../../box/test/helpers/lab.ts"
import { NARROW, NO_INTERNET } from "./helpers/shelf.ts"
import { PROVIDER, sample, SECRETS, SESSION, SESSION2, settle, until, World, type Asked, type WorldOptions } from "./helpers/world.ts"

const TIMEOUT = { timeout: 30_000 }
const SHUT: Asked = { network: "less", less: NO_INTERNET }
const only = (...names: string[]): Asked => ({ network: "less", less: NARROW(...names) })
const boxWithAgent = (w: World, id = SESSION) => w.docker.containers.get(`nebrio-box-${id}`)!
const porchOf = (w: World, id = SESSION) => w.docker.containers.get(`nebrio-box-${id}-net`)!
const partOf = (w: World, id = SESSION): any => w.parts.get(id)?.sealedRun ?? {}
/** Why it was ended, as its card gives the reason. */
const why = (w: World, id = SESSION): any => w.parts.get(id)?.sealedEnd?.says
const ended = (w: World, id = SESSION) => until(() => w.docker.names().every((n) => !n.includes(id)) && w.record(id)?.look !== undefined && w.record(id).look.kind !== "looking" && w.parts.get(id)?.sealedEnd !== undefined)
const card = (name: string): any => sample(`session_changed~${name}`).session
const world = (t: TestContext, o: WorldOptions = {}): Promise<World> => World.make(t, o)
/** The look that is due every ten seconds. */
async function look(w: World, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    w.h.move(10_000)
    await settle(60)
  }
}

test("TS-46: joined to a network by hand: ended at once by Docker's own word, failed, and said in the contract's words", TIMEOUT, async (t) => {
  for (const which of ["porch", "agent"] as const) {
    const w = await world(t)
    await w.begin(SHUT)
    const sock = w.sock()
    await until(() => w.docker.hears.length === 1)
    w.docker.tweak = (k, c) => void (k === which && (c.NetworkSettings.Networks.bridge = { IPAddress: "172.17.0.9" }))
    // The clock stands still: no look was due.
    w.docker.joined((which === "porch" ? porchOf(w) : boxWithAgent(w)).id)
    await ended(w)
    const like = card("network-changed-from-outside")
    assert.equal(why(w), like.state.failure.text)
    assert.deepEqual([w.parts.get(SESSION)!.sealedEnd.how, w.record().overBecause, w.record().tried, w.record().less], ["failed", "broke", like.sealed.tried, like.sealed.less])
    assert.notEqual((await line(sock, { t: "maker" }).catch(() => null))?.a?.ok, true, "its door is gone")
    assert.equal(w.docker.hears.length, 0, "Docker isn't listened to for nobody")
  }
})

test("TS-46: without a word from Docker the next look finds it; what is told of others starts none", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  await until(() => w.docker.hears.length === 1)
  const n = w.docker.calls.length
  w.docker.joined("f".repeat(64))
  for (const h of w.docker.hears) h("not json")
  await settle(60)
  assert.equal(w.docker.calls.length, n)
  w.docker.tweak = (_k, c) => void (c.HostConfig.NetworkMode = "bridge")
  await look(w)
  await ended(w)
  assert.equal(w.record().overBecause, "broke")
})

test("TS-46: more rights, another folder or a second of the kernel's interfaces while it runs end it as well", TIMEOUT, async (t) => {
  const w = await world(t, { extra: { devOf: () => "a\nb\n lo: 0\n tap0: 0\n" } })
  const wrong: World["docker"]["tweak"][] = [
    (k, c) => void (k === "agent" && (c.HostConfig.Privileged = true)), (k, c) => void (k === "porch" && c.Mounts.push({ Type: "bind", Source: "/", Destination: "/x", RW: true })),
    (_k, c) => void (c.State.Pid = 9),
  ]
  for (const tweak of wrong) {
    const id = randomUUID()
    await w.begin({ ...SHUT, sessionId: id })
    w.docker.tweak = tweak
    await look(w)
    await ended(w, id)
    assert.equal(w.record(id).overBecause, "broke")
    w.docker.tweak = null
  }
})

/** Docker as `REAL-DOCKER-3.md` had it (fault 6): the command answers nothing, or only that it can't reach it; everything that runs goes on. */
const AWAY = () => true
const says = (w: World): string => w.status().container.says

test("fault 6: Docker away for minutes ends no session that runs well: its door stays, the status says so and since when, and when it is back all is as before", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  const sock = w.sock()
  const image = w.status().images.map((i: any) => i.state)
  w.docker.silent = AWAY
  const since = w.h.clock.now()
  for (let i = 0; i < 18; i++) await look(w)
  assert.ok(fs.existsSync(sock), "its door is there")
  await line(sock, { t: "connect", to: "pypi.org", port: 443 })
  assert.deepEqual([w.record().overBecause, w.docker.names().length], [undefined, 3])
  assert.deepEqual([w.status().container.state, w.status().container.since], ["not_answering", since + 10_000])
  assert.match(says(w), /^Docker hasn't answered for (a minute|\d+ minutes)\. What ran goes on as far as is known\./)
  assert.deepEqual([w.status().images.map((i: any) => i.state), w.status().canStart], [image, false], "an image that is there hasn't failed")
  // Whoever starts one meanwhile hears why it can't be, and not something of the sign-in.
  const no = await w.start({ ...SHUT, sessionId: SESSION2 })
  assert.match(no.ok ? "" : no.refused.says, /Docker isn't answering/)
  w.docker.silent = null
  await until(async () => (await look(w), w.status().container.state === "ready"))
  assert.match(says(w), /is running\.$/)
  await look(w, 4)
  assert.deepEqual([w.record().overBecause, fs.existsSync(sock)], [undefined, true])
  // It is watched as before: what is known to be gone is over.
  boxWithAgent(w).running = false
  await look(w)
  await ended(w)
  assert.equal(w.record().overBecause, "broke")
})

test("fault 6: another network is seen while Docker is away too, by the kernel's own word", TIMEOUT, async (t) => {
  let dev = "a\nb\n lo: 0\n"
  const w = await world(t, { extra: { devOf: () => dev } })
  w.docker.tweak = (_k, c) => void (c.State.Pid = 9)
  await w.begin(SHUT)
  w.docker.silent = AWAY
  await look(w, 4)
  assert.equal(w.record().overBecause, undefined)
  dev += " tap0: 0\n"
  await look(w)
  await until(() => !fs.existsSync(w.sock()))
  w.docker.silent = null
  await until(async () => (await look(w), w.record().overBecause === "broke"))
})

test("fault 6: a container that died while Docker was away is over once Docker says so, not before", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  w.docker.silent = AWAY
  await look(w, 5)
  boxWithAgent(w).running = false
  await look(w, 5)
  assert.equal(w.record().overBecause, undefined)
  w.docker.silent = null
  await until(async () => (await look(w), w.record().overBecause !== undefined))
  await ended(w)
  assert.equal(why(w), "The container stopped by itself.")
})

test("fault 6: the server starts while Docker is away: what runs is neither ended nor lost, and is found again when Docker is back", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  await w.restart({ while: () => void (w.docker.silent = AWAY) })
  await look(w, 6)
  assert.equal(w.record().overBecause, undefined)
  assert.equal(w.status().container.state, "not_answering")
  assert.match(says(w), /^Docker hasn't answered for [a-z0-9 ]+\. What ran goes on as far as is known\./)
  w.docker.containers.set("nebrio-box-nobodys", { ...structuredClone(boxWithAgent(w)), name: "nebrio-box-nobodys" })
  w.docker.silent = null
  await until(async () => (await look(w), fs.existsSync(w.sock())))
  assert.deepEqual([w.record().overBecause, w.docker.names().filter((n) => n.includes(SESSION)).length], [undefined, 3])
  await until(async () => (await look(w), !w.docker.names().includes("nebrio-box-nobodys")))
  await line(w.sock(), { t: "connect", to: "pypi.org", port: 443 })
})

test("fault 6: Docker goes away while a server that started again looks at what runs: tried again, not ended", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  let gone = false
  await w.restart({ while: () => void (w.docker.silent = (a) => (gone ||= a[0] === "container" && a[1] === "inspect")) })
  await look(w, 3)
  assert.equal(w.record().overBecause, undefined)
  w.docker.silent = null
  await until(async () => (await look(w), fs.existsSync(w.sock())))
  assert.equal(w.record().overBecause, undefined)
})

test("fault 6: while Docker is away and at a server's start, one whose container is gone, or whose time is up, is over when that is known", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  await w.restart({ while: () => void (w.docker.silent = AWAY) })
  await look(w, 2)
  for (const n of w.docker.names()) w.docker.containers.delete(n)
  assert.equal(w.record().overBecause, undefined)
  w.docker.silent = null
  await until(async () => (await look(w), w.record().overBecause !== undefined))
  await ended(w)
  assert.equal(w.record().overBecause, "broke")
})

test("its container gone, or not running: ended, and said", TIMEOUT, async (t) => {
  const w = await world(t)
  for (const [says, gone] of [
    ["The container stopped by itself.", (id: string) => void w.docker.containers.delete(boxWithAgent(w, id).name)], ["The container stopped by itself.", (id: string) => void (porchOf(w, id).running = false)],
    [card("no-internet-broke").state.failure.text, (id: string) => {
      boxWithAgent(w, id).running = false
      w.docker.tweak = (which, c) => void ((c.State as any).OOMKilled = which === "porch")
    }],
  ] as const) {
    const id = randomUUID()
    await w.begin({ ...SHUT, sessionId: id })
    gone(id)
    await look(w)
    await ended(w, id)
    assert.deepEqual([why(w, id), w.record(id).overBecause], [says, "broke"])
  }
  // The agent's own program ended for want of memory: that has a word of its own (SAFETY TS-163).
  const id = randomUUID()
  w.docker.tweak = null
  await w.begin({ ...SHUT, sessionId: id })
  boxWithAgent(w, id).running = false
  w.docker.tweak = (which, c) => void ((c.State as any).OOMKilled = which === "agent")
  await look(w)
  await ended(w, id)
  assert.deepEqual([w.record(id).overBecause, w.parts.get(id)!.sealedEnd.how], ["memory_used_up", "memory_used_up"])
})

test("TS-49: what one without internet tried is on its card, plain and cleaned; nothing tried is said as nothing", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  const sock = w.sock()
  for (let i = 0; i < 5; i++) await line(sock, { t: "connect", to: "registry.npmjs.org", port: 443 })
  for (let i = 0; i < 3; i++) await line(sock, { t: "connect", to: "example.com\u202e", port: 443 })
  await line(sock, { t: "name", name: `${SECRETS.owner}.example` })
  await w.end()
  const { tried, network, less, overBecause } = w.record()
  const like = card("no-internet").sealed
  assert.deepEqual([network, less, overBecause], [like.network, like.less, "stopped"])
  assert.deepEqual(tried.places[0], like.tried.places[0])
  assert.equal(tried.places[1].name.cleaned, true)
  assert.ok(!JSON.stringify(w.record()).includes(SECRETS.owner), "a key in a name is covered")
  assert.equal(tried.times, 9)
  await w.begin({ ...SHUT, sessionId: SESSION2 })
  await w.end(SESSION2)
  assert.deepEqual(w.record(SESSION2).tried, card("no-internet-tried-nothing").sealed.tried)
})

test("TS-70: what one with places reached is on its card while it works, the unusual first, and stays after its time is up", TIMEOUT, async (t) => {
  const w = await world(t, { sites: ["docs.python.org"] })
  await w.lab.site("docs.python.org", "192.31.196.34")
  await w.begin({ ...only("docs.python.org"), minutes: 5 })
  const sock = w.sock()
  assert.equal((await siteAsk(sock, "docs.python.org"))?.status, 200)
  for (let i = 0; i < 14; i++) await line(sock, { t: "connect", to: "paste.example.net", port: 443 })
  await line(sock, { t: "connect", to: "88.99.12.5", port: 443 })
  await until(() => {
    w.h.move(5_000)
    return partOf(w).reached?.refusedTimes === 15
  })
  const { reached } = partOf(w)
  const like = card("places-at-work").sealed
  assert.deepEqual(Object.keys(reached).sort(), Object.keys(like.reached).sort())
  assert.deepEqual(reached.places.map((p: any) => [p.kind, p.name.text, p.times, p.refused, p.why, p.unusual]), [
    ["place", "docs.python.org", 1, 0, undefined, ["never_before"]], ["place", "paste.example.net", 0, 14, "not_on_list", ["often_refused"]], ["address", "88.99.12.5", 0, 1, "not_on_list", ["by_address"]],
  ])
  assert.deepEqual([reached.complete, w.record().mayReach], [true, ["docs.python.org"]])
  w.h.move(5 * 60_000)
  await ended(w)
  assert.deepEqual([w.record().overBecause, w.record().reached.placesTotal, w.record().reached.complete, why(w)], ["time_up", 3, true, undefined], "its time being up is no failure")
})

test("a name another session of this project went to is new no more; in another project it is", TIMEOUT, async (t) => {
  const w = await world(t, { sites: ["docs.python.org"] })
  await w.lab.site("docs.python.org", "192.31.196.34")
  const go = async (folder: string) => {
    const id = randomUUID()
    await w.begin({ ...only("docs.python.org"), sessionId: id, folder })
    await siteAsk(w.sock(id), "docs.python.org")
    await w.end(id)
    return w.record(id).reached.places[0].unusual
  }
  assert.deepEqual([await go(w.folder), await go(w.folder), await go(w.other)], [["never_before"], [], ["never_before"]])
})

test("TS-55: with the server stopped nothing answers; back again it is checked anew, and its word and its count go on", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  const sock = w.sock()
  await line(sock, { t: "name", name: "pypi.org" })
  const looks = () => w.docker.calls.filter((c) => c[0] === "run" && c.includes(`nebrio-box-${SESSION}-look`)).length
  assert.equal(looks(), 1)
  let shut = false
  await w.restart({ while: () => (shut = !fs.existsSync(sock)) })
  assert.deepEqual([shut, looks()], [true, 2])
  await line(sock, { t: "name", name: "pypi.org" })
  await w.end()
  assert.deepEqual([w.record().tried.times, w.record().reached.complete, w.record().overBecause], [2, true, "stopped"])
})

test("a server that was cut off can't know what went by meanwhile: the count says it isn't whole, whether it goes on or had ended", TIMEOUT, async (t) => {
  const w = await world(t)
  for (const goesOn of [true, false]) {
    const id = randomUUID()
    await w.begin({ ...SHUT, sessionId: id })
    for (let i = 0; i < 3; i++) await line(w.sock(id), { t: "connect", to: "pypi.org", port: 443 })
    w.h.move(5_000)
    await settle()
    const back = w.moment()
    await back()
    if (!goesOn) for (const x of w.terminals) x.ended = true
    await w.serve()
    if (goesOn) await w.end(id)
    await ended(w, id)
    assert.deepEqual([w.record(id).tried.times, w.record(id).reached.complete], [3, false], String(goesOn))
  }
  assert.equal(card("stopped-with-count-not-complete").sealed.reached.complete, false)
})

test("TS-46: joined to a network while the server was away: its door stays shut and it is ended", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  await w.restart({ while: () => (w.docker.tweak = (k, c) => void (k === "porch" && (c.NetworkSettings.Networks.bridge = {}))) })
  await ended(w)
  assert.equal(why(w), "The server started again and couldn't make sure of its network, so it was ended.")
  assert.equal(w.record().overBecause, "broke")
})

test("why it was ended stays with its record: said again after a server's start, and gone once it runs again; one lost with the server has none", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  w.docker.containers.delete(boxWithAgent(w).name)
  await look(w)
  await ended(w)
  const end = w.parts.get(SESSION)!.sealedEnd
  assert.deepEqual([end.how, end.says, w.parts.get(SESSION)!.stop], ["failed", "The container stopped by itself.", undefined])
  for (let i = 0; i < 2; i++) {
    w.parts.clear()
    await w.restart()
    assert.deepEqual(w.parts.get(SESSION)!.sealedEnd, { ...end, at: w.record().look.at })
  }
  const again = await w.back()
  assert.ok(again.ok, JSON.stringify(again))
  assert.deepEqual([w.parts.get(SESSION)!.sealedEnd, w.record().endedSays, w.record().overBecause], [undefined, undefined, undefined])
  for (let i = 0; i < 2; i++) {
    await w.restart({ gone: true })
    assert.deepEqual([w.parts.get(SESSION)!.sealedEnd.how, why(w)], ["server_lost", undefined])
  }
})

test("a provider's key after a restart comes from the server again, only for the same provider; else the session is ended", TIMEOUT, async (t) => {
  const env = { ANTHROPIC_BASE_URL: "https://models.example.net/api", ANTHROPIC_AUTH_TOKEN: "key-SECRET-provider" }
  for (const [now, goesOn] of [[env, true], [null, false], [{ ...env, ANTHROPIC_BASE_URL: "https://other.example.net/api" }, false]] as const) {
    const w = await world(t, { sites: ["models.example.net"] })
    const site = await w.lab.site("models.example.net", "93.184.216.40")
    const { terminal } = await w.begin({ providerId: PROVIDER, env })
    assert.ok(!w.stateText().includes("key-SECRET-provider") && !JSON.stringify([w.docker.calls, terminal]).includes("key-SECRET-provider"), "it is kept nowhere")
    await w.restart({}, { providerEnv: () => now })
    if (goesOn) {
      assert.equal((await toMaker(w.sock(), ASK, { host: "models.example.net", path: "/api/v1/messages?beta=true", word: terminal.env.ANTHROPIC_AUTH_TOKEN! })).status, 200)
      assert.equal(site.asked[0]!.headers.authorization, "Bearer key-SECRET-provider")
    } else {
      await ended(w)
      assert.match(why(w), /doesn't have its provider's key any more/)
    }
  }
})

test("TS-53: after the end its word is good for nothing, and nothing of the door is left", TIMEOUT, async (t) => {
  const w = await world(t)
  const { terminal } = await w.begin({ providerId: PROVIDER })
  const word = terminal.env.ANTHROPIC_AUTH_TOKEN!
  assert.ok(word.length > 20)
  const dir = path.dirname(w.sock())
  await w.end()
  assert.deepEqual([w.docker.names(), fs.existsSync(dir) ? fs.readdirSync(dir) : []], [[], []])
  assert.ok(!w.stateText().includes(word))
  const removes = w.docker.calls.filter((c) => c[0] === "rm").map((c) => c.at(-1)!)
  assert.ok(removes.indexOf(`nebrio-box-${SESSION}`) < removes.lastIndexOf(`nebrio-box-${SESSION}-net`), "the agent's own first")
})

test("its conversation has a folder of its own, which the session finds again on going on, and no other session ever sees", TIMEOUT, async (t) => {
  const w = await world(t)
  await w.begin(SHUT)
  const inside = `/home/sealed/.claude/projects`
  const slug = w.folder.replace(/[^A-Za-z0-9]/g, "-")
  const at = path.join(w.docker.source(boxWithAgent(w).name, inside), slug)
  fs.mkdirSync(at, { recursive: true })
  fs.writeFileSync(path.join(at, `${SESSION}.jsonl`), '{"a":1}\n')
  await w.end()
  const kept = path.join(w.state, "less-reach", SESSION, "agent", "projects", slug, `${SESSION}.jsonl`)
  assert.equal(fs.readFileSync(kept, "utf8"), '{"a":1}\n')
  assert.equal(fs.existsSync(path.join(w.home, ".claude", "projects", slug)), false)
  assert.equal(fs.statSync(path.join(w.state, "less-reach")).mode & 0o777, 0o700)
  const r = await w.back()
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(fs.readFileSync(path.join(w.docker.source(boxWithAgent(w).name, inside), slug, `${SESSION}.jsonl`), "utf8"), '{"a":1}\n')
  assert.equal(w.record().less.network, "maker_only")
})
