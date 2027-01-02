/**
 * What the owner's `pair` display is told, and when it is ended.
 *
 *   {kind:"code", …}                                   the code is up
 *   {kind:"paired", deviceId, name, model, replaced?, replacedName?}  a device used it and is in the list; then the display ends
 *   {kind:"code_over", because, says}                  the code can't pair anything; then the display ends
 *       because: "another_display" | "ran_out" | "stopped"
 *
 * CS-11, CS-12: the code lives only as long as its display, and the display is told the truth about it.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createConnection, type Socket } from "node:net"
import { adminOnce, deviceKeys, join, sleep, type Harness, SERVER_TEST, withWayIn } from "./helpers.ts"
import { CODE_LIFE_MS } from "../src/values.ts"

/** A display: sends `pair`, keeps every line, and notices when the server ends the connection. */
class Display {
  lines: any[] = []
  ended = false
  socket: Socket
  #waiters: (() => void)[] = []
  constructor(path: string) {
    this.socket = createConnection({ path })
    let buf = ""
    this.socket.setEncoding("utf8")
    this.socket.on("data", (c: string) => {
      buf += c
      let nl: number
      while ((nl = buf.indexOf("\n")) >= 0) {
        this.lines.push(JSON.parse(buf.slice(0, nl)))
        buf = buf.slice(nl + 1)
      }
      this.#wake()
    })
    this.socket.on("end", () => {
      this.ended = true
      this.#wake()
    })
    this.socket.on("close", () => {
      this.ended = true
      this.#wake()
    })
    this.socket.on("error", () => undefined)
    this.socket.on("connect", () => this.socket.write(JSON.stringify({ cmd: "pair" }) + "\n"))
  }
  #wake(): void {
    for (const w of this.#waiters.splice(0)) w()
  }
  async until(ok: () => boolean, what: string, ms = 30_000): Promise<void> {
    const end = Date.now() + ms
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}; lines: ${JSON.stringify(this.lines.map((l) => l.kind))}`)
      await new Promise<void>((r) => {
        this.#waiters.push(r)
        setTimeout(r, 20)
      })
    }
  }
  kinds(): string[] {
    return this.lines.map((l) => l.kind)
  }
  get code(): string {
    return this.lines[0].code
  }
  static async open(h: Harness): Promise<Display> {
    const d = new Display(h.adminPath)
    await d.until(() => d.lines.length >= 1, "the code")
    assert.equal(d.lines[0].kind, "code")
    return d
  }
}

const REASONS = ["ran_out", "stopped", "another_display"]

test("a second display takes the code over; the first is told code_over another_display and ended", SERVER_TEST, () => withWayIn({}, async (h) => {
  const first = await Display.open(h)
  const second = await Display.open(h)
  await first.until(() => first.ended, "the first display to end")
  assert.deepEqual(first.kinds(), ["code", "code_over"])
  assert.equal(first.lines[1].because, "another_display")
  assert.equal(typeof first.lines[1].says, "string")
  assert.ok(first.lines[1].says.length > 0)
  assert.equal(second.ended, false, "the second display stays up")
  assert.equal(h.wayIn.pairingLive(), true, "ending the first display doesn't end the second's code")
  // The first's code is spent; the second's works.
  const old = await join(h, first.code, deviceKeys())
  assert.equal(old.json().cause, "code_spent")
  const ok = await join(h, second.code, deviceKeys())
  assert.equal(ok.status, 200)
  await second.until(() => second.ended, "the second to end")
  assert.deepEqual(second.kinds(), ["code", "paired"])
  assert.deepEqual(first.kinds(), ["code", "code_over"], "the first hears nothing more")
}))

test("a used code says paired, with whose device it is and what it replaced, and ends; never code_over", SERVER_TEST, () => withWayIn({}, async (h) => {
  const pair = async (name: string) => {
    const d = await Display.open(h)
    const p = (await join(h, d.code, deviceKeys(), { appMark: "app-same-0001", name, model: "Larkspur Slate" })).json()
    await d.until(() => d.ended, "the display to end")
    assert.equal(h.wayIn.pairingLive(), false)
    return { id: p.deviceId as string, lines: d.lines.slice(1) }
  }
  const first = await pair("Priya's tablet")
  assert.deepEqual(first.lines, [{ kind: "paired", deviceId: first.id, name: "Priya's tablet", model: "Larkspur Slate" }])
  const second = await pair("Hall tablet")
  assert.deepEqual(second.lines, [{ kind: "paired", deviceId: second.id, name: "Hall tablet", model: "Larkspur Slate", replaced: first.id, replacedName: "Priya's tablet" }])
}))

test("while a device is written down neither a second display nor pair_stop ends the first: it hears paired, or where the disk refuses, why its code is over", SERVER_TEST, () => withWayIn({}, async (h) => {
  const real = h.storage.pairDevice.bind(h.storage)
  for (const refuses of [false, true]) {
    let write!: () => void
    h.storage.pairDevice = async (device) => {
      await new Promise<void>((r) => (write = r))
      if (refuses) throw new Error("ENOSPC")
      return real(device)
    }
    const d = await Display.open(h)
    const asked = join(h, d.code, deviceKeys())
    await d.until(() => !h.wayIn.pairingLive(), "the code to be used")
    const second = await Display.open(h)
    assert.equal((await adminOnce(h.adminPath, { cmd: "pair_stop" })).ok, true)
    await second.until(() => second.ended, "the second display to stop")
    assert.equal(second.lines[1].because, "stopped")
    await sleep(30)
    assert.deepEqual(d.kinds(), ["code"])
    write()
    assert.equal((await asked).status, refuses ? 500 : 200)
    await d.until(() => d.ended, "the first to end")
    assert.deepEqual(d.lines.slice(1).map((l) => [l.kind, l.because]), [refuses ? ["code_over", "another_display"] : ["paired", undefined]])
  }
}))

test("a code that runs out says code_over ran_out and ends", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await Display.open(h)
  h.time.advance(CODE_LIFE_MS - 1000)
  await sleep(30)
  assert.deepEqual(d.kinds(), ["code"], "not yet")
  h.time.advance(60_000)
  await d.until(() => d.ended, "the display to end")
  assert.deepEqual(d.kinds(), ["code", "code_over"])
  assert.equal(d.lines[1].because, "ran_out")
}))

test("pair_stop, and turning the way in off, say code_over stopped and end the display", SERVER_TEST, () => withWayIn({}, async (h) => {
  const d = await Display.open(h)
  assert.deepEqual(await adminOnce(h.adminPath, { cmd: "pair_stop" }), { ok: true })
  await d.until(() => d.ended, "the display to end")
  assert.deepEqual(d.kinds(), ["code", "code_over"])
  assert.equal(d.lines[1].because, "stopped")
  const e = await Display.open(h)
  assert.equal((await adminOnce(h.adminPath, { cmd: "way_in", on: false })).ok, true)
  await e.until(() => e.ended, "the display to end")
  assert.deepEqual(e.kinds(), ["code", "code_over"])
  assert.equal(e.lines[1].because, "stopped")
}))

test("every code_over has a known because and plain words; a display closed by its owner ends its code", SERVER_TEST, () => withWayIn({}, async (h) => {
  const seen: any[] = []
  const a = await Display.open(h)
  const b = await Display.open(h)
  await a.until(() => a.ended, "a ended")
  seen.push(...a.lines.filter((l) => l.kind === "code_over"))
  await adminOnce(h.adminPath, { cmd: "pair_stop" })
  await b.until(() => b.ended, "b ended")
  seen.push(...b.lines.filter((l) => l.kind === "code_over"))
  for (const l of seen) {
    assert.ok(REASONS.includes(l.because), l.because)
    assert.match(l.says, /^[A-Z].*\.$/)
    assert.equal(l.says.includes(a.code) || l.says.includes(b.code), false, "no code in the words")
  }
  // Closing one's own display ends its code at once.
  const c = await Display.open(h)
  c.socket.destroy()
  await sleep(50)
  assert.equal(h.wayIn.pairingLive(), false)
}))
