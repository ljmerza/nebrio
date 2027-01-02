/** A server with the agents' own configuration folders as accounts as on a computer where nothing is set outside. */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import type { SignInRun } from "../../src/cli-accounts.ts"
import type { RunningServer, ServerOptions } from "../../src/server.ts"
import { run as runCommand, type More, type Ran } from "./cli-io.ts"
import type { Live, Paired } from "./device.ts"
import { pairedAndLive } from "./flow.ts"
import { claudeStandIn, endAllTerminals, makeWorld, nothingLookedFor, standInProcesses, startTestServer, type World } from "./scratch.ts"

export interface AccountsWorld {
  w: World
  s: RunningServer
  live: Live
  phone: Paired
  run(args: string[], more?: More): Promise<Ran>
  /** The server ends and starts again over the same folders; the device pairs anew. */
  again(): Promise<void>
  /** The accounts of Claude Code as "name", with what is marked. */
  names(): string[]
}

/** The person's terminal: what the agent asks there is answered with `typed`. Which programs it ran, and with what. */
export function terminalWith(typed: string, ran: { run: SignInRun; shown: string }[] = []): More {
  return {
    tty: true,
    ask: async () => true,
    runHere(run) {
      // As `main.ts` does it, but for the keys: a pipe in their place.
      const child = spawn(run.program, run.args, { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, ...run.env } })
      const r = { run, shown: "" }
      let sent = false
      ran.push(r)
      child.stdout.on("data", (d) => {
        r.shown += String(d)
        // A busy computer hands a line over in pieces: what was shown so far counts, and it is typed once.
        if (typed !== "" && !sent && /paste the code here/.test(r.shown)) child.stdin.write(`${typed}\n`)
        sent ||= /paste the code here/.test(r.shown)
      })
      return { end: () => void child.kill("SIGTERM"), ended: new Promise((done) => void child.once("close", () => done())) }
    },
  }
}

export async function withAccounts(f: (x: AccountsWorld) => Promise<void>, o: { before?: (w: World) => void; more?: (w: World) => Partial<ServerOptions> } = {}): Promise<void> {
  const w = makeWorld()
  delete w.env.CLAUDE_CONFIG_DIR
  delete w.env.CODEX_HOME
  o.before?.(w)
  try {
    // The made-up program is there before anybody changes something about it.
    const claude = claudeStandIn(w)
    const more = o.more?.(w)
    const begin = (): Promise<RunningServer> => startTestServer(w, { programs: { claude, codex: null }, computer: standInProcesses(w), ...more, test: { upkeep: nothingLookedFor(w), answerWait: 60_000, ...more?.test } })
    let s = await begin()
    try {
      const { phone, live } = await pairedAndLive(s)
      const x: AccountsWorld = {
        w, s, live, phone,
        async again() {
          x.live.close()
          await s.stop()
          s = await begin()
          Object.assign(x, { s, ...(await pairedAndLive(s)) })
        },
        run: (args, more) => runCommand(w, ["accounts", ...args], more),
        names: () => x.s.accounts.agentAccounts.list().find((a) => a.agent === "claude_code")!.accounts.map((k) => `${k.name}${k.main ? " main" : ""}${k.inUse ? " in use" : ""}`),
      }
      await f(x)
      x.live.close()
    } finally {
      await s.stop()
    }
  } finally {
    await endAllTerminals(w.state)
    w.done()
  }
}

/** Adds an account and signs in to it, in the person's terminal. */
export async function added(x: AccountsWorld, name: string, email = `${name.toLowerCase()}@choir.example`): Promise<string> {
  const r = await x.run(["add", name, "--share", "none"], terminalWith(email))
  assert.equal(r.code, 0, r.err)
  return x.s.accounts.agentAccounts.list().find((a) => a.agent === "claude_code")!.accounts.find((a) => a.name === name)!.folder
}

/** What the agent was asked, and the names of what it was given, each time. */
export const askedOfClaude = (w: World): { folder: string; args: string[]; names: string[] }[] =>
  fs.existsSync(path.join(w.home, "auth-env.jsonl")) ? fs.readFileSync(path.join(w.home, "auth-env.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []
