/** The threads that look: ended at their time whatever they are doing, never more than two, nothing left running. */
import { describe, test, before, after, afterEach } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { Pool, type PoolOptions } from "../../src/changes/pool.ts"
import { systemTimer } from "../../src/ports.ts"
import { bench, short, type Bench } from "./kit.ts"
import { GitMaker } from "./git-maker.ts"
import { THREADS } from "../helpers/world.ts"

describe("the threads that look", { timeout: 120_000 }, () => {
  let b: Bench
  let pool: Pool
  const make = (o: Partial<PoolOptions> = {}): Pool => (pool = new Pool({ timer: systemTimer, program: THREADS.changes, ...o }))
  const program = new URL("./stuck.ts", import.meta.url)
  before(async () => {
    b = await bench()
  })
  afterEach(async () => {
    await pool.close()
    assert.equal(pool.threads, 0)
  })
  after(() => b.done())
  const head = (real: string, ms = 1800) => ({ kind: "head", judge: b.judge, ms, real }) as const

  test("a real look, comparison and picture come back from the thread", async () => {
    make()
    const g = GitMaker.init(path.join(b.code, "r"))
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(40, 1)])
    const id = g.begin({ "a.txt": "1\n", "p.png": png })
    fs.writeFileSync(path.join(g.root, "a.txt"), "1\n2\n")
    fs.writeFileSync(path.join(g.root, "p.png"), Buffer.concat([png, Buffer.from("more")]))
    const look = await pool.ask({ kind: "look", judge: b.judge, ms: 1800, places: [{ folder: g.root, real: g.root, commits: { max: 20 } }] }, { urgent: true })
    assert.ok(look.kind === "done")
    assert.deepEqual(short(look.result[0]!), ["changed a.txt +1 -0", "changed p.png binary"])
    const d = await pool.ask({ kind: "diff", judge: b.judge, ms: 1800, folder: g.root, path: "p.png", side: { kind: "uncommitted" } }, { urgent: true })
    assert.ok(d.kind === "done" && d.result.r === "picture")
    assert.deepEqual(Buffer.from(d.result.before!.bytes), png)
    assert.equal(d.result.after!.bytes.length, png.length + 4)
    assert.deepEqual(await pool.ask(head(g.root), { urgent: false }), { kind: "done", result: id })
    assert.equal(pool.threads, 1, "one after the other needs one thread")
  })

  test("NS-3: a look that is stuck is ended with its thread within 2 s, and what it had told by then is kept", async () => {
    make({ program })
    const t = Date.now()
    const a = await pool.ask({ kind: "look", judge: b.judge, ms: 1800, places: [] }, { urgent: true })
    const took = Date.now() - t
    assert.deepEqual(a, { kind: "over", places: [{ folder: "/x", access: "open" }] })
    assert.ok(took >= 1900 && took < 3000, `took ${took} ms, its thread's start among them`)
    assert.equal(pool.threads, 0)
    assert.deepEqual(await pool.ask(head("fine"), { urgent: true }), { kind: "done", result: "fine" }, "the next one gets a new thread")
  })

  test("NS-3: one that wants all the memory, or dies, is only itself gone", async () => {
    const said: string[] = []
    make({ program, report: (w) => said.push(w) })
    const fat = await pool.ask(head("fat", 20_000), { urgent: true })
    assert.deepEqual(fat, { kind: "failed", why: "ERR_WORKER_OUT_OF_MEMORY" })
    assert.deepEqual(await pool.ask(head("dies"), { urgent: true }), { kind: "failed", why: "exit" })
    assert.deepEqual(await pool.ask(head("fine"), { urgent: true }), { kind: "done", result: "fine" })
    assert.deepEqual(said, ["ERR_WORKER_OUT_OF_MEMORY", "exit"])
  })

  test("two at a time; what a person waits for goes first; what waits too long is told so", async () => {
    make({ program, threads: 1, waitMs: 5000 })
    const order: string[] = []
    const go = (name: string, urgent: boolean) => pool.ask(head(name), { urgent }).then(() => void order.push(name))
    await Promise.all([go("wait1", false), go("later", false), go("person", true)])
    assert.deepEqual(order, ["wait1", "person", "later"])
    assert.equal(pool.threads, 1)
    await pool.close()
    make({ program, threads: 1, waitMs: 50 })
    const stuck = pool.ask(head("stuck", 400), { urgent: true })
    assert.deepEqual(await pool.ask(head("fine"), { urgent: true }), { kind: "busy" })
    assert.equal((await stuck).kind, "over")
  })

  test("closing answers everybody and ends every thread, stuck ones too", async () => {
    make({ program })
    const all = [head("stuck", 60_000), head("stuck", 60_000), head("fine")].map((j) => pool.ask(j, { urgent: true }))
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(pool.threads, 2)
    await pool.close()
    assert.deepEqual(await Promise.all(all), [{ kind: "busy" }, { kind: "busy" }, { kind: "busy" }])
    assert.deepEqual(await pool.ask(head("fine"), { urgent: true }), { kind: "busy" })
  })

  test("NS-1: the thread is given nothing of the server's environment or arguments", async () => {
    make({ program })
    const a = await pool.ask(head("env"), { urgent: true })
    assert.deepEqual(a, { kind: "done", result: "[{},[],[]]" })
  })
})
