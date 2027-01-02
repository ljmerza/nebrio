/** How a command knows that an agent typed it (SAFETY TS-3, TS-16): `from-agent.ts`. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { ancestors, askerOf, startedByAsker, typedIn, type Ancestor } from "../src/from-agent.ts"
import { scratchDir, WORK } from "./kit/scratch.ts"

test("TS-16: the processes a command came from, read from /proc: an agent further up is found by its arguments or by its environment, however the shell between them was emptied", async () => {
  const d = scratchDir()
  try {
    const proc = (pid: number, ppid: number, argv: string[], env: string[], name = "sh"): void => {
      const at = path.join(d.dir, String(pid))
      fs.mkdirSync(at)
      fs.writeFileSync(path.join(at, "stat"), `${pid} (${name}) S ${ppid} 1 1 0 -1 0`)
      fs.writeFileSync(path.join(at, "cmdline"), argv.map((x) => `${x}\0`).join(""))
      fs.writeFileSync(path.join(at, "environ"), env.map((x) => `${x}\0`).join(""))
    }
    proc(10, 1, ["/usr/lib/systemd/systemd", "--user"], [])
    proc(20, 10, ["/home/priya/.local/bin/claude"], ["HOME=/home/priya"], "odd ) name (")
    proc(30, 20, ["/bin/sh", "-c", "…"], ["CLAUDECODE=1"])
    proc(40, 30, ["bash", "--norc"], ["HOME=/home/priya"])
    proc(50, 10, ["bash"], ["HOME=/home/priya", "NOTE=about CLAUDECODE=1"])
    proc(60, 61, ["bash"], [])
    proc(61, 60, ["bash"], [])
    const from = (pid: number): Promise<Ancestor[]> => ancestors({ platform: "linux", from: pid, proc: d.dir })
    const a = await from(40)
    assert.deepEqual(a.map((p) => [p.pid, p.marked]), [[40, false], [30, true], [20, false], [10, false]])
    assert.equal(typedIn({}, a).agent, 20)
    assert.equal(typedIn({}, a.filter((p) => p.pid !== 20)).agent, 30, "by its mark alone too")
    assert.equal(typedIn({}, await from(50)).agent, undefined, "the owner's own shell")
    assert.ok((await from(60)).length <= 64, "a circle ends")
    assert.deepEqual(await from(999), [])
  } finally {
    d.done()
  }
})

test("TS-16: a real chain of processes: a shell with an agent's mark starts another that has none, and the command there still sees it", async () => {
  const script = `import("${path.join(WORK, "src", "from-agent.ts")}").then(async (m) => console.log(JSON.stringify(await m.ancestors({ platform: process.platform }))))`
  const env = { PATH: process.env.PATH ?? "", HOME: "/nonexistent", CLAUDECODE: "1" }
  // The inner one's environment is emptied; `; :` keeps each shell there as a process of its own.
  const r = spawnSync("/bin/sh", ["-c", `env -i PATH="$PATH" /bin/sh -c '"${process.execPath}" -e "$1"; :' sh "$1"; :`, "sh", script], { env, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  // Only up to this test's own process: what is above it is this computer's.
  const all = JSON.parse(r.stdout) as Ancestor[]
  const own = all.slice(0, all.findIndex((p) => p.pid === process.pid))
  assert.deepEqual(own.map((p) => p.marked), [false, true])
  assert.equal(typedIn({}, own).agent, own[1]!.pid)
})

test("is this the owner's shell or an agent's? The parents decide, a mark only if they don't contradict it, and an unknown agent is an agent", () => {
  const known = { sessions: () => [{ id: "s-1", pid: 100, terminalId: "t-1" }, { id: "s-2", pid: 200 }, { id: "s-3" }], terminals: () => [{ terminalId: "t-1", pid: 101 }, { terminalId: "t-9", pid: 900 }] }
  assert.deepEqual(askerOf(known, { parents: [5, 100] }), { kind: "session", sessionId: "s-1" })
  assert.deepEqual(askerOf(known, { parents: [5, 101] }), { kind: "session", sessionId: "s-1" }, "by its terminal")
  assert.deepEqual(askerOf(known, { parents: [5, 900] }), { kind: "agent", pid: 900 }, "a terminal without a session yet")
  assert.deepEqual(askerOf(known, { parents: [5], session: "s-1" }), { kind: "agent", pid: 0 }, "borrowed")
  assert.deepEqual(askerOf(known, { parents: [5, 200], session: "s-1" }), { kind: "session", sessionId: "s-2" })
  assert.deepEqual(askerOf(known, { parents: [5], session: "s-3" }), { kind: "session", sessionId: "s-3" })
  assert.deepEqual(askerOf(known, { parents: [5], agent: 77 }), { kind: "agent", pid: 77 })
  assert.deepEqual(askerOf(known, { parents: [5] }), { kind: "computer" })
  assert.deepEqual(startedByAsker({ kind: "agent", pid: 77 }), { kind: "session", sessionId: "agent-77" })
})
