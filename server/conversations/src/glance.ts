/**
 * What a row in the history needs of a conversation: its name, folder, last words and how it ended. A conversation of usual size is read
 * whole; of a very large one only the beginning and the end, so that a page of the history never waits for gigabytes.
 */
import type { FileHandle } from "node:fs/promises"
import { Deriver } from "./derive.ts"
import type { LineReader } from "./happen.ts"
import { mostBytesOf, openFile } from "./inside.ts"
import { Kept } from "./kept.ts"
import { HISTORY_LIMITS } from "./limits.ts"
import { lineReaderFor, parseLine } from "./reader.ts"
import type { ConversationAt, Said } from "./said.ts"

/** A conversation known from parts of its file. Only whole lines count, and a damaged one costs only itself. */
export class PartsRead {
  readonly deriver: Deriver
  readonly #fh: FileHandle
  readonly #lines: LineReader
  readonly #each: ((line: object) => void) | undefined
  readonly size: number
  #no = 0

  /** `each`: shown every line that can be read, before the deriver takes it. */
  private constructor(at: ConversationAt, fh: FileHandle, size: number, helper: boolean, each?: (line: object) => void) {
    this.deriver = new Deriver({ at, keepEntries: false })
    this.#fh = fh
    this.#lines = lineReaderFor(at.agent, helper)
    this.#each = each
    this.size = size
  }

  /** What `take` makes of the file; null when it can't be read. */
  static async of<T>(at: ConversationAt, take: (open: (o?: { helper?: boolean; each?: (line: object) => void }) => PartsRead) => Promise<T>): Promise<T | null> {
    const fh = await openFile(at.path).catch(() => null)
    if (fh === null) return null
    try {
      const size = Math.min((await fh.stat()).size, mostBytesOf(at.path))
      return await take((o = {}) => new PartsRead(at, fh, size, o.helper === true, o.each))
    } catch {
      return null
    } finally {
      await fh.close().catch(() => {})
    }
  }

  /** The first `bytes`, as far as whole lines go. */
  beginning(bytes: number): Promise<void> {
    return this.#take(0, Math.min(bytes, this.size))
  }

  /** The last `bytes`. */
  end(bytes: number): Promise<void> {
    // From one byte sooner: a part that begins right at a line's start isn't to lose that line.
    return this.#take(Math.max(0, this.size - bytes - 1), this.size)
  }

  async #take(from: number, to: number): Promise<void> {
    const part = Buffer.allocUnsafe(to - from)
    let read = 0
    while (read < part.length) {
      const { bytesRead } = await this.#fh.read(part, read, part.length - read, from + read)
      if (bytesRead === 0) break
      read += bytesRead
    }
    const there = part.subarray(0, read)
    // A part from the middle begins in a line that was begun before it; without an end in it, all of it is that one.
    let start = from === 0 ? 0 : there.indexOf("\n") + 1 || read
    for (let end = there.indexOf("\n", start); start < read && end >= 0; end = there.indexOf("\n", start)) {
      this.#line(there.toString("utf8", start, end))
      start = end + 1
    }
  }

  #line(text: string): void {
    const no = this.#no++
    const line = parseLine(text)
    if (typeof line !== "object" || line === null) return
    this.#each?.(line)
    try {
      this.deriver.line(no, this.#lines.read(line, no))
    } catch {
      // of a shape no reader expected
    }
  }
}

/** Null: there is something, but not to be read. */
export function glance(at: ConversationAt, o: { wholeBytes?: number; endBytes?: number } = {}): Promise<Said | null> {
  const { wholeBytes, endBytes } = { ...HISTORY_LIMITS, ...o }
  return PartsRead.of(at, async (open) => {
    const parts = open()
    if (parts.size <= wholeBytes) await parts.beginning(parts.size)
    else {
      await parts.beginning(endBytes)
      await parts.end(endBytes)
    }
    return parts.deriver.said(at)
  })
}

/** The same, kept: the next page or search reads only what has changed since. */
export class Glances {
  readonly #kept = new Kept<Said>(HISTORY_LIMITS.kept)

  of(at: ConversationAt, bytes: number, lastWrittenAt: number): Promise<Said | null> {
    const read = async (): Promise<Said> => {
      const said = await glance(at)
      if (said === null) throw new Error("not to be read")
      return said
    }
    return this.#kept.of(at.path, { size: bytes, mtimeMs: lastWrittenAt }, read).catch(() => null)
  }
}
