/**
 * Views of a session's terminal (PROTOCOL §8), as the connection opens them for `/v1/terminal`, on a real berth.
 */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { loadSample } from "../../codec/src/testing/index.ts"
import { EARLIER_LINES } from "../src/numbers.ts"
import type { ChannelEnd, SessionsInTerminals, UntilRemoved } from "../src/ports.ts"
import { endBerths, removeDir, sleep, tempDir, until, it } from "./helpers.ts"
import { Phone, program, type Program } from "./phone.ts"
import { createTerminalViews, type TerminalViews } from "../src/view.ts"

describe("who sees a session's terminal", () => {
  let dir: string
  let p: Program
  const all: TerminalViews[] = []
  before(async () => {
    dir = tempDir("view")
    p = await program(dir)
    await p.write(Array.from({ length: 100 }, (_, i) => `line ${i}\r\n`).join(""))
  })
  after(async () => {
    for (const a of all) a.stop()
    p.close()
    await endBerths()
    removeDir(dir)
  })

  /** Which terminal shows a session, as its watcher would know it. */
  class Sessions implements SessionsInTerminals {
    at = new Map<string, string>()
    #told = new Set<(sessionId: string) => void>()
    terminalOf(sessionId: string): ReturnType<SessionsInTerminals["terminalOf"]> {
      const terminalId = this.at.get(sessionId)
      return terminalId ? { terminalId } : { refused: { cause: "gone", says: "That session has gone.", retry: "no" } } as never
    }
    onOtherSession(_terminalId: string, told: (sessionId: string) => void): () => void {
      this.#told.add(told)
      return () => void this.#told.delete(told)
    }
    move(from: string, to: string): void {
      this.at.set(to, this.at.get(from)!)
      this.at.delete(from)
      for (const f of this.#told) f(to)
    }
    get listening(): number {
      return this.#told.size
    }
  }

  function server(untilRemoved?: UntilRemoved) {
    const sessions = new Sessions()
    sessions.at.set("ses-choirbook", p.hello.id)
    const views = createTerminalViews({ dir, sessions, signIns: { view: () => null }, ...(untilRemoved ? { untilRemoved } : {}) })
    all.push(views)
    const view = async (deviceId = "phone-1", earlier = 0): Promise<{ phone: Phone; end: ChannelEnd }> => {
      const phone = new Phone(deviceId)
      const found = views.find({ session: "ses-choirbook", earlier })
      assert.ok("open" in found)
      const end = found.open(phone)
      if (phone.closedWith === undefined) await phone.first()
      return { phone, end }
    }
    return { views, sessions, view }
  }

  it("a session without a terminal has none to see, and why is passed on as it was said", () => {
    assert.deepEqual(server().views.find({ session: "ses-gone", earlier: 0 }), { refused: { cause: "gone", says: "That session has gone.", retry: "no" } })
  })

  it("brings the earlier lines that were asked for with the first screen, and none unasked (T-6.4)", async () => {
    const s = server()
    const plain = await s.view()
    assert.equal(plain.phone.screens[0]!.before?.length ?? 0, 0)
    const some = await s.view("phone-1", 5)
    assert.equal(some.phone.screens[0]!.before.length, 5)
    const many = await s.view("phone-1", EARLIER_LINES)
    assert.ok(many.phone.screens[0]!.before.length > 50)
    assert.match(many.phone.screens[0]!.before[0], /line 0/)
    for (const v of [plain, some, many]) v.end.closed(1000)
  })

  it("VS-23: once the agent goes on as another session, what is shown and typed belongs to that one, and nothing is typed in between", async () => {
    const s = server()
    const { phone, end } = await s.view()
    const type = (data: string): void => end.frame(JSON.stringify({ type: "terminal.input", data }))
    const got = (): string => p.fake.events.map((e) => Buffer.from(e.hex ?? "", "hex").toString()).join("")
    // The terminal shows another session already, and this view hasn't been told.
    const { at } = s.sessions
    at.set("ses-other", at.get("ses-choirbook")!)
    at.delete("ses-choirbook")
    type("in between")
    s.sessions.at.set("ses-choirbook", p.hello.id)
    s.sessions.move("ses-choirbook", "ses-altos")
    assert.deepEqual(phone.frames.at(-1), { type: "terminal.session", sessionId: "ses-altos" })
    type("after it")
    await until(() => got().endsWith("after it"), 30_000, "the keys after it")
    assert.ok(!got().includes("in between"))
    end.closed(1000)
    assert.equal(s.sessions.listening, 0, "a view that closed listens no more")
  })

  it("VS-31: a removed device loses its open view at once, and no other does", async () => {
    const ends = new Map<string, Set<() => void>>()
    const gone = new Set<string>()
    const s = server((deviceId, end) => {
      if (gone.has(deviceId)) end()
      const set = ends.get(deviceId) ?? new Set()
      ends.set(deviceId, set.add(end))
      return () => void set.delete(end)
    })
    const a = await s.view("phone-1"), b = await s.view("tablet-1")
    gone.add("phone-1")
    for (const end of ends.get("phone-1")!) end()
    assert.deepEqual(a.phone.frames.at(-1), { type: "terminal.ended", why: "device_removed" })
    assert.equal(a.phone.closedWith, 4330)
    assert.equal((await s.view("phone-1")).phone.closedWith, 4330, "one that opens in the same moment")
    const mark = p.fake.events.length
    a.end.frame(JSON.stringify({ type: "terminal.input", data: "still me" }))
    b.end.frame(JSON.stringify({ type: "terminal.input", data: "b" }))
    await until(() => p.fake.events.length > mark, 30_000, "b's key")
    await sleep(50)
    assert.equal(p.fake.events.slice(mark).map((e) => e.hex).join(""), Buffer.from("b").toString("hex"))
    assert.equal(b.phone.closedWith, undefined)
    b.end.closed(1000)
  })

  it("gives its last frame to a connection that closes it itself: once, whoever is first, and nothing is typed after it (PROTOCOL §3.6)", async () => {
    let remove = (): void => {}
    const s = server((_deviceId, end) => (remove = end, () => {}))
    const type = (end: ChannelEnd, data: string): void => end.frame(JSON.stringify({ type: "terminal.input", data }))
    const first = await s.view()
    const mark = p.fake.events.length
    assert.deepEqual(JSON.parse(first.end.lastFrame(4330)!), loadSample("terminal.ended").value)
    type(first.end, "too late")
    remove()
    assert.equal(first.end.lastFrame(4330), null, "said already")
    assert.ok(!first.phone.frames.some((f) => f.type === "terminal.ended"), "the connection sends it, not the view")
    first.end.closed(4330)
    // The other way round: the view was told first and has said it.
    const second = await s.view()
    remove()
    assert.equal(second.phone.closedWith, 4330)
    assert.equal(second.end.lastFrame(4330), null)
    const stopping = await s.view()
    assert.deepEqual(JSON.parse(stopping.end.lastFrame(4110)!), { type: "terminal.ended", why: "server_stopping" })
    // A certificate that was replaced ends no terminal: the app comes again.
    const other = await s.view()
    assert.equal(other.end.lastFrame(4210), null)
    type(other.end, "nor this")
    const live = await s.view()
    type(live.end, "live")
    await until(() => p.fake.events.length > mark, 30_000, "the live one's keys")
    await sleep(50)
    assert.equal(p.fake.events.slice(mark).map((e) => e.hex).join(""), Buffer.from("live").toString("hex"))
    for (const v of [second, stopping, other, live]) v.end.closed(1000)
  })

  it("closes every view when the server stops, and one that opens after", async () => {
    const s = server()
    const { phone } = await s.view()
    s.views.stop()
    assert.deepEqual(phone.frames.at(-1), { type: "terminal.ended", why: "server_stopping" })
    assert.equal(phone.closedWith, 4110)
    assert.equal((await s.view()).phone.closedWith, 4110)
  })
})
