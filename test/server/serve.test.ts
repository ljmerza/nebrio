import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { FakeApp } from "../app/fake-app.ts"
import { SAMPLES } from "../contract.ts"
import { Player } from "../fixtures/player.ts"
import { folder } from "../folder.ts"

const T = { timeout: 60_000 }
const SERVE = fileURLToPath(new URL("serve.ts", import.meta.url))

test("the fake server as a program: a line for a line, an app talks to it, it ends with its input", T, async (t) => {
  const p = spawn(process.execPath, [SERVE], { stdio: ["pipe", "pipe", "inherit"] })
  t.after(() => p.kill())
  const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]()
  const ready = (await lines.next()).value!.split(" ")
  assert.equal(ready[0], "ready")
  const say = async (line: string) => {
    p.stdin.write(line + "\n")
    return (await lines.next()).value as string
  }
  const ok = async (line: string) => {
    const a = await say(line)
    assert.ok(a === "ok" || a.startsWith("ok "), `${line}: ${a}`)
    return a === "ok" ? undefined : JSON.parse(a.slice(3))
  }
  const { link } = await ok("show_code")
  const app = await FakeApp.pair(link)
  const live = await app.connect()
  await ok("event server_update_changed~bad-release")
  assert.equal((await live.nextEvent()).type, "server_update_changed")
  await ok("once chat.follow chat.follow.answer")
  await ok("hold chat.follow")
  const request = JSON.parse(readFileSync(join(SAMPLES, "chat.follow.request.json"), "utf8"))
  const asked = live.ask("chat.follow.request")
  assert.equal((await ok("arrived chat.follow")).type, "chat.follow")
  await ok("release chat.follow")
  assert.ok(await asked)
  assert.equal((await ok("samples")).length, new Player().all.length)
  assert.equal(await ok(`same chat.follow.request ${JSON.stringify(request)}`), true)
  assert.equal(await ok(`same chat.follow.request ${JSON.stringify({ ...request, sessionId: "another" })}`), false)
  await ok(`notices ${JSON.stringify(new Player().value("server_changed~changed-outside").notices)}`)
  assert.equal((await live.nextEvent()).notices.length, 3)
  assert.match(await say("notices [{}]"), /^no /)
  assert.match(await say("reads chat.follow request {}"), /^no \$/)
  assert.match(await say("event nothing"), /^no no sample "nothing"$/)
  assert.match(await say("descant"), /^no no command "descant"$/)
  p.stdin.end()
  assert.equal(await new Promise((d) => p.on("close", d)), 0)
})

// Where a Java compiler is, the loader that the apps' tests use is compiled and run as they would.
const JAVAC = ["/usr/bin/javac", ...(process.env.JAVA_HOME ? [join(process.env.JAVA_HOME, "bin", "javac")] : [])].find((p) => existsSync(p))
test("the loader for the apps' tests", { timeout: 60_000, skip: JAVAC ? false : "no Java compiler here" }, async (t) => {
  const out = join(folder(t), "classes")
  mkdirSync(out)
  const from = fileURLToPath(new URL("../jvm/", import.meta.url))
  const run = promisify(execFile)
  await run(JAVAC!, ["-d", out, "--release", "17", "-Xlint:all", "-Werror", ...["FakeServer", "Samples", "Try"].map((n) => join(from, "nebrio", "fakes", `${n}.java`))])
  const { stdout } = await run(join(JAVAC!, "..", "java"), ["-cp", out, "nebrio.fakes.Try", process.execPath, fileURLToPath(new URL("../..", import.meta.url))])
  assert.equal(stdout, `samples ${new Player().all.length}\nhello true\nstranger refused\nsame true\nrefused no sample "nothing"\n`)
})
