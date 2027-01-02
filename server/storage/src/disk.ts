/**
 * The disk operations that can fail, handed in so that a test can make any of them fail or cut the power after it.
 * Everything in this folder touches the disk only through a `Disk`. `realDisk` is the one the server uses.
 */
import * as fsp from "node:fs/promises"
import { constants as C } from "node:fs"

/** What is asked of a file's or folder's facts. Node's `Stats` is one; a disk made for a test needs no more than this. */
export interface DiskStat {
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
  size: number
  mtimeMs: number
  mode: number
  uid: number
}

/** An open file. Only what the storage code needs. */
export interface DiskHandle {
  write(data: Uint8Array, offset: number, length: number, position: number | null): Promise<number>
  read(buffer: Uint8Array, offset: number, length: number, position: number | null): Promise<number>
  sync(): Promise<void>
  chmod(mode: number): Promise<void>
  stat(): Promise<DiskStat>
  close(): Promise<void>
}

export interface Disk {
  /** Like `lstat(2)`: never follows a link. Throws ENOENT when absent. */
  lstat(path: string): Promise<DiskStat>
  /** Like `open(2)`. `flags` are `fs.constants` bits. */
  open(path: string, flags: number, mode: number): Promise<DiskHandle>
  /** Like `rename(2)`: replaces `to` in one step; a link at `to` is replaced, never followed. */
  rename(from: string, to: string): Promise<void>
  unlink(path: string): Promise<void>
  mkdir(path: string, mode: number): Promise<void>
  rmdir(path: string): Promise<void>
  readdir(path: string): Promise<string[]>
  chmod(path: string, mode: number): Promise<void>
  /** Flushes a folder's entries (after a rename) to disk. */
  syncDir(path: string): Promise<void>
  /** Where a path really leads, every link followed. Throws ENOENT when nothing is there. */
  realpath(path: string): Promise<string>
  /** The user this process runs as. */
  uid(): number
}

/** Node's handle, saying of a read and a write only how much it was. */
const handleOf = (h: fsp.FileHandle): DiskHandle => ({
  write: async (data, offset, length, position) => (await h.write(data, offset, length, position)).bytesWritten,
  read: async (buffer, offset, length, position) => (await h.read(buffer, offset, length, position)).bytesRead,
  sync: () => h.sync(),
  chmod: (mode) => h.chmod(mode),
  stat: () => h.stat(),
  close: () => h.close(),
})

export const realDisk: Disk = {
  lstat: (p) => fsp.lstat(p),
  open: async (p, flags, mode) => handleOf(await fsp.open(p, flags, mode)),
  rename: (a, b) => fsp.rename(a, b),
  unlink: (p) => fsp.unlink(p),
  mkdir: async (p, mode) => {
    await fsp.mkdir(p, { mode })
  },
  rmdir: (p) => fsp.rmdir(p),
  readdir: (p) => fsp.readdir(p),
  chmod: (p, mode) => fsp.chmod(p, mode),
  syncDir: async (p) => {
    const h = await fsp.open(p, C.O_RDONLY | C.O_DIRECTORY)
    try {
      await h.sync()
    } finally {
      await h.close()
    }
  },
  realpath: (p) => fsp.realpath(p),
  uid: () => (typeof process.getuid === "function" ? process.getuid() : 0),
}

/** Open flags used throughout. */
export const F = {
  /** A new temporary file: must not exist, never through a link. */
  createNew: C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW,
  /** Reading a file: never through a link on the last step. */
  read: C.O_RDONLY | C.O_NOFOLLOW,
  /** Appending to a log of the server's own. */
  append: C.O_WRONLY | C.O_CREAT | C.O_APPEND | C.O_NOFOLLOW,
  /** Writing into an existing or new file of the server's own at positions (resumed uploads). */
  readWrite: C.O_RDWR | C.O_CREAT | C.O_NOFOLLOW,
} as const

// ---------------------------------------------------------------------------------------------------------------------
// What went wrong, in words other parts can act on. Never carries file contents.

export type StorageWhy =
  /** The disk (or the user's quota) is full. */
  | "full"
  /** The folder or file can't be written: read-only file system or no permission. */
  | "read_only"
  /** A link stands where a file or folder of ours should be; it is never followed. */
  | "link"
  /** A folder stands where a file should be (or a file where a folder should be). */
  | "folder"
  /** Something other than a plain file (socket, device, pipe) stands there. */
  | "not_a_file"
  /** The file can't be read (permission). */
  | "no_permission"
  /** The store won't write: its file couldn't be read or set aside, or (devices.json) it is damaged with no good `.prev`. */
  | "blocked"
  /** Any other input/output failure. */
  | "io"

export class StorageError extends Error {
  readonly why: StorageWhy
  /** The file, relative to the state folder. */
  readonly file: string
  /** The system's error code, if any (e.g. ENOSPC). */
  readonly code?: string
  constructor(why: StorageWhy, file: string, code?: string, message?: string) {
    super(message ?? `${file}: ${why}${code ? ` (${code})` : ""}`)
    this.name = "StorageError"
    this.why = why
    this.file = file
    if (code !== undefined) this.code = code
  }
}

export function errnoOf(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e && typeof (e as { code: unknown }).code === "string" ? (e as { code: string }).code : undefined
}

/** A system error as a `StorageError` for `file`, by its code (errno(3), open(2)). A `StorageError` passes through unchanged. */
export function asStorageError(e: unknown, file: string): StorageError {
  if (e instanceof StorageError) return e
  const code = errnoOf(e)
  switch (code) {
    case "ENOSPC":
    case "EDQUOT":
      return new StorageError("full", file, code)
    case "EROFS":
    case "EACCES":
    case "EPERM":
      return new StorageError("read_only", file, code)
    case "ELOOP":
      return new StorageError("link", file, code)
    case "EISDIR":
    case "ENOTDIR":
      return new StorageError("folder", file, code)
    default:
      return new StorageError("io", file, code, `${file}: io${code ? ` (${code})` : ""}`)
  }
}
