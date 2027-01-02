/**
 * Before the server starts: whether the volume is there and can be written, and the folders in it that the server doesn't make itself. The keys
 * and the identity are the server's to make, at its first start with an empty volume; nothing here touches them.
 *
 *   node prepare.ts yes|unknown     whether first.sh holds the volume's lock
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { FIRST_PORT, keptRow, portsOf, readRow, rowAt, rowFrom, writeRow, type PortRow } from "../server/program/src/port-row.ts"
import { codeOf, isFull, PORTS_VARIABLE, PROJECTS_MOUNT, say, STATE_VARIABLE, tryWriting, wait } from "./own.ts"

/** A server on another computer touches its lock every 10 s and counts as gone after this much silence (the server's own `lock.ts`). */
export const SILENT_MS = 30_000
/** How often it is looked whether it is silent by now. */
const LOOK_MS = 1_000

export interface Inputs {
  /** The volume. */
  data: string
  /** The server's state, in it. */
  state: string
  /** The agents' home folder, in it. */
  home: string
  /** Where a folder of the computer would be mounted. */
  projects: string
  /** `NEBRIO_PORTS`, as the owner wrote it; empty: nothing. */
  ports: string
  /** The process's user and the name of this container. */
  uid: number
  host: string
  /** No other container of this computer holds the volume. */
  alone: boolean
  /** `/proc/self/mountinfo`. */
  mounts: string
  say(words: string): void
  now(): number
  wait(ms: number): Promise<void>
}

/** The folders something is mounted on, of `/proc/self/mountinfo` (proc(5): the fifth field, blanks and the like as `\040`). */
export function mountPoints(mounts: string): Set<string> {
  return new Set(mounts.split("\n").flatMap((l) => l.split(" ")[4]?.replace(/\\([0-7]{3})/g, (_, n: string) => String.fromCharCode(parseInt(n, 8))) ?? []))
}

/** Whether the server may start. */
export async function prepare(i: Inputs): Promise<boolean> {
  const no = (words: string): false => (i.say(words), false)
  if (i.uid === 0) return no("it was started as root. Leave out `--user`: the image has an ordinary user, whose number is chosen while it is built (`--build-arg USER_ID=…`).")
  const mounted = mountPoints(i.mounts)
  if (!mounted.has(i.data)) return no(`nothing is mounted at ${i.data}, so pairings and sign-ins would be gone with the container. Start it with a volume: -v nebrio-host-data:${i.data}`)

  const wrong = tryWriting(i.data)
  // Whoever is to make room has to get in, so a full volume stops nothing here; `healthy.ts` says it too.
  if (wrong && isFull(wrong)) i.say("the volume is full. The server can keep nothing until there is room again.")
  else if (wrong) {
    let owner = ""
    try {
      owner = ` It belongs to user ${fs.statSync(i.data).uid}, and this image runs as ${i.uid}.`
    } catch {
      /* then without it */
    }
    return no(`${i.data} can't be written (${wrong}).${owner} Use a new volume, or build the image with the number of the one who owns it: --build-arg USER_ID=…`)
  }

  const row = asked(i.ports)
  if (row === null) return no(`${PORTS_VARIABLE} isn't a pair of ports. Say the two that phones use, one after the other, as ${FIRST_PORT + 3}-${FIRST_PORT + 4}; the third of the row stays inside.`)

  await leftLock(i)

  try {
    fs.mkdirSync(i.home, { recursive: true, mode: 0o700 })
    fs.mkdirSync(i.state, { recursive: true, mode: 0o700 })
    choosePorts(i, row)
    chooseProjects(i, mounted.has(i.projects))
  } catch (e) {
    if (!isFull(codeOf(e))) return no(`the folders in ${i.data} couldn't be made (${codeOf(e)}).`)
  }
  return true
}

/**
 * A killed container leaves its server's lock behind. One of this container's own name can only be left over, since nothing runs here yet and nobody
 * else on this computer holds the volume; the process number in it may be anybody's by now, so the server couldn't tell. One of another name may
 * belong to another computer that shares the disk: the server waits for nobody and would end, so the silence is waited for here.
 */
