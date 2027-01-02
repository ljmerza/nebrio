/** The first process by itself: small programs in the server's place. What a container gives it, orphans that come to it, it has here too. */
import assert from "node:assert/strict"
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { below, Container, endContainer, processes, toolsIn, until, type Inside } from "./kit/container.ts"
import { CONTAINER, folder, TREE } from "./kit/tree.ts"

const LIMIT = { timeout: 180_000 }

/** `endSeconds`: the same first process with another time from asking to ending. */
function place(t: TestContext, o: { endSeconds?: number } = {}): { at: string; inside: Inside } {
  const at = folder(t)
  const program = path.join(at, "p")
  cpSync(CONTAINER, path.join(program, "container"), { recursive: true, filter: (p) => !/\/(test|try)$/.test(p) })
  // Its programs know the server's row of ports.
  symlinkSync(path.join(TREE, "server"), path.join(program, "server"))
  writeFileSync(path.join(program, "nebrio"), "#!/bin/sh\necho \"nebrio $*\"\n", { mode: 0o755 })
  if (o.endSeconds !== undefined) {
    const first = path.join(program, "container/first.sh")
    const text = readFileSync(first, "utf8")
    const changed = text.replace(/^END_SECONDS=10$/m, `END_SECONDS=${o.endSeconds}`)
    assert.notEqual(changed, text)
    writeFileSync(first, changed)
  }
  const volume = path.join(at, "v")
  mkdirSync(path.join(volume, "state"), { recursive: true })
  return { at, inside: { program, bin: toolsIn(at), volume, host: "kettle" } }
}
function run(t: TestContext, inside: Inside, words: string[]): Container {
  const c = new Container(inside, words)
  t.after(() => {
    if (c.child.exitCode === null && c.child.signalCode === null) endContainer(c.pid)
    // Somebody it should have ended may still hold the other ends.
    c.child.stdout!.destroy()
    c.child.stderr!.destroy()
  })
  return c
}
const sh = (text: string): string[] => ["/bin/sh", "-c", text]

test("without words it runs `nebrio run`, and ends with what that ends with", LIMIT, async (t) => {
  const { inside } = place(t)
  const c = run(t, inside, [])
  assert.equal(await c.ended, 0)
  assert.match(c.log, /^nebrio run$/m)
  assert.equal(await run(t, inside, sh("exit 23")).ended, 23)
})

test("a signal goes to the program, which ends in its own way and with its own number", LIMIT, async (t) => {
  const { inside } = place(t)
  for (const [signal, name] of [["SIGTERM", "TERM"], ["SIGHUP", "HUP"], ["SIGINT", "INT"]] as const) {
    const c = run(t, inside, [process.execPath, "-e", `process.once("${signal}", () => { console.log("heard ${name}"); process.exit(7) }); console.log("ready"); setInterval(() => {}, 1000)`])
    await until(() => c.log.includes("ready"), "the program")
    process.kill(c.pid, signal)
    assert.equal(await c.ended, 7)
    assert.match(c.log, new RegExp(`heard ${name}`))
  }
})

test("asked to end while the volume is got ready, it ends and starts nothing", LIMIT, async (t) => {
  const { inside } = place(t)
  // Another computer's server touched the lock just now: that is waited for.
  writeFileSync(path.join(inside.volume!, "state/server.lock"), JSON.stringify({ pid: 5, host: "somebody", token: "t" }))
  const c = run(t, inside, sh("echo started"))
  await until(() => c.log.includes("Waiting up to 30 seconds"), "the waiting")
  process.kill(c.pid, "SIGTERM")
  assert.equal(await c.ended, 143)
  assert.doesNotMatch(c.log, /started/)
  // The same where getting ready came to its good end all the same.
  writeFileSync(path.join(inside.program, "container/prepare.ts"), 'process.once("SIGTERM", () => process.exit(0)); console.log("busy"); setInterval(() => {}, 1000)\n')
  const d = run(t, inside, sh("echo started"))
  await until(() => d.log.includes("busy"), "it to be busy")
  process.kill(d.pid, "SIGTERM")
  assert.equal(await d.ended, 0)
  assert.doesNotMatch(d.log, /started/)
})

test("children whose parents have gone are collected while the program runs", LIMIT, async (t) => {
  const { at, inside } = place(t)
  const c = run(t, inside, sh(`(sh -c 'echo $$ > ${at}/orphan; exec sleep 0.3' &) ; echo ready; sleep 100`))
  await until(() => c.log.includes("ready") && existsSync(path.join(at, "orphan")) && readFileSync(path.join(at, "orphan"), "utf8"), "the orphan")
  const orphan = Number(readFileSync(path.join(at, "orphan"), "utf8"))
  await until(() => processes().find((p) => p.pid === orphan)?.parent === c.pid, "the orphan to come to the first process")
  await until(() => !processes().some((p) => p.pid === orphan), "the orphan to be collected")
  assert.deepEqual(below(c.pid).filter((p) => p.state === "Z"), [])
})

