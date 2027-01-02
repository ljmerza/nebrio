/**
 * Keeping up with a file that grows while it is read. Only whole lines (ending in "\n") are given, numbered from the
 * file's start; a half line waits for its end. A file cut short, replaced (another inode, or other bytes where read
 * ones were) or deleted is noticed; then reading starts again from the beginning and `reset` says why. A line longer
 * than `maxLineBytes` is never held: it is skipped as it streams past and given as `tooLong`.
 *
 * Changes are noticed through one shared watch per folder (inotify(7) on Linux: nothing at all happens while the file is
 * quiet). Only where a folder can't be watched (it isn't there yet, or its watch broke) does a timer look instead.
 * Nothing read is ever reported anywhere but to the owner's callback.
 *
 * A file in a session's own place, which it can make as large as it likes, is read up to a limit (`inside.ts`): what
 * comes after is as if it weren't there.
 */
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { fileFacts, mostBytesOf, openFile } from "./inside.ts"
import { TAIL_DEFAULTS } from "./limits.ts"

export interface Line {
  /** 0-based number of the line in the file. */
  no: number
  /** The text, without its "\n". Empty when `tooLong`. */
  text: string
  /** The line was longer than allowed and was skipped. */
  tooLong?: boolean
}

export type ResetWhy = "cut_short" | "reappeared" | "replaced"

export interface TailOptions {
  /** Whole lines, in order. Called synchronously within a read; may be called many times per read. */
  lines(batch: Line[]): void
  /** The file was rewritten: forget everything; lines start again at 0. */
  reset?(why: ResetWhy): void
  /** The file is gone (deleted or moved away). Reading resumes, from the start, if it comes back. */
  gone?(): void
  /** After every read that reached the end of the file. */
  caughtUp?(): void
  maxLineBytes?: number
  chunkBytes?: number
  /** How often to look when the folder can't be watched, in ms. 0: never. */
  pollMs?: number
  /** Joins bursts of change notices. */
  debounceMs?: number
}

/** So many bytes from a file's beginning tell whether it is still the same file: each of these conversations begins with an id or a time within them. */
const FINGER = 64

/** Somebody who waits for something in a folder: for one name, or for any. `name` is what changed, where that is told. */
interface Waiting {
  name?: string
  news: (name?: string) => void
  /** The watch can't go on. */
  lost?: (() => void) | undefined
}
interface Watch {
  stop: () => void
  /** Whether the folder is watched; else it isn't there (yet), or can't be. */
  watched: boolean
}

/** One watch per folder, shared by all who wait for something in it. */
class FolderWatches {
  readonly #folders = new Map<string, { watcher: fs.FSWatcher | null; waiting: Set<Waiting> }>()

  /** Watches `file`'s folder for it. */
  add(file: string, news: () => void, lost?: () => void): Watch {
    return this.#add(path.dirname(file), { name: path.basename(file), news, lost })
  }

  /** Watches a folder for anything in it. */
  addFolder(dir: string, news: (name?: string) => void, lost?: () => void): Watch {
    return this.#add(dir, { news, lost })
  }

  #add(dir: string, who: Waiting): Watch {
    const folder = this.#folders.get(dir) ?? { watcher: null, waiting: new Set<Waiting>() }
    this.#folders.set(dir, folder)
    folder.waiting.add(who)
    folder.watcher ??= this.#watch(dir, folder)
    return {
      watched: folder.watcher !== null,
      stop: () => {
        if (!folder.waiting.delete(who) || folder.waiting.size > 0) return
        folder.watcher?.close()
        folder.watcher = null
        if (this.#folders.get(dir) === folder) this.#folders.delete(dir)
      },
    }
  }

