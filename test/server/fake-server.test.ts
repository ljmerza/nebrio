import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { createConnection } from "node:net"
import { test, type TestContext } from "node:test"
import { FakeApp, NotTheServer, readLink, Refused, type AppLive } from "../app/fake-app.ts"
import { FakeClock } from "../clock/fake-clock.ts"
import { registry } from "../contract.ts"
import { Player, readText } from "../fixtures/player.ts"
import { newKeys, selfMade, type Certificate } from "../network/certificates.ts"
import { otherCertificate, wrongTime } from "../network/network.ts"
import * as N from "../numbers.ts"
import { FakeServer } from "./fake-server.ts"
import { KINDS_NAMED_HERE, REQUESTS_NAMED_HERE } from "./remembering.ts"

const T = { timeout: 60_000 }
const player = new Player()

async function setUp(t: TestContext, paired = true) {
  const clock = new FakeClock()
  const server = await FakeServer.start({ player, clock })
  t.after(() => server.stop())
  const credential = paired ? server.addDevice() : undefined
  const app = new FakeApp({ host: server.host, port: server.port, fingerprint: server.fingerprint }, credential, { player, clock })
  return { clock, server, app, credential: credential! }
}
const refused = (cause: string, status?: number) => (e: unknown) => e instanceof Refused && e.refusal?.cause === cause && (status === undefined || e.status === status)
/** Wall-clock waiting is only ever for something that must *not* come. */
const nothingWithin = async (p: Promise<unknown>, ms = 50) => assert.equal(await Promise.race([p, new Promise((d) => setTimeout(d, ms, "nothing"))]), "nothing")

