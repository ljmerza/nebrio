/**
 * Copies what is said in isolated sessions to where it can safely be read. The agent writes its conversation into a
 * folder the session owns, and whatever runs in there can put links, pipes or endless lines in that folder. So no
 * reader ever goes there. This does, and distrusts it: a name must look as it should, a folder must be a real one, a
 * file is opened without following a link or waiting for a pipe and must be a regular one, and file and line have a
 * largest size.
 *
 * Complete lines go into a folder of the server's that looks like Claude Code's,
 * `less-reach/<sessionId>/agent/projects/<folder>/<id>.jsonl` with the helpers under `<id>/subagents/`. It outlives the
 * session, since the history shows it and one can go back into it.
 */
import fs from "node:fs"
import path from "node:path"
import { readAt, SESSION_ID, slugOf } from "./util.ts"

/** Weeks of work in one conversation; a larger file would fill the disk a second time. */
export const FILE_MAX = 256 * 1024 * 1024
/** A picture or a long answer of a tool in one line is a few MB. */
export const LINE_MAX = 16 * 1024 * 1024
const SAFE_PART = /^[A-Za-z0-9._-]{1,255}$/
const okPart = (p: string): boolean => SAFE_PART.test(p) && p !== "." && p !== ".."
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK

type Opened = { fd: number; size: number }

/** Each folder of `parts` under `root` is a real folder (lstat), never a link; the folder's path, or null. */
function realFolders(root: string, parts: string[]): string | null {
  let at = root
  try {
    if (!fs.lstatSync(at).isDirectory()) return null
  } catch {
    return null
  }
  for (const part of parts) {
    if (!okPart(part)) return null
    at = path.join(at, part)
    try {
      if (!fs.lstatSync(at).isDirectory()) return null
    } catch {
      return null
    }
  }
  return at
}

/** Opens `root/folders.../name` for reading, guarded; null when it isn't a plain file of a sane size. */
export function openGuarded(root: string, folders: string[], name: string, max = FILE_MAX): Opened | null {
  if (!okPart(name)) return null
  const dir = realFolders(root, folders)
  if (!dir) return null
  let fd: number
  try {
    fd = fs.openSync(path.join(dir, name), OPEN_FLAGS)
  } catch {
    return null
  }
  try {
    const s = fs.fstatSync(fd)
    if (!s.isFile() || s.size > max) {
      fs.closeSync(fd)
      return null
    }
    return { fd, size: s.size }
  } catch {
    fs.closeSync(fd)
    return null
  }
}

