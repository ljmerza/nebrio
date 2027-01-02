/**
 * The agents' own settings files on disk, as the setup pages read them, and the few this part writes itself (the server's own hooks, an added
 * account's folder); what a person changes on a page is written by the writers handed in (`MakeSetup`).
 *
 * - States: `ok`, `broken` (can't be read as what it is, or too large to be a settings file), `read_only`, `link` (the path itself is a symbolic link:
 *   read through it, never written), `missing`.
 * - A write never follows a link, never makes a folder, reads the file again right before it and refuses if it changed; it writes a file beside it and
 *   puts that in its place, with the same rights (SAFETY AS-22).
 */
import { createHash, randomBytes } from "node:crypto"
import { promises as fsp, constants as fsc } from "node:fs"
import { dirname, basename, join } from "node:path"
import { HOST } from "../names.ts"
import { SETTINGS_FILE_MOST } from "../numbers.ts"
import { leadsToSignIn } from "./sign-ins.ts"

export type FileState = "broken" | "link" | "missing" | "ok" | "read_only"

export interface FileRead {
  path: string
  state: FileState
  revision: string
  /** The text, for every state but `missing`; present for `broken` too, but never shown. */
  text?: string
  /** The full SHA-256 of the bytes (for an undo). */
  sha256?: string
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex")
}

export function revisionOf(data: string | Buffer | null): string {
  return data === null ? "none" : `sha-${sha256(data).slice(0, 32)}`
}

/**
 * Reads one settings file. `parses` says whether the text is good; `neverWritten` marks a level this server never
 * writes (managed settings).
 */
export async function readSettingsFile(path: string, parses: (text: string) => boolean, o: { neverWritten?: boolean; maxBytes?: number } = {}): Promise<FileRead> {
  const neverWritten = o.neverWritten ?? false
  let st
  try {
    st = await fsp.lstat(path)
  } catch {
    return { path, state: "missing", revision: "none" }
  }
  const isLink = st.isSymbolicLink()
  let data: Buffer
  try {
    // Wherever a link leads, never to a sign-in: that file isn't opened at all.
    if (leadsToSignIn(await fsp.realpath(path))) throw new Error("a sign-in")
    const real = isLink ? await fsp.stat(path) : st
    if (!real.isFile()) return { path, state: "broken", revision: revisionOf(String(real.mtimeMs)) }
    if (real.size > (o.maxBytes ?? SETTINGS_FILE_MOST)) return { path, state: "broken", revision: revisionOf(`${real.size}:${real.mtimeMs}`) }
    data = await fsp.readFile(path)
  } catch {
    // A dangling link, or no permission to read it: there, but nothing can be said of its contents.
    return { path, state: isLink ? "link" : "read_only", revision: revisionOf(`unreadable:${st.mtimeMs}:${st.size}`) }
  }
  const text = stripBom(data.toString("utf8"))
  const base = { path, revision: revisionOf(data), text, sha256: sha256(data) }
  if (!parses(text)) return { ...base, state: "broken" }
  if (isLink) return { ...base, state: "link" }
  if (neverWritten || !(await writable(path))) return { ...base, state: "read_only" }
  return { ...base, state: "ok" }
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

async function writable(path: string): Promise<boolean> {
  try {
    await fsp.access(path, fsc.W_OK)
    await fsp.access(dirname(path), fsc.W_OK)
    return true
  } catch {
    return false
  }
}

/** Another small file of the agent's, as text: by the same rule. Throws as `readFile` does. */
export async function readAgentFile(path: string): Promise<string> {
  const real = await fsp.realpath(path)
  if (leadsToSignIn(real)) throw new Error("a sign-in's file isn't opened")
  return fsp.readFile(real, "utf8")
}

export type WriteRefusal =
  | { refused: "stale" }
  | { refused: "file"; why: "broken" | "link" | "no_folder" | "not_a_file" | "read_only" }

/**
 * Writes `text` to `path` if the file is still at `revision` (`none`: still missing). A missing file is made only when
 * its folder is there. Returns the new revision.
 */
export async function writeSettingsFile(path: string, revision: string, text: string): Promise<{ revision: string; sha256: string } | WriteRefusal> {
  const folder = dirname(path)
  try {
    const fst = await fsp.lstat(folder)
    if (fst.isSymbolicLink() || !fst.isDirectory()) return { refused: "file", why: fst.isSymbolicLink() ? "link" : "no_folder" }
  } catch {
    return { refused: "file", why: "no_folder" }
  }
  let mode = 0o644
  let current: Buffer | null = null
  try {
    const st = await fsp.lstat(path)
    if (st.isSymbolicLink()) return { refused: "file", why: "link" }
    if (!st.isFile()) return { refused: "file", why: "not_a_file" }
    mode = st.mode & 0o777
    current = await fsp.readFile(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { refused: "file", why: "read_only" }
  }
  if (revisionOf(current) !== revision) return { refused: "stale" }
  if (current !== null && !(await writable(path))) return { refused: "file", why: "read_only" }
  const tmp = join(folder, `.${basename(path)}.${HOST}-${randomBytes(4).toString("hex")}.tmp`)
  try {
    const fh = await fsp.open(tmp, "wx", mode)
    try {
      await fh.writeFile(text)
      await fh.sync()
    } finally {
      await fh.close()
    }
    await fsp.chmod(tmp, mode)
    // The last look: someone may have saved in the meantime.
    let again: Buffer | null = null
    try {
      const st = await fsp.lstat(path)
      if (st.isSymbolicLink()) {
        await fsp.rm(tmp, { force: true })
        return { refused: "file", why: "link" }
      }
      again = await fsp.readFile(path)
    } catch {
      again = null
    }
    if (revisionOf(again) !== revision) {
      await fsp.rm(tmp, { force: true })
      return { refused: "stale" }
    }
    await fsp.rename(tmp, path)
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    const code = (e as NodeJS.ErrnoException).code
    if (code === "EACCES" || code === "EPERM" || code === "EROFS") return { refused: "file", why: "read_only" }
    throw e
  }
  return { revision: revisionOf(text), sha256: sha256(text) }
}
