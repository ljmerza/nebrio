/** The server's own recogniser: said beforehand, fetched, checked, started apart, taken away (TS-21, TS-22). */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { cpus } from "node:os"
import { loadSample } from "../../codec/src/testing/index.ts"
import { releaseFor, SYSTEMS } from "../src/speech/release.ts"
import { settle, tempDir, until } from "./kit.ts"
import { fetchPlace, SECOND, sound, speaking, withOwn, wyoming } from "./speech-kit.ts"

/** No recogniser of a test may hold the run. */
const LIMIT = { timeout: 60_000 }

const GB = 2 ** 30
const sample = (name: string): any => (loadSample(name).value as any).speech.state
const speech = (root: string, ...p: string[]) => join(root, "state", "speech", ...p)
const everyFileIn = (d: string): string[] => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => join(e.parentPath, e.name))

test("T-5.3: a server without a recogniser says how large its own is, fetches it step by step, and listens with it", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  const s = await speaking(t, { release: place.release })
  assert.deepEqual(s.state(), { kind: "can_fetch", bytes: place.bytes })
  assert.equal(s.core.picture.view().speech!.ownBytes, undefined)
  const app = s.app()
  assert.deepEqual(app.frames.find((f) => f.type === "snapshot").speech.state, { kind: "can_fetch", bytes: place.bytes })
  const seen: any[] = []
  const put = s.core.picture.setSpeech.bind(s.core.picture)
  s.core.picture.setSpeech = (x) => (seen.push(x.state), put(x))
  const a = await app.ask("speech.fetch", { bytes: place.bytes })
  assert.deepEqual(a.ok, { done: true, already: false })
  assert.deepEqual((await app.ask("speech.fetch", { bytes: place.bytes })).ok, { done: true, already: true })
  await s.became("ready")
  assert.deepEqual(s.core.picture.view().speech, { state: { kind: "ready", by: "own" }, languages: ["en"], checkedAt: s.time.now(), ownBytes: everyFileIn(speech(s.root, "files")).reduce((n, f) => n + statSync(f).size, 0), credit: place.release.credit })
  const steps = seen.filter((x) => x.kind === "fetching")
  assert.deepEqual([...new Set(steps.map((x) => x.step))], ["downloading", "checking", "unpacking"])
  assert.ok(steps.every((x, i) => x.bytes === place.bytes && x.got <= x.bytes && (i === 0 || x.got >= steps[i - 1].got)))
  assert.deepEqual(place.asked, ["/engine.tgz", "/model.tgz"])
  // In place it isn't fetched again, whatever size is named.
  assert.deepEqual((await app.ask("speech.fetch", { bytes: 5 })).ok, { done: true, already: true })

  // STORAGE §2.9: each file with its size and SHA-256; 0644 in 0755; nothing left of the fetching.
  const own = JSON.parse(readFileSync(speech(s.root, "own.json"), "utf8"))
  assert.deepEqual([own.format, own.version], [1, "made-up-1"])
  const there = everyFileIn(speech(s.root, "files"))
  assert.equal(own.files.length, there.length)
  for (const f of own.files) {
    const b = readFileSync(speech(s.root, "files", f.path))
    assert.deepEqual([f.bytes, f.sha256], [b.length, createHash("sha256").update(b).digest("hex")])
    assert.equal(statSync(speech(s.root, "files", f.path)).mode & 0o777, 0o644)
  }
  assert.equal(statSync(speech(s.root, "own.json")).mode & 0o777, 0o644)
  assert.equal(statSync(speech(s.root, "files")).mode & 0o777, 0o755)
  assert.equal(existsSync(speech(s.root, "part")), false)
})

test("T-5.3: it says beforehand when the computer is too small or of another kind, and then fetches nothing", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  for (const [o, name] of [
    [{ release: place.release, memory: () => 2_000_000_000 }, "speech_changed~cannot"],
    [{ release: place.release, freeDisk: () => 1 * GB }, "speech_changed~cannot-disk"],
    [{ release: null }, "speech_changed~cannot-wrong-kind"],
  ] as const) {
    const s = await speaking(t, o)
    // The sample's sentence, with this recogniser's own numbers where they are others.
    const says = sample(name).says.replace("2.6 GB are needed and 1.1 GB", "2 GB are needed and 1 GB")
    assert.deepEqual(s.state(), { ...sample(name), says })
    const app = s.app()
    const r = (await app.ask("speech.fetch", { bytes: place.bytes })).refused
    assert.deepEqual([r.cause, r.says], ["machine_cannot", o.release === null ? (loadSample("speech.fetch.answer~cannot").value as any).refused.says : says])
    assert.equal((await app.ask("speech.pass")).refused.cause, "feature_off")
    s.stop()
  }
  assert.deepEqual(place.asked, [])
})

