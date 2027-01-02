/** What the app is told of this computer's Docker, the images and the sign-in, and the making of an image: `sealed.status`, `sealed.image.build`, `sealed_status_changed`. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sample, SESSION, SESSION2, until, World } from "./helpers/world.ts"
import type { DockerResult } from "../../box/src/ports.ts"
import { realDocker } from "../../box/src/ports.ts"
import { failureOf, stepOf } from "../../box/src/image.ts"

const V27 = { ServerVersion: "27.3.1", OSType: "linux", Runtimes: { runc: {} }, Plugins: { Network: ["bridge", "host", "null"] } }
const status = async (w: World, refresh = false): Promise<any> => w.ok("sealed.status", refresh ? { refresh: true } : {})
const image = async (w: World, which = "with_tools"): Promise<any> => (await status(w)).images.find((i: any) => i.image === which)
const infos = (w: World): number => w.docker.calls.filter((c) => c[0] === "info").length
/** A build that is held, and says the lines it is given. */
function slowBuild(w: World) {
  let end!: (r: DockerResult) => void
  let line!: (l: string) => void
  const builds: string[][] = []
  w.docker.instead = (a, o) => {
    if (a[0] !== "build") return undefined
    builds.push(a)
    line = o!.onLine!
    return new Promise((done) => (end = done))
  }
  return { builds, say: (l: string) => line(l), end: (r?: DockerResult) => end(r ?? w.docker.plain(builds.at(-1)!)) }
}

test("each state of Docker is told in the contract's words, though the switch is off, and nothing is started or made for it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { sealed: false } })
  const said = (code: number, stdout: string, stderr = "", more: object = {}): DockerResult => ({ code, stdout, stderr, ...more })
  const cases: [string, DockerResult, any][] = [
    ["not there", said(1, "", "", { missing: true }), sample("sealed.status.answer~missing").ok.container],
    ["not allowed", said(1, "", "permission denied while trying to connect to the Docker daemon socket"), sample("sealed.status.answer").ok.container],
    ["not running", said(1, "", "Cannot connect to the Docker daemon at unix:///var/run/docker.sock"), sample("sealed.status.answer~failed").ok.container],
    ["not running, with a good exit code", said(0, JSON.stringify({ ServerErrors: ["Cannot connect to the Docker daemon"] })), sample("sealed.status.answer~failed").ok.container],
    ["too old", said(0, JSON.stringify({ ...V27, ServerVersion: "19.03.8" })), { ...sample("sealed.status.answer~too-old").ok.container, version: "19.03.8" }],
    ["ready", said(0, JSON.stringify(V27)), sample("sealed.status.answer~outdated").ok.container],
  ]
  for (const [name, r, want] of cases) {
    w.docker.instead = (a) => (a[0] === "info" ? Promise.resolve(r) : undefined)
    w.h.move(60_000)
    const got = await status(w)
    assert.deepEqual(got.container, want, name)
    assert.equal(got.canStart, false, "the switch is off")
    const { tools: _, ...first } = got.images.find((i: any) => i.image === "with_tools")
    assert.deepEqual(first, sample("sealed.status.answer~missing").ok.images[0])
  }
  assert.ok(!w.docker.calls.some((c) => c[0] === "run" || c[0] === "build"))
})

test("where Docker is too old, or can't shut a container's network, nothing starts, and the start says why", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  for (const [info, says] of [[{ ...V27, ServerVersion: "23.0.6" }, /24 or newer/], [{ ...V27, Runtimes: { runsc: {} } }, /./], [{ ...V27, Plugins: { Network: ["host"] } }, /./]] as const) {
    w.docker.info = info
    w.h.move(60_000)
    assert.equal((await status(w)).canStart, false)
    const r: any = await w.weigh()
    assert.equal(r.refused.cause, "machine_cannot")
    assert.match(r.refused.says, says)
  }
  w.docker.info = { ...V27, ServerVersion: "24.0.0" }
  w.h.move(60_000)
  assert.equal((await status(w)).canStart, true)
  assert.ok(!("refused" in (await w.weigh())))
})

test("Docker is asked again after a minute, when somebody looks again after ten seconds, and once for many at the same time", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { sealed: false } })
  w.h.move(60_000)
  const n = infos(w)
  await Promise.all([status(w), status(w), status(w, true)])
  assert.equal(infos(w), n + 1)
  for (const [ms, refresh, more] of [[9_000, true, 1], [1_000, false, 1], [0, true, 2], [59_000, false, 2], [1_000, false, 3]] as const) {
    w.h.move(ms)
    const s = await status(w, refresh)
    assert.equal(infos(w), n + more, `${ms} ${refresh}`)
    if (ms === 1_000 && more === 1) assert.equal(s.checkedAt, w.h.now - 10_000, "the last answer, with when it was")
  }
})

