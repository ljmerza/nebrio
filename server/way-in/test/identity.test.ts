import { test } from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { ensureIdentity, identityFacts, nextIsMadeAt, nextIsUsedAt } from "../src/identity.ts"
import { DAY, SWEEP_MS } from "../src/values.ts"
import { readCertificate } from "../src/x509.ts"
import { FakeTime, openStorage, tempDir, startWayIn, ask, asDevice, pairDevice, renew, until, openSocket, closedWith, SERVER_TEST, withWayIn } from "./helpers.ts"

test("first start makes the server id, key and certificate; later starts read the same", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    const time = new FakeTime()
    const root = path.join(t.dir, "state")
    const { storage } = await openStorage(root, time)
    const a = await ensureIdentity(storage.identity, time.now())
    assert.ok(a.ok)
    assert.deepEqual(a.made, ["server_id", "certificate"])
    assert.match(a.identity.serverId, /^srv-[0-9a-f]{12}$/)
    assert.equal((await fsp.stat(path.join(root, "identity", "server.key"))).mode & 0o777, 0o600)
    const again = await openStorage(root, time)
    const b = await ensureIdentity(again.storage.identity, time.now())
    assert.ok(b.ok)
    assert.deepEqual(b.made, [])
    assert.equal(b.identity.current.facts.fingerprint, a.identity.current.facts.fingerprint)
    assert.equal(b.identity.serverId, a.identity.serverId)
  } finally {
    await t.cleanup()
  }
})

test("CS-1: the next certificate is made and announced two years before the end, and used from thirty days before; a restart keeps both", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    const time = new FakeTime()
    const root = path.join(t.dir, "state")
    const { storage } = await openStorage(root, time)
    const a = await ensureIdentity(storage.identity, time.now())
    assert.ok(a.ok)
    const first = a.identity.current.facts
    assert.equal(nextIsMadeAt(first), Date.UTC(2039, 11, 14, 9, 0, 0), "two years before its end, by the calendar")
    assert.equal(first.countsUntil - nextIsUsedAt(first), 30 * DAY)
    time.jump(nextIsMadeAt(first) - time.now() - 1000)
    const b = await ensureIdentity(storage.identity, time.now())
    assert.ok(b.ok && b.made.length === 0 && !b.identity.successor)
    time.jump(2000)
    const c = await ensureIdentity(storage.identity, time.now())
    assert.ok(c.ok)
    assert.deepEqual(c.made, ["successor"])
    const facts = identityFacts(c.identity)
    assert.equal(facts.fingerprint, a.identity.current.facts.fingerprint)
    assert.equal(facts.successor?.fingerprint, c.identity.successor!.facts.fingerprint)
    const reopened = await openStorage(root, time)
    const d = await ensureIdentity(reopened.storage.identity, time.now())
    assert.ok(d.ok && d.identity.successor?.facts.fingerprint === facts.successor?.fingerprint && d.made.length === 0)
    time.jump(nextIsUsedAt(first) - time.now() - 1)
    const last = await ensureIdentity(reopened.storage.identity, time.now())
    assert.ok(last.ok && last.made.length === 0, "not a moment earlier")
    time.jump(1)
    const e = await ensureIdentity(reopened.storage.identity, time.now())
    assert.ok(e.ok)
    assert.deepEqual(e.made, ["switched"])
    assert.equal(e.identity.current.facts.fingerprint, facts.successor?.fingerprint)
    assert.equal(e.identity.successor, undefined)
  } finally {
    await t.cleanup()
  }
})

test("a damaged identity is never replaced by itself; the way in stays off and says why (CS-21: the rest runs)", SERVER_TEST, async () => {
  const t = await tempDir()
  try {
    const root = path.join(t.dir, "state")
    await fsp.mkdir(path.join(root, "identity"), { recursive: true, mode: 0o700 })
    await fsp.chmod(root, 0o700)
    await fsp.writeFile(path.join(root, "identity", "server.key"), "not a key", { mode: 0o600 })
    await fsp.writeFile(path.join(root, "identity", "server.crt"), "not a cert", { mode: 0o644 })
    const h = await startWayIn({ dir: t.dir })
    try {
      assert.deepEqual(h.wayIn.status(), { kind: "failed", port: 0, why: "identity" })
      assert.ok(h.notices.some((n) => n.kind === "identity_broken"))
      assert.equal(await fsp.readFile(path.join(root, "identity", "server.key"), "utf8"), "not a key")
    } finally {
      await h.stop()
    }
  } finally {
    await t.cleanup()
  }
})

test("CS-1: the next certificate takes over while the server runs: new connections get it, and a device paired before gets in with its key", SERVER_TEST, () => withWayIn({}, async (h) => {
  const facts: string[] = []
  h.wayIn.onFacts((f) => facts.push(f.identity!.successor ? "successor" : "plain"))
  const own = () => h.wayIn.facts().identity!
  const first = own().fingerprint
  const kept = h.storage.identity.current()
  assert.ok(kept.kind === "ok")
  const dates = readCertificate(kept.certificateText)!
  h.time.jump(nextIsMadeAt(dates) - h.time.now())
  h.time.advance(SWEEP_MS)
  await until(() => own().successor !== undefined)
  const succ = own().successor
  assert.ok(succ, "the successor is announced in the facts")
  assert.ok(facts.includes("successor"))
  const d = await pairDevice(h)
  const once = await openSocket(h.port, "/v1/live", asDevice(d))
  once.ws.close()
  await closedWith(once.ws)
  h.time.jump(nextIsUsedAt(dates) - h.time.now())
  // Meanwhile the device's certificate ran out: it gets a fresh one first, from the server's present key.
  h.time.advance(SWEEP_MS)
  await until(() => own().fingerprint !== first)
  assert.equal(own().fingerprint, succ!.fingerprint)
  const hello = await ask(h.port, { path: "/v1/hello" })
  assert.equal(hello.serverFingerprint, succ!.fingerprint)
  assert.notEqual(hello.serverFingerprint, first)
  const again = await renew(h, d)
  const { ws, refused } = await openSocket(h.port, "/v1/live", asDevice(again))
  assert.equal(refused, undefined)
  ws.close()
  await closedWith(ws)
}))
