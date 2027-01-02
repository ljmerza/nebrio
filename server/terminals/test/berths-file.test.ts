/**
 * `berths.json` (STORAGE §2.8): what it holds, how a restarted server uses it, and that the berths themselves stay the truth
 * when it is missing, damaged, newer or wrong. Real berths, the storage piece's real files.
 */
import { after, afterEach, before, describe } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { StateFolder, realDisk, systemClock, type OwnerNotice } from "../../storage/src/index.ts"
import { loadSample, assertSameMeaning } from "../../codec/src/testing/index.ts"
import { writeEvent } from "../../codec/src/index.ts"
import { keepBerths, startedByOf } from "../src/berths.ts"
import { createTerminals, type TerminalsServer } from "../src/terminals.ts"
import { socketPath } from "../src/folder.ts"
import { staleSocket } from "./other-berth.ts"
import { endBerths, removeDir, startFake, tempDir, until, it, mask } from "./helpers.ts"

describe("berths.json", () => {
  let root: string, dir: string
  const servers: TerminalsServer[] = []
  const notices: OwnerNotice[] = []
  before(() => {
    root = tempDir("remembered")
    fs.chmodSync(root, 0o700)
    dir = path.join(root, "berths")
  })
  afterEach(() => {
    for (const s of servers.splice(0)) s.stop()
    notices.length = 0
  })
  after(async () => {
    await endBerths()
    removeDir(root)
  })
  const file = (): string => path.join(root, "berths.json")
  const read = (): any => JSON.parse(fs.readFileSync(file(), "utf8"))
  async function server(): Promise<{ t: TerminalsServer; h: Awaited<ReturnType<typeof keepBerths>> }> {
    const t = createTerminals({ mask, dir, rescanMs: 100, keepEndedMs: 200, timing: { quietMs: 60, maxWaitMs: 250, confirmMs: 80 } })
    servers.push(t)
    const h = await keepBerths(t, new StateFolder({ root, disk: realDisk, clock: systemClock, notify: (n) => notices.push(n) }))
    return { t, h }
  }

  it("says what is held, 0600, keeps the session through a restart, and forgets a terminal once it has gone", async () => {
    const first = await server()
    const { hello, fake } = await startFake(dir)
    await until(() => first.h.get(hello.id) !== undefined, 30_000, "the terminal")
    assert.equal(first.h.setSession("t-aaaaaaaaaaaa", "s"), false)
    assert.equal(first.h.setSession(hello.id, "session-1"), true)
    await first.h.idle()
    assert.deepEqual(read(), { format: 1, berths: [{ id: hello.id, pid: hello.berthPid, agent: "claude_code", folder: hello.folder, startedAt: hello.startedAt, fromOwnerShell: false, sessionId: "session-1" }] })
    assert.equal(fs.statSync(file()).mode & 0o777, 0o600)
    // A screen that changes writes nothing.
    const wrote = fs.statSync(file()).ctimeMs
    fake.send({ do: "words", text: "secret words on the screen" })
    await until(() => JSON.stringify(first.t.get(hello.id)!.screen).includes("secret words"), 30_000, "the change")
    await first.h.idle()
    assert.equal(fs.statSync(file()).ctimeMs, wrote)
    first.h.stop()
    first.t.stop()

    const second = await server()
    assert.equal(second.h.get(hello.id)?.sessionId, "session-1", "known at once after a restart")
    assert.deepEqual(second.h.list().map((r) => r.berthId), [hello.id])
    second.h.setSession(hello.id, null)
    await second.h.idle()
    assert.equal(read().berths[0].sessionId, undefined)
    fake.send({ do: "die", code: 0 })
    await until(async () => (await second.h.idle(), read().berths.length === 0), 30_000, "it forgotten")
    second.h.stop()
    fake.close()
  })

  it("missing, damaged or newer: the berths are asked, and the file is right again; the damaged one is kept aside and the owner told", async () => {
    const { hello, fake } = await startFake(dir)
    for (const [what, body] of [["missing", null], ["damaged", "{\"format\":1,\"berths\":[{"], ["wrong shape", "{\"format\":1,\"berths\":[{\"id\":3}]}"], ["newer", "{\"format\":9,\"berths\":[]}"]] as const) {
      fs.rmSync(file(), { force: true })
      if (body !== null) fs.writeFileSync(file(), body)
      const { t, h } = await server()
      assert.deepEqual(read().berths.map((x: any) => x.id), [hello.id], what)
      assert.equal(h.get(hello.id)?.sessionId, undefined)
      assert.equal(notices.length, body === null ? 0 : 1, what)
      h.stop()
      t.stop()
      notices.length = 0
    }
    assert.ok(fs.readdirSync(root).some((f) => f.startsWith("berths.json.damaged-")))
    fake.send({ do: "die", code: 0 })
    fake.close()
    await endBerths()
  })

  it("never believes it over the berths: a terminal that isn't there is dropped, another one's session isn't taken over, unknown fields stay, a dead socket is removed", async () => {
    const { hello, fake } = await startFake(dir)
    const row = { id: hello.id, pid: 1, agent: "claude_code", folder: "/x", startedAt: hello.startedAt, fromOwnerShell: true }
    fs.writeFileSync(file(), JSON.stringify({ format: 1, later: { a: 1 }, berths: [{ ...row, id: "t-bbbbbbbbbbbb", sessionId: "gone" }, { ...row, colour: "red", sessionId: "mine" }] }))
    const dead = socketPath(dir, "t-cccccccccccc")
    await staleSocket(dead)
    fs.lutimesSync(dead, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    const { t, h } = await server()
    assert.equal(h.get(hello.id)?.sessionId, "mine")
    assert.equal(h.get(hello.id)?.origin, "app", "the berth's own word, not the file's")
    assert.deepEqual(read(), { format: 1, later: { a: 1 }, berths: [{ ...row, colour: "red", pid: hello.berthPid, folder: hello.folder, fromOwnerShell: false, sessionId: "mine" }] })
    assert.equal(fs.existsSync(dead), false)
    h.stop()
    t.stop()
    // The same id begun at another time is another terminal.
    fs.writeFileSync(file(), JSON.stringify({ format: 1, berths: [{ ...row, startedAt: hello.startedAt - 1, sessionId: "another's" }] }))
    const again = await server()
    assert.equal(again.h.get(hello.id)?.sessionId, undefined)
    again.h.stop()
    fake.close()
    await endBerths()
  })

  it("a session of the owner's shell on the wire is the contract's sample session_changed~owner-shell, whose startedBy comes from the record", async () => {
    const sample = loadSample("session_changed~owner-shell").value as any
    const record = { berthId: "t-aaaaaaaaaaaa", localAttachments: 1, sizeOwner: "computer", cols: 80, rows: 24 }
    assert.equal(startedByOf({ ...record, origin: "app" }), undefined, "the app's: whoever started it says so")
    const session = { ...sample.session, startedBy: startedByOf({ ...record, origin: "owner_shell" }) }
    assertSameMeaning(JSON.parse(writeEvent({ type: "session_changed", seq: sample.seq, session } as never)), sample)
  })
})
