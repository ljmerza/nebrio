/** What is chosen or found out for isolated sessions, through the running server on the stand-in Docker (PROTOCOL §11.16, STORAGE §2.9). */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { runCli } from "../src/cli.ts"
import { command } from "../src/owner-client.ts"
import { fakeIo } from "./kit/cli-io.ts"
import { madeUpComputer } from "./kit/computer.ts"
import { askYes, pairedAndLive, until, wayInPort } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { sample } from "./kit/owner.ts"
import { endAllTerminals, makeWorld, startTestServer } from "./kit/scratch.ts"
import { withSealed, yes, type SealedWorld } from "./kit/sealed.ts"

test("TS-113, cli.sealed.started~with-tools: a start and a preset name one of two images and nothing else; the first line says which; an unknown word starts nothing", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    const runs = (): string[][] => x.d.calls.filter((c) => c[0] === "run" && c.includes("-d") && !c.some((s) => /-(net|count)$/.test(s)))
    for (const args of [["a task here", "--image", "mine"], ["a task here", "--image", "ubuntu:latest"]]) {
      const r = await x.sealed([...args, "--json"])
      assert.equal(r.code, 64, args.join(" ") + r.out)
    }
    for (const image of ["mine", "../x", 5, "with-tools"]) {
      const r = await command(x.s.lies.commandSocket, { cmd: "sealed_start", task: "x y", folder: x.folder, image })
      assert.ok(r.kind === "answer")
      assert.deepEqual([r.answer.ok, r.answer.exitCode], [false, 64], String(image))
    }
    assert.deepEqual(runs(), [])
    const said: Record<string, any> = {}
    for (const [word, wire] of [["with-tools", "with_tools"], ["small", "small"]] as const) {
      const f = path.join(x.w.home, "projects", wire)
      fs.mkdirSync(f)
      // The small one isn't there yet: the first who names it is told that it is being made.
      let r = await x.sealed(["a task here", "--image", word, "--no-follow", "--json", "--folder", f])
      if (word === "small") {
        assert.match(r.out, /is being made/)
        r = await until(async () => {
          const again = await x.sealed(["a task here", "--image", word, "--no-follow", "--json", "--folder", f])
          return /is being made/.test(again.out) ? undefined : again
        }, "the small image")
      }
      assert.equal(r.code, 0, r.out + r.err)
      said[wire] = lines(r.out)[0]
      assert.equal(said[wire].image ?? "with_tools", wire)
      assert.equal((await x.sealed(["stop", said[wire].sessionId])).code, 0)
      await until(() => x.d.containers().length === 0, "its container to be gone")
    }
    assert.equal(sample("cli.sealed.started~with-tools").image, "with_tools", "the contract's word for it")
    // The same walls: only the image and what is named by the session differ.
    const [a, b] = runs().map((c) => c.filter((s) => s.startsWith("--") && !/=.*\//.test(s)).map((s) => s.split("=")[0]).sort())
    assert.deepEqual(a, b)
  }))

/** `nebrio doctor` here, on a made-up computer. */
async function doctorLook(w: SealedWorld["w"], host: ReturnType<typeof madeUpComputer>["host"]): Promise<string> {
  const io = fakeIo(w, { host: { ...host, docker: async () => ({ state: "ok" as const, version: "29.1" }) } } as never)
  await runCli(["doctor"], io.io)
  return io.text()
}

test("the ports this server really has are what a session's own look tries to reach, and must not", () =>
  withSealed({}, async (x) => {
    x.hold.now = true
    assert.equal((await x.sealed(["a task here", "--no-follow", "--json"])).code, 0)
    const look = x.d.calls.find((c) => c.includes("--rm") && c.some((s) => s.endsWith("-look")))!.join(" ")
    const { hosts } = JSON.parse(/\{"kind".*\}/.exec(look)?.[0] ?? /\{.*"hosts".*\}/.exec(look)![0])
    const { hooksPort } = x.s.status()
    for (const p of [wayInPort(x.s), hooksPort]) assert.ok(hosts.some(([, port]: [string, number]) => port === p), `${p}: ${JSON.stringify(hosts)}`)
  }))

test("TS-109: what the door didn't know is in `nebrio doctor`, by name", () =>
  withSealed({}, async (x) => {
    const real = x.s.sealed.unlisted
    const { host } = madeUpComputer(x.w)
    const clean = await doctorLook(x.w, host)
    assert.ok(!/x-made-up/.test(clean), clean)
    x.s.sealed.unlisted = () => "Passed without being known: the header x-made-up."
    try {
      assert.match(await doctorLook(x.w, host), /x-made-up/)
    } finally {
      x.s.sealed.unlisted = real
    }
  }))

const newest = (x: { s: any }): unknown => x.s.core.picture.view().settings.newestModel
const settingsFile = (x: { w: { state: string } }): string => path.join(x.w.state, "settings.json")

test("STORAGE 2.9, TS-4, TS-50: the choices of settings.json hold over a restart with isolated sessions, nothing is called changed; written from outside the wide ones fall back and it is said", () =>
  withSealed({}, async (x) => {
    assert.ok((await askYes(x.live, "settings.change", { setting: "newest_model", on: true })).ok)
    assert.ok((await yes(x.live, "settings.change", { setting: "agents_no_internet", on: true })).answer.ok)
    await x.restart()
    assert.equal(newest(x), true)
    assert.equal(x.s.storage.settings.agentsNoInternet(), true)
    const told = (): string => JSON.stringify([x.s.notices.list(), x.live.frames])
    assert.ok(!/changed outside/i.test(told()), "nobody changed anything")
    await x.restart(() => {
      const f = JSON.parse(fs.readFileSync(settingsFile(x), "utf8"))
      fs.writeFileSync(settingsFile(x), JSON.stringify({ ...f, sealedLimit: { limit: { kind: "no_limit" } } }))
    })
    assert.deepEqual(x.s.storage.settings.limit(), { kind: "up_to", count: 1 }, "not taken from outside")
    assert.equal(x.s.storage.settings.agentsNoInternet(), true, "the narrower choice stays")
  }))

test("STORAGE 2.9: without isolated sessions the newest model's switch is kept in the same file, over a restart, and the rest of the file stays", async () => {
  const w = makeWorld()
  try {
    let s = await startTestServer(w)
    try {
      const { live } = await pairedAndLive(s)
      assert.equal(live.snapshot.settings.newestModel, false)
      assert.ok((await askYes(live, "settings.change", { setting: "newest_model", on: true })).ok)
      live.close()
    } finally {
      await s.stop()
    }
    const kept = fs.readFileSync(settingsFile({ w }), "utf8")
    s = await startTestServer(w)
    try {
      assert.equal(newest({ s }), true)
      assert.equal(fs.readFileSync(settingsFile({ w }), "utf8"), kept, "a start alone changes nothing in it")
    } finally {
      await s.stop()
    }
    fs.writeFileSync(settingsFile({ w }), JSON.stringify({ ...JSON.parse(kept), seal: "0".repeat(64) }))
    s = await startTestServer(w)
    try {
      assert.equal(newest({ s }), false, "badly sealed: off, as at first")
    } finally {
      await s.stop()
    }
  } finally {
    await endAllTerminals(w.state)
    w.done()
  }
})
