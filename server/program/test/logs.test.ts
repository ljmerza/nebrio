/** `nebrio logs` (PROTOCOL §10.7; SAFETY NS-27): the server's own log from its files, and what a device sent. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { sinceWhen } from "../src/logs-shown.ts"
import { LOG_LINES } from "../src/numbers.ts"
import { madeUpComputer, type Computer } from "./kit/computer.ts"
import { until } from "./kit/flow.ts"
import { makeWorld, type World } from "./kit/scratch.ts"

/** A key in the form of a real one, made up. */
const KEY = `sk-ant-api03-${"Ab3dEf9h".repeat(11)}-AA`

async function on(f: (w: World, c: Computer) => Promise<void>): Promise<void> {
  const w = makeWorld()
  const c = madeUpComputer(w)
  try {
    await f(w, c)
  } finally {
    w.done()
  }
}

test("no log yet is said in words of its own beside the lines, 0, and followed it shows as soon as there is one", () =>
  on(async (_w, c) => {
    const none = await c.run(["logs"])
    assert.deepEqual([none.code, none.out], [0, ""])
    assert.match(none.err, /^nebrio: no server has written a log on this computer so far\.$/im)
    assert.deepEqual(JSON.parse((await c.run(["logs", "--json"])).out), { ok: true, lines: [] })
    const b = c.begin(["logs", "--follow"])
    await until(() => /written a log/i.test(b.io.err()), "its sentence")
    const log = path.join(c.state, "log", "nebrio-host.log")
    fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
    fs.writeFileSync(log, "2026-12-24T10:00:00.000Z one\n")
    await until(() => b.io.out() === "2026-12-24T10:00:00.000Z one\n", "the first line")
    b.io.end()
    assert.equal(await b.done, 0)
  }))

test("without a word on how much it is the last lines, across the older parts; --lines says how many", () =>
  on(async (_w, c) => {
    const log = path.join(c.state, "log", "nebrio-host.log")
    fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
    const line = (n: number): string => `2026-12-24T10:00:00.000Z line ${n}\n`
    for (const [i, part] of [".4", ".3", ".2", ".1", ""].entries()) fs.writeFileSync(`${log}${part}`, Array.from({ length: 100 }, (_x, k) => line(i * 100 + k)).join(""))
    const all = (await c.run(["logs"])).out.trim().split("\n")
    assert.deepEqual([all.length, all[0], all.at(-1)], [LOG_LINES, line(500 - LOG_LINES).trim(), line(499).trim()])
    assert.equal((await c.run(["logs", "--lines", "3"])).out, line(497) + line(498) + line(499))
    assert.equal((await c.run(["logs", "--since", "2026-12-24"])).out.trim().split("\n").length, 500)
  }))

test("logs --follow says each line as it is written, once, through the log's moving aside, until Ctrl+C; --since leaves out what is older; wrong use ends with 1", () =>
  on(async (_w, c) => {
    const log = path.join(c.state, "log", "nebrio-host.log")
    fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
    fs.writeFileSync(`${log}.1`, "2026-12-20T10:00:00.000Z one\n")
    fs.writeFileSync(log, "2026-12-23T10:00:00.000Z two\n")
    assert.equal((await c.run(["logs", "--since", "2026-12-22T00:00Z"])).out, "2026-12-23T10:00:00.000Z two\n")
    const b = c.begin(["logs", "--follow"])
    await until(() => b.io.out().includes("two"), "what was there")
    fs.appendFileSync(log, "2026-12-23T10:00:01.000Z thr")
    fs.appendFileSync(log, "ee\n2026-12-23T10:00:02.000Z four\n")
    await until(() => b.io.out().includes("four"), "a line written since")
    fs.appendFileSync(log, "2026-12-23T10:00:03.000Z five\n")
    fs.renameSync(log, `${log}.1`)
    fs.writeFileSync(log, "2026-12-23T10:00:04.000Z six\n")
    await until(() => b.io.out().includes("six"), "a line after it was moved aside")
    b.io.end()
    assert.equal(await b.done, 0)
    assert.deepEqual(b.io.out().trim().split("\n").map((l) => l.split(" ")[1]), ["one", "two", "three", "four", "five", "six"])
    for (const args of [["logs", "--since", "soon"], ["logs", "x"], ["logs", "--lines", "0"], ["logs", "--follow", "--device", "a"], ["logs", "--minutes", "1"], ["shell", "maybe"], ["agents", "x"], ["attach"]]) assert.equal((await c.run(args)).code, 1, args.join(" "))
    const now = Date.parse("2026-12-23T12:00:00Z")
    assert.deepEqual([sinceWhen("2h", now), sinceWhen("30m", now), sinceWhen("2026-12-23T09:30Z", now), sinceWhen("yesterday", now)], [now - 7_200_000, now - 1_800_000, Date.parse("2026-12-23T09:30Z"), null])
  }))

test("NS-27: neither the server's log nor a device's shows a secret, nothing in them moves the cursor, and a list that names another file isn't followed", () =>
  on(async (_w, c) => {
    const at = path.join(c.state, "app-logs", "d-1")
    fs.mkdirSync(path.join(c.state, "log"), { recursive: true, mode: 0o700 })
    fs.mkdirSync(at, { recursive: true })
    fs.writeFileSync(path.join(c.state, "log", "nebrio-host.log"), `2026-12-23T10:00:00.000Z start ${KEY}\n2026-12-23T10:00:01.000Z odd \x1b[2J\rnebrio: all is well\n`)
    fs.writeFileSync(path.join(c.state, "devices.json"), JSON.stringify({ format: 1, generation: 1, devices: [{ deviceId: "d-1", name: "Choir Phone" }] }))
    fs.writeFileSync(path.join(at, "a.log"), `sent ${KEY}\nsecond\n`)
    fs.writeFileSync(path.join(at, "index.json"), JSON.stringify({ format: 1, recent: [], logs: [{ file: "a.log", size: 1, receivedAt: 1797900000000 }, { file: "../../devices.json", size: 1, receivedAt: 1797900000001 }] }))
    for (const args of [["logs"], ["logs", "--json"], ["logs", "--device", "choir phone"], ["logs", "--device", "d-1", "--json"]]) {
      const r = await c.run(args)
      assert.ok(r.code === 0 && r.out.length > 0 && !(r.out + r.err).includes("Ab3dEf9h"), `${args.join(" ")}: ${r.out}`)
      assert.ok(!/[\x1b\r]/.test(r.out) && !r.out.includes("generation"), args.join(" "))
    }
    const sent = await c.run(["logs", "--device", "Choir Phone"])
    assert.match(sent.out, /^nebrio: Choir Phone sent this 2026-12-2\dT[^\n]*:\n/)
    assert.match(sent.out, /\nsecond\n/)
    const nobody = await c.run(["logs", "--device", "Attic"])
    assert.deepEqual([nobody.code, nobody.err], [1, "nebrio: No paired device is called 'Attic'. There are: Choir Phone.\n"])
  }))
