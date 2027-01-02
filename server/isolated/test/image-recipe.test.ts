/** The image has the tools packages are kept for; whoever wants it small has the one there was. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { IMAGE_SOURCE, stepOf } from "../../box/src/image.ts"
import { SAYS } from "../../box/src/words.ts"
import { SESSION, SESSION2, until, World } from "./helpers/world.ts"

const text = (n: string) => fs.readFileSync(path.join(IMAGE_SOURCE, n), "utf8")

test("by default the image is made with pip and venv, uv, pnpm, yarn, cargo, go, make and a C compiler; what doesn't come with the system has its version fixed", () => {
  for (const f of ["Dockerfile.tools", "Dockerfile.browser"]) {
    const s = text(f)
    for (const p of ["python3-pip", "python3-venv", "cargo", "golang-go", "make", "gcc", "g\\+\\+", "libc6-dev"]) assert.match(s, new RegExp(`apt-get install[^&]*\\s${p}\\s`), `${f}: ${p}`)
    for (const p of [/\buv==\d+\.\d+\.\d+/, /\bpnpm@\d+\.\d+\.\d+/, /\byarn@\d+\.\d+\.\d+/]) assert.match(s, p, f)
    assert.ok(!/@latest|curl[^\n]*\|\s*(ba)?sh/.test(s), "nothing is run from the network as it is just now")
    // Neither fetches a program of its own when it is used: what a session reaches says what it may fetch.
    for (const e of ["GOTOOLCHAIN=local", "UV_PYTHON_DOWNLOADS=never"]) assert.ok(s.includes(e), e)
    // What a session may not change or gain by is taken away after the tools are in.
    assert.ok(s.indexOf("chmod a-s") > s.indexOf("pnpm@"), "set-user bits go last")
  }
  // The browser's image begins as this one does, so that Docker keeps the tools once.
  const head = (s: string) => s.slice(s.indexOf("FROM "), s.indexOf("# --- shared until here"))
  assert.ok(head(text("Dockerfile.tools")).length > 500)
  assert.equal(head(text("Dockerfile.tools")), head(text("Dockerfile.browser")))
})

test("the small image has none of the tools, only git and what a session needs to run", () => {
  for (const p of ["cargo", "golang", "python3-pip", "gcc", "pnpm", "yarn"]) assert.ok(!text("Dockerfile").includes(p), p)
  assert.match(text("Dockerfile"), /\bgit\b/)
})

test("each image is made when it is asked for, once; a second asking hears that it is being made; how large it became is told to the owner's log", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t, { noImage: true, make: (w) => {
    const plain = w.docker.port
    ;(w.docker as { port: unknown }).port = async (a: string[], o: never) => {
      const r = await plain(a, o)
      return a.some((x) => x.includes("{{.Size}}")) ? { ...r, stdout: `${r.stdout.trim()} 1300000000\n` } : r
    }
  } })
  const built = () => w.docker.calls.filter((c) => c[0] === "build").map((c) => path.basename(c[c.indexOf("-f") + 1]!))
  assert.deepEqual(built(), [])
  assert.deepEqual(await w.ok("sealed.image.build"), { done: true, already: false })
  assert.deepEqual(await w.ok("sealed.image.build"), { done: true, already: true })
  await until(() => w.status().images[0].state === "ready")
  assert.deepEqual(built(), ["Dockerfile.tools"])
  assert.equal(w.status().images[1].state, "missing")
  await w.ok("sealed.image.build", { image: "small" })
  await until(() => w.status().images[1].state === "ready")
  assert.deepEqual(built(), ["Dockerfile.tools", "Dockerfile"])
  assert.ok(w.problems.some((p) => p.kind === "image_built" && p.bytes === 1_300_000_000), JSON.stringify(w.problems))
  assert.equal(stepOf("#9 [3/8] RUN npm install -g --no-fund pnpm@1.2.3")!.says, SAYS.imageSteps.tools)
})

test("TS-113: both images have the same mounts, rights and network, and what a conversation began in it goes on in", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  // A project's own files for building containers are nothing to it.
  fs.writeFileSync(path.join(w.folder, "Dockerfile"), "FROM evil\n")
  await w.ok("sealed.image.build", { image: "small" })
  await until(() => w.status().images[1].state === "ready")
  /** What Docker was asked for a session, without what is each one's own. */
  const asked = (id: string): string[] => [`nebrio-box-${id}-net`, `nebrio-box-${id}`].flatMap((n) => w.docker.runs.get(n)!.map((a) => a.replaceAll(id, "ID").replace(/sha256:[0-9a-f]+/, "IMAGE").replace(/\b[0-9a-f]{64}\b/g, "X").replace(/\/rt\/[^/,]+/, "/rt/R")))
  await w.begin({ image: "with_tools" })
  await w.end()
  await w.begin({ image: "small", sessionId: SESSION2 })
  assert.deepEqual(asked(SESSION), asked(SESSION2))
  assert.notEqual(w.box().run.at(-1), w.box(SESSION2).run.at(-1))
  assert.deepEqual([w.record().image, w.record(SESSION2).image], ["with_tools", "small"])
  await w.end(SESSION2)
  assert.ok((await w.back(SESSION2)).ok)
  assert.equal(w.record(SESSION2).image, "small")
  const builds = w.docker.calls.filter((c) => c[0] === "build")
  assert.deepEqual(builds.map((c) => path.basename(String(c[c.indexOf("-f") + 1]))), ["Dockerfile.tools", "Dockerfile"])
  for (const c of builds) assert.ok(!c.at(-1)!.startsWith(w.projects), String(c.at(-1)))
})

test("TS-113: a word that is no image of ours is refused as wrong, by a person, a preset and a request, and nothing is made", { timeout: 60_000 }, async (t) => {
  const w = await World.make(t)
  w.docker.calls.length = 0
  for (const image of ["mine", "", "../x"]) {
    const r: any = await w.weigh({ image: image as never })
    assert.deepEqual([r.refused?.cause, r.refused?.field, r.refused?.retry], ["invalid", "sealed.image", "no"], image)
    const { revision } = w.last("isolated_choices_changed").choices
    const change = { kind: "put_preset", presetId: "p", name: "p", what: { network: "internet_only", readFolders: [], image }, agentsMay: false }
    assert.equal((await w.no("isolated_choices.change", { basedOn: revision, change })).cause, "invalid")
    assert.equal((await w.no("sealed.image.build", { image })).cause, "invalid")
  }
  assert.ok(!w.docker.calls.some((c) => c[0] === "run" || c[0] === "build"))
})
