/**
 * `nebrio setup` (PROTOCOL §10.7, §11.10; DESIGN §10.11): from an unpacked release to a server that runs and has a device. It goes through a short
 * list, each step looking first and doing only what is missing, so a second run mends and else changes nothing. What it puts outside the state folder
 * is written down in `installed.json` for `nebrio uninstall`.
 *
 * Where the older Nebrio is, it says so first and takes its place only after a yes, with a yes of its own for what is open in its terminals. When this
 * program's server doesn't come to run after that, what was newly put in goes again and the older one is put back and runs.
 *
 * With `--beside` (`lies.beside`) it takes nobody's place: state, program, service, command and ports are its own, and the agents' settings and the
 * shell's start files, of which there is one each, are left to the Nebrio that is there.
 */
import fs from "node:fs"
import path from "node:path"
import { compareVersions } from "../../upkeep/src/versions.ts"
import { NOT_THE_MAKERS } from "../../way-in/src/index.ts"
import { keptRow, LAST_PORT, portsOf, readRow, rowAt, ROWS, writeRow, type PortRow } from "./port-row.ts"
import type { Host } from "./host.ts"
import { forget, noteLeft, readInstalled, readNotes, remember } from "./installed.ts"
import { COMMAND, COMMAND_BESIDE, commandName, SHORT_COMMAND, STATE_VARIABLE } from "./names.ts"
import { EXIT, OWNER_ANSWER_MS, START_WAIT_MS, BETWEEN_LOOKS_MS, inMinutes, UPDATE_WAIT_MS } from "./numbers.ts"
import { leavesSessions, linkOnTheWay, lookForOlder, OLDER_PORTS, olderProgramPath, olderWords, sessionsWords, takeOlderOut, toTakeOut, type OlderInputs, type OlderLook, type PutBack } from "./older-program.ts"
import { HOOKS_ARE_THE_OTHERS, ownInSettings } from "./own-settings.ts"
import { command } from "./owner-client.ts"
import { versionsAround, whatToLaunch, usualState, programVersion, versionsFolder, type Whereabouts } from "./whereabouts.ts"
import type { RefusedCause } from "./refused.ts"
import { afterSignOut, isOurs, managerOf, NO_SERVICE, service, servicePath, serviceText, withoutPath, type ServiceInputs } from "./service.ts"
import { putSourcedFile, shellOn, shellState, type ShellPlaces } from "./shell-line.ts"

export interface Where {
  home: string
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  lies: Whereabouts
  host: Host
}

export interface SetupInputs extends Where {
  /** Asks yes or no; absent when nobody is there to answer, or `--yes` or `--no-input` was given: then the default holds. */
  ask?: (question: string) => Promise<boolean>
  /** Shows the pairing code and waits; absent where nobody would see it. */
  pair?: () => Promise<number>
  /** `--yes`: the older program may be replaced, but nothing left behind in its terminals. */
  yes?: boolean
  /** `--leave-older-sessions`: that too. */
  leaveOlderSessions?: boolean
  /** `--port <first>`: the first of the three this server is to have. */
  port?: number
  /** What is to be read before a question, line by line. */
  tell?: (line: string) => void
  step?: (s: Step) => void
  waitMs?: number
}

export interface Step {
  what: "command" | "hooks" | "older_program" | "pairing" | "program" | "server" | "service" | "shell_line" | "sign_in" | "state" | "state_folder"
  did: "already" | "done" | "failed" | "left" | "none" | "removed"
  says: string
}
export type Say = (what: Step["what"], did: Step["did"], says: string) => void

export interface Outcome {
  ok: boolean
  exitCode: number
  steps: Step[]
  /** Nothing was begun, and why. */
  refused?: { cause: RefusedCause; says: string }
}

export function lstat(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p)
  } catch {
    return null
  }
}

/** Why something couldn't be done to a file, in words. */
export function why(e: unknown): string {
  const c = (e as NodeJS.ErrnoException).code
  return c === "EACCES" || c === "EPERM" || c === "EROFS" ? "it may not be written" : c === "ENOSPC" ? "the disk is full" : (c ?? "it couldn't be done")
}

/** Beside another Nebrio one name only: the short one is that one's too. */
export const commandLinks = (home: string, beside?: boolean): string[] => (beside ? [COMMAND_BESIDE] : [COMMAND, SHORT_COMMAND]).map((c) => path.join(home, ".local", "bin", c))
export const claudeFolder = (o: Pick<Where, "env" | "home">): string => o.env.CLAUDE_CONFIG_DIR || path.join(o.home, ".claude")

