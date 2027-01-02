/**
 * The one way to a file or folder for every reader here, and the border around the conversations kept under
 * `less-reach/<sessionId>/agent/`. A container writes in that folder, perhaps talked into it by a text it read, so what
 * stands there may be a link to the person's own files, a pipe that never answers, or folders without end.
 *
 * - The border is told from the path alone (`confinedTo`), so nobody who opens a file can forget it.
 * - Inside it only a real file or folder at exactly the place asked for is read: no link in it or on the way. What was
 *   opened is asked of the kernel (`/proc/self/fd`), not looked up beforehand, so swapping a folder for a link in between
 *   changes nothing. Where there is no such list (not Linux, where no isolated session runs either) nothing is read there.
 * - Outside it links are followed, as the agents follow them: the person set them.
 *
 * Nothing here ever opens what an agent signs in with, or the isolated sessions' box (TS-15, TS-86), whatever path is
 * handed in and wherever a link leads: `realPlace`, with the names in `agent-folders.ts`.
 *
 * Every step of a link is looked at, not only its two ends: a way that passes by such a name is refused though
 * it leads to something harmless. And a file inside the border is read only up to `INSIDE_LIMITS.bytes` (TS-115).
 */
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { namesSignIn } from "./agent-folders.ts"
import { FIRST_LINE_CHUNK, INSIDE_LIMITS, MOST_LINKS } from "./limits.ts"

/** The most that is read of a file: without end outside the border. */
export function mostBytesOf(file: string): number {
  return confinedTo(file) === null ? Infinity : INSIDE_LIMITS.bytes
}

/** The agent's folder that `file` must not lead out of, or null when it isn't in one. The first counts: only what comes after it is the container's to name. */
export function confinedTo(file: string): string | null {
  const parts = path.resolve(file).split(path.sep)
  const i = parts.findIndex((p, n) => p === "less-reach" && parts[n + 2] === "agent")
  return i < 0 ? null : parts.slice(0, i + 3).join(path.sep)
}

/** Throws when a part of the path has the name of a sign-in or a box. */
function refuseSignIns(file: string): void {
  if (namesSignIn(path.resolve(file))) throw new Error("not to be opened") // never with the path: nothing read is told
}

/** Goes the way to `file` as the system does, one name after the other, and refuses at the first that isn't to be touched. */
async function refuseOnTheWay(file: string): Promise<void> {
  let at = path.isAbsolute(file) ? path.parse(file).root : process.cwd()
  const names = file.split(path.sep)
  for (let links = 0; names.length; ) {
    const name = names.shift()!
    if (name === "" || name === ".") continue
    if (name === "..") {
      at = path.dirname(at) // of where the links before it led
      continue
    }
    const next = path.join(at, name)
    refuseSignIns(next)
    const to = await fsp.readlink(next).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "EINVAL") return null // no link
      throw e
    })
    if (to === null) {
      at = next
      continue
    }
    if (++links > MOST_LINKS) throw new Error("too many links")
    if (path.isAbsolute(to)) at = path.parse(to).root
    names.unshift(...to.split(path.sep))
  }
}

/** Where a path outside the border really leads; what is there is then opened by this name, and not by a link. */
async function realPlace(file: string): Promise<string> {
  refuseSignIns(file)
  const real = await fsp.realpath(file)
  refuseSignIns(real)
  if (real !== file) await refuseOnTheWay(file)
  return real
}

/** What was really opened, where the kernel says it: a folder on the way may have been swapped since it was looked at. */
async function refuseOpened(fh: fsp.FileHandle): Promise<void> {
  const place = await fsp.readlink(`/proc/self/fd/${fh.fd}`).catch(() => null)
  if (place !== null) refuseSignIns(place)
}

async function openAt(file: string, root: string, folder: boolean): Promise<fsp.FileHandle> {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = fs.constants
  refuseSignIns(file)
  const right = (st: fs.Stats): boolean => (folder ? st.isDirectory() : st.isFile())
  const refuse = (): never => {
    throw new Error("not a file or folder of its own") // never with the path: nothing read is told
  }
  if (!right(await fsp.lstat(file))) refuse()
  const fh = await fsp.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | (folder ? O_DIRECTORY : 0))
  try {
    if (!right(await fh.stat())) refuse()
    // Everything above the agent's folder is the server's own and may be reached through a link.
    const above = await fsp.realpath(path.dirname(root))
    const place = path.join(above, path.basename(root), path.relative(root, path.resolve(file)))
    if ((await fsp.readlink(`/proc/self/fd/${fh.fd}`)) !== place) refuse()
    return fh
  } catch (e) {
    await fh.close().catch(() => {})
    throw e
  }
}

