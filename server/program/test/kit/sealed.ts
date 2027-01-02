/** A running server with isolated sessions turned on, on the stand-in Docker and the stand-in Claude Code. */
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { runCli } from "../../src/cli.ts"
import { startServer, type RunningServer, type ServerOptions } from "../../src/server.ts"
import { fakeIo, run, type FakeIo, type More, type Ran } from "./cli-io.ts"
import type { SealedOptions } from "../../../isolated/src/index.ts"
import { connect, type Live, type Paired } from "./device.ts"
import { plentyOfMemory, plentyOfRoom, standInDocker, type StandInDocker } from "./docker.ts"
import { pairedAndLive, until, wayInPort } from "./flow.ts"
import { claudeStandIn, endAllTerminals, freePort, makeWorld, nothingLookedFor, serverOptions, standInProcesses, type World } from "./scratch.ts"

export interface SealedWorld {
  w: World
  d: StandInDocker
  s: RunningServer
  live: Live
  phone: Paired
  folder: string
  /** Isolated sessions stay after their last word, as long as this is on; else that wait, of so many minutes, is over at once. */
  hold: { now: boolean; finish: number }
  /** The isolated sessions' clock, put on by the test. */
  skew: { ms: number }
  /** Stops the server, does what is given, and starts it again on the same files; `s` and `live` are the new ones. `more`: the computer is another one from then on. */
  restart(meanwhile?: () => void | Promise<void>, more?: Partial<ServerOptions>): Promise<void>
  /** `nebrio sealed <args>`, to its end. */
  sealed(args: string[], more?: More): Promise<Ran>
  /** The same, still running. */
  begin(args: string[], more?: More): { io: FakeIo; done: Promise<number> }
}

/**
 * The wait after a session's last word is over at once: the clock is put on by what was left out. `hold.now`: it
 * isn't, for a test that needs the session to stay.
 */
function shortWait(skew: { ms: number }, hold: SealedWorld["hold"]): Pick<SealedOptions, "clock" | "timer"> {
  const after = (ms: number, fn: () => void): (() => void) => {
    const FINISH_MS = hold.finish * 60_000
    if (hold.now || ms > FINISH_MS || ms < FINISH_MS - 5_000) {
      const t = setTimeout(fn, Math.min(ms, 2 ** 31 - 1))
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      // Only while it is looked at: the agents' and the other parts' clock is the computer's.
      skew.ms += ms
      fn()
      setTimeout(() => (skew.ms -= ms), 200)
    }, 300)
    return () => clearTimeout(t)
  }
  return {
    clock: { now: () => Date.now() + skew.ms },
    timer: {
      after,
      every(ms, fn) {
        const t = setInterval(fn, ms)
        return () => clearInterval(t)
      },
    },
  }
}

/** A device's request with every yes it asks for; which were asked. */
export async function yes(live: Live, type: string, fields: Record<string, unknown>): Promise<{ answer: any; asked: string[] }> {
  const confirmed: string[] = []
  const asked: string[] = []
  for (;;) {
    const a = await live.ask(type, { ...fields, ...(confirmed.length ? { confirmed } : {}) }, 60_000)
    if (a.refused?.cause !== "needs_confirmation" || confirmed.length > 5) return { answer: a, asked }
    asked.push(a.refused.confirmation.kind)
    confirmed.push(a.refused.confirmation.id)
  }
}
export async function allowIsolated(live: Live, ...settings: string[]): Promise<void> {
  for (const setting of settings) {
    const { answer, asked } = await yes(live, "settings.change", { setting, on: true })
    assert.ok(answer.ok, JSON.stringify(answer))
    assert.equal(asked.length, 1, `${setting} needs a yes on the device`)
  }
}

/** `internet`: whether isolated sessions may reach it, as most of what is tried here was made for; off is how every server begins. */
export async function withSealed(o: { before?: (w: World) => void; on?: boolean; internet?: boolean; more?: (w: World) => Partial<ServerOptions> }, f: (x: SealedWorld) => Promise<void>): Promise<void> {
  const w = makeWorld()
  const folder = path.join(w.home, "projects", "plot")
  fs.mkdirSync(folder, { recursive: true })
  o.before?.(w)
  const d = standInDocker(w.dir, w.state)
  d.signedIn()
  const skew = { ms: 0 }
  const hold = { now: false, finish: 10 }
  const more = o.more?.(w)
  const options: ServerOptions = serverOptions(w, {
    programs: { claude: claudeStandIn(w), codex: null },
    computer: standInProcesses(w),
    docker: d.port,
    // Restarts come back to the port the phone knows.
    ports: { wayIn: await freePort(), hooks: 0, web: null },
    ...more,
    test: {
      upkeep: nothingLookedFor(w), claudeVersion: () => "2.1.346",
      ...more?.test,
      sealed: {
        // The home's own address: one of AS112's (RFC 7534), which the whole internet may ask for and which is nobody's home.
        dockerProgram: d.program, statfs: plentyOfRoom, memory: plentyOfMemory, askCounter: d.ask, tickMs: 100, lookupHome: async (family) => (family === 4 ? "192.31.196.7" : null), ownAddresses: () => ["192.168.214.10"], devOf: () => null, load: () => 0,
        // This version asks nothing that is known here.
        readQuestions: async () => ({ version: "2.1.346", questions: [] }),
        ...shortWait(skew, hold),
        ...more?.test?.sealed,
      },
    },
  })
  let s: RunningServer | null = null
  const start = async (more: Partial<ServerOptions> = {}): Promise<RunningServer> => {
    const r = await startServer({ ...options, ...more })
    assert.ok(r.ok, r.ok ? "" : r.says)
    return r.server
  }
  try {
    s = await start()
    const { live, phone } = await pairedAndLive(s)
    if (o.on !== false) {
      await allowIsolated(live, "sealed", "sealed_command", ...(o.internet === false ? [] : ["isolated_internet"]))
      await until(() => s!.sealedStatus()?.container.state === "ready", "Docker to be looked at")
      await run(w, ["sealed", "makes the image, as the first start does"], { cwd: () => folder })
      await until(() => s!.sealedStatus()?.images.find((i) => i.image === "with_tools")?.state === "ready", "the image")
      // What the agent asks at its first start is read from it: the questions, or that there are some nobody here knows.
      await until(() => (s!.core.picture.view().isolatedAnswers ?? []).length > 0 || /may ask something/.test(s!.sealedStatus()?.images.find((i) => i.image === "with_tools")?.says ?? ""), "its first questions to be read")
    }
    const begin: SealedWorld["begin"] = (args, more = {}) => {
      const io = fakeIo(w, { cwd: () => folder, ...more })
      return { io, done: runCli(["sealed", ...args], io.io) }
    }
    const x: SealedWorld = {
      w, d, s, live, phone, folder, hold, skew, begin,
      async restart(meanwhile, more) {
        const port = wayInPort(s!)
        await s!.stop()
        s = null
        await meanwhile?.()
        x.s = s = await start({ ...more, ports: { ...options.ports, wayIn: port } })
        x.live = await connect(phone)
      },
      sealed: (args, more) => run(w, ["sealed", ...args], { cwd: () => folder, ...more }),
    }
    await f(x)
    x.live.close()
  } finally {
    await s?.stop()
    await endAllTerminals(w.state)
    w.done()
  }
}

export const idIn = (out: string): string | undefined => /started ([0-9a-f-]{36})/.exec(out)?.[1]
