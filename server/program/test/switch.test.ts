/**
 * The switch for the internet of isolated sessions, and how much each may take, through the running server on the stand-in Docker: from a device, at the
 * computer, from an agent (PROTOCOL §11.10, §11.19, §11.20; SAFETY TS-153 to TS-156, TS-164).
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { command } from "../src/owner-client.ts"
import { inAgent, run } from "./kit/cli-io.ts"
import { pairThroughOwner, until } from "./kit/flow.ts"
import { connect } from "./kit/device.ts"
import { lines, parseCliLine } from "./kit/lines.ts"
import { sample } from "./kit/owner.ts"
import { idIn, allowIsolated, withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

const isOn = (x: SealedWorld): boolean => x.s.storage.settings.isolatedInternet()
const other = (x: SealedWorld, name: string): string => {
  const d = path.join(x.w.home, "projects", name)
  fs.mkdirSync(d, { recursive: true })
  return d
}
/** A person at a prompt of their own, which a test has none of (`own-shell.test.ts` has the real thing). */
const atPrompt = { more: () => ({ test: { typedByHand: (pid: unknown) => pid === process.pid } }) }
const inWords = (says: string): string => says.replace(/attic-box/g, "")
const plan = (x: SealedWorld, n: number): Record<string, unknown> => ({
  scheduleId: `sch-net-${n}`, what: { kind: "start", folder: other(x, `night-${n}`), agent: "claude_code", caution: "accept_edits", firstMessage: { text: "Update what is old.", attachments: [] }, sealed: { network: "internet_only", readFolders: [], onCopy: false } },
  when: { kind: "days", days: [1], time: "02:15" },
})

test("PROTOCOL §11.19: off until a person turns it on: the settings and the features say so; a start without a word has none and says it, one that asks for it is refused; the question in the sample's words, every other device told", () =>
  withSealed({ internet: false }, async (x) => {
    x.hold.now = true
    const { settings, server } = x.live.snapshot
    assert.equal(settings.isolatedInternet, false)
    assert.deepEqual(settings.isolatedRoom.disk, { kind: "up_to", gb: 10 })
    for (const f of ["isolated_internet", "isolated_room"]) assert.ok(server.features.includes(f), f)
    const started = await x.sealed(["read the notes", "--no-follow"])
    assert.equal(started.code, 0, started.err)
    assert.match(started.out.split("\n")[0]!, /started .*; no internet: it reaches nothing but the model\.$/)
    const id = idIn(started.out)!
    assert.equal(x.s.watcher.get(id)?.summary.sealed?.less?.network, "maker_only")
    for (const more of [["--internet"], ["--site", "registry.npmjs.org"]]) {
      const r = await x.sealed(["read more", ...more, "--json", "--folder", other(x, "two")], inAgent)
      assert.deepEqual([r.code, parseCliLine(r.out)], [69, sample("cli.refused~internet-off-here")], more.join())
    }

    const q = await x.live.ask("settings.change", { setting: "isolated_internet", on: true })
    const want = sample("settings.change.answer~isolated-internet-needs-confirmation").refused
    assert.deepEqual([q.refused.cause, q.refused.says, q.refused.confirmation.kind, q.refused.confirmation.warning], [want.cause, want.says, want.confirmation.kind, want.confirmation.warning])
    assert.equal(inWords(q.refused.confirmation.says).split(".")[0]!.replace(x.s.name, ""), inWords(want.confirmation.says).split(".")[0], "nothing waits for it yet")
    const { phone } = await pairThroughOwner(x.s, "Tablet")
    const tablet = await connect(phone)
    await allowIsolated(x.live, "isolated_internet")
    await until(() => tablet.frames.some((f) => f.type === "settings_changed" && f.settings.isolatedInternet), "the other device to hear of it")
    const { answer } = await yes(x.live, "sealed.limit.set", { limit: { kind: "up_to", count: 3 } })
    assert.ok(answer.ok, JSON.stringify(answer))
    const more = await x.sealed(["read more", "--no-follow", "--folder", other(x, "two")])
    assert.match(more.out.split("\n")[0]!, /; with the internet\.$/)
    // What runs keeps what it began with.
    assert.equal(x.s.watcher.get(id)?.summary.sealed?.less?.network, "maker_only")
    const off = await x.live.ask("settings.change", { setting: "isolated_internet", on: false })
    assert.deepEqual(off.ok, { done: true, already: false }, "turning it off asks nothing")
    tablet.close()
  }))

