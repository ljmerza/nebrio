/**
 * The whole server on a throwaway home, for `tools/try-real.ts`: as `nebrio run` starts it, but with every program named by whoever asks. Nothing is
 * looked for on this computer: no login shell, no PATH, no Docker, no release, no other agent's processes.
 *
 * Its settings are its one argument, as JSON. What it has to say goes out a line at a time as JSON; `always`,
 * `pair`, `screens` and `stop` come in, a line each.
 */
import { execFileSync } from "node:child_process"
import path from "node:path"
import { createInterface } from "node:readline"
import { CLOSE } from "../../../way-in/src/index.ts"
import { classifyProcess, thisComputer } from "../../../sessions/src/index.ts"
import { startServer } from "../../src/server.ts"

interface Asked {
  /** All of it lies in here: `home`, `state`, and `run` for the sockets. */
  root: string
  claude: string
  /** 0: the system picks. */
  port: number
}

const asked = JSON.parse(process.argv[2]!) as Asked
const home = path.join(asked.root, "home")
const state = path.join(asked.root, "state")
const runtime = path.join(asked.root, "run")
const say = (o: Record<string, unknown>): void => void process.stdout.write(`${JSON.stringify(o)}\n`)
const real = thisComputer()
/** No program is looked for here, so its version is asked of the one that is named: without it there is no gate for helpers. */
const versionSaid = /\d+\.\d+\.\d+/.exec(execFileSync(asked.claude, ["--version"], { encoding: "utf8", timeout: 30_000 }))?.[0]

const started = await startServer({
  state,
  home,
  runtime,
  env: process.env,
  platform: process.platform,
  ports: { wayIn: asked.port, hooks: 0, web: null },
  bindHost: "127.0.0.1",
  interfaces: () => ({}),
  machine: { kind: process.platform === "darwin" ? "mac" : "linux", publicAddress: false, battery: false },
  programs: { claude: { command: asked.claude }, codex: null },
  claudeConfigDir: path.join(home, ".claude"),
  codexHome: path.join(home, ".codex"),
  tools: {},
  version: "0.0.0",
  install: { kind: "unavailable", version: "0.0.0", why: "source_checkout", howToUpdate: "This one is only a try." },
  projectsFolder: path.join(home, "projects"),
  // Somebody else's sessions on this computer are none of its business: only processes that were given something of this folder.
  computer: {
    processes: async () => (await real.processes()).filter((p) => classifyProcess(p.argv) === null || p.argv.some((a) => a.includes(`${asked.root}/`))),
    bootId: () => real.bootId(),
  },
  docker: async () => ({ code: 127, stdout: "", stderr: "", missing: true }),
  serverFolders: [],
  test: {
    claudeVersion: () => versionSaid,
    upkeep: {
      home,
      places: { claudeConfigDir: path.join(home, ".claude"), claudeJson: path.join(home, ".claude.json"), claudeManaged: [], codexHome: path.join(home, ".codex") },
      shell: async () => null,
      newest: async () => null,
      packages: { owner: async () => null },
      onNetworkDisk: async () => false,
      releases: null,
      speech: { foundPort: 9, release: null },
      battery: { platform: "linux", read: async () => null },
    },
  },
})
if (!started.ok) {
  say({ failed: started.says })
  process.exit(1)
}
const s = started.server
const way = s.wayIn.status()
if (way.kind !== "on") {
  say({ failed: `the way in is ${way.kind}` })
  await s.stop()
  process.exit(1)
}
await s.wayIn.setStatedAddress({ host: "127.0.0.1", port: way.port })
say({ port: way.port })

createInterface({ input: process.stdin })
  .on("line", (line) => {
    if (line === "pair") {
      const r = s.wayIn.showPairing()
      say(r.ok ? { link: r.shown.link } : { failed: r.says })
    } else if (line === "always") {
      // The app may only say so where isolated sessions can run, and there is no Docker here. The gate is the same.
      const known = s.wayIn.devices.listFor(null)
      const device = known.kind === "ok" ? known.devices[0]?.deviceId : undefined
      if (device === undefined) say({ failed: "no device is paired" })
      else void s.storage.settings.setNote("always", { deviceId: device }, "ask").then((r) => say(r.ok ? { always: true } : { failed: "it can't be kept" }), (e) => say({ failed: String(e) }))
    } else if (line === "screens") say({ screens: s.terminals.list().map((t) => (s.terminals.tracker(t.terminalId)?.grid().cells ?? []).map((row) => row.map((c) => c.ch).join("").trimEnd()).filter(Boolean).join("\n")) })
    else if (line === "stop") void s.stop(CLOSE.restarting)
  })
  // Whoever started it is gone: so is it.
  .on("close", () => void s.stop(CLOSE.restarting))
await s.stopped
await s.upkeep.logs.flushed().catch(() => {})
process.exit(0)
