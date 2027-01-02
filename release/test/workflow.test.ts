/** What the workflow's file says, read as it is: whoever changes it so that a rule is broken hears of it here. */
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { APPS, ROOT } from "./world.ts"
import { readWorkflow } from "./service.ts"

const FILE = join(ROOT, ".github/workflows/release.yml")
const w = readWorkflow(FILE)
const text = readFileSync(FILE, "utf8")
const jobs = Object.entries(w.jobs)
const SIGNING = ["sign-phone", "sign-mac", "sign-windows"]

test("it is only ever begun by hand, and never twice at once", () => {
  assert.deepEqual(Object.keys(w.on), ["workflow_dispatch"])
  assert.equal(w.on.workflow_dispatch, null)
  assert.deepEqual(w.concurrency, { group: "release", "cancel-in-progress": false })
})

test("of others' actions there are two, each fixed to a commit, with its version beside it, and the reason is told", () => {
  const uses = [...text.matchAll(/uses: *(.*)$/gm)].map((m) => m[1]!)
  assert.equal(uses.length, jobs.flatMap(([, j]) => j.steps).filter((s) => s.uses !== undefined).length)
  for (const u of uses) assert.match(u, /^actions\/(upload|download)-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
  assert.equal(new Set(uses).size, 2)
  assert.match(text, /^# Two actions of others are used, each fixed to a commit/m)
})

test("the keys are named in the jobs that sign, which are closed to all but the main branch by their environment and run one script each", () => {
  for (const [name, j] of jobs) {
    const signs = SIGNING.includes(name)
    assert.equal(JSON.stringify(j).includes("secrets"), signs, name)
    assert.equal(j.environment, signs ? "release" : undefined, name)
    if (!signs) continue
    const runs = j.steps.flatMap((s) => (s.run === undefined ? [] : [s]))
    const withKeys = runs.filter((s) => JSON.stringify(s.env ?? {}).includes("secrets."))
    assert.equal(withKeys.length, 1, name)
    assert.match(withKeys[0]!.run!, new RegExp(`^(mkdir -p unsigned && )?sh release/steps/${name}\\.sh [^;&|]*$`))
    // Beside it nothing of the project's runs: the checkout, and the notices laid beside.
    for (const s of runs) if (s !== withKeys[0]) assert.ok(s.run === 'eval "$FETCH"' || s.run === "cp -R unsigned/notices made/", `${name}: ${s.run}`)
  }
})

test("only the last job may write, and only on the main branch", () => {
  assert.deepEqual(w.permissions, { contents: "read" })
  for (const [name, j] of jobs) assert.deepEqual(j.permissions, name === "publish" ? { contents: "write" } : undefined, name)
  assert.match(w.jobs.publish!.if!, /github\.ref == 'refs\/heads\/main'/)
  // The token itself is handed to the first look and to the last step, to no other.
  assert.deepEqual(jobs.filter(([, j]) => JSON.stringify(j).includes("github.token")).map(([n]) => n), ["begin", "publish"])
})

test("every job waits for the first look, and every one has an end", () => {
  const before = (n: string): string[] => [w.jobs[n]!.needs ?? []].flat().flatMap((x) => [x, ...before(x)])
  for (const [name, j] of jobs) {
    if (name !== "begin") assert.ok(before(name).includes("begin"), name)
    assert.ok(j["timeout-minutes"]! > 0, name)
  }
  assert.ok(["check-server", "check-app"].every((c) => before("publish").includes(c)))
})

test("every change is checked as a release is: the same two jobs, with no action of others, no key and no right to write", () => {
  const at = join(ROOT, ".github/workflows/checks.yml")
  const c = readWorkflow(at)
  assert.deepEqual(Object.keys(c.on).sort(), ["pull_request", "push"])
  assert.deepEqual(c.permissions, { contents: "read" })
  assert.deepEqual(Object.keys(c.jobs).sort(), ["check-app", "check-server"])
  for (const [name, j] of Object.entries(c.jobs)) {
    const { needs: _, ...released } = w.jobs[name]!
    assert.deepEqual(j, released, name)
    assert.ok(j.steps.every((s) => s.uses === undefined) && !JSON.stringify(j).includes("secrets"), name)
  }
  assert.deepEqual(c.env, w.env)
})

test("nothing of the run's own words goes into a command, where it could be one", () => {
  for (const [name, j] of jobs) for (const s of j.steps) for (const m of (s.run ?? "").matchAll(/\$\{\{ *([^}]*?) *\}\}/g)) assert.match(m[1]!, /^matrix\./, `${name}: ${s.run}`)
})

test("every script and program it calls is there", () => {
  const called = new Set([...text.matchAll(/(?:sh|node) ((?:release|contract|package)\/[\w/.-]+\.(?:sh|ts))/g)].map((m) => m[1]!))
  assert.ok(called.size > 12)
  for (const c of called) assert.ok(readFileSync(join(ROOT, c)).length > 0, c)
  const steps = readdirSync(join(ROOT, "release/steps")).filter((f) => f.endsWith(".sh") && f !== "only-here.sh")
  for (const s of steps) assert.ok(called.has(`release/steps/${s}`), `nothing calls ${s}`)
})

const beside = existsSync(join(ROOT, "app"))
test("what it calls of the app is there: Gradle, the maker of the desktop's packages, and the task that notes what went into the phone's app", { skip: beside ? false : "the app isn't beside the server here" }, () => {
  for (const a of APPS) assert.ok(existsSync(join(ROOT, a)), a)
  const builds = readdirSync(join(ROOT, "app"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".gradle.kts") && !/(^|\/)build\//.test(f)).map((f) => readFileSync(join(ROOT, "app", f), "utf8")).join("\n")
  assert.match(builds, /"resolvedParts"|val resolvedParts by/)
})
