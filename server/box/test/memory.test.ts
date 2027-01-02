/** Memory as the kernel's own files say it (DESIGN §10.34; SAFETY TS-161, TS-163): the group of a container, who in it was ended for want of memory, and whose machine it is. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import type { TestContext } from "node:test"
import { groupMemory, isOwnMachine, memoryHere, MemoryOf } from "../src/memory.ts"
import { SCRATCH } from "./helpers/work.ts"

const MB = 1024 ** 2
function kernel(t: TestContext) {
  const d = path.join(SCRATCH, `memory-${randomBytes(4).toString("hex")}`)
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  const put = (p: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true })
    fs.writeFileSync(path.join(d, p), text)
  }
  const group = "user.slice/docker-1.scope"
  const root = { proc: path.join(d, "proc"), groups: path.join(d, "groups") }
  return {
    root, put,
    says(o: { current: number; idle: number; killed: number; programs: [number, string, number][] }): void {
      fs.rmSync(root.proc, { recursive: true, force: true })
      put("proc/1/cgroup", `0::/${group}\n`)
      put(`groups/${group}/memory.current`, `${o.current}\n`)
      put(`groups/${group}/memory.stat`, `anon 5\ninactive_anon 77\ninactive_file ${o.idle}\nactive_file 3\n`)
      put(`groups/${group}/memory.events`, `low 0\nhigh 0\nmax 9\noom ${o.killed}\noom_kill ${o.killed}\noom_group_kill 0\n`)
      put(`groups/${group}/cgroup.procs`, o.programs.map((p) => `${p[0]}\n`).join(""))
      for (const [pid, name, bytes] of o.programs) {
        put(`proc/${pid}/comm`, `${name}\n`)
        put(`proc/${pid}/status`, `Name:\t${name}\nVmHWM:\t 9999999 kB\nVmRSS:\t ${bytes / 1024} kB\nRssAnon:\t 3 kB\n`)
      }
    },
  }
}

test("what a group takes without what is only kept, and which program was ended", (t) => {
  const k = kernel(t)
  k.says({ current: 900 * MB, idle: 300 * MB, killed: 0, programs: [[7, "node", 200 * MB], [8, "ffmpeg", 3000 * MB], [9, "sh", MB]] })
  const of = new MemoryOf()
  assert.equal(of.look(groupMemory(1, k.root)), null)
  assert.equal(of.used, 600 * MB)
  k.says({ current: 300 * MB, idle: 0, killed: 2, programs: [[7, "node", 200 * MB]] })
  assert.deepEqual(of.look(groupMemory(1, k.root)), { times: 2, program: "ffmpeg" })
  assert.equal(of.look(groupMemory(1, k.root)), null, "it was told already")
  // It came and went between two looks: that one was ended is known, and not which.
  k.says({ current: 300 * MB, idle: 0, killed: 3, programs: [[7, "node", 200 * MB]] })
  assert.deepEqual(of.look(groupMemory(1, k.root)), { times: 1, program: undefined })
})

test("what can't be read is not known, never nothing", (t) => {
  const k = kernel(t)
  assert.equal(groupMemory(1, k.root), null)
  k.put("proc/1/cgroup", "0::/\n")
  assert.equal(groupMemory(1, k.root), null, "the whole computer is no container's group")
  k.put("proc/1/cgroup", "0::/../../etc\n")
  assert.equal(groupMemory(1, k.root), null)
  assert.equal(memoryHere(path.join(k.root.proc, "none")), null)
  assert.equal(new MemoryOf().look(null), null)
})

test("this computer's own, and Docker in a machine of its own", { skip: process.platform !== "linux" }, () => {
  const m = memoryHere()!
  assert.ok(m.totalBytes > m.freeBytes && m.freeBytes > 0)
  const G = 1024 ** 3
  assert.equal(isOwnMachine({ memTotal: 16 * G, system: "Ubuntu 24.04" }, 16 * G), false)
  assert.equal(isOwnMachine({ memTotal: 15.6 * G, system: undefined }, 16 * G), false)
  assert.equal(isOwnMachine({ memTotal: 8 * G, system: "Alpine" }, 16 * G), true)
  assert.equal(isOwnMachine({ memTotal: 16 * G, system: "Docker Desktop" }, 16 * G), true)
  assert.equal(isOwnMachine({ memTotal: undefined, system: undefined }, 16 * G), false)
})