test("pairing: a link, hello, the code, and the live connection opens", T, async (t) => {
  const { server, clock } = await setUp(t, false)
  const { link } = server.showCode()
  assert.match(link, /^https:\/\/127\.0\.0\.1:\d+\/join#speaks=1&proof=[0-9a-f]{64}&code=[A-Z2-7]{25}&at=[^&]+&name=[^&]+$/)
  const app = await FakeApp.pair(link, { player, clock })
  assert.equal(server.pairing, false, "a code works once")
  const live = await app.connect()
  assert.equal(live.snapshot.deviceId, app.credential!.deviceId)
  assert.deepEqual(live.complaints, [])
})

test("pairing refusals, each for its own reason and in the contract's order", T, async (t) => {
  const { server, app, clock } = await setUp(t, false)
  await assert.rejects(app.sendCode("A".repeat(25)), refused("no_code_showing", 409))
  const first = server.showCode().code
  const body = { ...player.value("http.pair.request"), protocol: 2 }
  const other = await app.http("POST", "/v1/join", { body: JSON.stringify(body) })
  assert.deepEqual([other.status, other.json.cause, other.json.update], [426, "version_mismatch", "server"])
  const { code } = server.showCode()
  await assert.rejects(app.sendCode(first), refused("code_spent", 410), "a replaced code is spent")
  for (let i = 0; i < N.WRONG_CODES; i++) await assert.rejects(app.sendCode("B".repeat(25)), refused("code_wrong", 403))
  await assert.rejects(app.sendCode(code), (e: any) => refused("too_many_codes", 429)(e) && e.refusal.retryAfterSeconds === N.CODE_LIFE_MS / 1000)
  await clock.advance(N.CODE_LIFE_MS)
  await assert.rejects(app.sendCode(code), refused("code_spent"), "by now it ran out, and the wrong ones with it")
  await clock.advance(N.SPENT_CODES_KEPT_MS)
  await assert.rejects(app.sendCode(code), refused("no_code_showing"), "and later nobody knows it")
  server.showCode()
  for (let i = 0; i < N.WRONG_CODES; i++) await assert.rejects(app.sendCode("B".repeat(25)), refused("code_wrong", 403))
  await assert.rejects(app.sendCode("B".repeat(25)), refused("too_many_codes", 429))
  // Another code on display begins another count, and written in groups and in small letters it is the same code.
  await app.sendCode(server.showCode().code.toLowerCase().replaceAll(/(.{5})(?=.)/g, "$1-"))
})

test("the yes got lost: the same key gets it again as long as the code would have lasted, and nobody else does", T, async (t) => {
  const { server, app, clock } = await setUp(t, false)
  const { code } = server.showCode()
  const first = await app.sendCode(code)
  const again = await app.sendCode(code)
  assert.equal(again.deviceId, first.deviceId)
  assert.notEqual(again.certificate, first.certificate)
  await assert.rejects(new FakeApp(app.way, undefined, { player, clock }).sendCode(code), refused("code_spent", 410))
  await app.connect()
  await clock.advance(N.CODE_LIFE_MS)
  await assert.rejects(app.sendCode(code), refused("code_spent", 410))
})

test("a code without a key is refused, and is good afterwards", T, async (t) => {
  const { server, app } = await setUp(t, false)
  const { code } = server.showCode()
  const body = JSON.stringify({ ...player.value<object>("http.pair.request"), code })
  const r = await app.http("POST", "/v1/join", { by: null, body })
  assert.deepEqual([r.status, r.json.cause], [401, "certificate_needed"])
  await app.sendCode(code)
})

test("the same key pairing again stays the same device; the same installation with another key replaces it", T, async (t) => {
  const { server, clock } = await setUp(t, false)
  const one = await FakeApp.pair(server.showCode().link, { player, clock })
  const live = await one.connect()
  const id = one.credential!.deviceId
  const same = await one.sendCode(server.showCode().code)
  assert.deepEqual([same.deviceId, same.replaced], [id, undefined])
  assert.equal((await live.closed).code, N.CLOSE.replaced)
  const later = await one.connect()
  const two = new FakeApp(one.way, undefined, { player, clock })
  two.appMark = one.appMark
  assert.equal((await two.sendCode(server.showCode().code)).replaced, id)
  assert.equal((await later.closed).code, N.CLOSE.replaced)
  await assert.rejects(one.connect(), refused("device_unknown", 401))
  assert.deepEqual(server.devices.map((d) => d.id), [two.credential!.deviceId])
})

test("credentials are judged in the contract's order, over HTTP and before an upgrade", T, async (t) => {
  const { server, app, credential, clock } = await setUp(t)
  const as = (certificate: Certificate | undefined) => new FakeApp(app.way, certificate && { deviceId: credential.deviceId, certificate }, { player, clock })
  const cases: [string, FakeApp, number][] = [
    ["certificate_needed", as(undefined), 401],
    ["device_unknown", as(selfMade(newKeys())), 401],
    ["certificate_needed", as(selfMade(credential.certificate.keys)), 401],
  ]
  for (const [cause, who, status] of cases) {
    const r = await who.http("GET", "/v1/files/content?path=x", who.credential ? {} : { by: null })
    assert.deepEqual([r.status, r.json.cause], [status, cause])
    assert.equal(r.headers["x-content-type-options"], "nosniff")
    assert.equal(r.headers["cache-control"], "no-store")
    await assert.rejects(who.connect(), refused(cause, status))
  }
  await clock.advance(N.DEVICE_CERTIFICATE_DAYS * N.DAY_MS)
  assert.equal((await app.http("GET", "/v1/files/content?path=x")).json.cause, "certificate_needed", "one past its end is like none")
  await app.renewCertificate()
  assert.equal((await app.http("GET", "/v1/files/content?path=x")).json.cause, "gone", "the key alone brings another")
  await server.removeDevice(credential.deviceId)
  await assert.rejects(app.renewCertificate(), refused("device_unknown", 401))
})

test("paths: unknown ones, wrong methods and ones that aren't plain", T, async (t) => {
  const { app } = await setUp(t)
  const cause = async (method: string, path: string) => {
    const r = await app.http(method, path)
    return `${r.status} ${r.json.cause}`
  }
  assert.equal(await cause("GET", "/v1/none"), "501 server_too_old")
  assert.equal(await cause("GET", "/none"), "404 gone")
  assert.equal(await cause("DELETE", "/v1/files/content"), "400 invalid")
  assert.equal(await cause("POST", "/v1/hello"), "400 invalid")
  for (const p of ["/v1/../x", "/v1//hello", "/v1/files%2fcontent"]) assert.equal(await cause("GET", p), "400 invalid", p)
  assert.equal(await cause("GET", "/join"), "404 gone")
  assert.equal(await cause("GET", "/v1/app.apk"), "404 gone")
})

test("a new certificate counts at once, closes what the old one opened, and is given six times an hour", T, async (t) => {
  const { app, clock } = await setUp(t)
  const live = await app.connect()
  const { notAfter, renewFrom } = await app.renewCertificate()
  assert.equal((await live.closed).code, N.CLOSE.replaced)
  assert.equal(notAfter - renewFrom, N.DEVICE_CERTIFICATE_RENEW_DAYS * N.DAY_MS)
  await app.connect()
  for (let i = 1; i < N.CERTIFICATES_PER_HOUR; i++) await app.renewCertificate()
  await assert.rejects(app.renewCertificate(), refused("wait_first", 429))
  await clock.advance(N.HOUR_MS)
  await app.renewCertificate()
  assert.equal((await app.http("POST", "/v1/certificate", { body: "{}" })).json.cause, "invalid", "it says nothing: the line it comes by says it all")
})

test("the fake app says nothing to a place that isn't the paired server", T, async (t) => {
  const { app, credential } = await setUp(t)
  const other = await otherCertificate()
  const over = await wrongTime("over")
  t.after(() => Promise.all([other.close(), over.close()]))
  await assert.rejects(new FakeApp({ ...app.way, port: other.port }, credential, { player }).connect(), (e) => e instanceof NotTheServer && e.why === "other_certificate")
  await assert.rejects(new FakeApp({ ...app.way, port: over.port, fingerprint: over.certificate.fingerprint }, credential, { player }).connect(), (e) => e instanceof NotTheServer && e.why === "out_of_its_time")
  assert.equal(other.bytes + over.bytes, 0)
})

test("a link is read whatever the order of its parts, and refused without a proof, a code or a place", () => {
  const proof = "a".repeat(64)
  const l = readLink(`look: nebrio://join#name=Attic%20box&paired=box.example:6327&at=[fd00::1]:6327&code=ABC&proof=${proof}&speaks=1&later=x`)
  assert.deepEqual(l, { proof, code: "ABC", at: [{ host: "fd00::1", port: 6327 }, { host: "box.example", port: 6327 }], name: "Attic box", speaks: 1 })
  for (const bad of [`#proof=${proof}&at=a:1`, `#code=A&at=a:1`, `#code=A&proof=${proof}`, `#code=A&proof=xyz&at=a:1`]) assert.throws(() => readLink(bad), bad)
})

// --- live ------------------------------------------------------------------------------------------------------------

test("whoever is let in and says no hello is closed in time; another version is closed without a word", T, async (t) => {
  const { app, clock, server } = await setUp(t)
  const mute = await app.connect({ hello: false })
  await clock.advance(N.HELLO_WITHIN_MS)
  assert.equal((await mute.closed).code, N.CLOSE.silent)
  const newer = await app.connect({ hello: { ...player.value("hello"), protocol: 2 } })
  assert.equal((await newer.closed).code, N.CLOSE.versions)
  assert.equal(newer.snapshot, undefined)
  const early = await app.connect({ hello: false })
  early.ask("chat.unfollow.request")
  assert.equal((await early.closed).code, N.CLOSE.broke)
  assert.equal(server.received.filter((r) => r.name === "chat.unfollow").length, 0)
  for (const first of ["not JSON", "[]", Buffer.from([1, 2])]) {
    const other = await app.connect({ hello: false })
    other.sendText(first)
    assert.equal((await other.closed).code, N.CLOSE.broke, String(first))
  }
})

test("something is heard within a second of any tick: a tick at once after a silence, else what goes out anyway, or a tick then", T, async (t) => {
  const { app, clock, server } = await setUp(t)
  const live = await app.connect()
  const heard = async () => (await live.ask("chat.unfollow.request"), live.ticks.length)
  live.tick()
  live.tick()
  await server.next("tick")
  await server.next("tick")
  await clock.advance(N.TICK_HEARD_WITHIN_MS - 1)
  assert.equal(live.ticks.length, 0, "the snapshot was only just sent, so it takes the second")
  await clock.advance(1)
  assert.equal(await heard(), 1, "one for both")

  live.tick()
  await server.next("tick")
  server.event("session_changed")
  await live.nextEvent()
  await clock.advance(N.TICK_HEARD_WITHIN_MS)
  assert.equal(await heard(), 1, "the event was heard")

  await clock.advance(N.TICK_HEARD_WITHIN_MS)
  live.tick()
  await server.next("tick")
  assert.equal(await heard(), 2, "after a second's silence it says one at once")
})

test("ticks: said after 40 s of silence, by both", T, async (t) => {
  const { app, clock, server } = await setUp(t)
  const live = await app.connect()
  await clock.advance(N.TICK_AFTER_MS)
  await server.next("tick") // the app's own
  await live.ask("chat.unfollow.request")
  assert.ok(live.ticks.length >= 1)

  const silent = await app.connect()
  const there = server.live.at(-1)!
  there.mute = true
  const before = silent.ticks.length
  await clock.advance(N.TICK_AFTER_MS)
  await server.next("tick")
  assert.equal(silent.ticks.length, before, "muted, it says no tick")
})

test("a connection that has said nothing for 90 s is closed", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  // The app's own clock stands still, so that it says no tick by itself.
  const still = new FakeApp(app.way, app.credential, { player, clock: new FakeClock() })
  const live = await still.connect()
  await server.live[0].ready
  await clock.advance(N.SILENT_AFTER_MS - 1)
  assert.ok(live.open)
  await clock.advance(1)
  assert.equal((await live.closed).code, N.CLOSE.silent)
  assert.ok(live.ticks.length >= 1)
})

