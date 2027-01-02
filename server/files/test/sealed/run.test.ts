/** How the person's own programs are started, with real processes: small ones of the test's own, never `git`, `gh` or `glab`. */
import { afterEach, beforeEach, describe, test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { systemRunner } from "../../src/index.ts"
import { PUSH } from "../../src/values.ts"
import { removeScratch, scratch } from "../helpers/world.ts"
import { desk, type Desk } from "./kit.ts"

const LIMIT = { timeout: 60_000 }

describe("starting a program", LIMIT, () => {
  let dir: string
  beforeEach(async () => void (dir = fs.realpathSync(await scratch())))
  afterEach(() => removeScratch(dir))
  const script = (name: string, body: string): string => {
    const p = path.join(dir, name)
    fs.writeFileSync(p, `#!${process.execPath}\n${body}\n`, { mode: 0o755 })
    return p
  }
  const run = (program: string, args: string[] = [], more: { input?: string; ms?: number } = {}) => systemRunner.run({ program, args, env: { ONLY: "this" }, folder: dir, ms: 10_000, ...more })
  const gone = async (pid: number): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      try {
        process.kill(pid, 0)
        // Ended but not yet fetched by its new parent is as good as gone.
        if (/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, "utf8"))) return
      } catch {
        return
      }
      await new Promise((r) => setTimeout(r, 10))
    }
    assert.fail("it still runs")
  }

  test("exactly the arguments, the environment, the folder and the input it was given; no shell reads them", async () => {
    const p = script("says", `let i = ""; process.stdin.on("data", (d) => (i += d)).on("end", () => { console.log(JSON.stringify([process.argv.slice(2), process.env, process.cwd(), i, !!process.stdin.isTTY])); process.exit(3) })`)
    const args = ["--title=$(touch marked); `x`", "a b", "*", ""]
    const r = await run(p, args, { input: "in\u202e\n" })
    assert.ok(r.kind === "ended" && r.code === 3, JSON.stringify(r))
    assert.deepEqual(JSON.parse(r.out), [args, { ONLY: "this" }, dir, "in\u202e\n", false])
    assert.deepEqual(fs.readdirSync(dir), ["says"])
  })

  test("TS-71: only by a full path; one that isn't there, or may not run, is told as not started", async () => {
    script("git", "")
    for (const program of ["", "./git", "git"]) assert.deepEqual(await run(program), { kind: "not_started", why: "no_full_path" })
    fs.writeFileSync(path.join(dir, "plain"), "x")
    assert.deepEqual(await run(path.join(dir, "none")), { kind: "not_started", why: "ENOENT" })
    assert.deepEqual(await run(path.join(dir, "plain")), { kind: "not_started", why: "EACCES" })
  })

  test("its time is over: it is ended with all it started, also when what it started holds on to its output", async () => {
    const p = script("stays", `
const c = process.getBuiltinModule("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" })
process.getBuiltinModule("node:fs").writeFileSync("pids", process.pid + " " + c.pid); process.stdout.write("so far"); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)`)
    const r = await run(p, [], { ms: 1500 })
    assert.deepEqual(r, { kind: "over_time", out: "so far", err: "" })
    for (const pid of fs.readFileSync(path.join(dir, "pids"), "utf8").split(" ")) await gone(Number(pid))
  })

  test("what it leaves running ends with it, and a talkative one is read to its end and only so much is kept", async () => {
    const left = script("leaves", `
const c = process.getBuiltinModule("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
c.unref(); process.getBuiltinModule("node:fs").writeFileSync("pids", String(c.pid))`)
    assert.equal((await run(left)).kind, "ended")
    await gone(Number(fs.readFileSync(path.join(dir, "pids"), "utf8")))
    const talks = script("talks", `process.stdout.write("x".repeat(${PUSH.outputBytes * 4}), () => process.stderr.write("end"))`)
    const r = await run(talks)
    assert.ok(r.kind === "ended" && r.code === 0 && r.err === "end" && r.out.length === PUSH.outputBytes)
  })

  test("one that never reads what it is given is no fault", async () => {
    const r = await run(script("deaf", "process.exit(0)"), [], { input: "x".repeat(1_000_000) })
    assert.ok(r.kind === "ended" && r.code === 0)
  })
})

describe("a push with real processes", LIMIT, () => {
  let d: Desk
  afterEach(() => d.close())

  test("TS-71: a program called git lying in the project and in the copy is never the one that runs", async () => {
    const tools = fs.realpathSync(await scratch())
    try {
      const log = path.join(tools, "log")
      const made = (name: string, body: string): string => {
        fs.writeFileSync(path.join(tools, name), `#!${process.execPath}\nprocess.getBuiltinModule("node:fs").appendFileSync(${JSON.stringify(log)}, "${name} " + process.argv.slice(2).join(" ") + "\\n")\n${body}\n`, { mode: 0o755 })
        return path.join(tools, name)
      }
      const git = made("git", `const a = process.argv.slice(2)
if (a[0] === "config") process.stdout.write("user.name\\nPriya Example\\0")
if (a.includes("push")) process.stdout.write("To x\\n*\\t" + a.at(-1) + "\\t[new branch]\\nDone\\n")`)
      d = await desk({ tools: { git }, runner: systemRunner })
      for (const root of [d.real.root, d.copy.root]) fs.writeFileSync(path.join(root, "git"), `#!/bin/sh\ntouch ${tools}/marked\n`, { mode: 0o755 })
      const p = (await d.ask("sealed.work.proposal")).ok
      assert.equal(p.author, "Priya Example <priya@example.org>")
      const { a } = await d.yes("sealed.work.push", { digest: p.digest, placeMark: p.place.mark, branch: p.branch, commits: "one", title: p.title, text: p.text, leaveOut: [] })
      assert.equal(a.ok?.branch, p.branch, JSON.stringify(a))
      assert.equal(fs.existsSync(path.join(tools, "marked")), false)
      assert.equal(fs.readFileSync(log, "utf8").split("\n").filter((l) => l.includes(" push ")).length, 1)
    } finally {
      await removeScratch(tools)
    }
  })
})