  #watch(dir: string, folder: { watcher: fs.FSWatcher | null; waiting: Set<Waiting> }): fs.FSWatcher | null {
    const tell = (name: string | undefined): void => {
      for (const w of [...folder.waiting]) if (name === undefined || w.name === undefined || w.name === name) w.news(name)
    }
    try {
      const watcher = fs.watch(dir, { persistent: false }, (_what, name) => tell(name ?? undefined))
      watcher.on("error", () => {
        watcher.close()
        if (folder.watcher === watcher) folder.watcher = null
        for (const w of [...folder.waiting]) w.lost?.()
        tell(undefined)
      })
      return watcher
    } catch {
      return null
    }
  }

  /** So that a test can see no folder is watched any more. */
  count(): number {
    return this.#folders.size
  }
}

export const folderWatches = new FolderWatches()

export class FileTail {
  readonly path: string
  readonly #o: TailOptions & typeof TAIL_DEFAULTS
  /** Times the file was opened to look: a quiet, watched file doesn't add to it. */
  looks = 0
  /** Which file it was at the last look; null while there is none. */
  #file: { dev: number; ino: number } | null = null
  #wasThere = false
  /** Its first bytes, as far as they were read, up to `FINGER`. */
  #finger = Buffer.alloc(0)
  #offset = 0
  /** The number of the line being read, and what is held of it; null: it is too long already, and passed over. */
  #no = 0
  #held: Buffer[] | null = []
  #heldBytes = 0

  #reading: Promise<void> | null = null
  #again = false
  #started = false
  #stopped = false
  #watch: Watch | null = null
  #poll: NodeJS.Timeout | undefined
  #soon: NodeJS.Timeout | undefined

  constructor(file: string, o: TailOptions) {
    this.path = file
    const { chunkBytes, debounceMs, maxLineBytes, pollMs } = TAIL_DEFAULTS
    this.#o = { ...o, chunkBytes: o.chunkBytes ?? chunkBytes, debounceMs: o.debounceMs ?? debounceMs, maxLineBytes: o.maxLineBytes ?? maxLineBytes, pollMs: o.pollMs ?? pollMs }
  }

  /** Bytes read so far (whole lines and the half line held). */
  get offset(): number {
    return this.#offset
  }

  /** Whether the file was there at the last look. */
  get exists(): boolean {
    return this.#file !== null
  }

  // ---- When to look

  /** Reads to the end once. While somebody reads already, that one goes to the new end. */
  readOnce(): Promise<void> {
    this.#again = true
    return (this.#reading ??= this.#readOn().finally(() => (this.#reading = null)))
  }

  async #readOn(): Promise<void> {
    while (this.#again) {
      this.#again = false
      await this.#look()
      if (this.#stopped) return
    }
  }

  /** Reads to the end, then keeps up until `stop`. Resolves after the first read. */
  async start(): Promise<void> {
    if (this.#started) return this.#reading ?? undefined
    this.#started = true
    this.#watchFolder()
    await this.readOnce()
  }

  #watchFolder(): void {
    this.#watch?.stop()
    this.#watch = folderWatches.add(this.path, () => this.poke(), () => {
      this.#watch?.stop()
      this.#watch = null
      this.#lookNowAndThen()
    })
    if (!this.#watch.watched) this.#lookNowAndThen()
  }

  /** Until the folder can be watched: it may be there the next time. */
  #lookNowAndThen(): void {
    if (this.#stopped || this.#poll !== undefined || this.#o.pollMs <= 0) return
    this.#poll = setInterval(() => {
      this.#watchFolder()
      if (this.#watch?.watched) {
        clearInterval(this.#poll)
        this.#poll = undefined
      }
      this.poke()
    }, this.#o.pollMs)
    this.#poll.unref()
  }

  /** Something may have changed: read soon. */
  poke(): void {
    if (this.#stopped) return
    this.#soon ??= setTimeout(() => {
      this.#soon = undefined
      void this.readOnce()
    }, this.#o.debounceMs).unref()
  }