test("a computer that isn't Linux says so in the contract's words, and Docker isn't asked", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { sealed: false }, noImage: true, extra: { platform: "darwin" } })
  assert.deepEqual(await w.no("sealed.status"), sample("sealed.status.answer~machine-cannot").refused)
  assert.equal((await w.no("sealed.image.build")).cause, "machine_cannot")
  assert.equal(w.docker.calls.length, 0)
})

test("making an image is refused while the switch is off, without Docker, and for one that isn't any", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { on: { sealed: false } })
  assert.deepEqual(await w.no("sealed.image.build"), sample("sealed.image.build.answer~feature-off").refused)
  await w.switches({ sealed: true })
  w.docker.instead = (a) => (a[0] === "info" ? Promise.resolve({ code: 1, stdout: "", stderr: "", missing: true }) : undefined)
  w.h.move(60_000)
  assert.deepEqual(await w.no("sealed.image.build"), sample("sealed.image.build.answer~machine-cannot").refused)
  const no = await w.no("sealed.image.build", { image: "with_a_desktop" })
  assert.deepEqual([no.cause, no.field], ["invalid", "image"])
})

test("an image is made: the answer comes at once, its steps at most once a second in our own words, and it ends ready", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { noImage: true })
  w.docker.info = V27
  w.h.move(60_000)
  await status(w)
  const d = slowBuild(w)
  assert.deepEqual(await w.ok("sealed.image.build"), sample("sealed.image.build.answer").ok)
  await until(() => d.builds.length === 1)
  assert.ok(!d.builds[0]!.includes("-q"), "a quiet one says no steps")
  assert.deepEqual(await w.ok("sealed.image.build"), { done: true, already: true })
  w.h.move(1_000)
  const n = w.events.length
  d.say("#5 [2/5] RUN apt-get update  && apt-get install -y curl")
  d.say("#5 12.3 Get:1 http://archive.ubuntu.com/evil \u001b[31mtext")
  d.say("#6 [3/5] RUN if getent passwd")
  d.say("#7 [4/5] COPY porch.sh agent.sh /usr/local/lib/nebrio-box/")
  assert.ok(w.events.length <= n + 1, "not more than one within the second")
  w.h.move(1_000)
  assert.deepEqual([w.status().images[0].state, w.status().images[0].progress], ["building", { step: 4, of: 5, says: "Adding the server's own scripts" }])
  assert.equal(w.status().canStart, false)
  d.end()
  await until(() => w.status().images[0].state === "ready")
  assert.equal(w.status().images[0].builtAt, w.h.now)
  await until(() => w.status().canStart)
  assert.equal(d.builds.length, 1)
  assert.ok(!JSON.stringify(w.events).includes("evil"), "nothing the making printed is passed on")
})

test("one that fails says at which step and why; the image from before goes on being used", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const d = slowBuild(w)
  await w.ok("sealed.image.build")
  await until(() => d.builds.length === 1)
  assert.ok((await w.begin()).ok, "a start doesn't wait for a new one while there is a good one")
  await w.end()
  d.say("#5 [4/7] RUN apt-get update")
  d.say("#5 3.0 W: Failed to fetch http://x  Temporary failure resolving 'archive.ubuntu.com'")
  d.end({ code: 1, stdout: "", stderr: "ERROR: failed to solve" })
  await until(async () => (await image(w)).state === "failed")
  const { state, says } = await image(w)
  assert.deepEqual({ image: "with_tools", state, says }, sample("sealed.status.answer~failed").ok.images[0])
  assert.ok(w.problems.some((p) => p.kind === "docker_failed" && p.step === "build"))
  assert.equal((await status(w)).canStart, true)
  assert.ok((await w.begin({ sessionId: SESSION2 })).ok)

  await w.ok("sealed.image.build")
  await until(() => d.builds.length === 2)
  d.end({ code: 1, stdout: "", stderr: "write /x: no space left on device" })
  await until(async () => (await image(w)).says === sample("sealed_status_changed~image-failed").status.images[1].says)
})

