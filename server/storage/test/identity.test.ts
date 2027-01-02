/** identity/: key 0600, certificate, server id for good, damage never replaced, successor promotion stopped anywhere. */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { IdentityStore, checkPair, SERVER_KEY, SERVER_CRT, NEXT_KEY, NEXT_CRT, SERVER_ID } from "../src/stores/identity.ts"
import { StorageError } from "../src/disk.ts"
import { exists, FaultyDisk, FIXTURES, folderFor, listDir, modeOf, Stopped, withRoot, writeRaw } from "./helpers.ts"

const A = { key: fs.readFileSync(path.join(FIXTURES, "a-key.txt"), "utf8"), crt: fs.readFileSync(path.join(FIXTURES, "a.crt"), "utf8") }
const B = { key: fs.readFileSync(path.join(FIXTURES, "b-key.txt"), "utf8"), crt: fs.readFileSync(path.join(FIXTURES, "b.crt"), "utf8") }

test("a pair is P-256 and the certificate is the key's", () => {
  assert.equal(checkPair(A.key, A.crt).kind, "ok")
  assert.deepEqual(checkPair(A.key, B.crt), { kind: "damaged", detail: "certificate isn't the key's" })
  assert.deepEqual(checkPair("nonsense", A.crt), { kind: "damaged", detail: "key" })
  assert.deepEqual(checkPair(A.key, "nonsense"), { kind: "damaged", detail: "certificate" })
})

test("first start: id and pair written once with their permissions; read back; never overwritten", () =>
  withRoot(async (root) => {
    const { folder } = folderFor(root)
    const id = await IdentityStore.open(folder)
    assert.equal(id.serverId(), null)
    assert.equal(id.current().kind, "missing")
    await id.createServerId("srv-7c1e")
    await id.createCurrent(A.key, A.crt)
    assert.equal(modeOf(root, SERVER_KEY), 0o600)
    assert.equal(modeOf(root, SERVER_CRT), 0o644)
    assert.equal(modeOf(root, "identity"), 0o700)
    await assert.rejects(id.createServerId("other"), StorageError)
    await assert.rejects(id.createCurrent(B.key, B.crt), StorageError)
    await assert.rejects(id.createCurrent(A.key, B.crt), /not a usable/)
    const again = await IdentityStore.open(folderFor(root).folder)
    assert.equal(again.serverId(), "srv-7c1e")
    const cur = again.current()
    assert.ok(cur.kind === "ok" && cur.keyPem === A.key && cur.certificateText === A.crt)
  }))

test("a damaged key or id is reported and left in place; never replaced by itself", () =>
  withRoot(async (root) => {
    writeRaw(root, SERVER_KEY, "-----BEGIN PRIVATE KEY-----\ncut")
    writeRaw(root, SERVER_CRT, A.crt, 0o644)
    writeRaw(root, SERVER_ID, "bad id with spaces\n", 0o644)
    const { folder, notices } = folderFor(root)
    const id = await IdentityStore.open(folder)
    assert.equal(id.current().kind, "damaged")
    assert.throws(() => id.serverId(), StorageError)
    assert.deepEqual(notices.map((n) => n.kind), ["left_in_place", "left_in_place"])
    await assert.rejects(id.createCurrent(B.key, B.crt), StorageError)
    await assert.rejects(id.createServerId("new"), StorageError)
    assert.equal(fs.readFileSync(path.join(root, SERVER_KEY), "utf8"), "-----BEGIN PRIVATE KEY-----\ncut")
    // A key that is a link is not read through.
    fs.unlinkSync(path.join(root, SERVER_KEY))
    fs.symlinkSync(path.join(FIXTURES, "a-key.txt"), path.join(root, SERVER_KEY))
    assert.equal((await IdentityStore.open(folderFor(root).folder)).current().kind, "unreadable")
  }))

test("successor: written beside, promoted, files removed", () =>
  withRoot(async (root) => {
    const id = await IdentityStore.open(folderFor(root).folder)
    await id.createCurrent(A.key, A.crt)
    await assert.rejects(id.promote(), StorageError)
    await id.writeNext(B.key, B.crt)
    assert.equal(modeOf(root, NEXT_KEY), 0o600)
    assert.equal(id.next().kind, "ok")
    await id.promote()
    assert.ok(!exists(root, NEXT_KEY) && !exists(root, NEXT_CRT))
    const cur = (await IdentityStore.open(folderFor(root).folder)).current()
    assert.ok(cur.kind === "ok" && cur.keyPem === B.key)
  }))

/** Runs `change` stopped at each of its steps in turn, from the state `setUp` makes, and hands what the next start finds to `judge`. */
async function stoppedEverywhere(root: string, setUp: () => void, change: (s: IdentityStore) => Promise<void>, judge: (next: IdentityStore, at: string) => Promise<string>): Promise<string[]> {
  const run = async (stopAt: number | null): Promise<FaultyDisk> => {
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(root, { mode: 0o700 })
    setUp()
    const disk = new FaultyDisk()
    const s = await IdentityStore.open(folderFor(root, disk).folder)
    disk.armed = true
    disk.stopAt = stopAt
    if (stopAt === null) await change(s)
    else await assert.rejects(change(s), (e) => e instanceof Stopped || e instanceof StorageError)
    return disk
  }
  const steps = (await run(null)).step
  const seen = new Set<string>()
  for (let k = 1; k <= steps; k++) {
    await run(k)
    const { folder, notices } = folderFor(root)
    await folder.cleanTemps("identity")
    const next = await IdentityStore.open(folder)
    assert.deepEqual(notices, [], `step ${k}`)
    seen.add(await judge(next, `step ${k}`))
    assert.deepEqual(listDir(root, "identity").filter((n) => n.includes(".tmp-")), [])
  }
  return [...seen].sort()
}

test("the first pair stopped between any two steps: the next start has it whole, or can make it; never one half that nobody mends", () =>
  withRoot(async (root) => {
    const seen = await stoppedEverywhere(root, () => fs.mkdirSync(path.join(root, "identity"), { mode: 0o700 }), (s) => s.createCurrent(A.key, A.crt), async (next, at) => {
      const found = next.current().kind
      if (found === "missing") await next.createCurrent(B.key, B.crt)
      const cur = next.current()
      assert.ok(cur.kind === "ok" && cur.keyPem === (found === "missing" ? B.key : A.key), at)
      assert.ok(!exists(root, NEXT_KEY) && !exists(root, NEXT_CRT), at)
      return found
    })
    assert.deepEqual(seen, ["missing", "ok"])
  }))

test("promotion stopped between any two steps: the next start has a whole pair (old or new), no damage", () =>
  withRoot(async (root) => {
    const setUp = (): void => {
      writeRaw(root, SERVER_KEY, A.key)
      writeRaw(root, SERVER_CRT, A.crt, 0o644)
      writeRaw(root, NEXT_KEY, B.key)
      writeRaw(root, NEXT_CRT, B.crt, 0o644)
    }
    const seen = await stoppedEverywhere(root, setUp, (s) => s.promote(), async (next, at) => {
      const cur = next.current()
      assert.ok(cur.kind === "ok", at)
      if (cur.keyPem === A.key) {
        assert.equal(next.next().kind, "ok", `${at}: the successor is still there`)
        return "old"
      }
      assert.equal(cur.certificateText, B.crt, at)
      assert.ok(!exists(root, NEXT_KEY) && !exists(root, NEXT_CRT), `${at}: successor files removed`)
      return "new"
    })
    assert.deepEqual(seen, ["new", "old"])
  }))