test("events count up; a gap is a gap, and the fake app notices", T, async (t) => {
  const { app, server } = await setUp(t)
  const live = await app.connect()
  server.event("session_changed")
  server.event("session_changed")
  await live.nextEvent()
  assert.equal((await live.nextEvent()).seq, 3)
  assert.deepEqual(live.complaints, [])
  server.live[0].skip(2)
  server.event("session_changed")
  assert.equal((await live.nextEvent()).seq, 6)
  assert.deepEqual(live.complaints, ["seq 6 after 3"])
})

test("what can't be read is said by the fake app: no JSON, a missing field, an answer nobody asked for", T, async (t) => {
  const { app, server } = await setUp(t)
  const live = await app.connect()
  const there = server.live[0]
  there.raw("{")
  there.raw('{"type":"session_changed","seq":2}')
  there.skip() // the event that couldn't be read counted all the same
  there.raw(JSON.stringify({ ...player.value("chat.unfollow.answer"), requestId: "r-nobody", seq: 2 }))
  there.raw(Buffer.from([1, 2]))
  await live.ask("chat.unfollow.request")
  assert.equal(live.complaints.length, 4)
  assert.match(live.complaints[1], /^session_changed: /)
  assert.throws(() => there.event({ type: "session_changed", made: "up" }), "the fake server itself writes nothing the contract hasn't")
})