test("TS-154: the switch goes off: a schedule and a waiting start that need it stop and say why, and neither runs with less; `nebrio sealed internet` names what still has it; on again, the question counts them, and they go", () =>
  withSealed({ ...atPrompt }, async (x) => {
    x.hold.now = true
    for (const n of [1, 2]) {
      const { answer } = await yes(x.live, "schedule.put", plan(x, n))
      assert.ok(answer.ok, JSON.stringify(answer))
    }
    const first = idIn((await x.sealed(["read the notes", "--no-follow"])).out)!
    const waits = await x.sealed(["read more", "--internet", "--wait", "--no-follow", "--json", "--folder", other(x, "two")])
    const { waitId } = lines(waits.out)[0]
    assert.ok(waitId, waits.out)

    const off = await x.sealed(["internet", "off"])
    assert.deepEqual([off.code, isOn(x)], [0, false])
    assert.ok(off.out.includes(`one runs that has it still`) && off.out.includes(first), off.out)
    const schedules = (): any[] => (x.s.core.picture.view().schedules ?? []) as any[]
    await until(() => schedules().length === 2 && schedules().every((s) => s.state.kind === "stopped" && s.state.why === "internet_off"), "the schedules to say it")
    const line = (): any => x.s.sealed.waiting().find((w) => w.waitId === waitId)
    await until(() => line()?.state.for === "internet", "the line to say it")
    const words = await x.sealed(["line"])
    assert.match(words.out, /waits for the internet/)
    assert.equal((await x.sealed(["stop", first])).code, 0)
    await until(() => x.d.containers().length === 0, "it to be gone")
    assert.equal((await x.sealed(["internet", "off", "--json"])).out, '{"ok":true,"on":false,"already":true,"running":[]}\n')
    assert.ok(line(), "a free place starts nothing with less")

    const no = await x.sealed(["internet", "on"], { answers: [false] })
    assert.deepEqual([no.code, isOn(x)], [64, false])
    const want = sample("settings.change.answer~isolated-internet-needs-confirmation").refused.confirmation
    assert.equal(no.asked[0], `${want.says.replace("attic-box", x.s.name)}\n${want.warning}\nTurn it on? [y/N] `)
    const on = await x.sealed(["internet", "on"], { answers: [true] })
    assert.deepEqual([on.code, isOn(x)], [0, true], on.err)
    await until(() => x.live.frames.some((f) => f.type === "settings_changed" && f.settings.isolatedInternet && f.changedBy !== undefined), "the devices to hear of it")
    await until(() => x.d.containers().some((c) => c.name.startsWith("nebrio-box-")), "what waited to start")
    await until(() => schedules().every((s) => s.state.kind !== "stopped"), "the schedules to go on")
  }))

test("TS-155 (agent_folder): from an agent's shell, with --yes, straight at the socket, a thousand times: 77 in the same words each time, the switch stays off, and no device hears of it", () =>
  withSealed({ internet: false }, async (x) => {
    await until(() => x.live.frames.length > 0, "the device to be told of what there is")
    const quiet = x.live.frames.length
    const said = new Set<string>()
    for (let i = 0; i < 1_000; i++) {
      const r = await x.sealed(["internet", "on", ...(i % 2 ? ["--yes"] : []), "--json"], inAgent)
      assert.equal(r.code, 77)
      said.add(r.out)
    }
    assert.equal(said.size, 1)
    const at = (cmd: Record<string, unknown>) => command(x.s.lies.commandSocket, { cmd: "sealed_internet", on: true, ...cmd })
    // A process that is no prompt's: the test itself, one that isn't there, none, and the right answer to a question nobody was asked.
    for (const c of [{}, { pid: process.pid }, { pid: 999_999_999 }, { pid: "1" }, { pid: process.pid, yes: true }, { pid: process.pid, yes: `Isolated sessions on ${x.s.name} may then reach the internet when that is chosen for them.` }]) {
      const r = await at(c)
      assert.ok(r.kind === "answer")
      assert.deepEqual([r.answer.ok, r.answer.exitCode, r.answer.cause], [false, 77, "from_an_agent"], JSON.stringify(c))
    }
    assert.equal(isOn(x), false)
    assert.deepEqual(x.live.frames.slice(quiet).map((f) => f.type).filter((t) => /settings|notice|ask|confirm/.test(t)), [])
    // At the person's own prompt --yes is no answer either: nobody was there to read the question.
  }))

