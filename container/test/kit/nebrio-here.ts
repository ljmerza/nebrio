/**
 * `nebrio` in a stand-in container: the real commands and the real `nebrio run` of the laid-out program, which this file is laid into. What it would
 * look for on this computer is handed to it: no agent, no login shell, no Docker, no release. An agent is there only by `NEBRIO_CLAUDE`, and only one
 * of the tests'.
 */
import path from "node:path"
import { runCli } from "../../../server/program/src/cli.ts"
import { FIRST_PORT, readRow } from "../../../server/program/src/port-row.ts"
import { runForeground } from "../../../server/program/src/run.ts"

const env = process.env
const home = env.HOME!
const { NEBRIO_CLAUDE: claude } = env
if (claude && !path.basename(claude).startsWith("fake-")) throw new Error("only a test's own agent")

const out = (s: string): void => void process.stdout.write(s)
const err = (s: string): void => void process.stderr.write(s)

function run(state: string): Promise<number> {
  // The usual row may be somebody's on this computer, and a stand-in container shares its ports: free ones in its place. A row of a test's own is kept to.
  const row = readRow(state)
  const usual = row.state === "ok" && row.row.apps === FIRST_PORT
  return runForeground({
    state, home, env, platform: "linux", out, err,
    instead: {
      ...(usual ? { ports: { wayIn: 0, hooks: 0, web: 0 } } : {}),
      bindHost: "127.0.0.1",
      interfaces: () => ({ eth0: [{ address: "172.17.0.2", family: "IPv4", internal: false, netmask: "255.255.0.0", mac: "02:42:ac:11:00:02", cidr: "172.17.0.2/16" }] }),
      machine: { kind: "container", publicAddress: false, battery: false },
      programs: { claude: claude ? { command: claude } : null, codex: null },
      computer: { processes: async () => [], bootId: async () => "stand-in" },
      docker: async () => ({ code: 127, stdout: "", stderr: "", missing: true }),
      tools: {},
      test: {
        upkeep: {
          home, places: { claudeConfigDir: path.join(home, ".claude"), claudeJson: path.join(home, ".claude.json"), claudeManaged: [], codexHome: path.join(home, ".codex") },
          shell: async () => null, newest: async () => null, packages: { owner: async () => null }, onNetworkDisk: async () => false, releases: null,
          speech: { foundPort: 9, release: null }, battery: { platform: "linux", read: async () => null },
        },
        ...(claude ? { claudeVersion: () => "2.1.357" } : {}),
      },
    },
  })
}

const nobody = (): never => {
  throw new Error("this computer was looked at")
}
process.exitCode = await runCli(process.argv.slice(2), {
  out, err, tty: false, env, home, platform: "linux",
  host: new Proxy({} as never, { get: nobody }), cwd: () => home, now: Date.now, columns: () => undefined, parentPid: () => 0,
  // `docker exec` and the container's own programs have no agent above them; a test that an agent runs has.
  parents: async () => [], readAll: async () => null,
  onEnd(fn: () => void) {
    const on = ["SIGINT", "SIGTERM", "SIGHUP"] as const
    for (const s of on) process.on(s, fn)
    return () => on.forEach((s) => void process.off(s, fn))
  },
  run,
})
process.exit()