test("asked twice, a request is done once; with other fields it is refused; after a restart it is remembered", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  let done = 0
  server.always("message.send", () => (done++, "message.send.answer"))
  const live = await app.connect()
  const asked = live.ask("message.send.request")
  const first: any = await asked
  assert.equal(first.answer.repeat, false)
  assert.equal((await live.again(asked.requestId) as any).answer.repeat, true)
  const changed: any = await live.ask("message.send.request", { asItIs: true, change: { requestId: asked.requestId, text: "something else" } })
  assert.equal(changed.refused.cause, "invalid")
  await Promise.all([live.closed, server.restart()])
  assert.equal((await live.closed).code, N.CLOSE.restarting)
  const later = await app.connect()
  assert.notEqual(later.snapshot.bootId, live.snapshot.bootId)
  const repeated: any = await later.again(asked.requestId, live)
  assert.deepEqual([repeated.answer.repeat, repeated.ok], [true, first.ok])
  assert.equal(done, 1)
  clock.jump(N.ANSWERS_KEPT_MS)
  assert.equal((await later.again(asked.requestId, live) as any).answer.repeat, false)
  assert.equal(done, 2)
})

test("what only looks, and a pass, are remembered until a restart; following is done again each time", T, async (t) => {
  const { app, server } = await setUp(t)
  const done: Record<string, number> = {}
  for (const name of ["chat.follow", "files.list", "session.awaited", "session.rename", "speech.pass"]) server.always(name, () => ((done[name] = (done[name] ?? 0) + 1), `${name}.answer`))
  const live = await app.connect()
  const ids: Record<string, string> = {}
  const repeats = async (on: AppLive) => {
    const said: Record<string, boolean> = {}
    for (const [name, requestId] of Object.entries(ids)) said[name] = ((await on.again(requestId, live)) as any).answer.repeat
    return said
  }
  for (const name of ["chat.follow", "files.list", "session.awaited", "session.rename", "speech.pass"]) {
    const asked = live.ask(`${name}.request`)
    await asked
    ids[name] = asked.requestId
  }
  assert.deepEqual(await repeats(live), { "files.list": true, "session.awaited": true, "speech.pass": true, "chat.follow": false, "session.rename": true })
  await server.restart()
  assert.deepEqual(await repeats(await app.connect()), { "files.list": false, "session.awaited": false, "speech.pass": false, "chat.follow": false, "session.rename": true })
  assert.deepEqual(done, { "files.list": 2, "session.awaited": 2, "speech.pass": 2, "chat.follow": 3, "session.rename": 1 })
})

test("of the looks as much is remembered for a device as fits, the oldest going first; what was done stays", T, async (t) => {
  const { app, server } = await setUp(t)
  // The longest text a file is shown with; so many of them fit, and one more pushes the first out.
  const text = "x".repeat(100_000)
  const fit = Math.floor(N.LOOKS_KEPT_BYTES / (text.length + 1000))
  server.always("files.open", { ok: { ...player.value("files.open.answer").ok, text } })
  const live = await app.connect()
  const ask = async (what: string) => {
    const asked = live.ask(what)
    await asked
    return asked.requestId
  }
  const renamed = await ask("session.rename.request")
  const looks: string[] = []
  while (looks.length < fit) looks.push(await ask("files.open.request"))
  const again = async (requestId: string) => ((await live.again(requestId)) as any).answer.repeat
  assert.equal(await again(looks[0]), true)
  looks.push(await ask("files.open.request"))
  assert.deepEqual([await again(looks[1]), await again(looks[fit]), await again(renamed)], [true, true, true])
  assert.equal(await again(looks[0]), false)
})

test("a device's requests to one session are done one after the other, over a reconnection too; others and looks wait for nothing", T, async (t) => {
  const { app, server } = await setUp(t)
  const order: string[] = []
  let go!: () => void
  const gate = new Promise<void>((d) => (go = d))
  server.always("message.send", async (q) => {
    order.push(`${q.text} begins`)
    if (q.text === "one") await gate
    order.push(`${q.text} ends`)
    return "message.send.answer"
  })
  const live = await app.connect()
  const { sessionId } = player.value("message.send.request")
  const first = live.ask("message.send.request", { change: { text: "one" } })
  await server.next("message.send")
  live.drop()
  await first
  const next = await app.connect()
  const repeat = next.again(first.requestId, live)
  const second = next.ask("message.send.request", { change: { text: "two" } })
  await next.ask("session.rules.request", { change: { sessionId } })
  await next.ask("message.send.request", { change: { text: "elsewhere", sessionId: "another" } })
  assert.deepEqual(order, ["one begins", "elsewhere begins", "elsewhere ends"])
  go()
  assert.equal(((await repeat) as any).answer.repeat, true)
  await second
  assert.deepEqual(order.slice(3), ["one ends", "two begins", "two ends"])
})