test("TS-155: at a prompt of the person's own --yes, --json and no terminal don't answer the question; words that aren't the question's now don't either", () =>
  withSealed({ internet: false, ...atPrompt }, async (x) => {
    for (const args of [["--yes"], ["--json"], ["--no-input"]]) {
      const r = await x.sealed(["internet", "on", ...args], { answers: [] })
      assert.deepEqual([r.code, isOn(x)], [64, false], args.join())
    }
    const r = await command(x.s.lies.commandSocket, { cmd: "sealed_internet", on: true, pid: process.pid, yes: "yes" })
    assert.ok(r.kind === "answer" && r.answer.cause === "needs_yes")
    assert.equal(isOn(x), false)
  }))

test("TS-156 (removed_setter): removing the device that turned it on turns it off, told on every other device; what waits stays", () =>
  withSealed({ internet: false }, async (x) => {
    x.hold.now = true
    const { phone } = await pairThroughOwner(x.s, "Tablet")
    const tablet = await connect(phone)
    await allowIsolated(tablet, "isolated_internet")
    const first = idIn((await x.sealed(["read the notes", "--no-follow"])).out)!
    const waits = await x.sealed(["read more", "--internet", "--wait", "--no-follow", "--json", "--folder", other(x, "two")])
    const removed = await run(x.w, ["devices", "remove", phone.deviceId, "--yes"])
    assert.equal(removed.code, 0, removed.err)
    await until(() => !isOn(x), "it to go off")
    await until(() => x.live.frames.at(-1) && x.live.frames.findLast((f) => f.type === "settings_changed")?.settings.isolatedInternet === false, "the others to hear of it")
    const w = (): any => x.s.sealed.waiting().find((y) => y.waitId === lines(waits.out)[0].waitId)
    await until(() => w()?.state.for === "internet", "what waits to say it")
    assert.equal((await x.sealed(["stop", first])).code, 0)
  }))

test("without a server `internet off` turns it off in the files, `on` needs the server", () =>
  withSealed({}, async (x) => {
    await x.restart(async () => {
      const off = await x.sealed(["internet", "off"])
      assert.deepEqual([off.code, /have no internet/.test(off.out)], [0, true], off.err)
      assert.equal((await x.sealed(["internet", "on"])).code, 70)
    })
    assert.equal(isOn(x), false)
  }))

test("PROTOCOL §11.10: `sealed room` says the sizes and how the computer stands, and sets one in the owner's own shell; from an agent, 77 and nothing is changed (TS-164); one that wrote all it may goes on after `more-room`", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const seen = await x.sealed(["room"], inAgent)
    assert.equal(seen.code, 0, seen.err)
    assert.match(seen.out, /each isolated session may write 10 GB at most, and have \d GB at most of memory/)
    const room = JSON.parse((await x.sealed(["room", "--json"])).out)
    assert.deepEqual([room.internet, room.disk], [true, { kind: "up_to", gb: 10 }])
    for (const args of [["room", "disk", "50"], ["room", "memory", "none"], ["more-room", "any", "50"], ["left"]]) {
      const r = await x.sealed([...args, "--json"], inAgent)
      assert.deepEqual([r.code, (parseCliLine(r.out) as any).cause], [77, "from_an_agent"], args.join(" "))
    }
    const both = await x.sealed(["room", "disk", "20", "memory", "2", "--json"])
    const now = JSON.parse(both.out)
    assert.deepEqual([both.code, now.disk, now.memory], [0, { kind: "up_to", gb: 20 }, { kind: "up_to", gb: 2 }], both.out)
    await until(() => x.live.frames.findLast((f) => f.type === "settings_changed")?.settings.isolatedRoom?.disk.gb === 20, "the devices to hear of it")
    assert.equal((await x.sealed(["room", "disk", "1001"])).code, 64)

    const over = await x.sealed(["read the notes", "--disk", "50", "--no-follow", "--json"], inAgent)
    assert.deepEqual([over.code, (parseCliLine(over.out) as any).cause], [69, "not_yours_to_choose"])
    const less = await x.sealed(["read the notes", "--disk", "5", "--no-follow", "--json"], inAgent)
    assert.equal(less.code, 0, less.out)
    const { sessionId, disk } = lines(less.out)[0]
    assert.deepEqual(disk, { kind: "up_to", gb: 5 })
    const more = await x.sealed(["more-room", sessionId, "8"])
    assert.deepEqual([more.code, x.s.watcher.get(sessionId)?.summary.sealed?.room?.disk], [0, { kind: "up_to", gb: 8 }], more.err)
    assert.equal((await x.sealed(["more-room", "nobody", "8"])).code, 1)
    assert.deepEqual(JSON.parse((await x.sealed(["left", "--json"])).out), { left: [] })
  }))