/** The names in a guarded folder, or none. */
export function listGuarded(root: string, folders: string[]): string[] {
  const dir = realFolders(root, folders)
  if (!dir) return []
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

/** The first `max` bytes of a guarded file, or null. */
export function headGuarded(root: string, folders: string[], name: string, max: number): Buffer | null {
  const f = openGuarded(root, folders, name)
  if (!f) return null
  try {
    return readAt(f.fd, 0, Math.min(f.size, max))
  } finally {
    fs.closeSync(f.fd)
  }
}

/** Whole lines of `data`, lines longer than `max` left out and counted, and the unfinished rest. */
export function splitCapped(data: Buffer, max = LINE_MAX): { lines: Buffer[]; dropped: number; rest: Buffer } {
  const lines: Buffer[] = []
  let dropped = 0
  let start = 0
  for (;;) {
    const nl = data.indexOf(0x0a, start)
    if (nl < 0) break
    if (nl - start > max) dropped++
    else if (nl > start) lines.push(data.subarray(start, nl))
    start = nl + 1
  }
  return { lines, dropped, rest: data.subarray(start) }
}

const JSONL = /^[A-Za-z0-9._-]+\.jsonl$/

export interface MirrorState {
  /** Bytes already copied, per file (relative to the run's projects folder). */
  offsets: Record<string, number>
  /** Files whose line at that place is longer than one may be: the rest of it isn't taken either. */
  inLong?: Record<string, true>
}

/**
 * Copies what is new in the run's conversation files (`from` = the run's `~/.claude`) into the server's own copy
 * (`to`). `slug` is the session's project folder name. Only the run's own sessions
 * (`ids`: the one it started with and those its hooks admitted) are copied: a file named for any other session (the
 * owner's own, say) would put words in that session's mouth where the watcher reads. Returns how many files grew.
 */
export function syncConversations(from: string, to: string, slug: string, st: MirrorState, ids: ReadonlySet<string>): number {
  let grew = 0
  for (const n of listGuarded(from, ["projects", slug])) {
    if (JSONL.test(n) && ids.has(n.slice(0, -6))) {
      if (copyNew(from, ["projects", slug], n, path.join(to, "projects", slug, n), st)) grew++
    } else if (ids.has(n)) {
      for (const s of listGuarded(from, ["projects", slug, n, "subagents"])) {
        if (JSONL.test(s)) if (copyNew(from, ["projects", slug, n, "subagents"], s, path.join(to, "projects", slug, n, "subagents", s), st)) grew++
      }
    }
  }
  return grew
}

function copyNew(root: string, folders: string[], name: string, to: string, st: MirrorState): boolean {
  const key = [...folders, name].join("/")
  const from = st.offsets[key] ?? 0
  const f = openGuarded(root, folders, name)
  if (!f) return false
  try {
    if (f.size <= from) return false
    const { lines, used } = takeLines(readAt(f.fd, from, Math.min(f.size - from, LINE_MAX + 1)), key, st)
    append(to, lines)
    if (used > 0) st.offsets[key] = from + used
    return lines.length > 0
  } finally {
    fs.closeSync(f.fd)
  }
}

/** The whole lines of the next part of a file, and how much of it is done with: what follows is read again when there is more. */
export function takeLines(data: Buffer, key: string, st: MirrorState, max = LINE_MAX): { lines: Buffer[]; used: number } {
  // The end of a line whose beginning was left out.
  let end = 0
  if (st.inLong?.[key]) {
    end = data.indexOf(0x0a) + 1
    if (end === 0) return { lines: [], used: data.length }
    delete st.inLong[key]
  }
  const { lines, dropped, rest } = splitCapped(data.subarray(end), max)
  // A line past the cap with no end yet: skipped up to here.
  if (lines.length === 0 && dropped === 0 && rest.length > max) {
    ;(st.inLong ??= {})[key] = true
    return { lines, used: data.length }
  }
  return { lines, used: data.length - rest.length }
}
export function append(to: string, lines: Buffer[]): void {
  if (lines.length === 0) return
  ensureDirs(to)
  fs.appendFileSync(to, Buffer.concat(lines.flatMap((l) => [l, Buffer.from("\n")])), { mode: 0o600, flag: "a" })
}

/** Makes the folders on the way to `file` (0700), refusing a link where a folder should be. */
function ensureDirs(file: string): void {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.lstatSync(dir).isSymbolicLink()) throw new Error("a link in the copy's folder")
}

/** Where the server's copy of `sessionId`'s conversation is, below `to`. */
export const conversationPath = (to: string, folder: string, sessionId: string): string =>
  path.join(to, "projects", slugOf(folder), `${sessionId}.jsonl`)

/**
 * Puts the server's copy of earlier conversations into a new run (going back into an isolated session), and
 * notes them as already copied so nothing is copied twice.
 */
export function seedConversations(to: string, runClaude: string, slug: string, ids: string[], st: MirrorState): void {
  for (const id of ids) {
    if (!SESSION_ID.test(id)) continue
    const f = openGuarded(to, ["projects", slug], `${id}.jsonl`)
    if (!f) continue
    try {
      const data = readAt(f.fd, 0, f.size)
      const dir = path.join(runClaude, "projects", slug)
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(path.join(dir, `${id}.jsonl`), data, { mode: 0o600 })
      st.offsets[["projects", slug, `${id}.jsonl`].join("/")] = data.length
    } finally {
      fs.closeSync(f.fd)
    }
  }
}
