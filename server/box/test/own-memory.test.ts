/** What Nebrio's own parts take beside isolated sessions, as `nebrio doctor` says it (DESIGN §10.34). */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { ownMemory } from "../src/own-memory.ts"
import { SCRATCH } from "./helpers/work.ts"

test("the berth of the terminal with what is in it, our two containers and what keeps the three up are counted once each; the agent and its programs aren't; what can't be seen is said so", (t) => {
  fs.mkdirSync(SCRATCH, { recursive: true })
  const proc = fs.mkdtempSync(path.join(SCRATCH, "m"))
  t.after(() => fs.rmSync(proc, { recursive: true, force: true }))
  // number: [parent, MB]
  const all: Record<number, [number, number]> = {
    1: [0, 9], 50: [1, 200],
    // the terminal's berth and its docker exec
    100: [1, 15], 101: [100, 12],
    // three keepers; the agent came by `docker exec`, so the second has it below it as well
    200: [1, 5], 201: [200, 1], 202: [201, 11],
    210: [1, 5], 211: [210, 1], 212: [210, 900], 213: [212, 300],
    220: [1, 5], 221: [220, 2],
  }
  const write = (o: Record<number, [number, number]>): void => {
    for (const [pid, [parent, mb]] of Object.entries(o)) {
      fs.mkdirSync(path.join(proc, pid), { recursive: true })
      fs.writeFileSync(path.join(proc, pid, "status"), `Name:\tx\nPPid:\t${parent}\nVmRSS:\t  999999 kB\nRssAnon:\t  ${mb * 1024} kB\nRssFile:\t  50000 kB\nRssShmem:\t  0 kB\n`)
    }
  }
  write(all)
  fs.mkdirSync(path.join(proc, "sys"))
  const one = { ours: [201, 221], agent: 211, berth: 100 }
  assert.equal(ownMemory([one], proc)! / 1024 ** 2, 15 + 12 + 5 + 1 + 11 + 5 + 5 + 2)
  assert.equal(ownMemory([], proc), 0)
  assert.equal(ownMemory([one, one], proc), ownMemory([one], proc))
  assert.equal(ownMemory([{ ...one, berth: 0 }], proc)! / 1024 ** 2, 29)
  assert.equal(ownMemory([{ ...one, agent: 9999 }], proc), null, "Docker's own machine has other numbers")
})
