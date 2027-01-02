/** The program's entry: the terminal, the processes and the computer that `cli.ts` works with. */
import { spawn } from "node:child_process"
import os from "node:os"
import path from "node:path"
import readline from "node:readline"
import { Writable } from "node:stream"
import { attachHeld } from "../../terminals/src/index.ts"
import { OUTSIDE_TOKEN } from "./agent-programs.ts"
import type { SignInRun } from "./cli-accounts.ts"
import { runCli } from "./cli.ts"
import type { CliIo } from "./cli-io.ts"
import { ancestors } from "./from-agent.ts"
import { realHost } from "./host.ts"
import { runForeground } from "./run.ts"

const home = os.homedir()
const { env, platform, stdin, stdout, stderr } = process
/** Whoever reads the output may go first (`nebrio logs | head`): that ends the command, and is nothing to report. */
stdout.on("error", () => process.exit())

const io: CliIo = {
  out: (s) => void stdout.write(s),
  err: (s) => void stderr.write(s),
  tty: stdout.isTTY === true,
  env,
  home,
  platform,
  host: realHost({ home, env, platform }),
  cwd: () => process.cwd(),
  now: Date.now,
  columns: () => stdout.columns,
  parentPid: () => process.ppid,
  parents: () => ancestors({ platform }),
  readAll,
  onEnd(fn) {
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const
    const off = (): void => signals.forEach((s) => void process.off(s, once))
    const once = (): void => {
      off()
      fn()
    }
    for (const s of signals) process.on(s, once)
    return off
  },
  run: (state) => runForeground({ state, home, env, platform, out: (s) => void stdout.write(s), err: (s) => void stderr.write(s) }),
  ...(stdin.isTTY ? { ask, askHidden, attach: (folder: string, id: string) => attachHeld(folder, id) } : {}),
  ...(stdin.isTTY && stdout.isTTY ? { runHere } : {}),
}

process.exitCode = await runCli(process.argv.slice(2), io)
// A question or a connection left open holds nobody.
stdin.unref?.()

function ask(question: string): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: stdin, output: stdout })
    // Ctrl+C or Ctrl+D is a no.
    rl.once("close", () => resolve(false))
    rl.question(question, (a) => {
      resolve(/^y(es)?$/i.test(a.trim()))
      rl.close()
    })
  })
}

/** The terminal shows nothing of it: it is told not to, and what is typed goes to a line that nobody writes out. */
function askHidden(question: string): Promise<string | null> {
  return new Promise((resolve) => {
    const nowhere = new Writable({ write: (_d, _e, done) => done() })
    stdout.write(question)
    const rl = readline.createInterface({ input: stdin, output: nowhere, terminal: true, historySize: 0 })
    let line: string | null = null
    rl.once("close", () => {
      stdout.write("\n")
      resolve(line)
    })
    rl.once("SIGINT", () => rl.close())
    rl.question("", (a) => {
      line = a
      rl.close()
    })
  })
}

/** An agent's own sign-in, with both ends the terminal: its keys and its page are its own, and nothing is read along. */
function runHere(r: SignInRun): { ended: Promise<void>; end(): void } {
  const { CLAUDE_CONFIG_DIR: _claude, CODEX_HOME: _codex, [OUTSIDE_TOKEN]: _token, ...rest } = env
  const child = spawn(r.program, r.args, { stdio: "inherit", env: { ...rest, ...r.env } })
  // Ctrl+C is the agent's while it runs.
  const quiet = (): void => {}
  process.on("SIGINT", quiet)
  return {
    end: () => void child.kill("SIGTERM"),
    ended: new Promise<void>((done) => {
      const over = (): void => {
        process.off("SIGINT", quiet)
        done()
      }
      child.once("error", (e) => {
        io.err(`nebrio: ${path.basename(r.program)} won't start: ${(e as NodeJS.ErrnoException).code ?? "it failed"}.\n`)
        over()
      })
      child.once("exit", over)
    }),
  }
}

/** All of standard input as text; null when it is longer than it may be. */
async function readAll(max: number): Promise<string | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const d of stdin) {
    parts.push(d as Buffer)
    size += (d as Buffer).length
    if (size > max * 4) return null // a character is at most four bytes
  }
  const text = Buffer.concat(parts).toString("utf8").trim()
  return [...text].length > max ? null : text
}