export const isRunning = async (p: Whereabouts): Promise<boolean> => {
  const r = await command(p.commandSocket, { cmd: "status" }, OWNER_ANSWER_MS)
  return r.kind === "answer" && r.answer.ok === true
}

export async function waitFor(f: () => Promise<boolean>, ms: number): Promise<boolean> {
  for (const until = Date.now() + ms; ; ) {
    if (await f()) return true
    if (Date.now() >= until) return false
    await new Promise((r) => setTimeout(r, BETWEEN_LOOKS_MS))
  }
}

export function shellPlaces(o: Pick<Where, "env" | "home" | "host" | "lies">): ShellPlaces {
  const a = o.host.agents()
  return {
    home: o.home,
    env: o.env,
    lies: o.lies,
    agents: { ...(a.claude.found ? { claude: a.claude.path } : {}), ...(a.codex.found ? { codex: a.codex.path } : {}) },
    node: o.host.node,
    now: () => o.host.now(),
  }
}

export const olderInputs = (o: Where): OlderInputs => ({ home: o.home, env: o.env, platform: o.platform, settingsFile: path.join(claudeFolder(o), "settings.json"), older: o.host.older })

/** Whether a link is one `setup` made: it leads to a launcher in this program's own folder, or is written down as such. */
export function ownLink(o: Pick<Where, "home" | "lies" | "platform">, link: string): boolean {
  let to: string
  try {
    to = path.resolve(path.dirname(link), fs.readlinkSync(link))
  } catch {
    return false
  }
  if (path.basename(to) !== COMMAND) return false
  if (to.startsWith(`${versionsFolder(o, o.lies.beside)}/`)) return true
  const r = readInstalled(o.lies.state)
  return r.state === "ok" && r.items.some((i) => i.kind === "path_link" && i.path === link)
}

/** A copy somebody works on, or one that a package put there: it runs where it is. */
function runsInPlace(folder: string): boolean {
  if ([folder, path.dirname(folder)].some((d) => fs.existsSync(path.join(d, ".git"))) || fs.existsSync(path.join(folder, "test"))) return true
  const s = lstat(folder)
  return s === null || (process.getuid !== undefined && s.uid !== process.getuid())
}

/** What this run put in that wasn't there, to be taken away again when it fails after the older program made room. */
interface Made {
  service: ServiceInputs | null
  links: string[]
  folders: string[]
  /** Which version was the current one, where this run made another that. */
  current: { link: string; to: string } | null
  /** This program's server ran: from here on nothing is put back any more. */
  runs: boolean
}

/** Makes a folder and those above it, and writes down each one made, for `uninstall`, which looks whether anything has come into it since. */
function makeFolder(state: string, dir: string, now: number, made: Made): void {
  const missing: string[] = []
  for (let d = dir; !fs.existsSync(d) && d !== path.dirname(d); d = path.dirname(d)) missing.unshift(d)
  for (const d of missing) {
    fs.mkdirSync(d, { mode: 0o755 })
    made.folders.push(d)
    remember(state, { kind: "folder", path: d }, now)
  }
}

