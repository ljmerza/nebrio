/** What follows from what isolated sessions write (DESIGN §10.33; SAFETY TS-152, TS-158, TS-159): when they are counted, when one ends, what the computer keeps for itself. */
import { test, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import type { TestContext } from "node:test"
import { RoomWatch, type RoomEnd } from "../src/room-watch.ts"
import { freeOf, largest, limitOf, lowOf, neverBelow, ROOM_NUMBERS, usedOf, type Before, type Limit } from "../src/room.ts"
import type { Count } from "../src/own-count.ts"
import { SCRATCH } from "./helpers/work.ts"

const MB = 1024 ** 2
const GB = 1024 ** 3
const countOf = (o: Partial<Count> = {}): Count => ({ n: 0, capped: false, own: [[0, 1]], also: [], work: [], held: [0, 0], signin: 400, most: [], tookMs: 500, cpuMs: 500, ...o })

interface Made {
  bytes: number
  /** What it wrote that no count shows. */
  hidden: number
  held: boolean
  works: boolean
  limit: Limit
  counts: number
  answers: boolean
  tookMs: number
  ended?: RoomEnd
}
/** One disk, sessions that write to it, and counters that answer when they are asked. */
class Computer {
  readonly made = new Map<string, Made>()
  readonly said: string[] = []
  readonly root: string
  others = 0
  total: number
  away = false
  readonly watch: RoomWatch
  readonly #dirs = new Map<string, string>()

  constructor(t: TestContext, total = 1000 * GB) {
    this.total = total
    this.root = path.join(SCRATCH, `room-${randomBytes(4).toString("hex")}`)
    fs.mkdirSync(this.root, { recursive: true })
    t.after(() => fs.rmSync(this.root, { recursive: true, force: true }))
    this.watch = new RoomWatch({
      numbers: ROOM_NUMBERS, clock: { now: () => 1 }, away: () => this.away, shared: () => [this.root],
      statfs: () => ({ bavail: this.free, bsize: 1, blocks: this.total, files: 0, ffree: 0 }),
      ask: (dir, n) => {
        const x = this.made.get(path.basename(dir))!
        if (!x.answers) return false
        x.counts++
        fs.writeFileSync(path.join(dir, "count", "count"), JSON.stringify(countOf({ n, own: [[x.bytes, 1]], tookMs: x.tookMs, most: [[x.bytes, "own0", ""]] })))
        return true
      },
      acts: {
        hold: async (id) => {
          this.made.get(id)!.held = true
          this.said.push(`hold ${id}`)
          return true
        },
        proceedWith: async (id) => {
          this.made.get(id)!.held = false
          this.said.push(`go on ${id}`)
        },
        end: (id, why) => {
          this.made.get(id)!.ended = why
          this.said.push(`end ${id} ${why}`)
        },
        counted: () => {}, renew: (id) => void this.said.push(`renew ${id}`),
      },
    })
  }
  get free(): number {
    return this.total - this.others - [...this.made.values()].reduce((n, x) => n + x.bytes + x.hidden, 0)
  }
  begin(id: string, o: Partial<Made> = {}): Made {
    const dir = path.join(this.root, id)
    fs.mkdirSync(path.join(dir, "count"), { recursive: true })
    const x: Made = { bytes: 0, hidden: 0, held: false, works: true, limit: limitOf({ kind: "up_to", gb: 10 }, ROOM_NUMBERS), counts: 0, answers: true, tookMs: 500, ...o }
    this.made.set(id, x)
    this.#dirs.set(id, dir)
    this.watch.add(id, { dir, folders: [], before: () => [], limit: () => x.limit, works: () => x.works })
    return x
  }
  /** Seconds go by; what a session does in each, unless it is held. */
  async run(seconds: number, each: (s: number) => void = () => {}): Promise<void> {
    for (let s = 0; s < seconds; s++) {
      each(s)
      this.watch.look()
      await new Promise((r) => setImmediate(r))
    }
  }
  writes(id: string, bytes: number, hidden = false): void {
    const x = this.made.get(id)!
    if (!x.held && !x.ended) x[hidden ? "hidden" : "bytes"] += Math.min(bytes, Math.max(0, this.free))
  }
  /** Its end is through. */
  gone(id: string, frees = 0): void {
    this.made.get(id)!.bytes -= frees
    this.watch.drop(id)
  }
}

describe("how often one is counted", () => {
  test("every half minute while it works, not at all while it is at rest and nothing goes from its disk", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a")
    await c.run(600)
    assert.ok(x.counts >= 18 && x.counts <= 21, `${x.counts}`)
    x.works = false
    const was = x.counts
    await c.run(3600)
    assert.equal(x.counts, was)
    // Something still writes there: at rest is what its agent is, not what it left running.
    await c.run(120, () => c.writes("a", MB))
    assert.ok(x.counts > was)
  })
  test("never sooner than ten times as long as it took, and at the latest after five minutes", async (t) => {
    const c = new Computer(t)
    const slow = c.begin("slow", { tookMs: 9_000 })
    const slower = c.begin("slower", { tookMs: 100_000 })
    await c.run(1800)
    assert.ok(slow.counts >= 18 && slow.counts <= 21, `${slow.counts}`)
    assert.ok(slower.counts >= 5 && slower.counts <= 7, `${slower.counts}`)
  })
  test("one that writes fast is caught within seconds, held still first, and never far past its size", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a")
    await c.run(3)
    let s = 0
    await c.run(60, (n) => {
      if (!x.ended) s = n
      c.writes("a", 0.5 * GB)
    })
    assert.equal(x.ended, "room_used_up")
    assert.deepEqual(c.said, ["hold a", "end a room_used_up"])
    assert.ok(s < 30 && x.bytes <= 14 * GB, `${s} s, ${x.bytes / GB} GB`)
  })
  test("with no limit it goes on, as long as the computer has room", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a", { limit: null })
    await c.run(200, () => c.writes("a", GB))
    assert.equal(x.ended, undefined)
  })
  test("files count as well as bytes, and too many for a whole count are too many", () => {
    const l = limitOf({ kind: "up_to", gb: 10 }, ROOM_NUMBERS)!
    assert.deepEqual(l, { bytes: 10 * GB, files: 600_000 })
  })
})

