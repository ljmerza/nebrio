/**
 * `nebrio run`: finds the agents, looks at the machine, works out how this program is installed, and runs the server until it is told to end. The
 * service and a container's main process are this; `nebrio setup` starts it by itself where neither is.
 */
import fs from "node:fs"
import path from "node:path"
import { realDocker } from "../../box/src/ports.ts"
import { detectInstall, type Installation } from "../../upkeep/src/index.ts"
import { CLOSE } from "../../way-in/src/index.ts"
import { findAgent, onThePathOf, foundWords } from "./agents-found.ts"
import { machineLook } from "./host.ts"
import { detectMachine } from "./machine.ts"
import { EXIT } from "./numbers.ts"
import { versionsAround, whereabouts, PROGRAM_FOLDER, programVersion } from "./whereabouts.ts"
import { startServer, type ServerOptions } from "./server.ts"
import { restartArgv } from "./service.ts"
import { putSourcedFile, shellState, sourcedFile } from "./shell-line.ts"

export interface RunOptions {
  state: string
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  out(s: string): void
  err(s: string): void
  /** What tests put in place of what was found here. */
  instead?: Partial<ServerOptions>
}

/** How this program can be replaced by a newer one. */
export function installation(o: Pick<RunOptions, "env" | "platform"> & { beside?: boolean }, programFolder = PROGRAM_FOLDER, version = programVersion()): Installation {
  const root = versionsAround(programFolder, version)
  const i = detectInstall({ root: root ?? programFolder, version, restart: restartArgv(o.platform, process.getuid?.() ?? 0, o), platform: o.platform, env: o.env, arch: process.arch })
  // Without a folder for each version there is nothing to put a newer one beside: it is a working copy.
  if (root !== null || i.kind !== "service") return i
  return { kind: "unavailable", version, why: "source_checkout", howToUpdate: "Bring this working copy up to date the way it came, then run nebrio setup." }
}

/** Runs the server until SIGTERM, SIGINT or the owner's `stop`; the exit code. */
export async function runForeground(o: RunOptions): Promise<number> {
  const where = { home: o.home, env: o.env, platform: o.platform }
  const claude = o.instead?.programs ? null : findAgent("claude", where)
  const codex = o.instead?.programs ? null : findAgent("codex", where)
  const uid = process.getuid?.()
  const pl = whereabouts(o.state, { ...where, ...(uid !== undefined ? { uid } : {}) })
  if (pl.tooLong) o.err(`The folder ${pl.runtime} has too long a name for sockets. Name a shorter one with XDG_RUNTIME_DIR.\n`)
  const version = programVersion()
  const tools = Object.fromEntries((["gh", "git", "glab"] as const).flatMap((t) => { const at = onThePathOf(t, o.env); return at === null ? [] : [[t, at]] }))
  const r = await startServer({
    state: o.state,
    ...where,
    ...(uid !== undefined ? { uid } : {}),
    machine: detectMachine(machineLook(o)),
    programs: { claude: claude?.found ? { command: claude.path } : null, codex: codex?.found ? { command: codex.path } : null },
    ...(claude && codex ? { agentWords: { claude: foundWords("claude", claude), codex: foundWords("codex", codex) } } : {}),
    claudeConfigDir: o.env.CLAUDE_CONFIG_DIR || path.join(o.home, ".claude"),
    codexHome: o.env.CODEX_HOME || path.join(o.home, ".codex"),
    tools,
    version,
    install: installation({ ...o, beside: pl.beside === true }),
    docker: realDocker(),
    serverFolders: [versionsAround(PROGRAM_FOLDER, version) ?? PROGRAM_FOLDER],
    ...o.instead,
  })
  if (!r.ok) {
    o.err(`${r.says}\n`)
    return EXIT.failed
  }
  const s = r.server
  // What the shell line reads names this program and the agents by their places, and both move with updates.
  try {
    const sp = { home: o.home, env: o.env, lies: pl, agents: { ...(claude?.found ? { claude: claude.path } : {}), ...(codex?.found ? { codex: codex.path } : {}) }, node: process.execPath, now: Date.now }
    if ((claude?.found || codex?.found) && fs.existsSync(sourcedFile(o.state)) && shellState(sp).some((f) => f.state === "on")) putSourcedFile(sp)
  } catch {
    o.err("The shell line's file couldn't be brought up to date; `nebrio shell on` does it.\n")
  }
  for (const n of s.notices.list()) o.out(`${n.words}\n`)
  s.notices.onNotice((n) => o.out(`${n.words}\n`))
  const st = s.status()
  o.out(`Nebrio ${version} runs, with its state in ${o.state}${st.wayIn.kind === "on" ? `; phones reach it on port ${st.wayIn.port}` : ""}.\n`)
  const stop = (): void => void s.stop(CLOSE.restarting)
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(signal, stop)
  await s.stopped
  return EXIT.ok
}
