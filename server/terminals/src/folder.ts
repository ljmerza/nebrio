/**
 * The folder the berths' sockets live in. It is handed in by the host (no piece works out its own path). Only
 * the owner may open it: it is made 0700 when missing, and refused when it is a link, someone else's, or open to others.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { HOST_NAME } from "./names.ts"
import { SESSION_KEY_CHARS, SOCKET_NAME_MAX } from "./numbers.ts"

export class FolderRefused extends Error {
  readonly why: "cant_make" | "link" | "not_a_folder" | "not_ours" | "open_to_others" | "too_long"
  constructor(why: FolderRefused["why"]) {
    super(`berths' folder refused: ${why}`)
    this.why = why
  }
}

/** Makes the folder if missing (0700) and checks it. Throws `FolderRefused` (no path in the message). */
export function ensureOwnFolder(dir: string): void {
  let st: fs.Stats
  try {
    st = fs.lstatSync(dir)
  } catch {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      fs.chmodSync(dir, 0o700)
    } catch {
      throw new FolderRefused("cant_make")
    }
    st = fs.lstatSync(dir)
  }
  if (st.isSymbolicLink()) throw new FolderRefused("link")
  if (!st.isDirectory()) throw new FolderRefused("not_a_folder")
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new FolderRefused("not_ours")
  if ((st.mode & 0o077) !== 0) {
    try {
      fs.chmodSync(dir, 0o700)
    } catch {
      throw new FolderRefused("open_to_others")
    }
  }
}

/** The socket of one berth. */
export function socketPath(dir: string, id: string): string {
  return path.join(dir, `${id}.sock`)
}

/**
 * The random letters of a terminal's id, each one of 32 and so 5 bits. No two ids may ever be alike, since records outlive the terminal they name:
 * a hundred terminals a day for thirty years are a million, 2^20, which make 2^39 pairs; that one of these is a pair of twins shall be less likely than one in
 * a million, 2^20 again. So 59 bits: 12 letters. A socket's path bears it: the longest name with it leaves 70 bytes for the folder (`SOCKET_NAME_MAX`),
 * and `nebrio-host/berths` in the state folder of somebody whose name has 32 has just that many. Where it is more, the short folder is taken (`berthsFolder`).
 */
const ID_LETTERS = 12
export const ID_PATTERN = new RegExp(`^t-[a-z2-7]{${ID_LETTERS}}$`)

export function idFromSocketName(name: string): string | null {
  if (!name.endsWith(".sock")) return null
  const id = name.slice(0, -5)
  return ID_PATTERN.test(id) ? id : null
}

/** The terminal an agent's own sign-in runs in: a kind of name that nothing which looks for terminals knows. */
export const SIGN_IN_ID_PATTERN = new RegExp(`^s-[a-z2-7]{${ID_LETTERS}}$`)

export function signInIdFromSocketName(name: string): string | null {
  const id = name.endsWith(".sock") ? name.slice(0, -5) : ""
  return SIGN_IN_ID_PATTERN.test(id) ? id : null
}

/** Whether this can be the folder of an account: a whole path, as the server's answer to the shell's line must have it. */
export function isAccountFolder(v: unknown): v is string {
  return typeof v === "string" && path.isAbsolute(v) && !v.includes("\0")
}

const B32 = "abcdefghijklmnopqrstuvwxyz234567"

export function newTerminalId(random: (n: number) => Uint8Array, kind: "s" | "t" = "t"): string {
  return `${kind}-${letters(random(ID_LETTERS))}`
}

function letters(b: Uint8Array): string {
  let s = ""
  for (const x of b) s += B32[x & 31]
  return s
}

/** A berth's key for `nebrio work` (DESIGN §10.31). */
export function newSessionKey(): string {
  return letters(crypto.randomBytes(SESSION_KEY_CHARS))
}

const SESSION_KEY_PATTERN = new RegExp(`^[a-z2-7]{${SESSION_KEY_CHARS}}$`)

export function isSessionKey(v: unknown): v is string {
  return typeof v === "string" && SESSION_KEY_PATTERN.test(v)
}

/** The longest name a berth gives its socket (`.<id>.<process>.starting`, while it isn't in its place yet). */
const LONGEST_NAME = `/.t-${"x".repeat(ID_LETTERS)}.4194304.starting`.length

/**
 * The folder for the berths of a server with this state folder (DESIGN §10.27): `berths/` in it, or, where a socket's name would be
 * too long there, a short one of the same user's under their run folder, the same at every start. The server, the shell's door and
 * the commands must all ask here, or they look in different places. `runFolder` is `$XDG_RUNTIME_DIR` as a rule. Throws `FolderRefused`
 * (`too_long`) when there is none that is short enough: a folder everybody may write in is never taken instead.
 */
export function berthsFolder(stateFolder: string, runFolder: string | undefined = userRunFolder()): string {
  const state = path.resolve(stateFolder)
  const own = path.join(state, "berths")
  const fits = (dir: string): boolean => Buffer.byteLength(dir) + LONGEST_NAME <= SOCKET_NAME_MAX
  if (fits(own)) return own
  if (runFolder && path.isAbsolute(runFolder)) {
    const short = path.join(runFolder, HOST_NAME, ...(process.platform === "darwin" ? ["run"] : []), crypto.createHash("sha256").update(state).digest("hex").slice(0, 16))
    if (fits(short)) return short
  }
  throw new FolderRefused("too_long")
}

/** The user's own folder for what lives as long as they are signed in (STORAGE §1): a service and a shell may differ in whether they have the variable. */
function userRunFolder(): string | undefined {
  if (process.env.XDG_RUNTIME_DIR) return process.env.XDG_RUNTIME_DIR
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Caches")
  const usual = `/run/user/${process.getuid?.()}`
  return fs.existsSync(usual) ? usual : undefined
}
