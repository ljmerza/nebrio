/**
 * What `start()` gives back, and what `ready()` found, is known at once to `get()`, `list()` and `tracker()`, and stays
 * known until it has ended and been let go. Many at once, with the folder watch and the rescans racing the starts.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { LaunchRefused } from "../src/berth/launch.ts"
import { idFromSocketName, socketPath } from "../src/folder.ts"
import { otherBerth } from "./other-berth.ts"
import type { HeldTerminal } from "../src/ports.ts"
import { FAST, FAKE, endBerths, removeDir, sleep, tempDir, track, until, it, mask } from "./helpers.ts"

const MANY = 25
const BOX = "\x1b[2J\x1b[37;1H" + "─".repeat(100) + "\r\n❯ \r\n" + "─".repeat(100) + "\r\n  ⏸ manual mode on"

describe("many terminals started at once", () => {
  let dir: string
  const servers: TerminalsServer[] = []
  const serve = (o: Partial<Parameters<typeof createTerminals>[0]> = {}): TerminalsServer => {
    // A rescan every 50 ms besides the folder watch: every start races a look at the folder.
    const t = createTerminals({ mask, dir, timing: FAST, rescanMs: 50, ...o })
    servers.push(t)
    return t
  }
  before(() => {
    dir = tempDir("many")
  })
  after(async () => {
    for (const t of servers) t.stop()
    await endBerths()
    removeDir(dir)
  })

  /** Each of these, at once, with no waiting: the server knows the terminal. */
  function knownAtOnce(t: TerminalsServer, held: HeldTerminal, where: string): void {
    const id = held.terminalId
    assert.ok(t.get(id), `${where}: get() doesn't know ${id}`)
    assert.ok(t.tracker(id), `${where}: tracker() doesn't know ${id}`)
    assert.ok(t.list().some((x) => x.terminalId === id), `${where}: list() doesn't know ${id}`)
  }

  let ids: string[] = []

  it(`start() gives back a terminal that get(), list() and tracker() know at once, with ${MANY} started at once`, async () => {
    const t = serve()
    await t.ready()
    const missing: string[] = []
    const started = await Promise.all(Array.from({ length: MANY }, async () => {
      const held = await t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [FAKE, "claude"], lingerMs: 300 })
      // Checked in the same tick as start() resolved: nothing may run in between.
      if (!t.get(held.terminalId) || !t.tracker(held.terminalId) || !t.list().some((x) => x.terminalId === held.terminalId)) missing.push(held.terminalId)
      const tr = t.tracker(held.terminalId)
      track({ ...(held.pid !== undefined ? { pid: held.pid } : {}), berthPid: tr?.client.info.berthPid ?? 0 })
      return held
    }))
    assert.deepEqual(missing, [], `${missing.length} of ${MANY} weren't known when start() gave them back`)
    ids = started.map((h) => h.terminalId)
    assert.equal(new Set(ids).size, MANY)
    for (const h of started) {
      knownAtOnce(t, h, "after all started")
      assert.equal(t.get(h.terminalId)!.agent, "claude_code")
      assert.equal(t.get(h.terminalId)!.ended, undefined)
    }
    // And they stay, through many looks at the folder, while every one draws its box.
    const end = Date.now() + 1_500
    while (Date.now() < end) {
      for (const h of started) knownAtOnce(t, h, "while it runs")
      await sleep(20)
    }
    await until(() => ids.every((id) => t.get(id)?.screen.kind === "box"), 30_000, "every box")
  })

  it("ready() resolves with every terminal already there known at once to a new server, many at once and twice over", async () => {
    assert.equal(ids.length, MANY)
    const [a, b] = [serve(), serve()]
    await Promise.all([a.ready(), b.ready()])
    for (const t of [a, b]) {
      const listed = new Set(t.list().map((h) => h.terminalId))
      for (const id of ids) {
        assert.ok(listed.has(id), `list() after ready() misses ${id}`)
        assert.ok(t.get(id) && t.tracker(id), `get() or tracker() after ready() misses ${id}`)
      }
    }
    a.stop()
    b.stop()
  })

  it("ready() gives a berth that didn't answer its first hello in time another try, and lists it at once (a busy moment)", async () => {
    const slow = otherBerth(socketPath(dir, "t-slowmooringa"), { id: "t-slowmooringa", screen: BOX, slowFirst: 1 })
    try {
      const t = serve({ berthAnswersMs: 500, rescanMs: 60_000 })
      await t.ready()
      assert.ok(t.get("t-slowmooringa") && t.tracker("t-slowmooringa"), "after ready(), a berth slow once is known")
      assert.ok(t.list().some((x) => x.terminalId === "t-slowmooringa"))
      t.stop()
    } finally {
      slow.close()
    }
  })

  it("a berth that didn't answer is tried again within seconds", async () => {
    const slow = otherBerth(socketPath(dir, "t-slowmooringb"), { id: "t-slowmooringb", screen: BOX, slowFirst: 2 })
    try {
      const t = serve({ berthAnswersMs: 340, rescanMs: 230 })
      await t.ready()
      // Silent to its first two hellos: ready() gives up on it; a later look finds it.
      await until(() => t.get("t-slowmooringb") !== undefined, 30_000, "found on a later look")
      t.stop()
    } finally {
      slow.close()
    }
  })

  it("a started terminal stays known until it has ended and been let go, and only then is told gone", async () => {
    const t = serve({ keepEndedMs: 2_000 })
    await t.ready()
    const gone = new Map<string, number>()
    const endedSeen = new Map<string, number>()
    /** Whether the server knew it at the moment it told of its end (looked at then, not after a wait that might outlast keepEndedMs). */
    const knownWhenEnded = new Map<string, boolean>()
    t.onChange((id, now) => {
      if (now === null) gone.set(id, Date.now())
      else if (now.ended && !endedSeen.has(id)) {
        endedSeen.set(id, Date.now())
        knownWhenEnded.set(id, !!t.get(id)?.ended && !!t.tracker(id) && t.list().some((x) => x.terminalId === id))
      }
    })
    const held = await t.start({ agent: "codex", folder: dir, program: process.execPath, args: [FAKE, "codex"], lingerMs: 5_000 })
    knownAtOnce(t, held, "codex at once")
    track({ ...(held.pid !== undefined ? { pid: held.pid } : {}), berthPid: t.tracker(held.terminalId)!.client.info.berthPid })
    assert.equal(t.end(held.terminalId), true, "end() takes it")
    // Ended, and still there for a while so others learn how; then let go and told so.
    await until(() => endedSeen.has(held.terminalId), 30_000, "told ended")
    assert.equal(knownWhenEnded.get(held.terminalId), true, "known when told ended")
    await until(() => gone.has(held.terminalId), 30_000, "let go")
    assert.equal(t.get(held.terminalId), undefined, "let go, and not found again")
    assert.ok(gone.get(held.terminalId)! - endedSeen.get(held.terminalId)! >= 1_500, "kept for about keepEndedMs after it ended")
    assert.ok(endedSeen.has(held.terminalId) && endedSeen.get(held.terminalId)! <= gone.get(held.terminalId)!, "told ended before gone")
  })

  it("once let go after its end, a terminal never comes back, though its berth lingers and the folder is looked at again and again", async () => {
    const t = serve({ keepEndedMs: 300 })
    await t.ready()
    const told: (string | null)[] = []
    const held = await t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [FAKE, "claude"], lingerMs: 4_000 })
    track({ ...(held.pid !== undefined ? { pid: held.pid } : {}), berthPid: t.tracker(held.terminalId)!.client.info.berthPid })
    t.onChange((id, now) => id === held.terminalId && told.push(now === null ? null : now.ended ? "ended" : "running"))
    assert.equal(t.end(held.terminalId), true, "end() takes it")
    await until(() => told.includes(null), 30_000, "let go")
    // The berth is still there (lingering) and the folder is read every 50 ms: it stays let go.
    const end = Date.now() + 1_500
    while (Date.now() < end) {
      assert.equal(t.get(held.terminalId), undefined, "came back after it was let go")
      assert.ok(!t.list().some((x) => x.terminalId === held.terminalId))
      await sleep(20)
    }
    assert.deepEqual(told.slice(told.indexOf(null)), [null], "told of it again after it was let go")
    // A server that comes later, while the berth still lingers, never lists it either: its end is older than keepEndedMs.
    const late = serve({ keepEndedMs: 300 })
    await late.ready()
    assert.equal(late.get(held.terminalId), undefined)
    late.stop()
  })

  it("refuses plainly, and leaves nothing running, when the berth it started can't be watched", async () => {
    // A server stopped while starting can't watch what it started: it says so instead of giving back a terminal nobody knows.
    const t = serve()
    await t.ready()
    const socketsNow = (): string[] => fs.readdirSync(dir).map(idFromSocketName).filter((x): x is string => x !== null)
    const before = new Set(socketsNow())
    const p = t.start({ agent: "claude_code", folder: dir, program: process.execPath, args: [FAKE, "claude"], lingerMs: 300 })
    t.stop()
    await assert.rejects(p, (e: unknown) => e instanceof LaunchRefused && e.why === "berth_failed")
    await until(() => socketsNow().every((id) => before.has(id)), 30_000, "the berth it started to end")
  })

  it("ends every terminal it started", async () => {
    const t = serve()
    await t.ready()
    for (const id of ids) t.end(id)
    await until(() => ids.every((id) => t.get(id) === undefined || t.get(id)!.ended !== undefined), 30_000, "all ended")
  })
})