export async function setup(o: SetupInputs): Promise<Outcome> {
  const { state } = o.lies
  const steps: Step[] = []
  const say: Say = (what, did, says) => {
    const s = { what, did, says }
    steps.push(s)
    o.step?.(s)
  }
  const end = (ok: boolean): Outcome => ({ ok, exitCode: ok ? EXIT.ok : EXIT.failed, steps })
  const refuse = (exitCode: number, says: string, cause: RefusedCause = "needs_yes"): Outcome => ({ ok: false, exitCode, steps, refused: { cause, says } })

  const me = o.host.service([])
  if (me.uid === 0 && !me.inContainer) return refuse(EXIT.failed, "Set up from your own account: root would get a server of its own, with rights over the whole computer. Everything is as it was.", "other")
  const running = await runningNow(o.lies)
  if (running && compareVersions(running.version, o.host.version) > 0) return refuse(EXIT.failed, `Nebrio ${running.version} runs here and is newer than this ${o.host.version}. Everything is as it was.`, "other")
  const chosen = await chooseRow(o)
  if ("says" in chosen) return refuse(EXIT.failed, `${chosen.says} Everything is as it was.`, "other")

  o.tell?.(NOT_THE_MAKERS)

  // ---- the older program: said first, and nothing is changed without a yes
  const older = olderInputs(o)
  const look = await lookForOlder(older, o.lies.beside)
  const takes = !o.lies.beside && toTakeOut(look)
  if (o.lies.beside) for (const l of besideWords(o, look, chosen.row)) o.tell?.(l)
  else if (look.report.found) for (const l of olderWords(look, o, chosen.row)) o.tell?.(l)
  if (takes) {
    const leaves = leavesSessions(look)
    const asks = !o.yes && o.ask !== undefined
    if (!o.yes && !asks) return refuse(EXIT.usage, `An older Nebrio is on this computer. \`nebrio setup --look\` says what taking its place changes; then run \`nebrio setup --yes${leaves ? " --leave-older-sessions" : ""}\`. Everything is as it was.`)
    if (leaves && !o.leaveOlderSessions && !asks) return refuse(EXIT.usage, `${sessionsWords(look.report)} End them, or leave them behind with \`nebrio setup --yes --leave-older-sessions\`. Everything is as it was.`)
    if (asks && !(await o.ask!("Take the older Nebrio's place now? [y/N] "))) return refuse(EXIT.failed, "The older Nebrio stays. Everything is as it was.")
    if (leaves && !o.leaveOlderSessions && !(await o.ask!(`${sessionsWords(look.report)} Leave them behind? [y/N] `))) return refuse(EXIT.failed, "The older Nebrio stays, and its sessions with it. Everything is as it was.")
  }

  if (chosen.from && running) o.tell?.(`The server moves from port ${chosen.from.apps} to ${chosen.row.apps}. Devices that are connected now hear of it; one that isn't has to be paired again.`)

  const made: Made = { service: null, links: [], folders: [], current: null, runs: false }
  let undo: (() => Promise<PutBack>) | null = null
  const makeRoom = async (): Promise<boolean> => {
    const now = o.host.now()
    if (takes) {
      const t = await takeOlderOut(older, look, state, now)
      if (!t.ok) {
        say("older_program", "failed", `The older Nebrio couldn't be taken out: ${t.says}. ${backWords(t.back, look)}`)
        return false
      }
      undo = t.undo
      say("older_program", "removed", `The older Nebrio is out; each piece is kept in ${olderProgramPath(state)}.`)
    }
    if (!o.lies.beside) for (const l of look.left) say("older_program", "left", l)
    return true
  }
  let r: Outcome
  try {
    r = await install(o, chosen, running, steps, say, end, made, makeRoom)
  } catch (e) {
    say("server", "failed", `Setup stopped: ${why(e)}.`)
    r = end(false)
  }
  if (undo && !made.runs) {
    const kept = await takeAway(o, made)
    const back = await (undo as () => Promise<PutBack>)()
    say("older_program", "failed", [...kept, backWords(back, look)].join(" "))
    return end(false)
  }
  return r
}

/** What `--beside` makes and what it leaves, before it does. */
export function besideWords(o: Pick<Where, "home" | "lies" | "platform">, look: OlderLook, row: PortRow | null): string[] {
  return [
    look.report.found ? `The older Nebrio${look.report.version ? ` (${look.report.version})` : ""} on this computer keeps running as it does: nothing of it is changed or read.` : "This server gets places of its own, so that another Nebrio can stand beside it.",
    "Only this is put in:",
    `  its state, in ${o.lies.state}`,
    `  its program, in ${versionsFolder(o, true)}`,
    `  the command ${commandName(true)}, which does all that \`${COMMAND}\` does, for this server`,
    ...(row ? [`  a service of its own, on the ports ${row.apps} (apps), ${row.webLinks} (web links) and ${row.hooks} (this computer alone)`] : []),
    `${HOOKS_ARE_THE_OTHERS} \`${commandName(true)} uninstall\` ends the trial.`,
  ]
}

const backWords = (b: PutBack, l: OlderLook): string => (b.ok ? `Everything of the older Nebrio is back as it was${l.report.running ? ", and it runs" : ""}.` : b.says.join(" "))