test("speech.fetch: another size than the person saw is stale", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  const s = await speaking(t, { release: place.release })
  const r = (await s.app().ask("speech.fetch", { bytes: place.bytes + 1 })).refused
  assert.deepEqual(r, (loadSample("speech.fetch.answer~stale").value as any).refused)
  assert.deepEqual(place.asked, [])
})

test("TS-22: a changed byte, a longer or shorter file, or another address: deleted, never unpacked, and said", LIMIT, async (t) => {
  const cases: [string, string, (res: any, body: Buffer) => void][] = [
    ["a changed byte", "wrong_file", (res, b) => { const c = Buffer.from(b); c[c.length >> 1]! ^= 1; res.end(c) }],
    ["longer", "wrong_file", (res, b) => res.end(Buffer.concat([b, Buffer.from("x")]))],
    ["without end", "wrong_file", (res) => { const more = () => { while (!res.destroyed && res.write(Buffer.alloc(65_536))); }; res.on("drain", more); more() }],
    ["shorter", "wrong_file", (res, b) => res.end(b.subarray(1))],
    ["another address", "download_failed", (res) => { res.writeHead(302, { location: "http://127.6.0.9:9/model.tgz" }); res.end() }],
    ["no redirect's end", "download_failed", (res) => { res.writeHead(302, { location: "/model.tgz" }); res.end() }],
    ["not there", "download_failed", (res) => { res.writeHead(404); res.end("no") }],
    ["cut off", "download_failed", (res, b) => { res.writeHead(200, { "content-length": b.length }); res.write(b.subarray(0, 50)); setTimeout(() => res.destroy(), 20) }],
  ]
  for (const [what, why, answer] of cases) {
    const place = await fetchPlace(t)
    place.answer.set("/model.tgz", (_q, res, b) => answer(res, b))
    const s = await speaking(t, { release: place.release })
    const app = s.app()
    await app.ask("speech.fetch", { bytes: place.bytes })
    const st = await s.became("failed")
    assert.equal(st.why, why, what)
    if (why === "wrong_file") assert.equal(st.says, sample("speech_changed~wrong-file").says)
    assert.equal(st.bytes, place.bytes)
    assert.deepEqual([existsSync(speech(s.root, "part")), existsSync(speech(s.root, "files")), existsSync(speech(s.root, "own.json"))], [false, false, false], what)
    assert.equal((await app.ask("speech.pass")).refused.cause, "feature_off")
    // Offered anew, and then it works.
    place.answer.clear()
    await app.ask("speech.fetch", { bytes: place.bytes })
    await s.became("ready")
    s.stop()
  }
})

test("TS-22: a redirect is followed only to an address the release names, and those are all encrypted", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  // The very bytes the release names, at another path of the address it names.
  const model = Buffer.from(await (await fetch(place.release.pieces[1]!.url)).arrayBuffer())
  place.answer.set("/model.tgz", (_q, res) => { res.writeHead(302, { location: "/elsewhere.tgz" }); res.end() })
  place.answer.set("/elsewhere.tgz", (_q, res) => { res.writeHead(200); res.end(model) })
  const s = await speaking(t, { release: place.release })
  await s.app().ask("speech.fetch", { bytes: place.bytes })
  await s.became("ready")
  assert.equal(place.asked.at(-1), "/elsewhere.tgz")
  // Another address isn't even asked, though it has the very file.
  const other = await fetchPlace(t)
  const wrong = await fetchPlace(t)
  wrong.answer.set("/model.tgz", (_q, res) => { res.writeHead(302, { location: other.release.pieces[1]!.url }); res.end() })
  const no = await speaking(t, { release: wrong.release })
  await no.app().ask("speech.fetch", { bytes: wrong.bytes })
  assert.match((await no.became("failed")).says, /sent on to another address/)
  assert.deepEqual(other.asked, [])
  assert.ok(SYSTEMS.length >= 4)
  for (const system of SYSTEMS) {
    const r = releaseFor(system)!
    assert.equal(r.pieces.length, 3)
    for (const p of r.pieces) {
      assert.ok(p.origins.includes(new URL(p.url).origin))
      assert.ok(p.origins.every((o) => o.startsWith("https://")))
      assert.ok(p.algorithm === "sha256" ? /^[0-9a-f]{64}$/.test(p.digest) : Buffer.from(p.digest, "base64").length === 64)
      assert.ok(p.bytes > 0)
    }
    assert.match(r.credit, /^Speech model: .+NVIDIA, licensed CC BY 4\.0\.\nProgram that runs it: sherpa-onnx.+Apache-2\.0 licence\.$/, "the makers are named, in the sample's two lines")
    assert.deepEqual(r.credit.replace(/: .+?, /g, ": …, ").replace("Apache-2.0", "MIT"), (loadSample("speech_changed~can-fetch").value as any).speech.credit.replace(/: .+?, /g, ": …, "))
  }
  assert.equal(releaseFor("sunos-sparc"), null)
  assert.equal(releaseFor("linux-x64", { glibc: false }), null)
})

