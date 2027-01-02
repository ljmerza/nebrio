/**
 * Where the server keeps things on this computer (DESIGN §11.1): its state, the sockets while it runs, and the program itself.
 */
import { createHash } from "node:crypto"
import path from "node:path"
import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { berthsFolder } from "../../terminals/src/index.ts"
import { COMMAND, HOST, HOST_BESIDE, hostName, STATE_VARIABLE, VERSION_FILE } from "./names.ts"
import { SOCKET_PATH_BYTES } from "./numbers.ts"

export interface ThisComputer {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
  /** The user's number, by which the system names the folder for sockets. */
  uid?: number
  exists?(p: string): boolean
}

/** The state folder (DESIGN §11.1). `NEBRIO_STATE` names another. */
export function stateFor(p: ThisComputer): string {
  const chosen = p.env[STATE_VARIABLE]
  return chosen ? path.resolve(chosen) : usualState(p, false)
}

/** The state folder of this person's one server, or of the one that `setup --beside` puts beside it. */
export function usualState(p: ThisComputer, beside: boolean): string {
  if (p.platform === "darwin") return path.join(p.home, "Library", "Application Support", hostName(beside), "state")
  const xdg = p.env.XDG_STATE_HOME
  return path.join(xdg && path.isAbsolute(xdg) ? xdg : path.join(p.home, ".local", "state"), hostName(beside))
}

/** Known by its state folder alone: the service, its sessions and the command all name that one. */
export const standsBeside = (state: string, p: ThisComputer): boolean => path.resolve(state) === path.resolve(usualState(p, true))

/** Whether it is the one that every command finds by itself; any other has to be named to it. */
export function needsNoNaming(state: string, p: ThisComputer): boolean {
  return path.resolve(stateFor({ ...p, env: { ...p.env, [STATE_VARIABLE]: undefined } })) === path.resolve(state)
}

/**
 * The folder of the sockets while the server runs. Another state folder than the usual one gets a folder of its own, so that two servers
 * never share a socket or a terminal. On Linux it is found by the user's number where the environment doesn't name it: a script that an
 * agent starts may have another `HOME` and no `XDG_RUNTIME_DIR`. A container has neither: there it lies in the state folder.
 */
export function whileRunning(state: string, p: ThisComputer): string {
  const name = needsNoNaming(state, p) ? HOST : `${HOST}-${createHash("sha256").update(path.resolve(state)).digest("hex").slice(0, 8)}`
  if (p.platform === "darwin") return path.join(p.home, "Library", "Caches", name, "run")
  const xdg = p.env.XDG_RUNTIME_DIR
  if (xdg && path.isAbsolute(xdg)) return path.join(xdg, name)
  const byNumber = p.uid === undefined ? null : `/run/user/${p.uid}`
  if (byNumber && (p.exists ?? existsSync)(byNumber)) return path.join(byNumber, name)
  return path.join(state, "run")
}

export interface Whereabouts {
  state: string
  runtime: string
  /** The way in's: pairing, devices, the way in. */
  wayInSocket: string
  /** This program's: everything else. */
  commandSocket: string
  /** Where the owner's own shell asks for a berth: the file that the shell reads names it. */
  berthSocket: string
  /** It is the server beside another Nebrio. */
  beside?: true
  /** The terminals' berths: for the server, the shell's door and the commands the same (STORAGE §2.8). */
  terminals: string
}

/** Where everything lies while the server runs. */
export function below(state: string, runtime: string): Whereabouts {
  return {
    state,
    runtime,
    wayInSocket: path.join(runtime, "admin.sock"),
    commandSocket: path.join(runtime, "owner.sock"),
    berthSocket: path.join(runtime, "shell.sock"),
    terminals: path.join(state, "berths"),
  }
}

/**
 * A socket's path has a short limit. Where one would be too long the caller is told, and nothing is moved to a shared folder, where another
 * user could find it.
 */
export function whereabouts(state: string, p: ThisComputer): Whereabouts & { tooLong: boolean } {
  const pl = below(state, whileRunning(state, p))
  const long = (s: string): boolean => Buffer.byteLength(s) > SOCKET_PATH_BYTES
  let terminals = pl.terminals
  let tooLong = long(pl.commandSocket)
  try {
    terminals = berthsFolder(state)
  } catch {
    tooLong = true
  }
  return { ...pl, ...(standsBeside(state, p) ? { beside: true } : {}), terminals, tooLong }
}

/** This program's own folder, with `version.json` and the command `nebrio` in it: `<root>/<version>` where it is installed. */
export const PROGRAM_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")

/** The one number of a release (DESIGN §11.2). */
export function programVersion(folder: string = PROGRAM_FOLDER): string {
  try {
    const { version } = JSON.parse(readFileSync(path.join(folder, VERSION_FILE), "utf8")) as { version?: unknown }
    return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : "0.0.0"
  } catch {
    return "0.0.0"
  }
}

/** Where the versions of the program lie beside each other for this person, with the link `current` (DESIGN §11.1). */
export function versionsFolder(p: Pick<ThisComputer, "home" | "platform">, beside?: boolean): string {
  return p.platform === "darwin" ? path.join(p.home, "Library", "Application Support", hostName(beside), "program") : path.join(p.home, ".local", "lib", hostName(beside))
}

/** The folder with a folder for each version that this program lies in; null for a working copy or a system's package. */
export function versionsAround(programFolder: string, version: string): string | null {
  if (path.basename(programFolder) !== version) return null
  const root = path.dirname(programFolder)
  return [HOST, HOST_BESIDE, "program"].includes(path.basename(root)) ? root : null
}

/** The launcher that a service or a link names: through `current` where there are versions, so that an update is followed. */
export function whatToLaunch(programFolder: string, version: string): string {
  const root = versionsAround(programFolder, version)
  return path.join(root ? path.join(root, "current") : programFolder, COMMAND)
}