test("what the server found in its files goes once to each device: at once to one that is connected, ten in one event, the oldest first", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  const [notice] = player.value("server_changed~changed-outside").notices
  const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ ...notice, says: `Found ${from + i}.` }))
  const said = (live: AppLive) => live.events.map((e: any) => e.notices.map((x: any) => x.says))
  const live = await app.connect()
  server.finds(many(23))
  await live.ask("chat.unfollow.request")
  const all = many(23).map((n) => n.says)
  assert.deepEqual(said(live), [all.slice(0, 10), all.slice(10, 20), all.slice(20)])
  assert.deepEqual(live.events.map((e: any) => e.seq), [2, 3, 4])
  server.finds(many(1, 23))
  await live.ask("chat.unfollow.request")
  assert.deepEqual(said(live).slice(3), [["Found 23."]], "only what is new")
  const other = await new FakeApp(app.way, server.addDevice("another"), { player, clock }).connect()
  await other.ask("chat.unfollow.request")
  assert.deepEqual(said(other).flat(), [...all, "Found 23."], "one that comes later hears all of it")
  assert.deepEqual(said(other).map((x) => x.length), [10, 10, 4])
  const again = await app.connect()
  await again.ask("chat.unfollow.request")
  assert.deepEqual(said(again), [], "once")
})
test("what the server found in its files goes once to each device, right after its first snapshot", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  const { notices } = player.value("server_changed~changed-outside")
  server.finds(notices)
  const told = async (who: FakeApp) => {
    const live = await who.connect()
    await live.ask("chat.unfollow.request")
    assert.deepEqual(live.complaints, [])
    return live.events
  }
  const [event, ...more] = await told(app)
  assert.deepEqual([event.type, event.seq, event.notices, more], ["server_changed", 2, notices, []])
  assert.equal(event.server.identity.fingerprint, server.fingerprint)
  assert.deepEqual(await told(app), [], "once")
  assert.equal((await told(new FakeApp(app.way, server.addDevice("another"), { player, clock }))).length, 1, "each device")
  await server.restart()
  assert.equal((await told(app)).length, 1, "while the server runs")
  assert.throws(() => server.finds([{ ...notices[0], kind: "made_up" }]))
})

test("every request and question named for remembering is the contract's", () => {
  assert.deepEqual(REQUESTS_NAMED_HERE.filter((n) => registry[n]?.kind !== "request"), [])
  const ask = player.value("settings.change.answer~needs-confirmation")
  for (const kind of KINDS_NAMED_HERE) {
    ask.refused.confirmation.kind = kind
    assert.deepEqual(readText("settings.change", "answer", JSON.stringify(ask)).unknownWords, [], kind)
  }
})

test("busy and a broken server aren't remembered", T, async (t) => {
  const { app, server } = await setUp(t)
  server.once("speech.remove", "speech.remove.answer~busy")
  const live = await app.connect()
  const asked = live.ask("speech.remove.request")
  assert.equal((await asked as any).refused.cause, "busy")
  const again: any = await live.again(asked.requestId)
  assert.deepEqual([again.answer.repeat, "ok" in again], [false, true])
})

test("the line cut in the middle of a request: before the server took it, or after it did it", T, async (t) => {
  const { app, server } = await setUp(t)
  let done = 0
  server.always("message.send", () => (done++, "message.send.answer"))
  for (const [when, repeat, times] of [["before", false, 1], ["after", true, 2]] as const) {
    server.cutAt("message.send", when)
    const live = await app.connect()
    const asked = live.ask("message.send.request")
    assert.deepEqual(await asked, { unknown: "dropped" })
    const next = await app.connect()
    assert.equal((await next.again(asked.requestId, live) as any).answer.repeat, repeat, when)
    assert.equal(done, times)
    await next.close()
  }
  // The app's side drops it while the server holds the answer.
  const live = await app.connect()
  const hold = server.hold("message.send")
  const asked = live.ask("message.send.request")
  await hold.arrived
  live.drop()
  assert.deepEqual(await asked, { unknown: "dropped" })
  hold.release()
  assert.equal((await (await app.connect()).again(asked.requestId, live) as any).answer.repeat, true)
})

test("answers can change places, and one that doesn't come is not known", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  const live = await app.connect()
  const order: string[] = []
  const hold = server.hold("message.send")
  const slow = live.ask("message.send.request").then(() => order.push("slow"))
  await hold.arrived
  await live.ask("chat.unfollow.request").then(() => order.push("quick"))
  hold.release()
  await slow
  assert.deepEqual(order, ["quick", "slow"])
  const never = server.hold("message.send")
  const lost = live.ask("message.send.request")
  await never.arrived
  await clock.advance(N.ANSWER_WITHIN_MS)
  assert.deepEqual(await lost, { unknown: "late" })
})