test("T-5.3: a site that stops answering fails after a minute; a full disk is said", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  place.answer.set("/model.tgz", (_q, res, b) => { res.writeHead(200, { "content-length": b.length }); res.write(b.subarray(0, 50)) })
  const s = await speaking(t, { release: place.release })
  await s.app().ask("speech.fetch", { bytes: place.bytes })
  await until(async () => (await s.time.advance(1_000), s.state().got > place.release.pieces[0]!.bytes), 5_000, "the first bytes")
  await s.time.advance(61_000)
  assert.deepEqual({ ...(await s.became("failed")), at: 0, bytes: 0 }, { ...sample("speech_changed~failed-download-failed"), at: 0, bytes: 0 })
  s.stop()

  const place2 = await fetchPlace(t)
  const dir = tempDir(t, "tar")
  writeFileSync(join(dir, "tar"), "#!/bin/sh\necho 'tar: main.js: Cannot write: No space left on device' >&2\nexit 2\n", { mode: 0o755 })
  const s2 = await speaking(t, { release: place2.release, tar: join(dir, "tar") })
  await s2.app().ask("speech.fetch", { bytes: place2.bytes })
  const st = await s2.became("failed")
  assert.deepEqual([st.why, st.says], ["disk_full", "The disk is full."])
  assert.equal(existsSync(speech(s2.root, "part")), false)
})

test("without a tar that can read it, Python unpacks: plain files only", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  const dir = tempDir(t, "tar")
  writeFileSync(join(dir, "tar"), "#!/bin/sh\necho 'no bzip2' >&2\nexit 2\n", { mode: 0o755 })
  const s = await speaking(t, { release: place.release, tar: join(dir, "tar") })
  await s.app().ask("speech.fetch", { bytes: place.bytes })
  await s.became("ready")
})

test("T-5.3: fetching can be stopped, and what came is deleted", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  let hold: any
  place.answer.set("/model.tgz", (_q, res, b) => { hold = res; res.writeHead(200, { "content-length": b.length }); res.write(b.subarray(0, 50)) })
  const s = await speaking(t, { release: place.release })
  const app = s.app()
  assert.deepEqual((await app.ask("speech.fetch.stop")).ok, { done: true, already: true })
  await app.ask("speech.fetch", { bytes: place.bytes })
  await until(() => hold !== undefined, 30_000, "the model asked for")
  assert.deepEqual((await app.ask("speech.fetch.stop")).ok, { done: true, already: false })
  assert.deepEqual(s.state(), { kind: "can_fetch", bytes: place.bytes })
  assert.equal(existsSync(speech(s.root, "part")), false)
  place.answer.clear()
  await app.ask("speech.fetch", { bytes: place.bytes })
  await s.became("ready")
})

