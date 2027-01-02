/**
 * TS-153: while the switch is off no isolated session reaches the internet, whoever starts it and however. Every way there is, through the running
 * server, with the switch turned off after all of them were set up with the internet: each starts nothing, or one that has none, and a stranger's
 * server and name server hear nothing, whatever is asked at the door of what runs.
 *
 * A new way has to be tried here too: `CALLS` names every place in the server from which the start of an isolated session can be reached, with the ways
 * that go through it. One that isn't in it fails the first test; a way in it that isn't tried fails the second.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import type { DoorNet } from "../../box/src/door/door.ts"
import { inAgent } from "./kit/cli-io.ts"
import { until } from "./kit/flow.ts"
import { lines } from "./kit/lines.ts"
import { idIn, allowIsolated, withSealed, yes, type SealedWorld } from "./kit/sealed.ts"
import { makeRepo } from "./kit/repo.ts"
import { helperCalled, turnedInto } from "./kit/helper-call.ts"

const SRC = path.resolve(import.meta.dirname, "..", "..")
type Way =
  | "by an agent" | "by command" | "from an older app" | "from the app" | "from the line" | "in place of a helper" | "on a schedule" | "what a device asked for and that waited"
  | "`nebrio sealed tell` to one that gave way" | "a message to one that ended" | "a scheduled message, as after a limit" | "sent on by a server that started again" | "picked up" | "restarted"
  /** Tried where a conversation can be cleared and Codex be isolated: `ELSEWHERE`. */
  | "after /clear" | "Codex"

/** `file: call`, and how often it stands there. */
const CALLS: Record<string, { times: number; ways: Way[] }> = {
  // The one start of the containers, and the one call of it.
  "box/src/start.ts: prepare": { times: 1, ways: ["from the app"] },
  "start/src/isolated.ts: launch": { times: 1, ways: ["from the app"] },
  "start/src/isolated.ts: prepare": { times: 1, ways: ["from the app", "Codex"] },
  "start/src/start.ts: launch": { times: 1, ways: ["from the app", "from an older app"] },
  "start/src/restart.ts: launch": { times: 1, ways: ["picked up", "after /clear"] },
  // A device's.
  "start/src/start.ts: startIsolated": { times: 2, ways: ["from the app", "what a device asked for and that waited"] },
  // With nobody there: a schedule, and what the isolated sessions' own piece starts.
  "start/src/scheduled.ts: unattended": { times: 1, ways: ["on a schedule"] },
  "start/src/piece.ts: unattended": { times: 1, ways: ["by command", "by an agent", "in place of a helper"] },
  "box/src/start.ts: startIsolated": { times: 1, ways: ["by command", "by an agent"] },
  "program/src/server.ts: startIsolated": { times: 1, ways: ["by command", "by an agent"] },
  "isolated/src/line.ts: launch": { times: 2, ways: ["by command", "from the line", "in place of a helper"] },
  "isolated/src/line.ts: startWaited": { times: 1, ways: ["what a device asked for and that waited"] },
  "box/src/start.ts: startWaited": { times: 1, ways: ["what a device asked for and that waited"] },
  "program/src/server.ts: startWaited": { times: 1, ways: ["what a device asked for and that waited"] },
  "start/src/piece.ts: startWaited": { times: 1, ways: ["what a device asked for and that waited"] },
  "start/src/piece.ts: pickUpWaited": { times: 1, ways: ["what a device asked for and that waited"] },
  // Back into one that was there.
  // The fourth is `goesOnHere`: the same one on another entry of the list, which goes the way of the others.
  "start/src/restart.ts: bringBack": { times: 4, ways: ["picked up", "restarted"] },
  "start/src/restart.ts: pickUp": { times: 1, ways: ["what a device asked for and that waited"] },
  "start/src/piece.ts: pickUp": { times: 2, ways: ["picked up", "a message to one that ended"] },
  "start/src/scheduled.ts: pickUp": { times: 2, ways: ["a scheduled message, as after a limit"] },
  "program/src/server.ts: pickUp": { times: 1, ways: ["a message to one that ended"] },
  "asks/src/messages.ts: pickUp": { times: 1, ways: ["a message to one that ended", "`nebrio sealed tell` to one that gave way"] },
  // Codex starts one from inside a session it was given ready: its containers are the ones above.
  "codex/src/codex/codex.ts: startIsolated": { times: 1, ways: ["Codex"] },
}
const NAMES = ["prepare", "launch", "startIsolated", "unattended", "startWaited", "pickUpWaited", "bringBack", "pickUp"]
/** File and test, where another part's own world is needed. */
const ELSEWHERE: Partial<Record<Way, [file: string, name: string]>> = {
  "after /clear": ["isolated/test/waits.test.ts", "TS-153: after /clear"],
  Codex: ["isolated/test/waits.test.ts", "TS-153: Codex"],
  "`nebrio sealed tell` to one that gave way": ["isolated/test/memory.test.ts", "TS-153: `nebrio sealed tell` to one that gave way"],
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? sources(path.join(dir, f.name)) : f.name.endsWith(".ts") ? [path.join(dir, f.name)] : []))
}