test("a yes is good once, for the same device and the same fields, for five minutes", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  server.asksFirst("settings.change", "settings.change.answer~needs-confirmation")
  const live = await app.connect()
  const base = { ...player.value("settings.change.request"), confirmed: undefined }
  const say = async (on: AppLive, yes?: string, more = {}) => (await on.ask({ ...base, ...(yes ? { confirmed: [yes] } : {}), ...more })) as any
  const ask = async (): Promise<string> => (await say(live)).refused.confirmation.id
  const yes = await ask()
  assert.ok((await say(live, yes)).ok)
  assert.notEqual((await say(live, yes)).refused.confirmation.id, yes, "only once; then it is asked anew")
  const late = await ask()
  await clock.advance(N.CONFIRMATION_LIFE_MS)
  assert.ok((await say(live, late)).refused)
  const other = await new FakeApp(app.way, server.addDevice("another"), { player, clock }).connect()
  assert.ok((await say(other, await ask())).refused)
  assert.ok((await say(live, await ask(), { on: !base.on })).refused)
  assert.ok((await say(live, "made up")).refused)
  assert.ok((await say(live, await ask())).ok)
})

test("a request the server doesn't know, one that is wrong, one that is too long", T, async (t) => {
  const { app } = await setUp(t)
  const live = await app.connect()
  const unknown: any = await live.ask({ type: "tea.make", cups: 2 })
  assert.deepEqual([unknown.refused.cause, unknown.refused.update], ["server_too_old", "server"])
  const wrong: any = await live.ask({ type: "chat.follow", conversation: 7 })
  assert.deepEqual([wrong.refused.cause, wrong.refused.field], ["invalid", "conversation"])
  live.sendText("x".repeat(N.APP_FRAME_BYTES + 1))
  assert.equal((await live.closed).code, N.CLOSE.overAFrame)
})

test("a device's fifth live connection is closed, however many other devices have open", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  for (let i = 0; i < N.UNPROVED_ALL + 1; i++) await new FakeApp(app.way, server.addDevice(`d${i}`), { player, clock }).connect()
  const mine = []
  for (let i = 0; i < N.LIVE_PER_DEVICE; i++) mine.push(await app.connect())
  assert.equal((await (await app.connect({ hello: false })).closed).code, N.CLOSE.connectionsAtMost)
  await mine[0].close()
  await app.connect()
})

test("strangers have places of their own: the ninth from one source takes that of the first", T, async (t) => {
  const { app, server } = await setUp(t)
  const live = await app.connect()
  const lines = []
  for (let i = 0; i <= N.UNPROVED_PER_SOURCE; i++) {
    const line = createConnection(server.port, server.host)
    const gone = once(line.on("error", () => {}), "close")
    await once(line, "connect")
    lines.push({ line, gone })
  }
  await lines[0]!.gone
  assert.deepEqual(lines.slice(1).map((l) => l.line.destroyed), lines.slice(1).map(() => false))
  assert.ok(live.open, "a device's place is no stranger's")
  assert.ok((await app.connect()).open, "and a device finds one with all of those taken")
  for (const l of lines) l.line.destroy()
})

test("removed, turned off, behind, too big: each closes with its own code", T, async (t) => {
  const { app, server, credential, clock } = await setUp(t)
  const other = server.addDevice("stays")
  const stays = await new FakeApp(app.way, other, { player, clock }).connect()
  const live = await app.connect()
  const terminal = await app.terminal({ session: "se-1" })
  await terminal.next()
  const removed = server.removeDevice(credential.deviceId)
  terminal.send({ type: "terminal.input", data: "rm" })
  live.ask("message.send.request")
  await removed
  assert.equal((await live.closed).code, N.CLOSE.removed)
  assert.equal(server.terminals[0].typed, "", "nothing that comes after the last frame is passed on")
  assert.ok(!server.received.some((r) => r.name === "terminal.input" || r.name === "message.send"))
  assert.deepEqual(await terminal.next(), { type: "terminal.ended", why: "device_removed" })
  assert.equal((await terminal.closed).code, N.CLOSE.removed)
  await assert.rejects(app.connect(), refused("device_unknown"))
  assert.ok(stays.open)

  const there = server.live.find((c) => c.open)!
  there.raw("x".repeat(N.SERVER_FRAME_BYTES + 1))
  assert.equal((await stays.closed).code, N.CLOSE.broke)

  const slow = await new FakeApp(app.way, other, { player, clock }).connect()
  slow.stopReading()
  const behind = server.live.at(-1)!
  // The system's own buffers take a part, whatever their size is here; what is over the limit waits in the server.
  const big = JSON.stringify({ type: "tick", at: 1, pad: "x".repeat(N.SERVER_FRAME_BYTES - 100) })
  for (let i = 0; i < 40 && !behind.gaveUp; i++) behind.raw(big)
  assert.equal(behind.gaveUp, N.CLOSE.behind)
  slow.drop()
  await behind.closed

  const last = await new FakeApp(app.way, other, { player, clock }).connect()
  await server.turnOffWayIn()
  assert.equal((await last.closed).code, N.CLOSE.wayInOff)
  await assert.rejects(new FakeApp(app.way, other, { player, clock }).connect(), { code: "ECONNREFUSED" })
  await server.listen()
  await new FakeApp(app.way, other, { player, clock }).connect()
})