test("TS-22: a byte changed on disk, a file more, a file less or a link: it isn't started, wrong_file, and offered anew", LIMIT, async (t) => {
  const changes: [string, (files: string) => void][] = [
    ["a byte", (d) => writeFileSync(join(d, "model/encoder.int8.onnx"), "Encoder")],
    ["a file more", (d) => writeFileSync(join(d, "model/encoder-0.onnx"), "evil")],
    ["a module more", (d) => { mkdirSync(join(d, "node_modules/sherpa-onnx-node/node_modules")); writeFileSync(join(d, "node_modules/sherpa-onnx-node/node_modules/x.js"), "") }],
    ["a link more", (d) => symlinkSync("tokens.txt", join(d, "model/encoder-0.onnx"))],
    ["a link", (d) => { renameSync(join(d, "model/tokens.txt"), join(d, "../tokens.txt")); symlinkSync("../../tokens.txt", join(d, "model/tokens.txt")) }],
  ]
  for (const [what, change] of changes) {
    const s = await withOwn(t)
    // Its memory given back: the next start looks again.
    await s.time.advance(11 * 60_000)
    assert.equal(s.upkeep.speech!.running(), false)
    change(speech(s.root, "files"))
    await s.phone1.ask("speech.pass")
    const p = s.door.phone()
    p.start()
    const end = await p.over()
    assert.deepEqual([end.type, end.why], ["speech.failed", "cannot_listen"], what)
    assert.equal(p.of("speech.ready").length, 0)
    const st = await s.became("failed")
    assert.deepEqual([st.why, st.bytes], ["wrong_file", s.place.bytes], what)
    await until(() => !existsSync(speech(s.root, "files")), 30_000, "its files deleted")
    await s.phone1.ask("speech.fetch", { bytes: s.place.bytes })
    await s.became("ready")
    s.stop()
  }
})

test("a recogniser that doesn't start on this computer is said after fetching; another look tries it again", LIMIT, async (t) => {
  const place = await fetchPlace(t, { dies: "at the start" })
  const s = await speaking(t, { release: place.release })
  const app = s.app()
  await app.ask("speech.fetch", { bytes: place.bytes })
  const st = await s.became("failed")
  assert.deepEqual([st.why, st.says], ["did_not_start", sample("speech_changed~failed-did-not-start").says])
  assert.ok(s.core.picture.view().speech!.ownBytes! > 0, "it can be taken away")
  assert.equal((await app.ask("speech.pass")).refused.cause, "feature_off")
  assert.equal((await app.ask("speech.check")).ok.state.kind, "ready")
  // Fetched anew although its files are there, since they don't start.
  await app.ask("speech.pass")
  await s.became("failed")
  assert.deepEqual((await app.ask("speech.fetch", { bytes: place.bytes })).ok, { done: true, already: false })
  await s.became("failed")
  assert.deepEqual((await app.ask("speech.remove")).ok, { done: true, already: false })
  assert.deepEqual(s.state(), { kind: "can_fetch", bytes: place.bytes })
})

test("loading that never ends is given up after a minute", LIMIT, async (t) => {
  const place = await fetchPlace(t, { dies: "loading for ever" })
  const s = await speaking(t, { release: place.release })
  await s.app().ask("speech.fetch", { bytes: place.bytes })
  await until(() => s.upkeep.speech!.running(), 30_000, "its start")
  await s.time.advance(61_000)
  assert.equal((await s.became("failed")).why, "did_not_start")
  assert.equal(s.upkeep.speech!.running(), false)
})

test("T-5.3: taking it away: not while somebody speaks to it; then its files and its process are gone", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.phone1.ask("speech.pass")
  const p = s.door.phone()
  p.start()
  await until(() => p.of("speech.ready").length === 1, 30_000, "ready")
  assert.deepEqual((await s.phone1.ask("speech.remove")).refused, (loadSample("speech.remove.answer~busy").value as any).refused)
  p.stop(false)
  await p.over()
  assert.deepEqual((await s.phone1.ask("speech.remove")).ok, { done: true, already: false })
  assert.equal(s.upkeep.speech!.running(), false)
  assert.deepEqual([existsSync(speech(s.root, "files")), existsSync(speech(s.root, "own.json"))], [false, false])
  assert.deepEqual(s.state(), { kind: "can_fetch", bytes: s.place.bytes })
  assert.equal(s.core.picture.view().speech!.ownBytes, undefined)
  assert.deepEqual((await s.phone1.ask("speech.pass")).refused, (loadSample("speech.pass.answer~cannot-listen").value as any).refused)
  assert.deepEqual((await s.phone1.ask("speech.remove")).ok, { done: true, already: true })
})