async function leftLock(i: Inputs): Promise<void> {
  const file = path.join(i.state, "server.lock")
  const silentFor = (): number => {
    try {
      return i.now() - fs.statSync(file).mtimeMs
    } catch {
      return Infinity
    }
  }
  if (silentFor() === Infinity) return
  let host: unknown
  try {
    host = (JSON.parse(fs.readFileSync(file, "utf8")) as { host?: unknown }).host
  } catch {
    /* the server judges it */
  }
  if (host === i.host && i.alone) return fs.rmSync(file, { force: true })
  const until = i.now() + SILENT_MS
  if (silentFor() < SILENT_MS) i.say(`a server held this volume a moment ago. Waiting up to ${SILENT_MS / 1000} seconds to see that it is gone.`)
  // Whoever still touches it is alive, and the server will say so.
  while (silentFor() < SILENT_MS && i.now() < until) await i.wait(LOOK_MS)
}

/** The row whose first two the owner named; undefined: they named none, null: that isn't one. */
function asked(ports: string): PortRow | undefined | null {
  if (ports.trim() === "") return undefined
  const m = /^(\d{4,5})-(\d{4,5})$/.exec(ports.trim())
  const first = Number(m?.[1])
  return m && Number(m[2]) === first + 1 ? rowFrom(first) : null
}

/**
 * Which ports the server has: `nebrio setup` chooses them elsewhere, and nobody runs it here before the first start. They are chosen once and stay,
 * also when the owner's file is gone; only a pair that the owner names takes their place.
 */
function choosePorts(i: Inputs, row: PortRow | undefined): void {
  const was = keptRow(i.state, path.join(i.home, ".claude"))
  // Damaged, and nothing else says which they were: the server says that it has none, and doesn't take others by itself.
  if (!was && !row && readRow(i.state).state === "damaged") return
  writeRow(i.state, row ?? was ?? rowAt(FIRST_PORT), i.now())
  if (row && was && portsOf(row).join() !== portsOf(was).join()) i.say(`this server had the ports ${was.apps} and ${was.webLinks} and has ${row.apps} and ${row.webLinks} now. Phones that were paired look for it at the old ones: pair them again.`)
}

/**
 * Where projects lie is chosen by the server at its first start and kept. It asks the home folder's `user-dirs.dirs` (freedesktop.org,
 * xdg-user-dirs) which folder that is, so it is said there.
 */
function chooseProjects(i: Inputs, mounted: boolean): void {
  const folder = mounted ? i.projects : path.join(i.data, "projects")
  const settings = path.join(i.state, "settings.json")
  if (!fs.existsSync(settings)) {
    if (!mounted) fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    const config = path.join(i.home, ".config")
    fs.mkdirSync(config, { recursive: true, mode: 0o700 })
    fs.writeFileSync(path.join(config, "user-dirs.dirs"), `# Written at the container's first start.\nXDG_PROJECTS_DIR="${folder}"\n`)
  } else if (mounted) {
    let kept: unknown
    try {
      kept = (JSON.parse(fs.readFileSync(settings, "utf8")) as { projectsFolder?: unknown }).projectsFolder
    } catch {
      return // The server tells of it.
    }
    if (typeof kept === "string" && kept !== folder) i.say(`${folder} is mounted, but this server's projects are in ${kept} since its first start. Mount the folder there instead, or begin with a new volume.`)
  }
  if (mounted) {
    try {
      fs.accessSync(folder, fs.constants.W_OK)
    } catch {
      i.say(`${folder} can't be written by user ${i.uid}, so the agents can only read it. Build the image with the number of the one who owns it: --build-arg USER_ID=${fs.statSync(folder).uid}`)
    }
  }
}

if (import.meta.main) {
  // Asked to end while it waits: there is nothing to put away.
  const state = process.env[STATE_VARIABLE]
  const home = process.env.HOME
  if (!state || !home) {
    say(`${STATE_VARIABLE} and HOME have to be set; the image does that.`)
    process.exit(1)
  }
  const mounts = fs.readFileSync("/proc/self/mountinfo", "utf8")
  const good = await prepare({ data: path.dirname(state), state, home, projects: PROJECTS_MOUNT, ports: process.env[PORTS_VARIABLE] ?? "", uid: process.getuid!(), host: os.hostname(), alone: process.argv[2] === "yes", mounts, say, now: Date.now, wait })
  process.exit(good ? 0 : 1)
}