test("an answer says the seq of the last event before it", T, async (t) => {
  const { app, server } = await setUp(t)
  server.always("settings.change", (_q, c) => (c.event("settings_changed"), "settings.change.answer"))
  const live = await app.connect()
  const r: any = await live.ask("settings.change.request")
  assert.equal(r.answer.seq, 2)
  assert.equal(live.events.at(-1).type, "settings_changed")
  assert.deepEqual(live.complaints, [])
})

// --- the channels ----------------------------------------------------------------------------------------------------

test("a take's pass is good once, for its device, for thirty seconds", T, async (t) => {
  const { app, server, clock } = await setUp(t)
  const live = await app.connect()
  const pass = async () => ((await live.ask("speech.pass.request")) as any).ok.pass as string
  const one = await pass()
  await assert.rejects(new FakeApp(app.way, server.addDevice("another"), { player, clock }).speech(one), refused("gone", 404))
  await assert.rejects(app.speech(one), refused("gone"), "it was used up by the first try")
  const old = await pass()
  await clock.advance(N.PASS_LIFE_MS)
  await assert.rejects(app.speech(old), refused("gone"))
  await assert.rejects(app.speech("made-up"), refused("gone"))
  await app.speech(await pass())
})

test("a terminal: the screen first, then keys and sizes one way and output the other", T, async (t) => {
  const { app, server } = await setUp(t)
  const c = await app.terminal({ session: "se-1", earlier: 100 })
  assert.equal((await c.next()).type, "terminal.screen")
  c.send({ type: "terminal.input", data: "ls" })
  c.send({ type: "terminal.input", data: "\r" })
  c.send({ type: "terminal.resize", cols: 80, rows: 24 })
  await server.next("terminal.resize")
  const there = server.terminals[0]
  assert.deepEqual([there.typed, there.size], ["ls\r", { cols: 80, rows: 24 }])
  there.send({ type: "terminal.output", data: "\u001b[1mshelf" })
  assert.equal((await c.next()).data, "\u001b[1mshelf")
  there.end("session_ended")
  assert.equal((await c.next()).why, "session_ended")
  assert.equal((await c.closed).code, N.CLOSE.normal)
})

test("a take: start, sound, stop, the finished text; sound before the start or too much of it ends it", T, async (t) => {
  const { app, server } = await setUp(t)
  const live = await app.connect()
  const open = async () => app.speech(((await live.ask("speech.pass.request")) as any).ok.pass)
  const start = { ...player.value("speech.start"), takeId: "take-77" }
  const c = await open()
  c.send(start)
  c.sound(Buffer.alloc(3200))
  assert.deepEqual(await c.next(), { type: "speech.ready", takeId: "take-77" })
  c.send({ type: "speech.stop", takeId: "take-77", keep: true })
  assert.equal((await c.next()).type, "speech.done")
  assert.equal((await c.closed).code, N.CLOSE.normal)
  assert.deepEqual(server.takes[0].sound, [3200])
  const dropped = await open()
  dropped.send(start)
  await dropped.next()
  dropped.send({ type: "speech.stop", takeId: "take-77", keep: false })
  await dropped.closed
  assert.equal(dropped.frames.length, 1, "nothing more comes for a dropped take")
  const early = await open()
  early.sound(Buffer.alloc(2))
  await early.closed
  assert.equal(server.takes.at(-1)!.sound.length, 0)
  const much = await open()
  much.send(start)
  much.sound(Buffer.alloc(32_002))
  await much.closed
  assert.equal(server.takes.at(-1)!.sound.length, 0)
})

// --- transfers -------------------------------------------------------------------------------------------------------

test("the app file and downloads go on where they broke off, unless they have changed", T, async (t) => {
  const { app, server } = await setUp(t)
  server.app = randomBytes(50_000)
  server.fail("/v1/app.apk", { cutAfter: 20_000 })
  const half = await app.http("GET", "/v1/app.apk", { by: null })
  assert.deepEqual([half.broken, half.body.length], [true, 20_000])
  const etag = half.headers.etag!
  const rest = await app.http("GET", "/v1/app.apk", { by: null, headers: { range: "bytes=20000-", "if-range": etag } })
  assert.equal(rest.status, 206)
  assert.ok(Buffer.concat([half.body, rest.body]).equals(server.app))
  assert.equal(rest.headers["content-disposition"], undefined)
  const past = await app.http("GET", "/v1/app.apk", { headers: { range: "bytes=50000-", "if-range": etag } })
  assert.deepEqual([past.status, past.headers["content-range"], past.json.cause], [416, "bytes */50000", "invalid"])
  server.app = randomBytes(100)
  const anew = await app.http("GET", "/v1/app.apk", { headers: { range: "bytes=50-", "if-range": etag } })
  assert.deepEqual([anew.status, anew.body.length], [200, 100])

  server.files.set("/home/priya/a shelf.txt", Buffer.from("planks"))
  const file = await app.http("GET", `/v1/files/content?path=${encodeURIComponent("/home/priya/a shelf.txt")}`)
  assert.deepEqual([file.body.toString(), file.headers["content-disposition"]], ["planks", "attachment; filename*=UTF-8''a%20shelf.txt"])
  assert.equal((await app.http("GET", "/v1/files/content?path=/none")).status, 404)
  server.fail("/v1/files", { cutAfter: 0 })
  await assert.rejects(app.http("GET", "/v1/files/content?path=/none"))
})