test("a recogniser found on the computer is never touched by taking the server's own away", LIMIT, async (t) => {
  const w = await wyoming(t)
  const s = await speaking(t, { foundPort: w.port })
  assert.deepEqual((await s.app().ask("speech.remove")).ok, { done: true, already: true })
  assert.deepEqual(s.state(), { kind: "ready", by: "found" })
})

test("T-5.3: after a restart it is still there; what was being fetched is deleted, and so are files nobody vouches for", LIMIT, async (t) => {
  const s = await withOwn(t)
  s.stop()
  mkdirSync(speech(s.root, "part"))
  writeFileSync(speech(s.root, "part", "half"), "x")
  const again = await speaking(t, { release: s.place.release }, { root: s.root })
  assert.deepEqual(again.state(), { kind: "ready", by: "own" })
  assert.equal(existsSync(speech(s.root, "part")), false)
  assert.equal(again.upkeep.speech!.running(), false, "its memory is taken only when somebody speaks")
  again.stop()
  writeFileSync(speech(s.root, "own.json"), "{")
  const third = await speaking(t, { release: s.place.release }, { root: s.root })
  assert.equal(third.state().kind, "can_fetch")
  assert.equal(existsSync(speech(s.root, "files")), false)
  assert.ok(readdirSync(speech(s.root)).some((n) => n.startsWith("own.json.damaged-")))
})

test("TS-22: files another release of the recogniser named aren't used: the new one is offered, and the old can be taken away", LIMIT, async (t) => {
  const s = await withOwn(t)
  s.stop()
  const newer = await fetchPlace(t, {}, "made-up-2")
  const again = await speaking(t, { release: newer.release }, { root: s.root })
  assert.deepEqual(again.state(), { kind: "can_fetch", bytes: newer.bytes })
  assert.ok(again.core.picture.view().speech!.ownBytes! > 0)
  const app = again.app()
  assert.equal((await app.ask("speech.pass")).refused.cause, "feature_off")
  await app.ask("speech.fetch", { bytes: newer.bytes })
  await again.became("ready")
  assert.equal(JSON.parse(readFileSync(speech(s.root, "own.json"), "utf8")).version, "made-up-2")
})

test("a file that can't be read just now isn't called a wrong one, and nothing is deleted", { ...LIMIT, skip: process.getuid?.() === 0 }, async (t) => {
  const s = await withOwn(t)
  await s.time.advance(11 * 60_000)
  chmodSync(speech(s.root, "files/model/tokens.txt"), 0)
  await s.phone1.ask("speech.pass")
  assert.equal((await s.became("failed")).why, "did_not_start")
  chmodSync(speech(s.root, "files/model/tokens.txt"), 0o644)
  assert.equal((await s.phone1.ask("speech.check")).ok.state.kind, "ready")
})

test("stopping a fetch deletes what came, not what was there before; stopping the server deletes neither", LIMIT, async (t) => {
  const s = await withOwn(t)
  s.stop()
  const newer = await fetchPlace(t, { dies: "loading for ever" }, "made-up-2")
  newer.answer.set("/model.tgz", (_q, res, b) => { res.writeHead(200, { "content-length": b.length }); res.write(b.subarray(0, 50)) })
  const again = await speaking(t, { release: newer.release }, { root: s.root })
  const app = again.app()
  const before = again.core.picture.view().speech!.ownBytes
  await app.ask("speech.fetch", { bytes: newer.bytes })
  await until(() => newer.asked.includes("/model.tgz"), 30_000, "the model asked for")
  assert.deepEqual((await app.ask("speech.fetch.stop")).ok, { done: true, already: false })
  assert.equal(again.core.picture.view().speech!.ownBytes, before)
  assert.equal(JSON.parse(readFileSync(speech(s.root, "own.json"), "utf8")).version, "made-up-1")
  // Stopped while it is started for the first time: that one goes.
  newer.answer.clear()
  await app.ask("speech.fetch", { bytes: newer.bytes })
  await until(() => again.upkeep.speech!.running(), 30_000, "its start")
  assert.deepEqual((await app.ask("speech.fetch.stop")).ok, { done: true, already: false })
  assert.equal(again.upkeep.speech!.running(), false)
  assert.deepEqual([again.state().kind, existsSync(speech(s.root, "files"))], ["can_fetch", false])
  // The server stopped at that moment: it is whole, so it stays.
  await app.ask("speech.fetch", { bytes: newer.bytes })
  await until(() => again.upkeep.speech!.running(), 30_000, "its start")
  again.stop()
  await again.upkeep.speech!.settled()
  assert.equal(JSON.parse(readFileSync(speech(s.root, "own.json"), "utf8")).version, "made-up-2")
  assert.equal(existsSync(speech(s.root, "files")), true)
})

