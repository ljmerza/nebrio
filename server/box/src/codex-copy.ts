/**
 * The conversation of an isolated session of Codex's, where the readers find it. Codex names itself only once it runs, so no folder of the
 * server's can be mounted for it beforehand: it lies in the session's own volume, and this one file is copied out of there as it grows, by a
 * program of the image's inside (image/codex.py), to `less-reach/<Codex's id>/agent/sessions/…`. Nothing else of any volume is ever asked for.
 */
import fs from "node:fs"
import path from "node:path"
import { append, FILE_MAX, takeLines, type MirrorState } from "./mirror.ts"
import type { DockerResult } from "./ports.ts"
import { isObj } from "./util.ts"

/** How far the copy may be behind: each look is a call to Docker of some tenths of a second. */
export const COPY_EVERY_MS = 5_000
/** One call: a turn's lines and more. Where a line is longer than that, as much as a call can bring. */
const PART_BYTES = 1024 * 1024
const LONG_BYTES = 8 * 1024 * 1024
const CALL_MS = 20_000

/** What is known of it: Codex's own id, and where in Codex's folder its file lies. */
export interface Named {
  sessionId: string
  file?: string
}
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const FILE = /^sessions\/\d{4}\/\d{2}\/\d{2}\/rollout-[A-Za-z0-9._-]{1,120}\.jsonl$/
const isFileOf = (file: unknown, id: string): file is string => typeof file === "string" && FILE.test(file) && file.endsWith(`-${id}.jsonl`)
export const isNamed = (v: unknown): v is Named => isObj(v) && typeof v.sessionId === "string" && ID.test(v.sessionId) && (v.file === undefined || isFileOf(v.file, v.sessionId))

export interface CodexCopyOptions {
  /** Runs `codex.py read` in the session's container with this to read. */
  read(ask: string, timeoutMs: number): Promise<DockerResult>
  /** The server's folder for the conversation of this id. */
  to(sessionId: string): string
  now(): number
  mirror: MirrorState
  named?: Named
  /** Keeps on disk what is known now. */
  keep(): void
}

export class CodexCopy {
  readonly #o: CodexCopyOptions
  #at: Named | undefined
  #going: Promise<boolean> | null = null
  #lookedAt = -Infinity

  constructor(o: CodexCopyOptions) {
    this.#o = o
    this.#at = o.named
  }
  get named(): Named | undefined {
    return this.#at
  }

  /** From now on this conversation is copied. True: what there is of it now can be read. */
  async begin(at: Named): Promise<boolean> {
    if (!isNamed(at) || (this.#at !== undefined && this.#at.sessionId !== at.sessionId)) return false
    // One that is being copied stays the file it is.
    if (this.#at?.file === undefined) this.#at = { sessionId: at.sessionId, ...(at.file !== undefined ? { file: at.file } : {}) }
    this.#o.keep()
    await this.sync()
    return this.#o.mirror.offsets[this.#at?.file ?? ""] !== undefined
  }
  /** When some time has passed. */
  look(): void {
    if (this.#at && !this.#going && this.#o.now() - this.#lookedAt >= COPY_EVERY_MS) void this.sync()
  }
  /** Up to what is there now. False: that couldn't be told. */
  async sync(): Promise<boolean> {
    // One that goes on may have looked before the last line was written.
    await this.#going
    return (this.#going ??= this.#copy().catch(() => false).finally(() => {
      this.#lookedAt = this.#o.now()
      this.#going = null
    }))
  }

  async #copy(): Promise<boolean> {
    const at = this.#at
    if (!at) return true
    const { mirror } = this.#o
    /** Its first copy grows beside its place and is put there whole: what a session that went on had before stays readable until then. */
    let fresh: { offsets: Record<string, number>; inLong?: Record<string, true> } | null = null
    let most = PART_BYTES
    for (;;) {
      const st = fresh ?? mirror
      const from = at.file === undefined ? 0 : st.offsets[at.file] ?? 0
      const got = await this.#part(at, from, most)
      if (got === "none") return true
      if (got === null) return false
      const file = (at.file ??= got.file)
      const to = path.join(this.#o.to(at.sessionId), ...file.split("/"))
      if (mirror.offsets[file] === undefined && !fresh) {
        fresh = { offsets: {} }
        fs.rmSync(`${to}.new`, { force: true })
      }
      const now = fresh ?? mirror
      const { lines, used } = takeLines(got.data, file, now, LONG_BYTES - 1)
      append(fresh ? `${to}.new` : to, lines)
      if (used > 0) now.offsets[file] = from + used
      const more = got.size > from + got.data.length
      if (used === 0 && more && most < LONG_BYTES) {
        most = LONG_BYTES
        continue
      }
      most = PART_BYTES
      if (more && used > 0) continue
      if (fresh) {
        // Not a whole line yet.
        if (fresh.offsets[file] === undefined || !fs.existsSync(`${to}.new`)) return true
        fs.renameSync(`${to}.new`, to)
        mirror.offsets[file] = fresh.offsets[file]!
        if (fresh.inLong?.[file]) (mirror.inLong ??= {})[file] = true
      }
      this.#o.keep()
      return true
    }
  }

  /** `none`: there is no such file yet. Null: nobody answered, or not as our own program does. */
  async #part(at: Named, from: number, most: number): Promise<{ file: string; size: number; data: Buffer } | "none" | null> {
    const r = await this.#o.read(JSON.stringify({ id: at.sessionId, ...(at.file !== undefined ? { file: at.file } : {}), from, most }), CALL_MS)
    if (r.code !== 0) return null
    let v: unknown
    try {
      v = JSON.parse(r.stdout)
    } catch {
      return null
    }
    if (!isObj(v) || v.v !== 1) return null
    if (v.file === null) return "none"
    if (!isFileOf(v.file, at.sessionId) || (at.file !== undefined && v.file !== at.file) || typeof v.data !== "string" || typeof v.size !== "number") return null
    const data = Buffer.from(v.data, "base64")
    return data.length > most || from + data.length > FILE_MAX ? null : { file: v.file, size: v.size, data }
  }
}