test("a private view is shown once", T, async (t) => {
  const { app } = await setUp(t)
  const live = await app.connect()
  const { ticket } = ((await live.ask("files.view_private.request")) as any).ok
  const r = await app.http("GET", `/v1/view/${ticket}`)
  assert.deepEqual([r.status, r.headers["content-disposition"], r.body.toString()], [200, "inline", "a picture"])
  assert.equal((await app.http("GET", `/v1/view/${ticket}`)).status, 404)
})

test("an upload goes on where it broke off; gaps, a second one at once, too big, nameless and empty are refused", T, async (t) => {
  const { app, server } = await setUp(t)
  const bytes = randomBytes(10_000)
  const put = (id: string, body: Buffer, headers: Record<string, string> = {}) => app.http("PUT", `/v1/uploads/${id}`, { body, headers: { "x-file-name": "oak%20shelf.jpg", ...headers } })
  const part = await put("u1", bytes.subarray(0, 4000), { "content-range": "bytes 0-3999/10000" })
  assert.deepEqual([part.status, part.headers["x-received"]], [202, "4000"])
  assert.equal((await app.http("HEAD", "/v1/uploads/u1")).headers["x-received"], "4000")
  const gap = await put("u1", bytes.subarray(5000), { "content-range": "bytes 5000-9999/10000" })
  assert.deepEqual([gap.status, gap.json.field, gap.headers["x-received"]], [409, "content-range", "4000"])
  const whole = await put("u1", bytes.subarray(4000), { "content-range": "bytes 4000-9999/10000" })
  assert.deepEqual([whole.status, whole.json.name, whole.json.size], [200, "oak shelf.jpg", 10_000])
  assert.ok(server.uploads.get("u1")!.bytes.equals(bytes))
  assert.equal((await put("u1", bytes)).status, 200, "sent again it is still the one")
  assert.equal((await put("u2", bytes, { "content-range": `bytes 0-9999/${N.UPLOAD_BYTES + 1}` })).status, 413)
  assert.equal((await put("u3", bytes, { "x-file-name": "" })).json.field, "x-file-name")
  assert.equal((await put("u4", Buffer.alloc(0))).json.cause, "invalid")
  // The line breaks in the middle: what came stays.
  await assert.rejects(app.http("PUT", "/v1/uploads/u5", { body: bytes, cutAfter: 3000, headers: { "x-file-name": "x" } }))
  let received = 0
  while (!received) received = Number((await app.http("HEAD", "/v1/uploads/u5")).headers["x-received"])
  assert.equal(received, 3000)
})

test("an app's log is taken six times an hour and not kept", T, async (t) => {
  const { app, server } = await setUp(t)
  for (let i = 0; i < N.APP_LOGS_PER_HOUR; i++) assert.equal((await app.http("POST", "/v1/app-logs", { body: "a line" })).json.size, 6)
  const r = await app.http("POST", "/v1/app-logs", { body: "a line" })
  assert.deepEqual([r.status, r.headers["retry-after"]], [429, "3600"])
  assert.equal(server.received.filter((x) => x.name === "POST /v1/app-logs").every((x) => typeof x.value === "number"), true)
  assert.equal((await app.http("POST", "/v1/app-logs", { body: Buffer.alloc(N.APP_LOG_BYTES + 1) })).status, 413)
})

test("HTTP that hangs, that is refused as told, that is something else altogether", T, async (t) => {
  const { app, server } = await setUp(t)
  let go!: () => void
  server.fail("/v1/hello", { until: new Promise<void>((d) => (go = d)) })
  const slow = app.hello()
  await server.next("GET /v1/hello")
  await nothingWithin(slow)
  go()
  assert.equal((await slow).product, "nebrio")
  server.fail("/v1/live", { refuse: "http.refusal~certificate" })
  await assert.rejects(app.connect(), refused("certificate_needed"))
  server.fail("/v1/live", { cutAfter: 0 })
  await assert.rejects(app.connect())
  server.fail("/v1/hello", { raw: { status: 200, headers: { "content-type": "text/html" }, body: "<p>" } })
  await assert.rejects(app.hello())
  await app.connect()
})

test("the pairing page's hand-over names the address the phone came by, and no script but the page's own may run", T, async (t) => {
  const { app, server } = await setUp(t)
  server.showCode()
  const r = await app.http("GET", "/join", { by: null })
  assert.equal(r.status, 200)
  assert.match(r.body.toString(), new RegExp(server.address.replaceAll(".", "\\.")))
  assert.match(String(r.headers["content-security-policy"]), /script-src 'sha256-/)
  assert.equal(r.headers["referrer-policy"], "no-referrer")
})
