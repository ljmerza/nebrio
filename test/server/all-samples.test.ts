/**
 * The fake server and the fake app say every sample of the contract to each other, each once, over the way it goes in
 * earnest: HTTP, the live connection, a terminal's and a take's channel, a command's output.
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { requestNames, type Refusal } from "../contract.ts"
import { FakeApp, type AppLive } from "../app/fake-app.ts"
import { Player, readText, sameText, type Sample } from "../fixtures/player.ts"
import { FakeServer } from "./fake-server.ts"

const player = new Player()
const run = promisify(execFile)

/** What each side puts in itself: whose turn it is, when, and what only holds once. The rest arrives as the sample has it. */
function bare(value: any): string {
  const v = structuredClone(value)
  for (const k of ["bootId", "deviceId", "requestId", "seq", "serverTime"]) delete v[k]
  if (v.type === "snapshot") delete v.server.identity.fingerprint
  if (v.type === "answer" && v.to === "speech.pass") delete v.ok
  if (v.type === "answer" && v.ok?.ticket) delete v.ok.ticket
  if (v.refused?.confirmation) for (const k of ["id", "expiresAt"]) delete v.refused.confirmation[k]
  return sameText(v)
}

test("every sample is sent and read once", { timeout: 60_000 }, async (t) => {
  const server = await FakeServer.start({ player })
  t.after(() => server.stop())
  const credential = server.addDevice()
  const app = new FakeApp({ host: server.host, port: server.port, fingerprint: server.fingerprint }, credential, { player })
  const read = new Map<string, number>()
  const did = (s: Sample) => read.set(s.id, (read.get(s.id) ?? 0) + 1)
  const noted = (s: Sample, live: AppLive, before: number) => assert.equal(live.unknown.length > before, s.unknown, `${s.id}: what is unknown is noted, and nothing else`)

  // The picture: a connection for each, since a snapshot is only ever the first frame.
  for (const s of player.of("snapshot")) {
    server.snapshot = s.id
    const live = await app.connect()
    assert.equal(bare(live.snapshot), bare(readText(s.name, s.role, s.text).value), s.id)
    noted(s, live, 0)
    assert.deepEqual(live.complaints, [], s.id)
    did(s)
    await live.close()
  }
  server.snapshot = "snapshot"

  const live = await app.connect({ hello: player.value("hello") })
  assert.equal(sameText((await server.next("hello")).value), sameText(player.value("hello")))
  did(player.sample("hello"))
  const there = server.live.at(-1)!
  const tick = player.sample("tick")
  live.sendText(tick.text)
  assert.equal(sameText((await server.next("tick")).value), sameText(JSON.parse(tick.text)))
  did(tick)

  for (const s of player.ofKind("event")) {
    if (s.name === "snapshot") continue
    const before = live.unknown.length
    const events = live.events.length
    there.event(s.id)
    // Something asked and answered behind it: by then the event was read, whatever it was.
    server.once("chat.unfollow", { ok: player.value("chat.unfollow.answer").ok })
    await live.ask("chat.unfollow.request")
    if (live.events.length > events) assert.equal(bare(live.events.at(-1)), bare(readText(s.name, s.role, s.text).value), s.id)
    else assert.fail(`${s.id} wasn't read: ${live.complaints.at(-1)}`)
    noted(s, live, before)
    did(s)
  }
  while (server.received.at(-1)?.name === "chat.unfollow") server.received.pop()

  for (const name of requestNames) {
    const requests = player.of(name, "request").filter((s) => !s.unknown)
    const answers = player.of(name, "answer")
    for (let i = 0; i < Math.max(requests.length, answers.length); i++) {
      // One side may have more samples than the other; the plain one fills in, and isn't counted again.
      const q = requests[i] ?? requests[0]
      const a = answers[i] ?? answers[0]
      const before = live.unknown.length
      const frame = JSON.parse(q.text)
      server.once(name, a.id)
      const outcome: any = await live.ask(frame)
      const got = server.received.at(-1)!
      assert.equal(got.name, name)
      assert.equal(bare(got.value), bare(readText(name, "request", q.text, "request").value), q.id)
      assert.equal(bare(outcome.answer), bare({ ...(readText(name, "answer", a.text).value as object), repeat: false }), a.id)
      noted(a, live, before)
      if (requests[i]) did(q)
      if (answers[i]) did(a)
    }
    for (const q of player.of(name, "request").filter((s) => s.unknown)) {
      const outcome: any = await live.ask(q.id)
      assert.equal(outcome.refused?.cause, "invalid", `${q.id}: a request with something unknown is refused`)
      assert.ok(outcome.refused.field, q.id)
      did(q)
    }
  }
  assert.deepEqual(live.complaints, [])

  // Terminal: the server's frames, then the app's.
  for (const s of player.ofKind("terminal")) {
    const first = s.name === "terminal.screen"
    server.screen = first ? s.id : "terminal.screen"
    const channel = await app.terminal({ session: "se-1" })
    const mine = await channel.next()
    if (first) assert.equal(sameText(mine), sameText(readText(s.name, s.role, s.text).value), s.id)
    else if (s.name === "terminal.input" || s.name === "terminal.resize") {
      channel.send(JSON.parse(s.text))
      assert.equal(sameText((await server.next(s.name)).value), sameText(JSON.parse(s.text)), s.id)
    } else {
      server.terminals.at(-1)!.send(s.id)
      assert.equal(sameText(await channel.next()), sameText(JSON.parse(s.text)), s.id)
    }
    assert.deepEqual(channel.complaints, [], s.id)
    channel.close()
    did(s)
  }

  // Speech: every take begins with its start.
  server.speech = { ready: false, end: undefined }
  for (const s of player.ofKind("speech")) {
    const value = JSON.parse(s.text)
    const pass: any = await live.ask("speech.pass.request")
    const channel = await app.speech(pass.ok.pass)
    const start = s.name === "speech.start" ? value : { ...player.value("speech.start"), takeId: value.takeId }
    channel.send(start)
    const started = (await server.next("speech.start")).value
    if (s.name === "speech.stop") {
      channel.send(value)
      assert.equal(sameText((await server.next(s.name)).value), sameText(readText(s.name, s.role, s.text).value), s.id)
    } else if (s.name === "speech.start") assert.equal(sameText(started), sameText(readText(s.name, s.role, s.text).value), s.id)
    else {
      server.takes.at(-1)!.send(s.id)
      assert.equal(sameText(await channel.next()), sameText(readText(s.name, s.role, s.text).value), s.id)
    }
    assert.deepEqual(channel.complaints, [], s.id)
    channel.close()
    did(s)
  }
  await live.close()

  for (const s of player.ofKind("http")) {
    const said = (r: { body: Buffer }) => sameText(readText(s.name, s.role, r.body.toString("utf8")).value)
    const wanted = sameText(readText(s.name, s.role, s.text).value)
    if (s.name === "http.refusal") {
      server.fail("/v1/files/content", { refuse: s.id })
      const r = await app.http("GET", "/v1/files/content?path=x")
      assert.equal(said(r), wanted, s.id)
      assert.ok(r.status >= 400, s.id)
      assert.equal(r.headers["retry-after"], (JSON.parse(s.text) as Refusal).retryAfterSeconds?.toString(), s.id)
    } else if (s.name.endsWith(".request")) {
      // The sample's code is made up: it is read whole and then found wrong.
      const r = await app.http("POST", "/v1/join", { body: s.text })
      assert.equal(r.json.cause, "no_code_showing", s.id)
      assert.equal(sameText((await server.next("POST /v1/join")).value), wanted, s.id)
    } else {
      const [method, path] = { "http.hello.answer": ["GET", "/v1/hello"], "http.pair.answer": ["POST", "/v1/join"], "http.certificate.answer": ["POST", "/v1/certificate"], "http.upload.answer": ["PUT", "/v1/uploads/up-51"], "http.app_log.answer": ["POST", "/v1/app-logs"] }[s.name] ?? assert.fail(`no way for ${s.id}`)
      server.fail(path, { raw: { status: 200, headers: { "content-type": "application/json" }, body: s.text } })
      assert.equal(said(await app.http(method, path, method === "GET" ? {} : { body: "{}" })), wanted, s.id)
      if (method !== "GET") await server.next(`${method} ${path}`)
    }
    did(s)
  }

  const commands = fileURLToPath(new URL("commands.ts", import.meta.url))
  const cli = player.ofKind("cli")
  const print = (...ids: string[]) => run(process.execPath, [commands, ...ids], { timeout: 60_000, maxBuffer: 1 << 24 }).then(({ stdout }) => ({ stdout, code: 0 }), (e) => ({ stdout: e.stdout as string, code: e.code as number }))
  assert.deepEqual([(await print("cli.refused~no-session")).code, (await print("cli.refused~too-many-announced")).code, (await print("cli.work.begun")).code], [77, 75, 0], "each ends as its record says")
  const { stdout: printed } = await print(...cli.map((s) => s.id))
  const lines = printed.trimEnd().split("\n")
  assert.equal(lines.length, cli.length, "one line each")
  for (const [i, s] of cli.entries()) {
    assert.equal(sameText(readText(s.name, s.role, lines[i]).value), sameText(readText(s.name, s.role, s.text).value), s.id)
    did(s)
  }

  assert.deepEqual(player.all.filter((s) => read.get(s.id) !== 1).map((s) => `${s.id}: ${read.get(s.id) ?? 0}`), [])
  assert.equal(read.size, player.all.length)
})
