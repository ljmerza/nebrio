/** The contract's samples of the terminal's messages, each with what this part makes or does of it. */
import { after, before, describe } from "node:test"
import assert from "node:assert/strict"
import { listSamples, loadSample, readByName } from "../../codec/src/testing/index.ts"
import { openTerminalChannel, type ChannelHandle } from "../src/channel.ts"
import { BerthClient } from "../src/berth/client.ts"
import { socketPath } from "../src/folder.ts"
import { SIZE_MAX, SIZE_MIN } from "../src/numbers.ts"
import { it, endBerths, removeDir, tempDir, until } from "./helpers.ts"
import { Phone, program, type Program } from "./phone.ts"

/** The names of all fields, those inside others too. */
function fields(v: unknown, at = ""): string[] {
  if (Array.isArray(v)) return v.length ? fields(v[0], `${at}[]`) : []
  if (v === null || typeof v !== "object") return []
  return Object.entries(v).flatMap(([k, x]) => [`${at}.${k}`, ...fields(x, `${at}.${k}`)])
}

describe("the samples terminal.*", () => {
  let dir: string
  let p: Program
  let phone: Phone
  let ch: ChannelHandle
  before(async () => {
    dir = tempDir("samp")
    p = await program(dir)
    phone = new Phone("phone-1")
    await p.write("one\r\n".repeat(40))
    ch = openTerminalChannel(phone, { dir, terminalId: p.hello.id, earlier: 10 })
    await phone.first()
  })
  after(async () => {
    ch.end.closed(1000)
    p.close()
    await endBerths()
    removeDir(dir)
  })

  it("each is read by the contract's reader", () => {
    const names = listSamples().filter((s) => s.name.startsWith("terminal.")).map((s) => s.name)
    assert.ok(names.length >= 10)
    for (const n of names) {
      const s = loadSample(n)
      const read = readByName(s.part ? `${s.message}.${s.part}` : s.message, s.text)
      assert.ok(read.ok, `${n}: ${JSON.stringify(read)}`)
    }
  })

  it("terminal.input: its key reaches the program as it stands there", async () => {
    ch.end.frame(loadSample("terminal.input").text)
    await until(() => p.fake.events.some((e) => e.hex === Buffer.from("\x1b[A").toString("hex")), 30_000, "the arrow")
  })

  it("terminal.resize: the terminal takes the size, and a size out of bounds is brought into them", async () => {
    ch.end.frame(loadSample("terminal.resize").text)
    await p.fake.waitFor((e) => e.size?.cols === 58 && e.size?.rows === 31)
    await until(() => phone.screens.at(-1)!.cols === 58 && phone.screens.at(-1)!.sizeFrom === "this_device", 30_000, "the new screen")
    const c = await BerthClient.connect(socketPath(dir, p.hello.id), { role: "view", who: "device:other", output: false })
    c.start()
    c.size(1, 1, true)
    await p.fake.waitFor((e) => e.size?.cols === SIZE_MIN.cols && e.size?.rows === SIZE_MIN.rows)
    c.size(5_000, 5_000, true)
    await p.fake.waitFor((e) => e.size?.cols === SIZE_MAX.cols && e.size?.rows === SIZE_MAX.rows)
    c.close()
  })

  it("terminal.screen, output, session and ended: what is sent has no field the samples haven't", async () => {
    // Written before the picture of the last size came, it would be in that picture.
    await until(() => phone.screens.at(-1)!.cols === SIZE_MAX.cols, 30_000, "the picture at the last size")
    await p.write("two\r\n")
    ch.shows("c44d10b9-altos")
    assert.deepEqual(phone.frames.at(-1), loadSample("terminal.session").value)
    await until(() => phone.frames.some((f) => f.type === "terminal.output"), 30_000, "output")
    ch.close("device_removed")
    assert.deepEqual(phone.frames.at(-1), loadSample("terminal.ended").value)
    for (const type of ["terminal.screen", "terminal.output"]) {
      const known = new Set(listSamples(type).flatMap((s) => fields(loadSample(s.name).value)))
      const sent = phone.frames.filter((f) => f.type === type)
      assert.ok(sent.length > 0)
      for (const f of sent) for (const name of fields(f)) assert.ok(known.has(name), `${type}${name}`)
    }
  })
})
