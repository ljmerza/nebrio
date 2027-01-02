/**
 * The one way this part opens something of an agent's, or something a link of a person's may lead to. What the agents sign in with and the
 * isolated sessions' box are never opened (SAFETY TS-15, TS-86): refused by name before anything is looked at, and again at every place a
 * link leads to on the way, for a sign-in may itself be a link to a file with another name. The names are the conversations' piece's own.
 */
import { constants } from "node:fs"
import { open, readdir, readlink, realpath, type FileHandle } from "node:fs/promises"
import type { Dirent } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { namesSignIn } from "../../conversations/src/agent-folders.ts"
import { LINKS_MOST } from "./limits.ts"

/** Throws when any part of the path has the name of a sign-in or a box. */
function refuseByName(path: string): void {
  if (namesSignIn(resolve(path))) throw new Error("not to be opened")
}

/** Where a path really leads, to be opened by that name. Throws when nothing is there, or when it isn't to be opened. */
export async function realPlace(path: string): Promise<string> {
  let at = resolve(path)
  for (let hop = 0; hop < LINKS_MOST; hop++) {
    refuseByName(at)
    let to: string
    try {
      to = await readlink(at)
    } catch {
      break // not a link, or not there: `realpath` says so
    }
    at = resolve(await realpath(dirname(at)), to)
  }
  const real = await realpath(at)
  refuseByName(real)
  return real
}

/**
 * Opens a plain file to read; a link put there since it was looked at isn't followed. A pipe or a device is none: opening a pipe nobody writes
 * to would wait for ever, but for `O_NONBLOCK` (POSIX, open), which changes nothing for a plain file.
 */
export async function openToRead(path: string): Promise<FileHandle> {
  const fh = await open(await realPlace(path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  if ((await fh.stat()).isFile()) return fh
  await fh.close()
  throw new Error("not a plain file")
}

/** A file's beginning as text, up to `most` bytes, in the pieces it is read in. A letter that stands across two pieces is whole; one torn at `most` is left out. */
export async function* beginningOf(path: string, most: number, atOnce = most): AsyncGenerator<string> {
  const fh = await openToRead(path)
  try {
    const letters = new TextDecoder()
    const piece = Buffer.alloc(atOnce)
    for (let at = 0; at < most; ) {
      const { bytesRead } = await fh.read(piece, 0, Math.min(atOnce, most - at), at)
      if (bytesRead === 0) return
      at += bytesRead
      yield letters.decode(piece.subarray(0, bytesRead), { stream: true })
    }
  } finally {
    await fh.close()
  }
}

export async function readText(path: string): Promise<string> {
  const fh = await openToRead(path)
  try {
    return await fh.readFile("utf8")
  } finally {
    await fh.close()
  }
}

export async function listDir(path: string): Promise<Dirent[]> {
  return readdir(await realPlace(path), { withFileTypes: true })
}

/** What the watcher reads in Claude Code's folder beside the conversations. */
export const claudeOwn = {
  sessions: (configDir: string) => join(configDir, "sessions"),
  jobs: (configDir: string) => join(configDir, "jobs"),
  pullRequests: (configDir: string) => join(configDir, "gh-pr-status-cache.json"),
}
