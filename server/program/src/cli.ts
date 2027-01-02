/**
 * `nebrio` and `nb` (PROTOCOL §10.7, §11.10): which command the words are, and what is the same for all of them. What each does is in the `cli-…` files.
 */
import { runAccounts } from "./cli-accounts.ts"
import { HELP } from "./cli-help.ts"
import { Ctx, parse, type CliIo, type Said } from "./cli-io.ts"
import { runIsolated } from "./cli-isolated.ts"
import { runAgents, runAttach, runDoctor, runLicences, runLogs, runSetup, runShell, runShort, runUninstall } from "./cli-own.ts"
import { runSealed } from "./cli-sealed.ts"
import { runDevices, runFolders, runHooks, runPair, runService, runSmall, runStatus, runWayIn } from "./cli-server.ts"
import { runWork } from "./cli-work.ts"
import { COMMAND, COMMAND_BESIDE, SHORT_COMMAND } from "./names.ts"
import { EXIT } from "./numbers.ts"
import { stateFor, usualState, whereabouts } from "./whereabouts.ts"

const COMMANDS: Readonly<Record<string, (c: Ctx) => Promise<number>>> = {
  setup: runSetup, doctor: runDoctor, uninstall: runUninstall, logs: runLogs, shell: runShell, agents: runAgents, attach: runAttach, licences: runLicences,
  sealed: runSealed, isolated: runIsolated, work: runWork, accounts: runAccounts,
  status: runStatus, pair: runPair, devices: runDevices, folders: runFolders, "way-in": runWayIn, hooks: runHooks, "self-update": runSmall, notices: runSmall, debug: runSmall, "reset-pairing": runSmall,
  run: (c) => (c.said.words.length > 1 ? Promise.resolve(c.usage("`nebrio run` takes no words.")) : c.io.run(c.lies.state)), stop: runSmall, service: runService,
}
export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS)

/** What being typed wrongly ends with where a command's row has no 64 (PROTOCOL §10.7). */
const WRONG: Readonly<Record<string, number>> = { agents: EXIT.failed, attach: EXIT.failed, doctor: EXIT.incomplete, licences: EXIT.failed, logs: EXIT.failed, shell: EXIT.failed }

/** What is typed for the server beside another Nebrio begins with that command's name: under the usual one the other answers. */
function callingItself(io: CliIo): CliIo {
  const typed = new RegExp(`\\b${COMMAND}(?= (?:help|${COMMAND_NAMES.join("|")})\\b)`, "g")
  const say = (s: string): string => s.replace(typed, COMMAND_BESIDE)
  return Object.assign(Object.create(io) as CliIo, { out: (s: string) => io.out(say(s)), err: (s: string) => io.err(say(s)), ...(io.ask ? { ask: (q: string) => io.ask!(say(q)) } : {}) })
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const short = argv[0] === SHORT_COMMAND
  const p = parse(short ? argv.slice(1) : argv)
  const bad = "bad" in p
  const said: Said = bad ? { words: [], has: (o) => o === "--json" && argv.includes(o), value: () => undefined, values: () => [] } : p
  const at = { platform: io.platform, home: io.home, env: io.env, ...(process.getuid ? { uid: process.getuid() } : {}) }
  const state = said.value("--state")
  const pl = whereabouts(said.has("--beside") ? usualState(at, true) : state === undefined ? stateFor(at) : stateFor({ ...at, env: { ...at.env, NEBRIO_STATE: state } }), at)
  const c = new Ctx(pl.beside && !said.has("--json") ? callingItself(io) : io, said, pl)
  if (bad) return c.usage(`${p.bad} See \`nebrio help${p.command !== undefined && Object.hasOwn(HELP, p.command) ? ` ${p.command}` : ""}\`.`, WRONG[p.command ?? ""] ?? EXIT.usage)

  if (said.has("--beside") && state !== undefined) return c.usage("`--beside` names a state folder already; say one of the two, `--beside` or `--state <folder>`.")
  const [cmd, topic] = said.words
  const known = cmd !== undefined && Object.hasOwn(COMMANDS, cmd)
  if (cmd === "help" || said.has("--help") || (cmd === undefined && !short)) {
    const about = cmd === "help" ? (topic ?? "") : (cmd ?? (short ? SHORT_COMMAND : ""))
    if (!Object.hasOwn(HELP, about)) return c.usage(`There is no command '${about}'. See \`nebrio help\`.`)
    c.io.out(`${HELP[about]}\n`)
    return EXIT.ok
  }
  if (short && !known && said.words.length < 2) return runShort(c)
  return known ? COMMANDS[cmd!]!(c) : c.usage(`There is no command '${cmd}'. See \`nebrio help\`.`)
}