/** Opens a file for reading; rejects when it isn't there or isn't to be read. */
export async function openFile(file: string): Promise<fsp.FileHandle> {
  const root = confinedTo(file)
  if (root !== null) return openAt(file, root, false)
  // A link put there since is not followed, and a pipe is let go of again without waiting for whoever writes in it.
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  const fh = await fsp.open(await realPlace(file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    if (!(await fh.stat()).isFile()) throw new Error("not a file") // never with the path: nothing read is told
    await refuseOpened(fh)
    return fh
  } catch (e) {
    await fh.close().catch(() => {})
    throw e
  }
}

export interface FileFacts {
  isFile: boolean
  mtimeMs: number
  size: number
  /** Which file it is, whatever it is called: two names of one give the same. */
  file: string
}
const factsOf = (st: fs.Stats): FileFacts => ({ isFile: st.isFile(), mtimeMs: st.mtimeMs, size: st.size, file: `${st.dev}:${st.ino}` })

/** Size and time of a file (outside the border links are followed), or null. */
export async function fileFacts(file: string): Promise<FileFacts | null> {
  try {
    const root = confinedTo(file)
    if (root === null) return factsOf(await fsp.stat(await realPlace(file)))
    const fh = await openAt(file, root, false)
    try {
      return factsOf(await fh.stat())
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

/** A small file's text; null when it isn't there or, inside the border, is larger than `mostBytes`. */
export async function readSmall(file: string, mostBytes: number): Promise<string | null> {
  try {
    const fh = await openFile(file)
    try {
      if (confinedTo(file) === null) return await fh.readFile("utf8")
      // One byte more than may be: a file that grows meanwhile is still not taken whole.
      const buf = Buffer.alloc(mostBytes + 1)
      let n = 0
      for (;;) {
        const { bytesRead } = await fh.read(buf, n, buf.length - n, n)
        n += bytesRead
        if (n > mostBytes) return null
        if (bytesRead === 0) return buf.toString("utf8", 0, n)
      }
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

/** A file's first line, or null when it can't be read or is longer than `mostBytes`. */
export async function firstLine(file: string, mostBytes: number): Promise<string | null> {
  try {
    const fh = await openFile(file)
    try {
      const parts: Buffer[] = []
      for (let n = 0; n < mostBytes; ) {
        const { bytesRead, buffer } = await fh.read(Buffer.allocUnsafe(Math.min(FIRST_LINE_CHUNK, mostBytes - n)), 0, null, n)
        const end = buffer.subarray(0, bytesRead).indexOf(10)
        parts.push(buffer.subarray(0, end < 0 ? bytesRead : end))
        if (end >= 0 || bytesRead === 0) return Buffer.concat(parts).toString("utf8")
        n += bytesRead
      }
      return null
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

export interface Listed {
  name: string
  dir: boolean
  file: boolean
}

/** What stands in a folder; nothing when it can't be read. */
export async function listFolder(dir: string): Promise<Listed[]> {
  const listed = (e: fs.Dirent): Listed => ({ name: e.name, dir: e.isDirectory(), file: e.isFile() })
  try {
    const root = confinedTo(dir)
    if (root === null) return (await fsp.readdir(await realPlace(dir), { withFileTypes: true })).map(listed)
    const fh = await openAt(dir, root, true)
    try {
      // Read through what was opened: another folder put in its place by now isn't read.
      const out: Listed[] = []
      for await (const e of await fsp.opendir(`/proc/self/fd/${fh.fd}`)) {
        if (out.push(listed(e)) >= INSIDE_LIMITS.entries) break
      }
      return out
    } finally {
      await fh.close()
    }
  } catch {
    return []
  }
}

/** How many more folders one search may walk; without end outside the border. */
export function folderBudget(start: string): { left: number } {
  return { left: confinedTo(start) === null ? Infinity : INSIDE_LIMITS.folders }
}

/** One found by `filesBelow`. `file`: false for a link, which may lead to one. */
export interface FileBelow {
  name: string
  path: string
  file: boolean
}

/**
 * The files that stand `deep` folders below `root`; with `onTheWay` those of the folders down to there too, the upper ones first. Of folders
 * beside each other the last by name comes first: of years, months and days that is the latest.
 */
export async function* filesBelow(root: string, deep: number, o: { onTheWay?: boolean; budget?: { left: number } } = {}): AsyncGenerator<FileBelow> {
  const { onTheWay = false, budget = folderBudget(root) } = o
  if (budget.left-- <= 0) return
  const all = await listFolder(root)
  if (deep === 0 || onTheWay) for (const { name, dir, file } of all) if (!dir) yield { name, path: path.join(root, name), file }
  if (deep === 0) return
  for (const name of all.filter((e) => e.dir).map((e) => e.name).sort().reverse()) yield* filesBelow(path.join(root, name), deep - 1, { onTheWay, budget })
}

/** Whether a folder an agent worked in is still there. Only asked, never opened. */
export async function folderIsThere(folder: string): Promise<boolean> {
  if (!path.isAbsolute(folder)) return false
  return fsp.stat(folder).then((s) => s.isDirectory(), () => false)
}
