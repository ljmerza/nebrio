/**
 * `try-real-docker.sh` with a stand-in for Docker, given by its whole path: that its steps hold together, that it says what goes wrong, and that it
 * touches and leaves nothing but its own. What only a real container program can show, it can't show here.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { endContainer, until } from "./kit/container.ts"
import { CONTAINER, folder } from "./kit/tree.ts"

const STRANGERS = { containers: "somebodys.json", images: "theirs.json", volumes: "precious" }

interface Tried { code: number | null; out: string; calls: string[][]; at: string }
async function tried(t: TestContext, o: { breaks?: string[]; words?: string[]; onLine?(text: string, stop: () => void): void } = {}): Promise<Tried> {
  const at = folder(t)
  const d = path.join(at, "d")
  // What was there before: nobody's business.
  mkdirSync(path.join(d, "volumes"), { recursive: true })
  writeFileSync(path.join(d, "volumes", STRANGERS.volumes), "/nowhere")
  for (const k of ["containers", "images"] as const) mkdirSync(path.join(d, k))
  writeFileSync(path.join(d, "containers", STRANGERS.containers), JSON.stringify({ name: "somebodys", labels: ["their=own"] }))
  writeFileSync(path.join(d, "images", STRANGERS.images), JSON.stringify({ labels: [] }))
  if (o.breaks) writeFileSync(path.join(d, "breaks.json"), JSON.stringify(o.breaks))
  const docker = path.join(at, "stand-in")
  writeFileSync(docker, `#!/bin/sh\nexec '${process.execPath}' '${path.join(CONTAINER, "test/kit/docker.ts")}' '${d}' "$@"\n`, { mode: 0o755 })
  // Nothing else of this computer is on its PATH: a real container program least of all.
  const bin = path.join(at, "bin")
  mkdirSync(bin)
  for (const n of ["cat", "cp", "date", "dirname", "grep", "id", "mkdir", "mktemp", "rm", "sed", "sh", "sleep", "tail", "tar"]) symlinkSync(`/usr/bin/${n}`, path.join(bin, n))
  symlinkSync(process.execPath, path.join(bin, "node"))
  mkdirSync(path.join(at, "tmp"))
  const child = spawn(path.join(CONTAINER, "try-real-docker.sh"), o.words ?? [], { env: { PATH: bin, DOCKER: docker, TMPDIR: path.join(at, "tmp"), NEBRIO_TRY_SECONDS: "30" }, stdio: ["ignore", "pipe", "pipe"] })
  let out = ""
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (x: string) => {
    out += x
    o.onLine?.(out, () => child.kill("SIGTERM"))
  })
  const code = await new Promise<number | null>((done) => child.once("close", done))
  // Whatever a broken script would leave running.
  for (const f of readdirSync(path.join(d, "containers"))) {
    const k = f.endsWith(".json") ? JSON.parse(readFileSync(path.join(d, "containers", f), "utf8")) : {}
    if (k.pid && k.code === undefined) endContainer(k.pid)
  }
  return { code, out, at, calls: readFileSync(path.join(d, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) }
}
/** Only the strangers are left, and every call that makes or takes away names something of the script's own. */
async function cleanedUp(r: Tried): Promise<void> {
  const d = path.join(r.at, "d")
  await until(() => readdirSync(path.join(d, "containers")).filter((f) => f.endsWith(".json")).length === 1, "the containers to be gone", 30_000)
  for (const k of ["containers", "images", "volumes"] as const) assert.deepEqual(readdirSync(path.join(d, k)).filter((f) => !f.endsWith(".log")), [STRANGERS[k]])
  assert.deepEqual(readdirSync(path.join(r.at, "tmp")), [])
  const id = /^Trying as (nebrio-try-\d+-\d+),/m.exec(r.out)![1]!
  for (const c of r.calls) {
    if (c[0] === "version") continue
    assert.ok(c.some((w) => w.includes(id)), `a call without a name of its own: ${c.join(" ")}`)
    assert.ok(!c.some((w) => /prune|--all|--privileged|docker\.sock|--network=host/.test(w)), c.join(" "))
  }
}

test("every step holds, in order, and nothing is left", { timeout: 600_000 }, async (t) => {
  const r = await tried(t)
  const steps = [...r.out.matchAll(/^ *\d+ {2}(held|fails) /gm)].map((m) => m[1])
  assert.ok(!steps.includes("fails"), r.out)
  assert.equal(r.code, 0)
  assert.ok(steps.filter((w) => w === "held").length >= 41, r.out)
  assert.match(r.out, /in \d+ steps\.\n$/)
  assert.ok(!r.calls.some((c) => c[0] === "build" && !c.includes("AGENTS=none")), "an agent was fetched unasked")
  await cleanedUp(r)
})

test("an image that doesn't build ends it, says why, and leaves nothing", { timeout: 180_000 }, async (t) => {
  const r = await tried(t, { breaks: ["build"] })
  assert.equal(r.code, 1)
  assert.match(r.out, /^ {2}1 {2}fails {2}the image builds, with no agent in it\n +\| Error: build was made to fail/m)
  assert.match(r.out, /To be looked into:\n {2}1 {2}the image builds, with no agent in it\n$/, "named once more at the end")
  await cleanedUp(r)
})

test("broken off in the middle it takes away what it made", { timeout: 300_000 }, async (t) => {
  let done = false
  const r = await tried(t, { onLine: (out, stop) => void (!done && out.includes("it becomes healthy") && ((done = true), stop())) })
  assert.equal(r.code, 1)
  assert.match(r.out, /^ *\d+ {2}held {3}it becomes healthy$/m, r.out)
  assert.match(r.out, /Taking away what was made here/)
  assert.match(r.out, /^Broken off after step \d+\.$/m)
  await cleanedUp(r)
})

test("a word it doesn't know shows how it is used and calls nothing", { timeout: 180_000 }, async (t) => {
  const at = folder(t)
  const child = spawn("/bin/sh", [path.join(CONTAINER, "try-real-docker.sh"), "--what"], { env: { PATH: "/usr/bin", DOCKER: path.join(at, "nobody") }, stdio: ["ignore", "pipe", "pipe"] })
  let out = ""
  child.stdout.setEncoding("utf8").on("data", (x: string) => (out += x))
  assert.equal(await new Promise((d) => child.once("close", d)), 64)
  assert.match(out, /--with-agents/)
})