describe("a count that isn't there", () => {
  test("no sign for ten seconds: another counter; for thirty: as if it had written too much", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a")
    await c.run(3)
    x.answers = false
    await c.run(100)
    assert.deepEqual(c.said, ["renew a", "hold a", "end a not_counted"])
  })
  test("not while Docker itself is away", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a")
    await c.run(3)
    x.answers = false
    c.away = true
    await c.run(600)
    assert.equal(x.ended, undefined)
    c.away = false
    x.answers = true
    await c.run(60)
    assert.equal(x.ended, undefined)
  })
  test("what goes from the disk and shows in no count is looked for while it stands still, and it goes on when there is nothing", async (t) => {
    const c = new Computer(t)
    const x = c.begin("a")
    await c.run(3)
    await c.run(120, () => c.writes("a", 40 * MB, true))
    assert.deepEqual(c.said.slice(0, 2), ["hold a", "go on a"])
    assert.equal(x.ended, undefined)
    // It hid from the count by moving about: held still it can't.
    await c.run(200, () => {
      c.writes("a", 60 * MB, true)
      if (x.held) x.bytes += x.hidden, (x.hidden = 0)
    })
    assert.equal(x.ended, "room_used_up")
  })
})

describe("TS-159: the room the computer keeps", () => {
  test("ten GB, or a tenth of a smaller disk; files too where a disk counts them", () => {
    const at = (total: number, bytes: number, files = 0, ffree = 0) => lowOf(freeOf(["/"], ROOM_NUMBERS, () => ({ bavail: bytes, bsize: 1, blocks: total, files, ffree })))
    assert.equal(at(1000 * GB, 10 * GB), null)
    assert.equal(at(1000 * GB, 10 * GB - 1)!.kept, 10 * GB)
    assert.equal(at(50 * GB, 5 * GB), null)
    assert.equal(at(50 * GB, 4 * GB)!.kept, 5 * GB)
    assert.equal(at(1000 * GB, 500 * GB, 10_000_000, 99_999)!.files, true)
    assert.equal(at(1000 * GB, 500 * GB, 10_000_000, 100_000), null)
  })
  test("below half of it all are held at once, the one that wrote the most is ended, and the others go on in their order", async (t) => {
    const c = new Computer(t, 100 * GB)
    for (const id of ["a", "b", "c"]) c.begin(id, { limit: null })
    c.others = 85 * GB
    await c.run(4)
    await c.run(40, () => {
      c.writes("a", 10 * MB)
      c.writes("b", 700 * MB)
    })
    assert.deepEqual(c.said, ["hold a", "hold b", "hold c", "end b computer_full"])
    // Nothing goes on before it is gone and there is room.
    await c.run(10)
    assert.equal(c.said.length, 4)
    c.gone("b", 6 * GB)
    await c.run(10)
    assert.deepEqual(c.said.slice(4), ["go on a", "go on c"])
    assert.equal(c.made.get("a")!.ended, undefined)
  })
  test("what others fill is no session's fault: they stand still and go on once there is room", async (t) => {
    const c = new Computer(t, 100 * GB)
    for (const id of ["a", "b"]) c.begin(id, { limit: null })
    await c.run(4)
    c.others = 97 * GB
    await c.run(60)
    assert.deepEqual(c.said, ["hold a", "hold b"])
    c.others = 50 * GB
    await c.run(5)
    assert.deepEqual(c.said.slice(2), ["go on a", "go on b"])
  })
  test("one that wrote steadily is found, though its last count was a moment ago", async (t) => {
    const c = new Computer(t, 100 * GB)
    c.begin("a", { limit: null })
    c.begin("b", { limit: null })
    await c.run(4)
    c.others = 70 * GB
    await c.run(2000, () => c.writes("a", 25 * MB))
    assert.ok(c.said.includes("end a computer_full"), c.said.join())
    assert.equal(c.made.get("b")!.ended, undefined)
  })
})