test("the server ends first; then the rest is asked, also those who come to light by that", LIMIT, async (t) => {
  const { at, inside } = place(t)
  const says = `echo "$1 $(cat ${at}/server 2>/dev/null)" >> ${at}/order`
  // A berth with a program in it, let go by the server; the program ignores nothing and has a last line to write.
  writeFileSync(path.join(at, "inner"), `trap '${says.replace("$1", "inner")}; exit 0' TERM\necho up > ${at}/inner-up\nwhile [ -e ${at} ]; do sleep 0.05; done\n`)
  writeFileSync(path.join(at, "berth"), `sh ${at}/inner &\ntrap '${says.replace("$1", "berth")}; exit 0' TERM\nwhile [ -e ${at} ]; do sleep 0.05; done\n`)
  const c = run(t, inside, sh(`(sh ${at}/berth &) ; trap 'echo gone > ${at}/server; exit 0' TERM; echo ready; while :; do sleep 0.05; done`))
  await until(() => c.log.includes("ready") && existsSync(path.join(at, "inner-up")), "all of them")
  process.kill(c.pid, "SIGTERM")
  assert.equal(await c.ended, 0)
  assert.equal(readFileSync(path.join(at, "order"), "utf8"), "berth gone\ninner gone\n")
  assert.doesNotMatch(c.log, /made to/)
})

test("a berth that stays on after its program is asked again then, and nobody else hears it twice", LIMIT, async (t) => {
  const { at, inside } = place(t)
  // Both count what they hear. The program takes a second to end; the berth goes at the second time, as the server's own does.
  writeFileSync(path.join(at, "inner"), `trap 'echo inner >> ${at}/heard; sleep 1; exit 0' HUP\necho up > ${at}/inner-up\nwhile [ -e ${at} ]; do sleep 0.05; done\n`)
  writeFileSync(path.join(at, "berth.mjs"), `
    import { spawn } from "node:child_process"
    import { appendFileSync, existsSync } from "node:fs"
    // It listens first: once its program is up it may be asked at any moment.
    let inner
    process.on("SIGTERM", () => {
      appendFileSync("${at}/heard", "berth\\n")
      if (inner.exitCode !== null) process.exit(0)
      inner.kill("SIGHUP")
    })
    inner = spawn("sh", ["${at}/inner"])
    setInterval(() => existsSync("${at}") || process.exit(0), 100)
  `)
  writeFileSync(path.join(at, "slow"), `trap 'echo slow >> ${at}/heard; sleep 1.5; exit 0' TERM\necho up > ${at}/slow-up\nwhile [ -e ${at} ]; do sleep 0.05; done\n`)
  const c = run(t, inside, sh(`(node ${at}/berth.mjs &) ; (sh ${at}/slow &) ; while [ ! -e ${at}/inner-up ] || [ ! -e ${at}/slow-up ]; do sleep 0.05; done`))
  assert.equal(await c.ended, 0)
  assert.doesNotMatch(c.log, /made to/)
  assert.deepEqual(readFileSync(path.join(at, "heard"), "utf8").trim().split("\n").sort(), ["berth", "berth", "inner", "slow"])
})

test("whoever doesn't end within the time is made to, and that is said", LIMIT, async (t) => {
  const { at, inside } = place(t, { endSeconds: 1 })
  writeFileSync(path.join(at, "deaf"), `trap '' TERM\necho $$ > ${at}/deaf-pid\nwhile [ -e ${at} ]; do sleep 0.05; done\n`)
  const c = run(t, inside, sh(`(sh ${at}/deaf &) ; while [ ! -s ${at}/deaf-pid ]; do sleep 0.05; done; exit 3`))
  assert.equal(await c.ended, 3)
  assert.match(c.log, /didn't end within 1 seconds and is made to/)
  const deaf = Number(readFileSync(path.join(at, "deaf-pid"), "utf8"))
  assert.ok(!processes().some((p) => p.pid === deaf && p.state !== "Z"))
})

test("one volume, one container; a killed one lets go at once", LIMIT, async (t) => {
  const { inside } = place(t)
  const a = run(t, inside, sh("echo ready; sleep 100"))
  await until(() => a.log.includes("ready"), "the first")
  // The same name on purpose: by names alone the two couldn't be told apart.
  const b = run(t, inside, sh("echo ready"))
  assert.equal(await b.ended, 1)
  assert.match(b.log, /this volume is in use by another container/)
  assert.doesNotMatch(b.log, /ready/)
  await a.kill()
  assert.equal(await run(t, inside, sh("exit 0")).ended, 0)
})

test("what it starts doesn't inherit the volume's lock: a program that lives on can't hold it", LIMIT, async (t) => {
  const { inside } = place(t)
  const open = "for f in /proc/self/fd/*; do readlink $f; done"
  writeFileSync(path.join(inside.program, "nebrio"), `#!/bin/sh\necho started\n${open}\nexit 0\n`)
  for (const words of [[], sh(`echo started; ${open}; exit 0`)]) {
    const c = run(t, inside, words)
    await c.ended
    assert.match(c.log, /^started$/m)
    assert.ok(!c.log.split("\n").includes(inside.volume!), c.log)
  }
})

test("the address for phones is given only where one is named", LIMIT, async (t) => {
  const { inside } = place(t)
  writeFileSync(path.join(inside.program, "container/address.ts"), 'console.log("giving " + process.env.NEBRIO_PHONE_ADDRESS)\n')
  const without = run(t, inside, sh("sleep 0.5"))
  await without.ended
  assert.doesNotMatch(without.log, /giving/)
  const c = run(t, { ...inside, env: { NEBRIO_PHONE_ADDRESS: "192.168.6.41" } }, sh("sleep 100"))
  await until(() => c.log.includes("giving 192.168.6.41"), "the address")
})