  stop(): void {
    this.#stopped = true
    this.#watch?.stop()
    this.#watch = null
    clearInterval(this.#poll)
    clearTimeout(this.#soon)
  }

  // ---- What there is

  async #look(): Promise<void> {
    this.looks++
    const fh = await openFile(this.path).catch(() => null)
    if (fh === null) {
      if (this.#file === null) return
      this.#file = null
      this.#o.gone?.()
      return
    }
    try {
      const { dev, ino, size } = await fh.stat()
      const why = await this.#rewritten(fh, { dev, ino, size })
      this.#file = { dev, ino }
      this.#wasThere = true
      if (why !== undefined) {
        this.#finger = Buffer.alloc(0)
        this.#offset = 0
        this.#no = 0
        this.#nextLine()
        this.#o.reset?.(why)
      }
      await this.#readTo(fh, Math.min(size, mostBytesOf(this.path)))
      this.#o.caughtUp?.()
    } finally {
      await fh.close().catch(() => {})
    }
  }

  /** Whether what was read before is no longer the beginning of this file. */
  async #rewritten(fh: fsp.FileHandle, now: { dev: number; ino: number; size: number }): Promise<ResetWhy | undefined> {
    if (this.#file === null) return this.#wasThere ? "reappeared" : undefined
    if (now.dev !== this.#file.dev || now.ino !== this.#file.ino) return "replaced"
    if (now.size < this.#offset) return "cut_short"
    if (this.#finger.length === 0) return undefined
    const finger = Buffer.alloc(this.#finger.length)
    await fh.read(finger, 0, finger.length, 0)
    return finger.equals(this.#finger) ? undefined : "replaced"
  }

  async #readTo(fh: fsp.FileHandle, end: number): Promise<void> {
    if (this.#offset >= end) return
    const chunk = Buffer.allocUnsafe(Math.min(this.#o.chunkBytes, end - this.#offset))
    while (this.#offset < end && !this.#stopped) {
      const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, end - this.#offset), this.#offset)
      if (bytesRead === 0) return
      const read = chunk.subarray(0, bytesRead)
      if (this.#offset < FINGER) this.#finger = Buffer.concat([this.#finger, read.subarray(0, FINGER - this.#offset)])
      this.#split(read)
      this.#offset += bytesRead
    }
  }

  // ---- Lines

  #split(read: Buffer): void {
    const lines: Line[] = []
    let from = 0
    for (let end = read.indexOf("\n"); end >= 0; end = read.indexOf("\n", from)) {
      this.#hold(read.subarray(from, end))
      lines.push(this.#held === null ? { no: this.#no, text: "", tooLong: true } : { no: this.#no, text: (this.#held.length === 1 ? this.#held[0]! : Buffer.concat(this.#held)).toString("utf8") })
      this.#no++
      this.#nextLine()
      from = end + 1
    }
    // Copied: the next reading writes over what was read.
    if (from < read.length) this.#hold(Buffer.from(read.subarray(from)))
    if (lines.length > 0) this.#o.lines(lines)
  }

  #hold(piece: Buffer): void {
    this.#heldBytes += piece.length
    if (this.#heldBytes > this.#o.maxLineBytes) this.#held = null
    this.#held?.push(piece)
  }

  #nextLine(): void {
    this.#held = []
    this.#heldBytes = 0
  }
}

/** Splits a whole file into lines without keeping more than one line: for one-off readers (search, use, hand-over). */
export async function eachLine(
  file: string,
  fn: (line: Line) => boolean | void,
  o: { maxLineBytes?: number; chunkBytes?: number; until?: () => boolean } = {},
): Promise<"done" | "missing" | "stopped"> {
  let stopped = false
  const tail = new FileTail(file, {
    maxLineBytes: o.maxLineBytes,
    chunkBytes: o.chunkBytes,
    lines: (batch) => {
      if (stopped) return
      for (const l of batch) {
        if (fn(l) === false || o.until?.()) {
          stopped = true
          tail.stop()
          return
        }
      }
    },
  })
  // Not there, or not to be opened (`inside.ts`): as if it weren't there.
  if (!(await fileFacts(file))?.isFile) return "missing"
  await tail.readOnce()
  return stopped ? "stopped" : "done"
}
