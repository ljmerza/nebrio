/** `nebrio isolated` (PROTOCOL §11.10): what the go-between runs, alone against a made-up socket. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { until } from "./kit/flow.ts"
import { sample, withOwner } from "./kit/owner.ts"
import { SAMPLES } from "../../../test/contract.ts"

// One shows an outcome no server of this version says: that a reader passes it over is the readers' test.
const RECORDS = readdirSync(SAMPLES).filter((f) => f.startsWith("cli.isolated.record") && !f.includes("unknown")).map((f) => f.slice(0, -5))

test("each record is printed as the contract's samples have it: its sentence to an agent, the whole of it with --json; 0", () =>
  withOwner(() => undefined, async (x) => {
    assert.ok(RECORDS.length >= 10)
    for (const name of RECORDS) {
      const record = sample(name)
      x.answer = () => ({ ok: true, record })
      assert.deepEqual(await x.run(["isolated", "watch", "c41e"]), { code: 0, out: `${record.says}\n`, err: "", asked: [] }, name)
      assert.deepEqual(JSON.parse((await x.run(["isolated", "run", "--ticket", "t-1", "--json"])).out), record, name)
    }
    assert.deepEqual(x.heard.slice(0, 2).map((h) => [h.cmd, h.do, h.what]), [["isolated", "watch", "c41e"], ["isolated", "run", "t-1"]])
  }))

test("a ticket that isn't this helper's, or that lapsed, is said as the samples say it", () =>
  withOwner(() => undefined, async (x) => {
    for (const name of ["not-your-ticket", "ticket-lapsed"]) {
      const want = sample(`cli.refused~${name}`)
      x.answer = () => ({ ok: false, ...want })
      const r = await x.run(["isolated", "run", "--ticket", "t-1", "--json"])
      assert.deepEqual([r.code, JSON.parse(r.out)], [want.exitCode, want])
    }
  }))

test("TS-129: somebody who ends it is told on before it goes; so is the end of the process that started it", () =>
  withOwner((cmd) => (cmd.cmd === "isolated_stopped" ? { ok: true, record: sample("cli.isolated.record~stopped") } : undefined), async (x) => {
    const a = x.begin(["isolated", "watch", "c41e"])
    await until(() => x.heard.some((h) => h.cmd === "isolated"), "the question")
    a.io.end()
    a.io.end()
    assert.equal(await a.done, 0)
    assert.equal(x.heard.filter((h) => h.cmd === "isolated_stopped").length, 1)
    let parent = 4_000_001
    const b = x.begin(["isolated", "run", "--ticket", "t-1"], { parentPid: () => parent })
    await until(() => x.heard.some((h) => h.do === "run"), "the question")
    parent = 1
    assert.equal(await b.done, 0)
    assert.equal(x.heard.filter((h) => h.cmd === "isolated_stopped").length, 2)
  }))

test("a server that goes away meanwhile is 70 with the next step; words it doesn't have are a usage and ask nothing", () =>
  withOwner(() => null, async (x) => {
    const r = await x.run(["isolated", "watch", "c41e"])
    assert.equal(r.code, 70)
    assert.match(r.err, /nebrio isolated watch/)
    const sent = x.heard.length
    for (const a of [[], ["run"], ["run", "c41e", "--ticket", "t"], ["watch"], ["watch", "a", "b"], ["report", "a", "--ticket", "t"], ["tell", "a"]]) {
      assert.equal((await x.run(["isolated", ...a])).code, 64, a.join(" "))
    }
    assert.equal(x.heard.length, sent)
  }))
