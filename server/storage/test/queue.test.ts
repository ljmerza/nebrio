/** The write queue: on disk before "done", bursts joined, order kept, failures told; and what may stay of a list. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { Committer, keepNewest } from "../src/json-store.ts"
import { KeptMessagesStore } from "../src/stores/kept-messages.ts"
import { StorageError } from "../src/disk.ts"
import { FaultyDisk, FakeClock, withRoot, folderFor, readJsonFile } from "./helpers.ts"
import { queued, T0 } from "./samples.ts"

test("committer: a caller is told done only after a write that holds its change; bursts are joined", async () => {
  const written: number[][] = []
  const gates: (() => void)[] = []
  const c = new Committer<{ list: number[] }>({ list: [] }, async (next) => {
    await new Promise<void>((r) => gates.push(r))
    written.push([...next.list])
  })
  const first = c.update((d) => d.list.push(1))
  await new Promise((r) => setImmediate(r))
  // While the first write is held, more changes arrive.
  let secondDone = false
  const rest = [2, 3, 4].map((n) => c.update((d) => d.list.push(n)).then(() => (secondDone = true)))
  assert.deepEqual(c.get().list, [], "nothing shown before it is on disk")
  gates.shift()!()
  await first
  assert.deepEqual(written, [[1]])
  assert.deepEqual(c.get().list, [1])
  await new Promise((r) => setImmediate(r))
  assert.equal(secondDone, false, "the later changes wait for their own write")
  gates.shift()!()
  await Promise.all(rest)
  assert.deepEqual(written, [[1], [1, 2, 3, 4]], "the three joined into one write")
  assert.deepEqual(c.get().list, [1, 2, 3, 4])
  assert.equal(c.writes, 2)
  assert.ok(Object.isFrozen(c.get().list))
})

test("committer: a change that throws is dropped alone; a failed write fails all its changes and nothing changes", async () => {
  let fail = false
  const c = new Committer<{ list: number[] }>({ list: [] }, async () => {
    if (fail) throw new StorageError("full", "x.json", "ENOSPC")
  })
  const a = c.update((d) => d.list.push(1))
  const b = c.update((d) => {
    d.list.push(99)
    throw new Error("nope")
  })
  const cc = c.update((d) => d.list.push(2))
  await a
  await assert.rejects(b, /nope/)
  await cc
  assert.deepEqual(c.get().list, [1, 2])
  fail = true
  await assert.rejects(c.update((d) => d.list.push(3)), (e) => e instanceof StorageError && e.why === "full")
  assert.deepEqual(c.get().list, [1, 2])
  fail = false
  await c.update((d) => d.list.push(4))
  assert.deepEqual(c.get().list, [1, 2, 4])
})

test("a hundred changes at once to one file: all are in it, in order, in few writes", () =>
  withRoot(async (root) => {
    const disk = new FaultyDisk()
    disk.hold = (op) => (op === "rename" ? new Promise((r) => setTimeout(r, 2)) : undefined)
    const kept = await KeptMessagesStore.open(folderFor(root, disk, new FakeClock(T0)).folder)
    const results = await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        kept.keep({ sessionId: "s-1", deviceId: "phone-1", queued: queued(`m-${i}`, `words ${i}`) }).then((ordinal) => {
          // Told only once it is in the file.
          const onDisk = (readJsonFile(root, "kept-messages.json") as any).messages.map((m: any) => m.queued.messageId)
          assert.ok(onDisk.includes(`m-${i}`))
          return ordinal
        }),
      ),
    )
    assert.deepEqual(results, Array.from({ length: 100 }, (_, i) => i))
    const onDisk = (readJsonFile(root, "kept-messages.json") as any).messages
    assert.deepEqual(
      onDisk.map((m: any) => [m.ordinal, m.queued.messageId]),
      Array.from({ length: 100 }, (_, i) => [i, `m-${i}`]),
    )
    assert.ok(kept.store.committer.writes < 100, `joined: ${kept.store.committer.writes} writes`)
    assert.deepEqual(
      kept.list("s-1").map((m) => m.queued.text),
      Array.from({ length: 100 }, (_, i) => `words ${i}`),
    )
  }))

test("committer: a change that leaves all as it was writes nothing, and is answered after those before it", async () => {
  const c = new Committer<{ on: boolean }>({ on: false }, async () => {})
  await c.update((d) => (d.on = false))
  assert.equal(c.writes, 0)
  const order: string[] = []
  await Promise.all([c.update((d) => (d.on = true)).then(() => order.push(`on ${c.get().on}`)), c.update((d) => (d.on = true)).then(() => order.push("again"))])
  assert.deepEqual(order, ["on true", "again"])
  assert.equal(c.writes, 1)
  await c.rewrite()
  assert.equal(c.writes, 2)
})

test("the newest are kept in the order they stood in, each kind by itself; what has no moment stays; of one moment the later written is the newer", () => {
  const x = (id: string, of: string, at?: number) => ({ id, of, at })
  const list = [x("a", "alto", 3), x("b", "bass", 1), x("c", "alto", 1), x("d", "alto"), x("e", "alto", 3), x("f", "alto", 3), x("g", "bass", 0)]
  keepNewest(list, 2, (e) => e.at, (e) => e.of)
  assert.deepEqual(list.map((e) => e.id), ["b", "d", "e", "f", "g"])
  keepNewest(list, 1, (e) => e.at)
  assert.deepEqual(list.map((e) => e.id), ["d", "f"])
})
