/**
 * Folders for tests (`test/place.ts`), never the real home, removed afterwards; and a server on one of them with nothing real in it: a
 * made-up home, no agents unless handed in, no Docker, nothing looked for on this computer or on the network, ports the system picks.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { startServer, type ServerOptions, type RunningServer, type ProgramRef } from "../../src/server.ts"
import { pidAlive } from "../../src/lock.ts"
import type { Machine } from "../../src/machine.ts"
import { classifyProcess, thisComputer, type Computer } from "../../../sessions/src/index.ts"
import { createTerminals } from "../../../terminals/src/index.ts"
import type { Installation } from "../../../upkeep/src/index.ts"
import { PLACE as SCRATCH } from "../../../../test/place.ts"

/** This part's folder. */
export const WORK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
/** The program as it is installed: the whole tree, with `nebrio` and `version.json`. */
export const TREE = path.resolve(WORK, "../..")
export { SCRATCH }

export function scratchDir(): { dir: string; done(): void } {
  fs.mkdirSync(SCRATCH, { recursive: true, mode: 0o700 })
  // Short: an isolated session's sockets lie in it, and a socket's path has 107 bytes at most.
  const dir = fs.mkdtempSync(path.join(SCRATCH, "t"))
  fs.chmodSync(dir, 0o700)
  return {
    dir,
    done() {
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}

export const LINUX_HOME_MACHINE: Machine = { kind: "linux", publicAddress: false, battery: false }

export interface World {
  dir: string
  state: string
  home: string
  runtime: string
  claudeConfigDir: string
  codexHome: string
  env: NodeJS.ProcessEnv
}

/** A made-up computer's folders: home (with a projects folder), the agents' folders, a state folder, a runtime folder. */
export function makeWorld(): World & { done(): void } {
  const s = scratchDir()
  const home = path.join(s.dir, "home")
  const claudeConfigDir = path.join(home, ".claude")
  const codexHome = path.join(home, ".codex")
  for (const d of [home, claudeConfigDir, codexHome, path.join(home, "projects")]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  const runtime = path.join(s.dir, "nebrio-host")
  return {
    dir: s.dir,
    state: path.join(s.dir, "st", "nebrio-host"),
    home,
    runtime,
    claudeConfigDir,
    codexHome,
    env: { HOME: home, PATH: path.join(s.dir, "bin"), CLAUDE_CONFIG_DIR: claudeConfigDir, CODEX_HOME: codexHome, XDG_STATE_HOME: path.join(s.dir, "st"), XDG_RUNTIME_DIR: s.dir },
    done: s.done,
  }
}

/** What the upkeep would look for on this computer or ask the network: nothing is there. */
export const nothingLookedFor = (w: World): NonNullable<NonNullable<ServerOptions["test"]>["upkeep"]> => ({
  home: w.home,
  places: { claudeConfigDir: w.claudeConfigDir, claudeJson: path.join(w.home, ".claude.json"), claudeManaged: [], codexHome: w.codexHome },
  shell: async () => null,
  newest: async () => null,
  packages: { owner: async () => null },
  onNetworkDisk: async () => false,
  releases: null,
  speech: { foundPort: 9, release: null },
  battery: { platform: "linux", read: async () => null },
})

export function serverOptions(w: World, more: Partial<ServerOptions> = {}): ServerOptions {
  const install: Installation = { kind: "unavailable", version: "1.0.0", why: "not_a_service", howToUpdate: "Install the new release and restart the server." }
  return {
    state: w.state,
    home: w.home,
    env: w.env,
    platform: "linux",
    runtime: w.runtime,
    ports: { wayIn: 0, hooks: 0, web: null },
    bindHost: "127.0.0.1",
    machine: LINUX_HOME_MACHINE,
    interfaces: () => ({ lo: [{ address: "127.0.0.1", family: "IPv4", internal: true, netmask: "255.0.0.0", mac: "00:00:00:00:00:00", cidr: "127.0.0.1/8" }], eth9: [{ address: "192.168.214.10", family: "IPv4", internal: false, netmask: "255.255.255.0", mac: "02:00:00:00:00:01", cidr: "192.168.214.10/24" }] }),
    programs: { claude: null, codex: null },
    claudeConfigDir: w.claudeConfigDir,
    codexHome: w.codexHome,
    version: "1.0.0",
    install,
    projectsFolder: path.join(w.home, "projects"),
    computer: { processes: async () => [], bootId: async () => "test-boot" },
    tools: {},
    docker: async () => ({ code: 127, stdout: "", stderr: "", missing: true }),
    serverFolders: [],
    test: { upkeep: nothingLookedFor(w) },
    ...more,
  }
}

export async function startTestServer(w: World, more: Partial<ServerOptions> = {}): Promise<RunningServer> {
  const r = await startServer(serverOptions(w, more))
  if (!r.ok) throw new Error(`server didn't start: ${r.says}`)
  return r.server
}

export type { ProgramRef }

/** The stand-in Claude Code's launcher (`<world>/bin/fake-cc`: never named claude), running `test/kit/claude-code/cli.ts`. */
export function claudeStandIn(w: World): ProgramRef {
  const bin = path.join(w.dir, "bin")
  fs.mkdirSync(bin, { recursive: true })
  const launcher = path.join(bin, "fake-cc")
  const cli = path.join(WORK, "test", "kit", "claude-code", "cli.ts")
  fs.writeFileSync(launcher, `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 })
  return { command: launcher }
}

/**
 * The watcher's processes, limited to the stand-ins (the real ones on this computer are never looked at). `only`: those that were given a
 * file of this world, for a test that counts them while other files' tests run beside it.
 */
export function standInProcesses(only?: World): Computer {
  const real = thisComputer()
  return {
    // Every agent's process that isn't one of the stand-ins is left out; the rest (berths, parents) stay for ancestry.
    processes: async () => (await real.processes()).filter((p) => classifyProcess(p.argv) === null || (p.argv.some((a) => a.endsWith("/claude-code/cli.ts")) && (!only || p.argv.some((a) => a.includes(`${only.dir}/`))))),
    bootId: () => real.bootId(),
  }
}
/**
 * Ends every held terminal of a state folder and then its berth (the berths outlive a server and linger a minute
 * after their program ends; a test leaves nothing running).
 */
export async function endAllTerminals(state: string, ms = 30_000): Promise<void> {
  const dir = path.join(state, "berths")
  if (!fs.existsSync(dir)) return
  // One begun just as its server stopped may come up only now: looked at again until there is none.
  for (let i = 0; i < 10 && (await endThoseThere(dir, ms)) > 0; i++) await new Promise((r) => setTimeout(r, 200))
}

/** How many berths there were. */
async function endThoseThere(dir: string, ms: number): Promise<number> {
  const t = createTerminals({ dir, mask: (text) => ({ text, covered: false }) })
  const berths = new Set<number>()
  try {
    await t.ready()
    for (const h of t.list()) {
      const pid = t.tracker(h.terminalId)?.client.info.berthPid
      if (pid) berths.add(pid)
      t.end(h.terminalId)
    }
    const until = Date.now() + ms
    while (Date.now() < until && t.list().some((h) => !t.tracker(h.terminalId)?.ended && !t.tracker(h.terminalId)?.client.closed)) {
      await new Promise((r) => setTimeout(r, 100))
    }
  } finally {
    t.stop()
  }
  // An ended berth shuts down on SIGTERM.
  const until = Date.now() + ms
  for (const pid of berths) {
    while (Date.now() < until && pidAlive(pid)) {
      try {
        process.kill(pid, "SIGTERM")
      } catch {
        break
      }
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  return berths.size
}
/**
 * A loopback port free right now, for whoever has to name one before anybody listens there, or needs the same one twice (a server that restarts). From
 * below 32768, where Linux begins to give ports out by itself: from there on one that is free now may be another test's a moment later.
 */
export async function freePort(): Promise<number> {
  const { createServer } = await import("node:net")
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 12_000)
    const s = createServer()
    const free = await new Promise<boolean>((r) => {
      s.once("error", () => r(false))
      s.listen(port, "127.0.0.1", () => r(true))
    })
    if (!free) continue
    await new Promise((r) => s.close(r))
    return port
  }
}
