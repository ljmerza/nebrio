/** Small helpers: careful reads of files that may have been tampered with, ids, and shapes. */
import fs from "node:fs"
import { randomBytes } from "node:crypto"
import { at } from "./raw.ts"
import { cleanName } from "../../conversations/src/index.ts"

export type Json = Record<string, unknown>
export const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v)

const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK

/** A regular file's bytes, never through a link (as its last part), never waiting on a pipe, at most `max`; else null. */
export function readSmall(path: string, max: number): Buffer | null {
  let fd: number
  try {
    fd = fs.openSync(at(path), OPEN_FLAGS)
  } catch {
    return null
  }
  try {
    const s = fs.fstatSync(fd)
    if (!s.isFile() || s.size > max) return null
    return readAt(fd, 0, s.size)
  } catch {
    return null
  } finally {
    fs.closeSync(fd)
  }
}

/** Up to `len` bytes at `pos`. */
export function readAt(fd: number, pos: number, len: number): Buffer {
  const buf = Buffer.alloc(len)
  let got = 0
  while (got < len) {
    const n = fs.readSync(fd, buf, got, len - got, pos + got)
    if (n <= 0) break
    got += n
  }
  return buf.subarray(0, got)
}

/** A JSON object from a small file read as `readSmall` does; null for anything else. */
export function readJsonSmall(path: string, max = 4 * 1024 * 1024): Json | null {
  const b = readSmall(path, max)
  if (!b) return null
  try {
    const v = JSON.parse(b.toString("utf8"))
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

/** Writes a private file whole: a temporary file beside it, flushed, renamed over, the folder flushed. 0600. */
export function writePrivate(path: string, data: string | Buffer): void {
  const tmp = `${path}.tmp-${randomBytes(6).toString("hex")}`
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
  try {
    // On a disk that is nearly full one write takes a part: the old file stays unless all of the new one is there.
    const all = typeof data === "string" ? Buffer.from(data) : data
    for (let n = 0; n < all.length; ) n += fs.writeSync(fd, all, n)
    fs.fsyncSync(fd)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, path)
  try {
    const d = fs.openSync(path.slice(0, path.lastIndexOf("/")) || "/", fs.constants.O_RDONLY)
    try {
      fs.fsyncSync(d)
    } finally {
      fs.closeSync(d)
    }
  } catch {
    /* a folder that can't be flushed still has the new file */
  }
}

/** Makes a folder of ours (0700), each missing part too; refuses a link or a file on the way. */
export function ensurePrivateDir(path: string): void {
  const parts = path.split("/").filter(Boolean)
  let at = ""
  for (const p of parts) {
    at += `/${p}`
    let st: fs.Stats | null = null
    try {
      st = fs.lstatSync(at)
    } catch {
      fs.mkdirSync(at, { mode: 0o700 })
      continue
    }
    if (!st.isDirectory()) throw new Error("not a plain folder on the way")
  }
}

/** Claude Code's session ids (lower-case UUIDs). */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A session id this part will use in a file name: what the contract's ids look like, nothing that walks a path. */
export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
/** Of a container that isn't a session's, and of the folder made for it: ten lower-case letters and digits. */
export const REF = /^[a-z0-9]{10}$/

export function newRef(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789"
  return [...randomBytes(10)].map((b) => a[b % a.length]).join("")
}
export const newSecret = (): string => randomBytes(24).toString("hex")

/** The folder Claude Code makes of a working folder's path: ASCII letters and digits stay, a `-` stands for each other character. */
export const slugOf = (folder: string): string => folder.replace(/[^A-Za-z0-9]/g, "-")

export const inside = (a: string, b: string): boolean => a === b || a.startsWith(b === "/" ? "/" : `${b}/`)
export const overlaps = (a: string, b: string): boolean => inside(a, b) || inside(b, a)

/** A character told by its number: this sign and no other (PROTOCOL §11.17). */
export const signOf = (ch: string): string => `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`
/** On one line, whole: what can't be seen, turns the reading round, ends a line or is no letter at all stands there as its sign. */
export const visible = cleanName

/** The most of a session's name inside a sentence: as long as a name may be (`session.rename`). */
const NAME_IN_SENTENCE = 72
/** A name somebody or an agent gave, fit to stand between quotation marks in a sentence: one line, no sign that turns or hides text. */
export const nameIn = (s: string | undefined): string | undefined => {
  const t = s?.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/["“”„«»]/g, "'").replace(/\s+/g, " ").trim()
  return t ? ([...t].length > NAME_IN_SENTENCE ? `${[...t].slice(0, NAME_IN_SENTENCE - 1).join("")}…` : t) : undefined
}

/** A time of the day, by this computer's clock. */
export const hhmm = (at: number): string => `${String(new Date(at).getHours()).padStart(2, "0")}:${String(new Date(at).getMinutes()).padStart(2, "0")}`