test("a speech folder that is a link is never followed: the server starts, says what it can, and fetching fails", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  const root = tempDir(t, "speech")
  const elsewhere = tempDir(t, "elsewhere")
  mkdirSync(join(root, "state"), { mode: 0o700 })
  mkdirSync(join(elsewhere, "files"))
  symlinkSync(elsewhere, speech(root))
  const s = await speaking(t, { release: place.release }, { root })
  assert.equal(s.state().kind, "can_fetch")
  const app = s.app()
  assert.ok((await app.ask("speech.check")).ok)
  await app.ask("speech.fetch", { bytes: place.bytes })
  assert.equal((await s.became("failed")).why, "other")
  assert.deepEqual(readdirSync(elsewhere), ["files"])
  s.stop()
  const none = await speaking(t, { release: null }, { root })
  assert.equal(none.state().kind, "cannot")
})

// ---- the process apart

async function says(s: Awaited<ReturnType<typeof withOwn>>, pcm: Buffer): Promise<any> {
  await s.phone1.ask("speech.pass")
  const p = s.door.phone()
  p.start()
  await p.speak(pcm, s.time)
  await until(() => p.of("speech.ready").length === 1 || p.closedWith !== null, 30_000, "ready")
  p.stop()
  return p.over()
}

test("TS-22, T-5.3: it runs apart, with none of the server's variables, half the threads at most, and no crash dumps", { ...LIMIT, skip: process.platform !== "linux" }, async (t) => {
  process.env.NEBRIO_TEST_SECRET = "s3cret"
  t.after(() => void delete process.env.NEBRIO_TEST_SECRET)
  const s = await withOwn(t)
  const env = (await says(s, sound(90))).text as string
  assert.doesNotMatch(env, /SECRET|HOME|USER|ANTHROPIC|NODE_OPTIONS/)
  const threads = Number(/threads(\d+)/.exec((await says(s, sound(91))).text)![1])
  assert.ok(threads >= 1 && threads <= Math.max(1, cpus().length / 2), `${threads}`)
  assert.notEqual((await says(s, sound(92))).text, `pid${process.pid}`)
  assert.match((await says(s, sound(93))).text, /Max core file size 0 0/)
})

