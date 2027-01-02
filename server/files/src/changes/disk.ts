/**
 * The only way the changes reader touches the disk (SAFETY NS-2, NS-3): opened to read and never through a link, then
 * the descriptor itself is asked whether it is the very path that was meant. A folder above swapped for a link, or a
 * link put where git keeps a file, is refused, so nothing outside is ever read. Synchronous: it runs in the worker.
 *
 * Also the budget of one look: when it is over, and how much it may inflate and read.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import type { IncompleteWhy } from "../../../codec/src/index.ts"
import { LOOK } from "../values.ts"

/** Why a look, or a part of it, stopped. Fixed words only. */
export class Stop extends Error {
  readonly why: IncompleteWhy
  constructor(why: IncompleteWhy) {
    super(why)
    this.name = "Stop"
    this.why = why
  }
}

/** It is a link, isn't what it was, or isn't a plain file: not read. */
export class NotPlain extends Error {
  constructor() {
    super("not a plain file of its own")
    this.name = "NotPlain"
  }
}

/** One look's time and bytes (NS-3). Parts of a look get a nearer end with `until`. */
export class Budget {
  readonly now: () => number
  #ends: number[]
  /** Bytes that may still be inflated, and read from working files. */
  inflate: number
  read: number
  #n = 0

  constructor(ms: number, o: { now?: () => number; inflate?: number; read?: number } = {}) {
    this.now = o.now ?? (() => performance.now())
    this.#ends = [this.now() + ms]
    this.inflate = o.inflate ?? LOOK.lookBytes
    this.read = o.read ?? LOOK.lookBytes
  }
  get end(): number {
    return this.#ends[this.#ends.length - 1]!
  }
  get left(): number {
    return this.end - this.now()
  }
  /** Throws once the time is up. */
  check(): void {
    if (this.now() >= this.end) throw new Stop("time")
  }
  /** `check`, but looks at the clock only every 64th time: for the innermost loops. */
  tick(): void {
    if ((++this.#n & 63) === 0) this.check()
  }
  /** Runs `fn` with at most `share` of the time that is left. */
  within<T>(share: number, fn: () => T): T {
    this.#ends.push(Math.min(this.end, this.now() + Math.max(0, this.left) * share))
    try {
      return fn()
    } finally {
      this.#ends.pop()
    }
  }
}

/** Git's own paths are bytes. They are kept as one character a byte (`latin1`), and only made words when shown. */
export const toBytes = (utf8: string): string => Buffer.from(utf8, "utf8").toString("latin1")
export const toWords = (raw: string): string => Buffer.from(raw, "latin1").toString("utf8")

const STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
/** Bytes as text that can be turned back: words where they are UTF-8, and each other byte as a lone surrogate (U+DC80 to U+DCFF). */
export function toText(raw: string): string {
  const all = Buffer.from(raw, "latin1")
  const read = (from: number, to: number): string | undefined => {
    try {
      return STRICT.decode(all.subarray(from, to))
    } catch {
      return undefined
    }
  }
  const whole = read(0, all.length)
  if (whole !== undefined) return whole
  let text = ""
  for (let at = 0; at < all.length; ) {
    const b = all[at]!
    const n = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4
    const said = at + n <= all.length ? read(at, at + n) : undefined
    text += said ?? String.fromCharCode(0xdc00 + b)
    at += said !== undefined ? n : 1
  }
  return text
}
export const fromText = (text: string): string =>
  [...text].map((c) => (/^[\udc80-\udcff]$/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 0xdc00) : toBytes(c))).join("")

const C = fs.constants
/** Linux has a path for everything that is open (proc_pid_fd(5)); a Mac has none. */
const HAS_PROC = fs.existsSync("/proc/self/fd")

/** Whether what is open is the very path it was opened by, and still there. */
export function stands(fd: number, full: Buffer): boolean {
  if (HAS_PROC) return fs.readlinkSync(`/proc/self/fd/${fd}`, { encoding: "buffer" }).equals(full)
  const a = fs.fstatSync(fd, { bigint: true })
  const b = fs.lstatSync(full, { bigint: true, throwIfNoEntry: false })
  return b !== undefined && a.dev === b.dev && a.ino === b.ino && fs.realpathSync(full, { encoding: "buffer" }).equals(full)
}

/** The path by which an open folder, or a name (raw) in it, is reached: through the descriptor where there is a way, else by its full path. */
export function through(fd: number, full: Buffer, name?: string): Buffer {
  const folder = HAS_PROC ? Buffer.from(`/proc/self/fd/${fd}`) : full
  return name === undefined ? folder : Buffer.concat([folder, Buffer.from(`/${name}`, "latin1")])
}

export const isMissing = (e: unknown): boolean => {
  const c = (e as { code?: unknown } | null)?.code
  return c === "ENOENT" || c === "ENOTDIR"
}

/** A folder with its real path; everything below it is named by raw (`latin1`) paths. */
export class Place {
  /** The real path, raw. */
  readonly raw: string
  constructor(raw: string) {
    this.raw = raw
  }
  static of(real: string): Place {
    return new Place(toBytes(real))
  }
  get real(): string {
    return toWords(this.raw)
  }
  at(rel: string): string {
    return rel === "" ? this.raw : this.raw === "/" ? `/${rel}` : `${this.raw}/${rel}`
  }
  sub(rel: string): Place {
    return new Place(this.at(rel))
  }
  bytes(rel: string): Buffer {
    return Buffer.from(this.at(rel), "latin1")
  }