test("each image is made by its own word, and says what is in it", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  assert.deepEqual((await image(w)).tools, sample("sealed_status_changed~two-images").status.images[0].tools.sort())
  assert.equal((await image(w, "small")).state, "missing")
  await w.ok("sealed.image.build", { image: "small" })
  await until(async () => (await image(w, "small")).state === "ready")
  assert.deepEqual((await image(w, "small")).tools, sample("sealed_status_changed~two-images").status.images[1].tools)
  await w.begin({ image: "small" })
  assert.equal(w.record().image, "small")
  assert.notEqual(w.box().run.at(-1), (await w.begin({ sessionId: SESSION2, folder: w.other }), w.box(SESSION2).run.at(-1)))
})

test("made by another recipe it reads outdated, and is made again when it is wanted; one Docker lost reads missing", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  await w.switches({ sealed: false })
  const at = path.join(w.state, "sealed", "image.json")
  const text = fs.readFileSync(at, "utf8")
  await w.restart({ while: () => fs.writeFileSync(at, text.replace(/("recipeSha256":\s*")[0-9a-f]{64}/, `$1${"0".repeat(64)}`)) })
  const old = await image(w)
  assert.deepEqual([old.state, typeof old.builtAt], ["outdated", "number"])
  await w.switches({ sealed: true })
  // Whether anyone is signed in is asked in a container: until there is an image, that is what a start says.
  assert.match(((await w.weigh()) as any).refused.says, /image/)
  await until(async () => (await image(w)).state === "ready")
  w.h.move(11_000)
  assert.ok(!("refused" in (await w.weigh())))
  await w.switches({ sealed: false })
  await w.restart({ while: () => w.docker.images.clear() })
  assert.equal((await image(w)).state, "missing")
})

test("devices hear what Docker's next look changed, and nothing when nothing did", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  const told = (): number => w.events.filter((e) => e.type === "sealed_status_changed").length
  w.h.move(60_000)
  await status(w)
  const n = told()
  w.docker.info = { ...V27, ServerVersion: "28.0.1" }
  w.h.move(60_000)
  await status(w)
  assert.equal(told(), n + 1)
  assert.equal(w.status().container.version, "28.0.1")
})

test("the sign-in's state is the agent's own word; nobody signed in, or not known, starts nothing", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { nobodySignedIn: true })
  assert.equal((await status(w)).signIn.state, "missing")
  assert.equal((await status(w)).canStart, false)
  const r = await w.start({ sessionId: SESSION })
  assert.ok(!r.ok)
  assert.ok(r.refused.says.length > 0)
  assert.deepEqual(w.docker.names(), [])
})

test("the steps Docker prints, by either of its builders, become ours; a reason is one of ours or none", () => {
  assert.deepEqual(stepOf("#8 [5/5] RUN find / -xdev -perm /6000 -type f -exec chmod a-s {} +"), { step: 5, of: 5, says: "Taking away what a session doesn't need" })
  assert.deepEqual(stepOf("#4 [1/5] FROM docker.io/library/ubuntu:24.04"), { step: 1, of: 5, says: "Fetching the base system" })
  assert.deepEqual(stepOf("Step 6/9 : RUN apt-get update && apt-get install -y x"), { step: 6, of: 9, says: "Installing the tools" })
  assert.deepEqual(stepOf("#6 [2/5] RUN apt-get update && apt-get install -y git"), sample("sealed_status_changed~one-image-building").status.images[1].progress)
  assert.deepEqual(stepOf("Step 3/9 : ARG NEBRIO_BOX_GID=1000"), { step: 3, of: 9, says: "Getting ready" })
  for (const l of ["#5 1.2 [9/5] RUN x", "#5 [9/5] RUN x", "#5 [0/0] RUN x", "#1 [internal] load build definition"]) assert.equal(stepOf(l), null)
  assert.deepEqual(["dial tcp: lookup registry-1.docker.io: no such host", "no space left on device", "anything else"].map(failureOf), ["network", "disk", "other"])
})

test("a program's lines are passed on as they come, one that isn't there is said, and none gets a variable of the server's", { timeout: 60_000 }, async (t) => {
  const lines: string[] = []
  process.env.NEBRIO_BOX_TEST_SECRET = "x-SECRET"
  t.after(() => delete process.env.NEBRIO_BOX_TEST_SECRET)
  const own = realDocker(process.execPath)
  const r = await own(["-e", "console.log('one');console.error('two');process.stdout.write(String(process.env.NEBRIO_BOX_TEST_SECRET));process.exit(3)"], { onLine: (l) => lines.push(l) })
  assert.equal(r.code, 3)
  assert.deepEqual(lines.sort(), ["one", "two", "undefined"])
  assert.equal((await realDocker("/nonexistent/program")(["info"])).missing, true)
  assert.notEqual((await own(["-e", "setTimeout(()=>{},60000)"], { timeoutMs: 200, onLine: () => {} })).code, 0)
})