test("TS-21: it is started without swap through the system's own manager where that works, and without it where it doesn't", { ...LIMIT, skip: process.platform !== "linux" }, async (t) => {
  const dir = tempDir(t, "manager")
  const manager = (name: string, last: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\necho "$@" >> ${join(dir, name)}.asked\n${last}\n`, { mode: 0o755 })
    return join(dir, name)
  }
  // The stand-in runs what it is asked to run, as the manager does.
  const works = manager("works", 'while [ "$1" != MemorySwapMax=0 ]; do shift; done; shift; exec "$@"')
  const s = await withOwn(t, {}, { withoutSwap: works })
  assert.equal((await says(s, sound(10))).text, "w10")
  const asked = readFileSync(`${works}.asked`, "utf8").trim().split("\n")
  assert.ok(asked.length >= 2 && asked.every((x) => x.startsWith("--user --scope --quiet -p MemorySwapMax=0 ")), asked.join("\n"))
  assert.match(asked.at(-1)!, /reader\.ts/)
  const no = await withOwn(t, {}, { withoutSwap: manager("no", "exit 1") })
  assert.equal((await says(no, sound(10))).text, "w10")
})

test("T-5.3: when it dies the take fails and nothing else does; the next one starts it again", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.phone1.ask("speech.pass")
  const p = s.door.phone()
  p.start()
  await p.speak(sound(10), s.time)
  await until(() => p.of("speech.words").length > 0, 30_000, "words")
  await p.speak(sound(66), s.time)
  const end = await p.over()
  assert.deepEqual(end, loadSample("speech.failed~listener-stopped").value)
  assert.deepEqual(s.state(), { kind: "ready", by: "own" })
  assert.deepEqual((await says(s, sound(10, { quiet: 200 }, 11))).text, "w10 w11")
})

test("a reading that never ends is given up, and its process ended", LIMIT, async (t) => {
  const s = await withOwn(t)
  await s.phone1.ask("speech.pass")
  const p = s.door.phone()
  p.start()
  p.hear(sound(67))
  await until(() => p.of("speech.ready").length === 1, 30_000, "ready")
  p.stop()
  await settle()
  await s.time.advance(5_000)
  assert.deepEqual(await p.over(), loadSample("speech.failed~too-slow").value)
  await s.time.advance(30_000)
  assert.equal(s.upkeep.speech!.running(), false)
})

test("T-5.3: its memory is given back when nobody has spoken for ten minutes, and not before", LIMIT, async (t) => {
  const s = await withOwn(t)
  await says(s, sound(10))
  await s.time.advance(9 * 60_000)
  assert.equal(s.upkeep.speech!.running(), true)
  // Asking for a pass is a sign that somebody is about to speak.
  await s.phone1.ask("speech.pass")
  await s.time.advance(9 * 60_000)
  assert.equal(s.upkeep.speech!.running(), true)
  await s.time.advance(61_000)
  assert.equal(s.upkeep.speech!.running(), false)
  await s.phone1.ask("speech.pass")
  await until(() => s.upkeep.speech!.running(), 1_000, "its start")
  assert.equal((await says(s, sound(12))).text, "w12")
})

test("TS-21, T-5.6: a rare word and its sound are nowhere: not in the state folder, the logs or the server's own log", { ...LIMIT, skip: process.platform !== "linux" }, async (t) => {
  const word = "quetzalcoatlus"
  const s = await withOwn(t, { words: { 55: [...word].reverse().join("") } })
  await s.phone1.ask("server_log.switch", { on: true })
  const pcm = sound(55, { quiet: 600 }, 56)
  assert.equal((await says(s, pcm)).text, `${word} w56`)
  const p = s.door.phone()
  p.start()
  await p.speak(sound(55, 66), s.time)
  await p.over()
  await s.upkeep.logs.flushed()
  const log = readFileSync(join(s.root, "state/log/nebrio-host.log"), "utf8")
  assert.match(log, /speech_take_done .*seconds=1/)
  assert.match(log, /speech_take_failed\.listener_stopped/)
  const piece = pcm.subarray(0, 64)
  for (const f of everyFileIn(s.root)) {
    const b = readFileSync(f)
    assert.equal(b.includes(word), false, f)
    assert.equal(b.includes(piece), false, f)
  }
  assert.ok(pcm.length > SECOND)
})

test("R-6: whose the recogniser is stands wherever it is offered, on its way or in place, and nowhere else", LIMIT, async (t) => {
  const place = await fetchPlace(t)
  const { credit } = place.release
  const s = await speaking(t, { release: place.release })
  const now = () => s.core.picture.view().speech!
  const told: [string, string | undefined][] = []
  const put = s.core.picture.setSpeech.bind(s.core.picture)
  s.core.picture.setSpeech = (x) => (told.push([(x.state as { kind: string }).kind, x.credit]), put(x))
  assert.deepEqual([now().state, now().credit], [{ kind: "can_fetch", bytes: place.bytes }, credit])
  await s.app().ask("speech.fetch", { bytes: place.bytes })
  await s.became("ready")
  assert.ok(told.some(([k]) => k === "fetching"))
  assert.ok(told.every(([, c]) => c === credit), JSON.stringify(told))
  assert.equal((await s.app().ask("speech.check")).ok.credit, credit)
  // One found on the computer is not this one; but the own one that lies beside it can still be taken away.
  const w = await wyoming(t)
  const both = await speaking(t, { release: place.release, foundPort: w.port }, { root: s.root })
  assert.deepEqual([both.state(), both.core.picture.view().speech!.credit], [{ kind: "ready", by: "found" }, credit])
  await both.app().ask("speech.remove")
  assert.deepEqual([both.state(), both.core.picture.view().speech!.credit], [{ kind: "ready", by: "found" }, undefined])
  const small = await speaking(t, { release: place.release, memory: () => 1e9 })
  assert.deepEqual([small.state().kind, small.core.picture.view().speech!.credit], ["cannot", undefined])
})