  lstat(rel: string): fs.Stats | undefined {
    try {
      return fs.lstatSync(this.bytes(rel), { throwIfNoEntry: false })
    } catch (e) {
      if (isMissing(e)) return undefined
      throw new NotPlain() // not ours to look at
    }
  }

  /** Opens a plain file, hands it over and closes it. `undefined` when it isn't there; `NotPlain` for anything else. */
  open<T>(rel: string, fn: (fd: number, st: fs.Stats) => T): T | undefined {
    const full = this.bytes(rel)
    let fd: number
    try {
      fd = fs.openSync(full, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
    } catch (e) {
      if (isMissing(e)) return undefined
      throw new NotPlain()
    }
    try {
      const st = fs.fstatSync(fd)
      if (!st.isFile() || !stands(fd, full)) throw new NotPlain()
      return fn(fd, st)
    } finally {
      fs.closeSync(fd)
    }
  }

  /** A whole file of at most `max` bytes. */
  read(rel: string, max: number): Buffer | undefined {
    return this.open(rel, (fd, st) => {
      if (st.size > max) throw new Stop("too_large")
      return readAt(fd, 0, st.size)
    })
  }

  /** A folder's names, raw, with what each is; `undefined` when it isn't there. */
  list(rel: string): { name: string; kind: "file" | "folder" | "link" | "other" }[] | undefined {
    const full = this.bytes(rel)
    let fd: number
    try {
      fd = fs.openSync(full, C.O_RDONLY | C.O_NOFOLLOW | C.O_DIRECTORY | C.O_NONBLOCK)
    } catch (e) {
      if (isMissing(e)) return undefined
      throw new NotPlain()
    }
    try {
      if (!stands(fd, full)) throw new NotPlain()
      const all = fs.readdirSync(through(fd, full), { withFileTypes: true, encoding: "latin1" }) as unknown as fs.Dirent[]
      return all.map((d) => ({ name: String(d.name), kind: d.isDirectory() ? "folder" : d.isFile() ? "file" : d.isSymbolicLink() ? "link" : "other" }))
    } finally {
      fs.closeSync(fd)
    }
  }

  /** What a link says, raw. */
  link(rel: string): string | undefined {
    try {
      return fs.readlinkSync(this.bytes(rel), { encoding: "buffer" }).toString("latin1")
    } catch {
      return undefined
    }
  }
}

/** Up to `n` bytes from `at`; fewer at the file's end. */
export function readAt(fd: number, at: number, n: number): Buffer {
  const b = Buffer.allocUnsafe(n)
  let got = 0
  while (got < n) {
    const r = fs.readSync(fd, b, got, n - got, at + got)
    if (r === 0) break
    got += r
  }
  return got === n ? b : b.subarray(0, got)
}

/** Whether `p` is `root` or below it (real paths). */
export function inside(p: string, root: string): boolean {
  return p === root || p.startsWith(root === "/" ? "/" : root + "/")
}

/** Where a raw path really leads, or `undefined`. Only looks at names and links: opens nothing. */
export function realOf(raw: string): string | undefined {
  try {
    return fs.realpathSync(Buffer.from(path.resolve("/", raw), "latin1"), { encoding: "buffer" }).toString("latin1")
  } catch {
    return undefined
  }
}
