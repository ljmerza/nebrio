/**
 * A disk in memory whose power can be cut after any step. What was written and not flushed is then lost, as on a real one:
 *
 * - `nothing_unflushed`: neither a file's contents nor a name in a folder survives unless it was flushed.
 * - `names_only`: names in folders survive (a journal wrote them), contents that weren't flushed don't: a file is there, empty or
 *   as it was. It is what a rename without a flush before it runs into.
 * - `everything`: all of it had reached the disk; only the process is gone.
 */
import { constants as C } from "node:fs"
import type { Disk, DiskHandle, DiskStat } from "../src/disk.ts"

export type Cut = "everything" | "names_only" | "nothing_unflushed"
export const CUTS: readonly Cut[] = ["nothing_unflushed", "names_only", "everything"]

interface FileNode {
  kind: "file"
  data: Buffer
  flushed: Buffer
  mode: number
}
interface FolderNode {
  kind: "folder"
  entries: Map<string, Node>
  flushed: Map<string, Node>
  mode: number
}
type Node = FileNode | FolderNode

const UID = 1000
const MTIME = 1_797_238_800_000

/** The power went: nothing done after this counts. */
export class PowerCut extends Error {
  constructor() {
    super("the power went")
  }
}

function failure(code: string, p: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: ${p}`), { code })
}

const folderNode = (mode: number): FolderNode => ({ kind: "folder", entries: new Map(), flushed: new Map(), mode })

export class MemoryDisk implements Disk {
  #root: FolderNode
  #dead = false
  /** Steps that can change something, counted while `armed`. */
  steps = 0
  armed = false
  /** The power goes right after this step. */
  cutAfter: number | null = null

  constructor(root: FolderNode = folderNode(0o755)) {
    this.#root = root
  }

  /** What is found when the computer starts again. */
  restarted(cut: Cut): MemoryDisk {
    const copy = (n: Node): Node => {
      if (n.kind === "file") {
        const data = Buffer.from(cut === "everything" ? n.data : n.flushed)
        return { kind: "file", data, flushed: data, mode: n.mode }
      }
      const entries = new Map([...(cut === "nothing_unflushed" ? n.flushed : n.entries)].map(([k, v]) => [k, copy(v)] as const))
      return { kind: "folder", entries, flushed: new Map(entries), mode: n.mode }
    }
    return new MemoryDisk(copy(this.#root) as FolderNode)
  }

  /** Puts a file there as if it had been there for long. */
  put(p: string, content: string | Uint8Array, mode = 0o600): void {
    const parts = p.split("/").filter(Boolean)
    let f = this.#root
    for (const name of parts.slice(0, -1)) {
      let next = f.entries.get(name)
      if (!next) f.entries.set(name, (next = folderNode(0o700)))
      f.flushed.set(name, next)
      f = next as FolderNode
    }
    const data = Buffer.from(content)
    const file: FileNode = { kind: "file", data, flushed: data, mode }
    f.entries.set(parts.at(-1)!, file)
    f.flushed.set(parts.at(-1)!, file)
  }

  text(p: string): string | null {
    const n = this.#find(p)
    return n?.kind === "file" ? n.data.toString("utf8") : null
  }

  names(p: string): string[] {
    const n = this.#find(p)
    return n?.kind === "folder" ? [...n.entries.keys()].sort() : []
  }

  /** Every file, with its path. */
  all(p = ""): string[] {
    return this.names(p || "/").flatMap((n) => (this.#find(`${p}/${n}`)?.kind === "folder" ? this.all(`${p}/${n}`) : [`${p}/${n}`]))
  }

  #find(p: string): Node | undefined {
    let n: Node | undefined = this.#root
    for (const name of p.split("/").filter(Boolean)) {
      if (n?.kind !== "folder") return undefined
      n = n.entries.get(name)
    }
    return n
  }

  #folderOf(p: string): [FolderNode, string] {
    const i = p.lastIndexOf("/")
    const f = this.#find(p.slice(0, i))
    if (f?.kind !== "folder") throw failure("ENOENT", p)
    return [f, p.slice(i + 1)]
  }

  #alive(): void {
    if (this.#dead) throw new PowerCut()
  }

  /** Does `fn`, and then the power may go: whoever waited for it never hears that it was done. */
  async #step<T>(fn: () => T): Promise<T> {
    this.#alive()
    const r = fn()
    if (!this.armed) return r
    this.steps++
    if (this.cutAfter !== null && this.steps >= this.cutAfter) {
      this.#dead = true
      throw new PowerCut()
    }
    return r
  }

  #stat(p: string): DiskStat {
    this.#alive()
    const n = this.#find(p)
    if (!n) throw failure("ENOENT", p)
    return {
      isFile: () => n.kind === "file",
      isDirectory: () => n.kind === "folder",
      isSymbolicLink: () => false,
      size: n.kind === "file" ? n.data.length : 0,
      mtimeMs: MTIME,
      mode: n.mode,
      uid: UID,
    }
  }

  async lstat(p: string): Promise<DiskStat> {
    return this.#stat(p)
  }

  async realpath(p: string): Promise<string> {
    this.#stat(p)
    return p
  }

  async open(p: string, flags: number, mode: number): Promise<DiskHandle> {
    this.#alive()
    let n = this.#find(p)
    if (n && flags & C.O_EXCL) throw failure("EEXIST", p)
    if (n?.kind === "folder") throw failure("EISDIR", p)
    if (!n) {
      if (!(flags & C.O_CREAT)) throw failure("ENOENT", p)
      const [f, name] = this.#folderOf(p)
      const made: FileNode = { kind: "file", data: Buffer.alloc(0), flushed: Buffer.alloc(0), mode }
      n = made
      await this.#step(() => f.entries.set(name, made))
    }
    const file = n
    const append = (flags & C.O_APPEND) !== 0
    return {
      write: (data, offset, length, position) => {
        const at = append || position === null ? file.data.length : position
        const put = (count: number): void => {
          const next = Buffer.alloc(Math.max(file.data.length, at + count))
          file.data.copy(next)
          next.set(data.subarray(offset, offset + count), at)
          file.data = next
        }
        // In two halves, so that the power also goes in the middle of one.
        const half = Math.floor(length / 2)
        return this.#step(() => put(half)).then(() => this.#step(() => (put(length), length)))
      },
      read: async (buffer, offset, length, position) => {
        this.#alive()
        const from = position ?? 0
        const part = file.data.subarray(from, from + length)
        buffer.set(part, offset)
        return part.length
      },
      sync: () => this.#step(() => void (file.flushed = Buffer.from(file.data))),
      chmod: (m) => this.#step(() => void (file.mode = m)),
      stat: async () => this.#stat(p),
      close: async () => {},
    }
  }

  rename(a: string, b: string): Promise<void> {
    return this.#step(() => {
      const [from, name] = this.#folderOf(a)
      const [to, next] = this.#folderOf(b)
      const n = from.entries.get(name)
      if (!n) throw failure("ENOENT", a)
      from.entries.delete(name)
      to.entries.set(next, n)
    })
  }

  unlink(p: string): Promise<void> {
    return this.#step(() => {
      const [f, name] = this.#folderOf(p)
      if (!f.entries.delete(name)) throw failure("ENOENT", p)
    })
  }

  mkdir(p: string, mode: number): Promise<void> {
    return this.#step(() => {
      const [f, name] = this.#folderOf(p)
      if (f.entries.has(name)) throw failure("EEXIST", p)
      f.entries.set(name, folderNode(mode))
    })
  }

  rmdir(p: string): Promise<void> {
    return this.unlink(p)
  }

  async readdir(p: string): Promise<string[]> {
    this.#alive()
    const n = this.#find(p)
    if (n?.kind !== "folder") throw failure(n ? "ENOTDIR" : "ENOENT", p)
    return [...n.entries.keys()]
  }

  chmod(p: string, mode: number): Promise<void> {
    return this.#step(() => {
      const n = this.#find(p)
      if (!n) throw failure("ENOENT", p)
      n.mode = mode
    })
  }

  syncDir(p: string): Promise<void> {
    return this.#step(() => {
      const n = this.#find(p)
      if (n?.kind !== "folder") throw failure("ENOENT", p)
      n.flushed = new Map(n.entries)
    })
  }

  uid(): number {
    return UID
  }
}
