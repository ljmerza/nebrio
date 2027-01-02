/**
 * The entry of the real server in a made-up computer (`real-server.test.ts` lays it in the place of `main.ts`): the real commands, setup, uninstall and
 * server, on the PATH of stand-ins. What the server itself would look for on this computer is handed to it: no agent, no login shell, no release, no
 * network but loopback, and free ports in place of its row, since other tests may take the same one at this moment.
 */
import { appendFileSync } from "node:fs"
import path from "node:path"
import { runCli } from "../../../server/program/src/cli.ts"
import { realHost } from "../../../server/program/src/host.ts"
import { runForeground } from "../../../server/program/src/run.ts"

const { env, platform } = process
const home = env.HOME!
if (env.NEBRIO_CLAUDE !== "none" || env.NEBRIO_CODEX !== "none") throw new Error("only without an agent")
/** A server that setup starts has nobody who reads it: what it says is kept beside the made-up computer's marks. */
const kept = (s: string): void => (process.argv[2] === "run" ? appendFileSync(path.join(env.TRY!, "server-said"), s) : undefined)
const out = (s: string): void => (kept(s), void process.stdout.write(s))
const err = (s: string): void => (kept(s), void process.stderr.write(s))
process.on("uncaughtExceptionMonitor", (e) => kept(`${e.stack}\n`))

const run = (state: string): Promise<number> => runForeground({
  state, home, env, platform, out, err,
  instead: {
    ports: { wayIn: 0, hooks: 0, web: 0 },
    bindHost: "127.0.0.1",
    interfaces: () => ({}),
    machine: { kind: "linux", publicAddress: false, battery: false },
    programs: { claude: null, codex: null },
    computer: { processes: async () => [], bootId: async () => "made-up" },
    docker: async () => ({ code: 127, stdout: "", stderr: "", missing: true }),
    tools: {},
    test: {
      upkeep: {
        home, places: { claudeConfigDir: path.join(home, ".claude"), claudeJson: path.join(home, ".claude.json"), claudeManaged: [], codexHome: path.join(home, ".codex") },
        shell: async () => null, newest: async () => null, packages: { owner: async () => null }, onNetworkDisk: async () => false, releases: null,
        speech: { foundPort: 9, release: null }, battery: { platform: "linux", read: async () => null },
      },
    },
  },
})

process.exitCode = await runCli(process.argv.slice(2), {
  out, err, tty: false, env, home, platform, host: realHost({ home, env, platform }), cwd: () => home, now: Date.now, columns: () => undefined, parentPid: () => 0,
  parents: async () => [], readAll: async () => null, onEnd: (fn) => { process.on("SIGTERM", fn); return () => void process.off("SIGTERM", fn) }, run,
})
process.exit()
