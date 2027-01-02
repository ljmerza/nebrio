/** Logs that apps send: kept as they came for the owner, and for nobody else. */
import assert from "node:assert/strict"
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import type { Refusal } from "../../codec/src/index.ts"
import { upkeepWords, type UpkeepNotice } from "../src/notices.ts"
import { DAY, HOUR, MINUTE } from "../src/numbers.ts"
import { AppLogs, appLogRoute } from "../src/upkeep/app-logs.ts"
import { FakeTime, storageAt, tempDir } from "./kit.ts"

const LIMIT = { timeout: 60_000 }
const PHONE = { deviceId: "dev-91c4e2", name: "Priya's phone" }

async function logs(t: { after(fn: () => void): void }) {
  const root = tempDir(t, "applogs")
  const time = new FakeTime(Date.UTC(2026, 11, 14, 9, 0, 0))
  const storage = await storageAt(join(root, "state"), time)
  const notices: UpkeepNotice[] = []
  const events: unknown[] = []
  const l = new AppLogs({ storage, clock: time, timer: time, notify: (n) => notices.push(n), log: (...e) => events.push(e) })
  t.after(() => l.stop())
  const dir = join(root, "state", "app-logs")
  return { l, time, notices, events, dir, kept: (id = PHONE.deviceId) => readdirSync(join(dir, id)).filter((n) => n.endsWith(".log")) }
}
const refused = (r: unknown): Refusal => (r as { refused: Refusal }).refused

test("CS-59, CS-60: a log is stored byte for byte under the server's own name, given back by no route, and the owner hears which device and how large", LIMIT, async (t) => {
  const w = await logs(t)
  const route = appLogRoute(w.l)
  assert.deepEqual([route.method, route.path, route.credential, route.takes], ["POST", "/v1/app-logs", "device", { body: "whole", max: 5_000_000 }])
  const said: { status?: number; body?: string }[] = []
  const words = "\u001b[31mcrash <script>x</script> ../../etc/passwd zanzibar\n"
  await route.handle({ device: PHONE, body: Buffer.from(words) } as never, { json: (status: number, body: string) => said.push({ status, body }), refuse: () => assert.fail("refused") } as never)
  const ans = JSON.parse(said[0]!.body!)
  assert.deepEqual([said[0]!.status, ans.savedAt, ans.size], [200, join(w.dir, PHONE.deviceId, "2026-12-14T09-00-00Z-1.log"), Buffer.byteLength(words)])
  assert.equal(readFileSync(ans.savedAt, "utf8"), words)
  assert.equal(statSync(ans.savedAt).mode & 0o777, 0o600)
  assert.deepEqual(w.notices, [{ kind: "app_log_arrived", deviceName: PHONE.name, size: Buffer.byteLength(words), savedAt: ans.savedAt }])
  assert.doesNotMatch(JSON.stringify([w.notices, w.events]) + upkeepWords(w.notices[0]!), /zanzibar|crash/)
})

test("six in an hour, the seventh says when; another device has its own six", LIMIT, async (t) => {
  const w = await logs(t)
  for (let i = 0; i < 6; i++) {
    assert.ok("ok" in (await w.l.take(PHONE, Buffer.from(`log ${i}`))))
    await w.time.advance(MINUTE)
  }
  const r = refused(await w.l.take(PHONE, Buffer.from("again")))
  assert.deepEqual([r.cause, r.says, r.retry, r.retryAfterSeconds, r.limit, r.limitUnit], ["wait_first", "This device has sent six logs within an hour.", "later", 54 * 60, 6, "per_hour"])
  assert.ok("ok" in (await w.l.take({ deviceId: "dv-plum", name: "Tablet" }, Buffer.from("x"))))
  await w.time.advance(54 * MINUTE)
  assert.ok("ok" in (await w.l.take(PHONE, Buffer.from("again"))))
})

test("ten are kept for each device, for fourteen days", LIMIT, async (t) => {
  const w = await logs(t)
  await w.l.start()
  for (let i = 0; i < 12; i++) {
    await w.l.take(PHONE, Buffer.from(`log ${i}`))
    await w.time.advance(HOUR)
  }
  assert.equal(w.kept().length, 10)
  assert.equal(readFileSync(join(w.dir, PHONE.deviceId, w.kept().sort()[0]!), "utf8"), "log 2")
  await w.time.advance(15 * DAY)
  await w.l.sweep()
  assert.deepEqual(w.kept(), [], "cleared by itself")
})

test("an empty log, one over 5 MB and a device whose name could lead elsewhere are refused; a damaged list begins anew", LIMIT, async (t) => {
  const w = await logs(t)
  assert.equal(refused(await w.l.take(PHONE, new Uint8Array())).says, "The log was empty.")
  const big = refused(await w.l.take(PHONE, new Uint8Array(5_000_001)))
  assert.deepEqual([big.cause, big.says, big.limit, big.size], ["too_large", "The log is larger than 5 MB.", 5_000_000, 5_000_001])
  assert.ok("ok" in (await w.l.take(PHONE, new Uint8Array(5_000_000))))
  assert.equal(refused(await w.l.take({ deviceId: "../x", name: "x" }, Buffer.from("x"))).cause, "invalid")
  mkdirSync(join(w.dir, "dv-quince"))
  writeFileSync(join(w.dir, "dv-quince", "index.json"), "{")
  assert.ok("ok" in (await w.l.take({ deviceId: "dv-quince", name: "x" }, Buffer.from("x"))))
})
