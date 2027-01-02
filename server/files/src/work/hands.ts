/**
 * The only way this part writes into a person's folder, or into a copy (SAFETY TS-9): through handles of folders.
 * Each folder on the way is opened from the one above it, never through a link, and is asked where it is before anything
 * is done in it. A folder swapped for a link, or moved away, is a failure and not a way out.
 *
 * Linux reaches a name inside an open folder as `/proc/self/fd/<n>/<name>`. Where there is no `/proc` (a Mac), the full
 * path is used after the folder was asked where it is: between the two there is a moment that can't be closed from Node.
 */
import { randomBytes } from "node:crypto"
import * as fs from "node:fs"
import { isMissing, NotPlain, stands, through, type Place } from "../changes/disk.ts"

const C = fs.constants
const raw = (s: string): Buffer => Buffer.from(s, "latin1")

const FOLDER_FLAGS = C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW | C.O_NONBLOCK

/** Refused like a link is: something of another kind stands where a folder or file was meant. */
const notPlain = (e: unknown): boolean => ["EISDIR", "ELOOP", "ENOTDIR", "ENXIO"].includes(String((e as { code?: unknown } | null)?.code))

export interface Held {
  /** A name in this folder; undefined when nothing is there. */
  stat(name: string): fs.BigIntStats | undefined
  linkText(name: string): string | undefined
  /** Makes a file that wasn't there, hands it over, and puts it on the disk for good. */
  create(name: string, mode: number, fill: (fd: number) => void, mtimeNs?: bigint): void
  /** Reads a plain file; false when there is none. */
  read(name: string, fn: (fd: number) => void): boolean
  symlink(name: string, said: string): void
  /** To this or another folder; what stood at `to` is replaced in one step. */
  move(from: string, folder: Held, to: string): void
  /** Within this folder, and never over something: false when `to` is there. */
  place(from: string, to: string): boolean
  unlink(name: string): void
  rmdir(name: string): void
  /** Names in it. */
  names(): string[]
  /** What was done in it is kept through a loss of power. */
  sync(): void
}

/** A folder and what is below it, by raw (`latin1`) paths, to be written in. */
export class Hands {
  readonly #root: Place
  readonly #fd: number
  readonly #lasting: boolean

  /** `lasting`: false for what a crash may lose, since it is thrown away then (a copy being made). */
  constructor(root: Place, lasting = true) {
    this.#root = root
    this.#lasting = lasting
    this.#fd = openFolder(root.bytes(""), root.bytes(""))
  }
  close(): void {
    fs.closeSync(this.#fd)
  }

  /** Runs `fn` in the folder `dir` ("" the first one). `make`: folders that aren't there are made with these rights. */
  in<T>(dir: string, make: number | undefined, fn: (h: Held) => T): T {
    if (!stands(this.#fd, this.#root.bytes(""))) throw new NotPlain()
    let fd = this.#fd
    let at = ""
    try {
      for (const part of dir === "" ? [] : dir.split("/")) {
        if (part === "" || part === "." || part === "..") throw new NotPlain()
        const by = through(fd, this.#root.bytes(at), part)
        at = at === "" ? part : `${at}/${part}`
        let next: number
        try {
          next = openFolder(by, this.#root.bytes(at))
        } catch (e) {
          if (make === undefined || !isMissing(e)) throw e
          fs.mkdirSync(by, { mode: make })
          if (this.#lasting) fs.fsyncSync(fd)
          next = openFolder(by, this.#root.bytes(at))
        }
        if (fd !== this.#fd) fs.closeSync(fd)
        fd = next
      }
      return fn(new Folder(fd, this.#root.bytes(at), this.#lasting))
    } finally {
      if (fd !== this.#fd) fs.closeSync(fd)
    }
  }
}

function openFolder(by: Buffer, full: Buffer): number {
  let fd: number
  try {
    fd = fs.openSync(by, FOLDER_FLAGS)
  } catch (e) {
    if (notPlain(e)) throw new NotPlain()
    throw e
  }
  if (stands(fd, full)) return fd
  fs.closeSync(fd)
  throw new NotPlain()
}

class Folder implements Held {
  readonly #fd: number
  readonly #full: Buffer
  readonly #lasting: boolean
  constructor(fd: number, full: Buffer, lasting: boolean) {
    this.#fd = fd
    this.#full = full
    this.#lasting = lasting
  }
  #at(name: string): Buffer {
    if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\0")) throw new NotPlain()
    return through(this.#fd, this.#full, name)
  }
  /** Asked right before each step that changes something. */
  #still(): void {
    if (!stands(this.#fd, this.#full)) throw new NotPlain()
  }
  stat(name: string): fs.BigIntStats | undefined {
    return fs.lstatSync(this.#at(name), { bigint: true, throwIfNoEntry: false })
  }
  linkText(name: string): string | undefined {
    try {
      return fs.readlinkSync(this.#at(name), { encoding: "buffer" }).toString("latin1")
    } catch {
      return undefined
    }
  }
  create(name: string, mode: number, fill: (fd: number) => void, mtimeNs?: bigint): void {
    this.#still()
    const fd = fs.openSync(this.#at(name), C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600)
    try {
      fill(fd)
      // Exactly these rights, whatever the server's own mask is.
      fs.fchmodSync(fd, mode & 0o777)
      if (mtimeNs !== undefined) fs.futimesSync(fd, Number(mtimeNs) / 1e9, Number(mtimeNs) / 1e9)
      if (this.#lasting) fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  }
  read(name: string, fn: (fd: number) => void): boolean {
    let fd: number
    try {
      fd = fs.openSync(this.#at(name), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
    } catch (e) {
      if (isMissing(e)) return false
      if (notPlain(e)) throw new NotPlain()
      throw e
    }
    try {
      if (!fs.fstatSync(fd).isFile()) throw new NotPlain()
      fn(fd)
      return true
    } finally {
      fs.closeSync(fd)
    }
  }
  symlink(name: string, said: string): void {
    this.#still()
    fs.symlinkSync(raw(said), this.#at(name))
  }
  move(from: string, folder: Held, to: string): void {
    if (!(folder instanceof Folder)) throw new NotPlain()
    this.#still()
    folder.#still()
    fs.renameSync(this.#at(from), folder.#at(to))
  }
  place(from: string, to: string): boolean {
    this.#still()
    try {
      fs.linkSync(this.#at(from), this.#at(to))
    } catch (e) {
      if ((e as { code?: unknown }).code === "EEXIST") return false
      throw e
    }
    fs.unlinkSync(this.#at(from))
    return true
  }
  unlink(name: string): void {
    this.#still()
    fs.unlinkSync(this.#at(name))
  }
  rmdir(name: string): void {
    this.#still()
    fs.rmdirSync(this.#at(name))
  }
  names(): string[] {
    return fs.readdirSync(through(this.#fd, this.#full), { encoding: "latin1" }) as string[]
  }
  sync(): void {
    fs.fsyncSync(this.#fd)
  }
}

export function writeAll(fd: number, b: Uint8Array): void {
  for (let at = 0; at < b.length; ) at += fs.writeSync(fd, b, at, b.length - at)
}

export const dirOf = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "")
export const nameOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1)
export const randomWord = (): string => randomBytes(6).toString("hex")

/** What tells one state of a file from the next: any writing, replacing or change of rights changes it. */
export const stamp = (st: fs.BigIntStats | undefined): string => (st ? `${st.dev}:${st.ino}:${st.mode}:${st.size}:${st.mtimeNs}:${st.ctimeNs}` : "-")
