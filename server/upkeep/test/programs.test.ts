/** Running a program for one short command. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { agentCommands, envToHandOn, runProgram, TOKEN_VARIABLE } from "../src/programs.ts"

const LIMIT = { timeout: 60_000 }
const node = (code: string, input?: string) => runProgram(process.execPath, ["-e", code], { timeoutMs: 10_000, ...(input !== undefined ? { input } : {}) })

test("NS-24: a secret goes to standard input, whole and then closed, and never among the arguments", LIMIT, async () => {
  const echo = `let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log(s.length, s.slice(0, 9), process.argv.length))`
  assert.deepEqual(await node(echo, "secret-77" + "x".repeat(300_000)), { code: 0, output: "300009 secret-77 1\n" })
  assert.deepEqual(await node(echo), { code: 0, output: "0  1\n" })
  assert.equal((await node("process.exit(4)", "y".repeat(2_000_000))).code, 4, "one that ends without reading is told by its exit code")
})

test("AS-24: only a program given by its whole path is run; nothing looks one up", LIMIT, async () => {
  assert.deepEqual(await runProgram("sh", ["-c", "true"]), { code: null, output: "", startFailed: true })
  assert.equal((await runProgram("/nowhere/at/all", [])).startFailed, true)
  const none = agentCommands(() => undefined, () => ({}))
  assert.deepEqual([none.has("codex"), await none.run("codex", ["--version"])], [false, { code: null, output: "", startFailed: true }])
})

test("one that doesn't end is ended with whatever it started", LIMIT, async () => {
  const r = await runProgram("/bin/sh", ["-c", "sleep 60 & echo $!; wait"], { timeoutMs: 300 })
  assert.equal(r.code, null)
  await new Promise((f) => setTimeout(f, 50))
  assert.throws(() => process.kill(Number(r.output), 0))
})

test("a letter whose bytes come in two pieces is one letter, on either way out", LIMIT, async () => {
  const halves = (to: string) => `const b = Buffer.from("Prière"); process.${to}.write(b.subarray(0, 4)); setTimeout(() => process.${to}.write(b.subarray(4)), 100)`
  for (const to of ["stdout", "stderr"]) assert.equal((await node(halves(to))).output, "Prière", to)
})

test("a child has the person's environment without the server's own variables and without a sign-in", () => {
  const was = { ...process.env }
  Object.assign(process.env, { [TOKEN_VARIABLE]: "sign-in", NEBRIO_SERVICE: "1", MINE: "kept" })
  try {
    const env = envToHandOn({ EXTRA: "x" })
    assert.deepEqual([env[TOKEN_VARIABLE], env.NEBRIO_SERVICE, env.EXTRA, env.PATH], [undefined, undefined, "x", process.env.PATH])
  } finally {
    process.env = was
  }
})