describe("what counts", () => {
  test("a copy whole; of a folder that was there only what is above what lay in it, and deleting there gives no room", () => {
    const before: Before = [{ folder: "/w", bytes: 100, files: 10 }, { folder: "/x", bytes: 50, files: 5 }]
    const c = countOf({ own: [[7, 1]], also: [[5, 1]], held: [3, 1], work: [[160, 12], [20, 2]] })
    assert.deepEqual(usedOf(c, ["/w", "/x"], before), { bytes: 7 + 5 + 3 + 60, files: 1 + 1 + 1 + 2 })
    assert.deepEqual(usedOf(c, ["/copy", "/x"], before), { bytes: 7 + 5 + 3 + 160, files: 1 + 1 + 1 + 12 })
  })
  test("a smaller size never falls below what one has written and a tenth more", () => {
    assert.deepEqual(neverBelow({ kind: "up_to", gb: 5 }, 9 * GB, ROOM_NUMBERS), { kind: "up_to", gb: 10 })
    assert.deepEqual(neverBelow({ kind: "up_to", gb: 5 }, 2 * GB, ROOM_NUMBERS), { kind: "up_to", gb: 5 })
    assert.deepEqual(neverBelow({ kind: "no_limit" }, 9 * GB, ROOM_NUMBERS), { kind: "no_limit" })
  })
  test("the largest folders: the one that is filled, not those around it, and none inside another", () => {
    const named = (place: string, where: string): string | undefined => (place === "work0" ? where || "its folder" : place === "also1" ? "its own package cache" : undefined)
    assert.deepEqual(largest([
      [900, "work0", ""], [600, "work0", "build"], [590, "work0", "build/recordings"], [250, "work0", "node_modules"], [100, "work0", "node_modules/x"], [140, "also1", ""], [130, "also1", "cargo"], [9, "work0", "src"],
    ], 1040, named), [{ where: "build/recordings", bytes: 590 }, { where: "node_modules", bytes: 250 }, { where: "its own package cache", bytes: 130 }])
    assert.deepEqual(largest([[500, "work0", ""]], 500, named), [{ where: "its folder", bytes: 500 }])
  })
})