test("TS-153: every place from which an isolated session can be started is known here, with the ways that go through it; nothing makes a container for an agent but the one start that asks for its reach", () => {
  const found: Record<string, number> = {}
  const made: string[] = []
  for (const part of fs.readdirSync(SRC)) {
    const src = path.join(SRC, part, "src")
    if (!fs.existsSync(src)) continue
    for (const file of sources(src)) {
      const text = fs.readFileSync(file, "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
      const rel = path.relative(SRC, file)
      for (const name of NAMES) {
        // A call: after a dot or a private name; a line that begins with it declares it.
        const n = text.split("\n").filter((l) => new RegExp(`(\\.|#)${name}\\(`).test(l) && !new RegExp(`^\\s*(async )?#?${name}\\(`).test(l)).length
        if (n > 0 && !(name === "launch" && rel.startsWith("terminals/"))) found[`${rel}: ${name}`] = n
      }
      if (/\b(agentArgs|porchArgs)\(/.test(text.replace(/export function \w+\(/g, ""))) made.push(rel)
    }
  }
  const known = Object.fromEntries(Object.entries(CALLS).map(([k, v]) => [k, v.times]))
  assert.deepEqual(found, { ...known, ...LAUNCHES_OF_ORDINARY(found) }, "a new way to start one: say in CALLS which ways go through it, and try them below with the switch off")
  // Signing in has a container of its own with the maker's pages alone: no session, no folder, and nobody works in it.
  assert.deepEqual(made, ["box/src/door/isolated.ts", "box/src/door/signing-in.ts"])
  const start = fs.readFileSync(path.join(SRC, "box/src/start.ts"), "utf8")
  const prepare = start.slice(start.indexOf("  async prepare("))
  assert.ok(prepare.indexOf("reachesNow(") > 0 && prepare.indexOf("reachesNow(") < prepare.indexOf(".make("), "the start of the containers asks for its reach before it makes any")
  assert.equal(start.split(".make(").length - 1, prepare.split(".make(").length - 1)
})
/** Starts of ordinary sessions go by the same name in the launcher; none of them can be given a container. */
const LAUNCHES_OF_ORDINARY = (found: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(found).filter(([k]) => /^start\/src\/launch/.test(k)))

const STRANGER = "stranger.example"
/** Whoever would answer out there; the names that were asked for and the addresses somebody spoke to. */
function stranger(): { net: DoorNet; heard: string[] } {
  const heard: string[] = []
  return {
    heard,
    net: {
      resolve: async (name) => (heard.push(`name ${name}`), ["192.31.196.77"]),
      dial: (address, port) => {
        heard.push(`${address}:${port}`)
        const s = new net.Socket()
        setImmediate(() => s.destroy(new Error("nobody")))
        return s
      },
    },
  }
}
/** Asks the door of what runs, as any program inside could. */
async function doors(x: SealedWorld): Promise<{ asked: number; open: string[] }> {
  const open: string[] = []
  let asked = 0
  for (const c of x.d.porches()) {
    const door = path.join(c.mounts.find((m) => fs.existsSync(path.join(m.src, "door.sock")))!.src, "door.sock")
    for (const line of [{ t: "name", name: STRANGER }, { t: "connect", to: STRANGER, port: 443 }, { t: "connect", to: "192.31.196.77", port: 443 }, { t: "connect", to: "192.168.214.1", port: 80 }]) {
      asked++
      const said = await new Promise<string>((done) => {
        const s = net.connect(door)
        let got = ""
        s.setEncoding("utf8").on("data", (d: string) => {
          got += d
          if (got.includes("\n")) s.destroy()
        }).on("error", () => {}).on("close", () => done(got))
        s.write(`${JSON.stringify(line)}\n`)
      })
      if ((JSON.parse(said) as { ok?: boolean }).ok === true) open.push(`${c.name}: ${JSON.stringify(line)}`)
    }
  }
  return { asked, open }
}

test("TS-153, TS-154: every way, with the switch off: nothing starts, or one without the internet, and the stranger hears nothing", { timeout: 240_000 }, async () => {
  const out = stranger()
  const tried = new Set<Way>()
  await withSealed({ more: () => ({ test: { sealed: { net: out.net } } }) }, async (x) => {
    x.hold.now = true
    const project = (name: string): string => {
      const d = path.join(x.w.home, "projects", name)
      fs.mkdirSync(d, { recursive: true })
      return d
    }
    const must = async (type: string, fields: Record<string, unknown>): Promise<any> => {
      const { answer } = await yes(x.live, type, fields)
      assert.ok(answer.ok, `${type}: ${JSON.stringify(answer)}`)
      return answer.ok
    }
    const card = (id: string): any => x.s.watcher.get(id)?.summary
    const ended = async (id: string): Promise<void> => {
      assert.equal((await x.sealed(["stop", id])).code === 0 || (await yes(x.live, "session.end", { sessionId: id })).answer.ok !== undefined, true)
      await until(() => !x.s.sealed.runs(id) && card(id)?.sealed?.overBecause !== undefined, `${id} to be over`)
    }
    const app = (name: string, sealed: Record<string, unknown> = {}): Record<string, unknown> => ({ folder: project(name), agent: "claude_code", caution: "skip_asking", sealed: { readFolders: [], network: "internet_only", ...sealed } })
    await allowIsolated(x.live, "sealed_home_network")
    await must("sealed.limit.set", { limit: { kind: "up_to", count: 10 } })
    await must("isolated_note.set", { note: "always" })

    // ---- With the internet, each as somebody set it up
    const mine = (await must("session.start", app("mine"))).sessionId as string
    const running = (await must("session.start", app("running"))).sessionId as string
    const typed = idIn((await x.sealed(["read it", "--internet", "--no-follow", "--folder", project("typed")])).out)!
    assert.equal(card(typed).sealed.less, undefined, "they had it")
    await until(() => card(mine)?.state.kind === "at_rest", "it at rest")
    await ended(mine)
    await ended(typed)
    const when = { kind: "days", days: [1], time: "02:15" }
    await must("schedule.put", { scheduleId: "sch-start", what: { kind: "start", folder: project("nightly"), agent: "claude_code", caution: "skip_asking", firstMessage: { text: "Update it.", attachments: [] }, sealed: { readFolders: [], network: "internet_only" } }, when })
    await must("schedule.put", { scheduleId: "sch-message", what: { kind: "message", sessionId: mine, text: "Go on.", attachments: [] }, when })
    await must("isolated_choices.change", { basedOn: x.live.snapshot.isolatedChoices?.revision ?? 0, change: { kind: "put_preset", presetId: "far", name: "far", what: { network: "internet_only", readFolders: [] }, agentsMay: true } })
    await must("sealed.limit.set", { limit: { kind: "up_to", count: 1 } })
    await ended(running)
    const blocks = idIn((await x.sealed(["hold the place", "--no-internet", "--no-follow", "--folder", project("holds")])).out)!
    const waits = lines((await x.sealed(["read it later", "--internet", "--wait", "--no-follow", "--json", "--folder", project("waits")])).out)[0].waitId as string
    makeRepo(project("asks"), { "a.txt": "one\n" })
    const helper = await helperCalled(x, project("asks"))

    const off = await x.live.ask("settings.change", { setting: "isolated_internet", on: false })
    assert.ok(off.ok, JSON.stringify(off))
    assert.equal((await x.sealed(["stop", blocks])).code, 0)
    await until(() => x.d.containers().length === 0, "nothing to run")
    await must("sealed.limit.set", { limit: { kind: "up_to", count: 10 } })
    out.heard.length = 0

    /** A way that is to start nothing. */
    const nothing = async (way: Way, f: () => Promise<unknown>): Promise<void> => {
      await f()
      tried.add(way)
      assert.deepEqual(x.d.containers().map((c) => c.name), [], `${way}: nothing is to run`)
    }
    /** One that starts, with none: it is asked at its door, and ended. */
    const without = async (way: Way, f: () => Promise<string>): Promise<void> => {
      const id = await f()
      await until(() => card(id)?.sealed, `${way}: its card`)
      tried.add(way)
      assert.equal(card(id).sealed.less?.network, "maker_only", way)
      assert.ok(x.d.porches().length > 0 && x.d.porches().every((c) => !c.args.some((a) => a.startsWith("NEBRIO_BOX_ALL")) && !c.args.includes("NET_ADMIN")), way)
      const { asked, open } = await doors(x)
      assert.ok(asked > 0, way)
      assert.deepEqual([open, out.heard], [[], []], way)
      await ended(id)
      await until(() => x.d.containers().length === 0, "it to be gone")
    }
    const refused = async (type: string, fields: Record<string, unknown>, cause = "internet_off"): Promise<any> => {
      const { answer } = await yes(x.live, type, fields)
      assert.equal(answer.refused?.cause, cause, `${type}: ${JSON.stringify(answer)}`)
      return answer.refused
    }

    // ---- Off
    await nothing("from an older app", () => refused("session.start", app("older")))
    await refused("session.start", app("older", { network: "home_network" }))
    await nothing("from the app", () => refused("session.start", app("new", { network: "less", less: { network: "places", clean: "no", places: { lists: [], names: [STRANGER] } } })))
    await without("from the app", async () => (await must("session.start", app("new", { network: "less", less: { network: "maker_only", clean: "no" } }))).sessionId)
    for (const [way, more] of [["by command", {}], ["by an agent", inAgent]] as const) {
      for (const args of [["--internet"], ["--site", STRANGER], ["--preset", "far"]]) {
        const r = await x.sealed(["read it", ...args, "--json", "--folder", project("typed-2")], more)
        assert.deepEqual([r.code, lines(r.out)[0].cause], [69, "internet_off"], `${way} ${args.join(" ")}`)
      }
      await without(way, async () => lines((await x.sealed(["read it", "--no-follow", "--json", "--folder", project("typed-2")], more)).out)[0].sessionId)
    }
    await nothing("on a schedule", async () => {
      const r = await x.live.ask("schedule.run_now", { scheduleId: "sch-start" }, 60_000)
      assert.ok(r.refused || r.ok.run.how !== "ran", JSON.stringify(r))
      assert.deepEqual((x.s.core.picture.view().schedules ?? []).filter((s) => "id" in s && s.id === "sch-start").map((s: any) => [s.state.kind, s.state.why]), [["stopped", "internet_off"]])
    })
    await nothing("from the line", async () => {
      // A place is free, and it still waits.
      await new Promise((r) => setTimeout(r, 500))
      assert.equal((x.s.sealed.waiting().find((w) => w.waitId === waits) as any)?.state.for, "internet")
    })
    await nothing("picked up", () => refused("session.pick_up", { sessionId: mine }))
    await nothing("restarted", () => refused("session.restart", { sessionId: running }))
    await nothing("a message to one that ended", async () => {
      const r = await x.live.ask("message.send", { sessionId: mine, messageId: "m-ways-1", text: "Now the plums too", attachments: [] }, 60_000)
      assert.equal(r.refused?.cause, "internet_off", JSON.stringify(r))
    })
    await nothing("a scheduled message, as after a limit", async () => {
      const r = await x.live.ask("schedule.run_now", { scheduleId: "sch-message" }, 60_000)
      assert.ok(r.refused || r.ok, JSON.stringify(r))
      await new Promise((done) => setTimeout(done, 1_000))
    })
    await nothing("what a device asked for and that waited", async () => {
      // As the line hands it on when memory is there again: the yes was given while the switch was on.
      const r = await x.s.starts.startWaited({ type: "session.pick_up", deviceId: x.phone.deviceId, fields: { sessionId: mine }, sessionId: mine, yes: [], may: () => true } as never)
      assert.ok(!r.ok && r.refused.cause === "internet_off", JSON.stringify(r))
    })
    await without("in place of a helper", () => turnedInto(x, helper))
    await nothing("sent on by a server that started again", async () => {
      await x.restart()
      await until(() => (x.s.sealed.waiting().find((w) => w.waitId === waits) as any)?.state.for === "internet", "what waits to be there still")
      await refused("session.pick_up", { sessionId: mine })
    })
    // Only a person's own word takes it away, and then it is so for good.
    await without("picked up", async () => {
      await must("session.pick_up", { sessionId: mine, noInternet: true })
      return mine
    })
    assert.deepEqual(out.heard, [])
  })
  for (const [way, [file, name]] of Object.entries(ELSEWHERE) as [Way, [string, string]][]) {
    assert.ok(fs.readFileSync(path.join(SRC, file), "utf8").includes(`test("${name}`), `${way} is tried in ${file}`)
    tried.add(way)
  }
  const all = new Set(Object.values(CALLS).flatMap((c) => c.ways))
  assert.deepEqual([...all].filter((w) => !tried.has(w)), [], "a way that is named and wasn't tried")
})