/** Takes away what this run newly put in, so that the older program finds its places free. The program's own folder and the state folder stay. */
async function takeAway(o: SetupInputs, made: Made): Promise<string[]> {
  const { state } = o.lies
  const says: string[] = []
  if (made.service) {
    const file = servicePath(made.service)
    const r = await service("remove", made.service).catch(() => null)
    if (lstat(file)) says.push(`${file} couldn't be removed.`)
    else {
      forget(state, "service", file)
      if (r?.ok === false && r.code === "failed") says.push(r.says)
    }
  }
  for (const link of made.links) {
    try {
      fs.rmSync(link, { force: true })
      forget(state, "path_link", link)
    } catch {
      says.push(`${link} couldn't be removed.`)
    }
  }
  for (const d of made.folders.sort((a, b) => b.length - a.length)) {
    try {
      fs.rmdirSync(d)
      forget(state, "folder", d)
    } catch {
      /* something is in it: it stays, and stays written down */
    }
  }
  return says
}

async function install(o: SetupInputs, chosen: Chosen, running: RunningNow | null, steps: Step[], say: Say, end: (ok: boolean) => Outcome, made: Made, makeRoom: () => Promise<boolean>): Promise<Outcome> {
  const { lies, host } = o
  const { state } = lies

  // ---- the state folder: first, as what is put in is written down there
  try {
    const s = lstat(state)
    if (s && (!s.isDirectory() || (process.getuid && s.uid !== process.getuid()))) {
      say("state_folder", "failed", `${state} ${s.isSymbolicLink() ? "is a link, and Nebrio writes through none" : s.isDirectory() ? "belongs to another user" : "isn't a folder"}. Move it away, or name another one with ${STATE_VARIABLE}, then run \`nebrio setup\` again.`)
      return end(false)
    }
    if (!s) fs.mkdirSync(state, { recursive: true, mode: 0o700 })
    if (!s || (s.mode & 0o077) !== 0) {
      fs.chmodSync(state, 0o700)
      say("state_folder", "done", `${s ? "Closed to other users" : "Made"}: ${state}`)
    } else say("state_folder", "already", `The state folder is there: ${state}`)
  } catch (e) {
    say("state_folder", "failed", `${state} couldn't be made: ${why(e)}.`)
    return end(false)
  }

  if (!(await makeRoom())) return end(false)

  // ---- the program, where it belongs
  let folder = host.programFolder
  let version = host.version
  let switched = false
  const own = versionsAround(folder, version)
  if (own !== null && (!lies.beside || own === versionsFolder(o, true))) say("program", "already", `Nebrio ${version} is installed in ${own}`)
  else if (host.service([]).inContainer || runsInPlace(folder)) say("program", "already", `Nebrio ${version} runs where it is, in ${folder}`)
  else {
    const root = versionsFolder(o, lies.beside)
    const target = path.join(root, version)
    const partial = path.join(root, `.${version}.partial-${process.pid}`)
    const link = linkOnTheWay(o.home, root)
    if (link) {
      say("program", "failed", `${link} is a link, and Nebrio writes through none. Move it away, then run \`nebrio setup\` again.`)
      return end(false)
    }
    try {
      const was = currentVersion(root)
      if (was && compareVersions(was, version) > 0) {
        say("program", "left", `Nebrio ${was} is installed already and is newer than this ${version}; it stays.`)
        version = was
      } else {
        makeFolder(state, root, host.now(), made)
        const there = programVersion(target) === version && fs.existsSync(path.join(target, COMMAND))
        if (!there) {
          fs.rmSync(partial, { recursive: true, force: true })
          fs.cpSync(folder, partial, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
          fs.rmSync(target, { recursive: true, force: true })
          fs.renameSync(partial, target)
        }
        // Out of another's folder the Node that lies there comes along: with that Nebrio it may go one day.
        const node = path.join(path.dirname(folder), "node")
        if (own !== null && lstat(node)?.isDirectory() && !lstat(path.join(root, "node"))) fs.cpSync(node, path.join(root, "node"), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
        if (was !== version) {
          pointTo(path.join(root, "current"), version)
          switched = true
          if (was) made.current = { link: path.join(root, "current"), to: was }
        }
        say("program", there && !switched ? "already" : "done", `Nebrio ${version} is installed in ${root}`)
      }
      folder = path.join(root, version)
    } catch (e) {
      fs.rmSync(partial, { recursive: true, force: true })
      say("program", "failed", `The program couldn't be put into ${root}: ${why(e)}. Nothing else was changed.`)
      return end(false)
    }
  }
  const launcher = whatToLaunch(folder, version)
  remember(state, { kind: "folder", path: versionsAround(folder, version) ?? folder }, host.now())

  if (!(await takePorts(o, chosen, running, say))) return end(false)

  putCommands(o, launcher, say, made)

  if (!(await serverRuns(o, { launcher, folder, version, row: chosen.row, was: running, again: switched || chosen.from !== null }, say, made))) return end(false)
  made.runs = true

  await offerShellLine(o, say)
  await offerHooks(o, say)

  // ---- a device
  const way = await command(lies.wayInSocket, { cmd: "status" }, OWNER_ANSWER_MS)
  const devices = way.kind === "answer" && typeof way.answer.devices === "number" ? way.answer.devices : null
  if (devices !== null && devices > 0) say("pairing", "already", `${devices} ${devices === 1 ? "device is" : "devices are"} paired.`)
  else if (devices === 0 && o.pair) {
    const code = await o.pair()
    say("pairing", code === EXIT.ok ? "done" : "left", code === EXIT.ok ? "`nebrio devices` lists what is paired." : "No device was paired; `nebrio pair` shows a new code.")
  } else say("pairing", "left", "No device is paired yet; `nebrio pair` shows a code for one.")
  return end(!steps.some((s) => s.did === "failed"))
}

/** The link leads elsewhere from one moment to the next: it is never missing. */
function pointTo(link: string, to: string): void {
  const next = `${path.dirname(link)}/.${path.basename(link)}.next-${process.pid}`
  fs.rmSync(next, { force: true })
  fs.symlinkSync(to, next)
  fs.renameSync(next, link)
}

/** The command's links, its name and the short one. What is there and isn't ours stays. */
function putCommands(o: SetupInputs, launcher: string, say: Say, made: Made): void {
  const { state } = o.lies
  // A package puts its commands where the system keeps them.
  if (!o.lies.beside && (o.env.PATH ?? "").split(path.delimiter).some((d) => { try { return path.isAbsolute(d) && d !== path.join(o.home, ".local", "bin") && fs.realpathSync(path.join(d, COMMAND)) === fs.realpathSync(launcher) } catch { return false } })) {
    say("command", "already", `The command is \`${COMMAND}\`, and \`${SHORT_COMMAND}\` for short.`)
    return
  }
  const already: string[] = []
  const main = commandName(o.lies.beside)
  for (const link of commandLinks(o.home, o.lies.beside)) {
    const name = path.basename(link)
    try {
      const s = lstat(link)
      const through = linkOnTheWay(o.home, path.dirname(link))
      const other = s || name === main ? undefined : otherOnPath(name, path.dirname(link), o.env)
      if (through) say("command", "left", `${through} is a link, and Nebrio writes through none, so ${link} isn't made. The command is ${launcher}`)
      else if (other) say("command", "left", `${other} is another program of that name, so ${link} isn't made; \`${COMMAND}\` does the same.`)
      else if (!s) {
        makeFolder(state, path.dirname(link), o.host.now(), made)
        remember(state, { kind: "path_link", path: link }, o.host.now())
        fs.symlinkSync(launcher, link)
        made.links.push(link)
        const onPath = name !== main || (o.env.PATH ?? "").split(path.delimiter).includes(path.dirname(link))
        say("command", "done", `${name === main ? "The command is" : "The short command is"} ${link}${onPath ? "" : `; type that in full until your shell looks in ${path.dirname(link)} (a PATH line in its start file does it, a new login may)`}`)
      } else if (s.isSymbolicLink() && fs.readlinkSync(link) === launcher) already.push(link)
      else if (s.isSymbolicLink() && ownLink(o, link)) {
        fs.rmSync(link)
        fs.symlinkSync(launcher, link)
        remember(state, { kind: "path_link", path: link }, o.host.now())
        say("command", "done", `${link} now leads to ${launcher}`)
      } else say("command", "left", `${link} is something else already, so it stays; this program's command is ${launcher}`)
    } catch (e) {
      say("command", "failed", `${link} couldn't be made: ${why(e)}. The command is ${launcher}`)
    }
  }
  if (already.length > 0) say("command", "already", `The command is ${already.join(", ")}`)
}

// ---- the ports (PROTOCOL §11.10)

interface Chosen {
  row: PortRow
  /** The row this server had, where `--port` names another. */
  from: PortRow | null
}

/** The row this server has or is to have: once taken it stays, unless `--port` names another. Changes nothing. */
export async function chooseRow(o: Where & { port?: number }): Promise<Chosen | { says: string }> {
  const beside = o.lies.beside === true
  const kept = keptRow(o.lies.state, beside ? null : claudeFolder(o))
  // The person's other server may be stopped just now, and still comes back to its ports.
  const other = readRow(usualState(o, !beside))
  const others = [...(other.state === "ok" && o.lies.state !== usualState(o, !beside) ? portsOf(other.row) : []), ...(beside ? OLDER_PORTS : [])]
  const free = async (row: PortRow): Promise<number | null> => {
    for (const p of portsOf(row)) if (!(kept && portsOf(kept).includes(p)) && (others.includes(p) || !(await o.host.portFree(p)))) return p
    return null
  }
  if (o.port !== undefined) {
    const row = rowAt(o.port)
    if (kept && JSON.stringify(portsOf(kept)) === JSON.stringify(portsOf(row))) return { row: kept, from: null }
    const taken = await free(row)
    if (taken !== null) return { says: `Port ${taken} is ${others.includes(taken) ? "your other Nebrio's" : `in use${await heldBy(o.host, taken)}`}. Name another first port with --port; this server needs that one and the two after it.` }
    return { row, from: kept }
  }
  if (kept) return { row: kept, from: null }
  for (const row of ROWS) if ((await free(row)) === null) return { row, from: null }
  return { says: `None of the ${ROWS.length} rows of three ports from ${ROWS[0]!.apps} to ${LAST_PORT} is free. Name the first of three free ones: nebrio setup --port <first>.` }
}
export const heldBy = async (host: Host, port: number): Promise<string> => {
  const who = await host.portHolder(port).catch(() => null)
  return who === null ? "" : ` by ${who}`
}

/** Writes the row down; a server that runs goes over to its new one while its devices are connected, so that they hear of it. */
async function takePorts(o: SetupInputs, { row, from }: Chosen, running: RunningNow | null, say: Say): Promise<boolean> {
  const { lies, host } = o
  if (from && running) {
    const r = await command(lies.wayInSocket, { cmd: "port", port: row.apps }, OWNER_ANSWER_MS)
    if (r.kind !== "answer" || r.answer.ok !== true) {
      say("server", "failed", `The server couldn't move to port ${row.apps}${r.kind === "answer" && r.answer.says ? `: ${String(r.answer.says)}` : "."} It stays on ${from.apps}.`)
      return false
    }
  }
  try {
    writeRow(lies.state, row, host.now())
    return true
  } catch (e) {
    say("server", "failed", `This server's ports couldn't be written down: ${why(e)}.`)
    return false
  }
}

// ---- the server

export interface RunningNow {
  version: string
  /** The folder of the program that runs; a server that doesn't say it is of another program. */
  folder: string | null
}
export async function runningNow(p: Whereabouts): Promise<RunningNow | null> {
  const r = await command(p.commandSocket, { cmd: "status" }, OWNER_ANSWER_MS)
  if (r.kind !== "answer" || r.answer.ok !== true) return null
  const s = r.answer.status as { version?: unknown; programFolder?: unknown } | undefined
  return { version: typeof s?.version === "string" ? s.version : "0.0.0", folder: typeof s?.programFolder === "string" ? s.programFolder : null }
}
export const realOf = (p: string): string => {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}

interface Wanted {
  launcher: string
  folder: string
  version: string
  row: PortRow
  /** The server that ran when this began. */
  was: RunningNow | null
  /** One that runs is started again, for its new version or its ports. */
  again: boolean
}

/**
 * The service, and the server running: by the service, by itself where nothing keeps services, or by the container. One of another version or from
 * another folder is ended and this one started; when that shows no life, the one before is put back.
 */
async function serverRuns(o: SetupInputs, w: Wanted, say: Say, made: Made): Promise<boolean> {
  const { lies, host } = o
  const { state } = lies
  const { launcher, was } = w
  const i = host.service([launcher])
  const manager = await managerOf(i)
  const other = was !== null && (was.version !== w.version || (was.folder !== null && realOf(was.folder) !== realOf(w.folder)) || was.folder === null)
  const waitMs = o.waitMs ?? (other ? UPDATE_WAIT_MS : START_WAIT_MS)
  const answers = (): Promise<boolean> => waitFor(async () => (await runningNow(lies))?.version === w.version, waitMs)
  const ended = async (): Promise<boolean> => {
    await command(lies.commandSocket, { cmd: "stop" }, OWNER_ANSWER_MS)
    return waitFor(async () => !(await isRunning(lies)), waitMs)
  }
  let putBack: (() => Promise<void>) | null = null
  /** The one before by itself, as it ran: from its own folder. */
  const alone = async (end: () => void): Promise<void> => {
    end()
    await ended()
    if (was?.folder) host.startAlone([path.join(was.folder, COMMAND)])
  }

  if (manager === "container" || manager === "none") {
    say("service", "left", manager === "container" ? NO_SERVICE.container : NO_SERVICE.none)
    if (manager === "container") {
      if (!was) {
        say("server", "failed", "The server isn't running. Start it with `nebrio run`; then `nebrio pair` shows a code for a phone.")
        return false
      }
      if (w.again) say("server", "left", "Start the container again: until then the server has its old ports for web links and hooks.")
    } else if (!was || other || w.again) {
      if (was && !(await ended())) {
        say("server", "failed", "The server that runs doesn't end. End it with `nebrio stop`, then run `nebrio setup` again.")
        return false
      }
      const end = host.startAlone([launcher])
      if (other) putBack = () => alone(end)
    }
  } else {
    const file = servicePath(i)
    let there: string | null = null
    try {
      there = lstat(file) ? fs.readFileSync(file, "utf8") : null
    } catch {
      there = ""
    }
    const through = linkOnTheWay(o.home, file)
    if (through) {
      say("service", "failed", `${through} is a link, and Nebrio writes through none. Move it away, then run \`nebrio setup\` again.`)
      return false
    }
    if (there !== null && !isOurs(i, there)) {
      say("service", "failed", `${file} is there and isn't Nebrio's. Move it away, then run \`nebrio setup\` again.`)
      return false
    }
    if (there === null && was && !(other && (await ended()))) {
      say("service", "failed", "The server runs already, but not as a service. Stop it with `nebrio stop` (sessions go on), then run `nebrio setup` again.")
      return false
    }
    if (other) {
      putBack = async () => {
        if (there !== null) await service("install", i, there)
        else {
          await service("remove", i)
          forget(state, "service", file)
          await alone(() => {})
        }
        if (there !== null) await service("restart", i)
      }
    }
    if (there === null || withoutPath(there) !== withoutPath(serviceText(i))) {
      makeFolder(state, path.dirname(file), host.now(), made)
      remember(state, { kind: "service", path: file }, host.now())
      if (there === null) made.service = i
      const r = await service("install", i)
      if (!r.ok && !putBack) {
        say("service", "failed", `${r.says} \`nebrio doctor\` says more.`)
        return false
      }
      // One that ran goes on with its old file until it is started again.
      if (was && there !== null && manager === "systemd") await service("restart", i)
      if (r.ok) say("service", "done", `${r.says}${manager === "systemd" ? ` ${await afterSignOut(i)}` : ""}`)
    } else {
      remember(state, { kind: "service", path: file }, host.now())
      if (!was || other || w.again) {
        const r = await service(was ? "restart" : "start", i)
        if (!r.ok && !putBack) {
          say("service", "failed", `${r.says} \`nebrio logs\` may say why.`)
          return false
        }
        if (r.ok) say("service", "done", r.says)
      } else say("service", "already", "The service is installed and running.")
    }
  }
  if (!(await answers())) {
    if (!putBack || !was) {
      say("server", "failed", "The server was started and doesn't answer yet: it may still be starting. `nebrio status` says when it runs, `nebrio logs` and `nebrio doctor` what is wrong.")
      return false
    }
    if (made.current) {
      pointTo(made.current.link, made.current.to)
    }
    await putBack().catch(() => {})
    const back = await waitFor(async () => (await runningNow(lies))?.version === was.version, waitMs)
    say("server", "failed", `Nebrio ${w.version} showed no life within ${inMinutes(UPDATE_WAIT_MS)} minutes. ${back ? `Nebrio ${was.version} is back and runs` : `Nebrio ${was.version} was put back and doesn't answer yet`}. \`nebrio logs\` may say why.`)
    return false
  }
  if (other) say("server", "done", `Nebrio ${w.version} runs now, in place of ${was!.version}. Sessions went on.`)
  say("server", "already", `The server is running, on the ports ${w.row.apps}, ${w.row.webLinks} and ${w.row.hooks}. A firewall has to let ${w.row.apps} (apps) and ${w.row.webLinks} (web links) through.`)
  return true
}

/** Said no to: written down, so that it is asked once. */
const NOT_WANTED = "not wanted when setup asked"

async function offerShellLine(o: SetupInputs, say: Say): Promise<void> {
  const { state } = o.lies
  if (o.lies.beside) return say("shell_line", "none", "Your shell's start files were left alone.")
  const sp = shellPlaces(o)
  const files = shellState(sp)
  const asked = files.some((f) => readNotes(state).leftBehind.some((x) => x.path === f.file && x.why === NOT_WANTED))
  if (files.some((f) => f.state === "on")) {
    // What it reads names this program and the agents where they were found: put right when they moved.
    say("shell_line", putSourcedFile(sp).changed ? "done" : "already", "The shell line is on.")
  } else if (o.ask && !asked && files.every((f) => f.state === "off") && (sp.agents.claude || sp.agents.codex)) {
    const yes = await o.ask("When you type claude or codex in your own shell, shall your phone be able to answer and write there too?\nFor that a few marked lines go into your shell's start file. `nebrio shell off` removes them. [y/N] ")
    if (yes) {
      const r = shellOn(sp)
      const bad = r.files.some((f) => f.did === "failed")
      say("shell_line", bad ? "failed" : "done", bad ? "The shell line couldn't be put into every start file; `nebrio shell on` tries again." : "The shell line is on, for shells you open from now on.")
    } else {
      for (const f of files) noteLeft(state, f.file, NOT_WANTED, o.host.now())
      say("shell_line", "left", "The shell line stays off; `nebrio shell on` puts it in later.")
    }
  } else say("shell_line", "left", "The shell line is off; `nebrio shell on` puts it in.")
}

async function offerHooks(o: SetupInputs, say: Say): Promise<void> {
  const { state } = o.lies
  if (o.lies.beside) return say("hooks", "none", "No hooks were put into Claude Code's settings.")
  const file = path.join(claudeFolder(o), "settings.json")
  const now = await ownInSettings(file)
  if (now && now.hooks > 0) say("hooks", "already", "Nebrio's hooks are in Claude Code's settings.")
  else if (o.ask && now && !readNotes(state).leftBehind.some((x) => x.path === file && x.why === NOT_WANTED)) {
    const yes = await o.ask("When Claude Code has a question and you started it here, shall your phone get it as well?\nFor that Nebrio's hooks go into Claude Code's settings. See them first with `nebrio hooks show`, remove them with `nebrio hooks off`. [y/N] ")
    if (yes) {
      const r = await command(o.lies.commandSocket, { cmd: "hooks", do: "on", yes: true })
      const ok = r.kind === "answer" && r.answer.ok === true
      say("hooks", ok ? "done" : "failed", ok ? "Nebrio's hooks are in Claude Code's settings." : `The hooks couldn't be put in${r.kind === "answer" && r.answer.says ? `: ${String(r.answer.says)}` : "; `nebrio hooks on` tries again."}`)
    } else {
      noteLeft(state, file, NOT_WANTED, o.host.now())
      say("hooks", "left", "The hooks stay out; `nebrio hooks on` puts them in later.")
    }
  } else say("hooks", "left", now ? "Nebrio's hooks aren't in Claude Code's settings; `nebrio hooks on` puts them in." : `${file} can't be read as settings, so no hooks are put in.`)
}

/** Another program of this name, elsewhere on the PATH. */
function otherOnPath(name: string, own: string, env: NodeJS.ProcessEnv): string | undefined {
  return (env.PATH ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d) && path.resolve(d) !== path.resolve(own)).map((d) => path.join(d, name)).find((p) => {
    try {
      fs.accessSync(p, fs.constants.X_OK)
      return fs.statSync(p).isFile()
    } catch {
      return false
    }
  })
}

function currentVersion(root: string): string | null {
  try {
    const v = path.basename(fs.realpathSync(path.join(root, "current")))
    return programVersion(path.join(root, v)) === v ? v : null
  } catch {
    return null
  }
}

