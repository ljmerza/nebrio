/**
 * Uploads (PROTOCOL §2.4, STORAGE §2.6, CS-46): `PUT` and `HEAD /v1/uploads/<uploadId>`, and what is kept of them, `attachments/<uploadId>/` with
 *
 * - `meta.json`, whose upload it is and how much of it came. Without a sound one the rest is worth nothing and goes;
 * - `data`, always under this name: the one the phone gave is cleaned, shown and never decides where anything lies;
 * - `named/<its own name>`, the same file once more, when it is whole. An agent is told of a file by its path and takes it for a picture by the
 *   path's ending, so this is the path `state` gives to whoever sends a message with it.
 *
 * What arrived before a connection broke stays, `HEAD` says how much, and a `PUT` with `content-range` goes on from there; one without begins anew.
 */
import { existsSync } from "node:fs"
import { link, mkdir } from "node:fs/promises"
import path from "node:path"
import { FILES as KEPT, type StateFolder } from "../../storage/src/index.ts"
import { writeHttp, type QueuedMessage, type Refusal } from "../../codec/src/index.ts"
import type { AttachmentMeta } from "../../../contract/ts/storage.ts"
import { pictureMime } from "./names.ts"
import { bodyOverMost, errorWord, type Clock, type FilesProblem, type HttpReply, type HttpRoute, type JudgedRequest, type Timer } from "./ports.ts"
import { DAY, FILES, HOUR, MINUTE, SECOND, UPLOADS } from "./values.ts"
import { attachmentTooLarge, busy, invalid, serverBroke, asksTooMuch } from "./words.ts"

/** The id is the app's own word for its upload and becomes a folder's name: the letters RFC 3986 §2.3 leaves as they are in an address, no dot first. */
const UPLOAD_ID = /^[\w~-][\w.~-]{0,63}$/

/** What isn't to be seen in a name or turns its reading round: control and format characters, half a pair, and the two that end a line (Unicode's Cc, Cf, Cs, Zl, Zp). */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu

/**
 * The sender's name, cleaned (CS-46): its last step, on one line, at most `UPLOADS.name` characters, of a longer one the beginning and the end with `~`
 * between. Null when nothing is left that names a file.
 */
export function cleanUploadName(sent: string | undefined): string | null {
  let said: string
  try {
    said = decodeURIComponent(sent ?? "")
  } catch {
    return null
  }
  const name = said.split(/[/\\]/).at(-1)!.replace(UNSEEN, "").replace(/\s+/g, " ").trim()
  if (/^\.*$/.test(name)) return null
  const letters = [...name]
  if (letters.length <= UPLOADS.name) return name
  return [...letters.slice(0, UPLOADS.name - 1 - UPLOADS.nameEnd), "~", ...letters.slice(-UPLOADS.nameEnd)].join("")
}

/** The upload's own name as the last step of a path that stands in a message: nothing in it that would need quoting there, and never too long for a file system. */
export function nameInPath(name: string): string {
  const plain = name.replace(/[\s"'`@\\]+/g, "-").replace(/^[.-]+/, "")
  const last = /\.[A-Za-z0-9]+$/.exec(plain)?.[0] ?? ""
  const ending = last.length - 1 <= UPLOADS.pathEnding ? last : ""
  return plain === last || Buffer.byteLength(plain) > UPLOADS.pathNameBytes ? `file${ending}` : plain
}

export interface UploadsOptions {
  folder: StateFolder
  /** The given `kept-messages.json`: an upload a waiting message needs is kept past its days. */
  kept: { list(): readonly { queued: QueuedMessage }[] }
  clock: Clock
  timer: Timer
  report?(p: FilesProblem): void
  limits?: Partial<{ newPerHour: number; putsPerMinute: number }>
}

/** What a `PUT` asks for, once it is one that can be answered at all. */
interface Asked {
  id: string
  deviceId: string
  name: string
  /** The bytes this one brings, `to` the last of them; without it, all from the first. */
  part: { from: number; to: number } | null
  /** How large it will be when all of it is here; not every part says so. */
  total: number | undefined
}

/** How a `PUT` ends. `received`: PROTOCOL §2.4 has it told where the app goes on from another place than it thought. */
type End = { whole: AttachmentMeta } | { partUpTo: number } | { refused: Refusal; received?: number } | "cut"

/** How a body ended: at its end, by a broken connection, or with more than the way in lets through (`too_large`) or than was said (`too_long`). */
type BodyEnd = "all" | "cut" | "too_large" | "too_long"

const isWhole = (m: AttachmentMeta): boolean => m.size > 0 && m.received >= m.size

/** At most `most` within `ms`, for each device. */
class Often {
  readonly #most: number
  readonly #ms: number
  readonly #times = new Map<string, number[]>()

  constructor(most: number, ms: number) {
    this.#most = most
    this.#ms = ms
  }

  /** Counts one, or says in how many seconds the next may come. */
  count(deviceId: string, now: number): number | undefined {
    const times = (this.#times.get(deviceId) ?? []).filter((t) => t > now - this.#ms)
    this.#times.set(deviceId, times)
    if (times.length >= this.#most) return Math.ceil((times[0]! + this.#ms - now) / SECOND)
    times.push(now)
    return undefined
  }
}

export class UploadStore {
  readonly #o: UploadsOptions
  readonly #kept = new Map<string, AttachmentMeta>()
  readonly #arriving = new Set<string>()
  readonly #begun: Often
  readonly #puts: Often
  #stopSweep: (() => void) | null = null

  constructor(o: UploadsOptions) {
    this.#o = o
    this.#begun = new Often(o.limits?.newPerHour ?? UPLOADS.newPerHour, HOUR)
    this.#puts = new Often(o.limits?.putsPerMinute ?? UPLOADS.putsPerMinute, MINUTE)
  }

  // ---- what is kept, and for how long ---------------------------------------------------------------------------------

  /** Reads what is kept, and sweeps out what has run out, now and every hour. */
  async start(): Promise<void> {
    await this.#sweeping(() => this.#load())
    const again = async (): Promise<void> => {
      await this.sweep()
      this.#stopSweep = this.#o.timer.after(UPLOADS.sweepMs, () => void again())
    }
    await again()
  }

  stop(): void {
    this.#stopSweep?.()
    this.#stopSweep = null
  }

  async #load(): Promise<void> {
    const { folder } = this.#o
    for (const id of (await folder.list("attachments")).filter((name) => UPLOAD_ID.test(name)))
      await this.#sweeping(async () => {
        const r = await folder.readJson(`attachments/${id}/meta.json`, KEPT.attachment.shape)
        const meta = r.kind === "ok" ? (r.value as unknown as AttachmentMeta) : undefined
        if (meta?.uploadId === id) this.#kept.set(id, meta)
        // STORAGE §2.6: missing or damaged, it counts as run out. What a newer version wrote is for that one.
        else if (r.kind !== "newer") await folder.removeTree(`attachments/${id}`)
      })
  }

  async #sweeping(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (e) {
      this.#o.report?.({ kind: "sweep_failed", what: "attachments", why: errorWord(e) })
    }
  }

  /** The uploads that waiting messages carry. */
  #waitedFor(): Set<string> {
    return new Set(this.#o.kept.list().flatMap((k) => k.queued.attachments.flatMap((a) => ("uploadId" in a ? [a.uploadId as string] : []))))
  }

  #ranOut(m: AttachmentMeta, waitedFor = this.#waitedFor()): boolean {
    return !waitedFor.has(m.uploadId) && this.#o.clock.now() > (isWhole(m) ? m.keepUntil : m.receivedAt + UPLOADS.unfinishedDays * DAY)
  }

  /** Removes what has run out. */
  async sweep(): Promise<void> {
    const waitedFor = this.#waitedFor()
    for (const [id, m] of [...this.#kept]) {
      if (!this.#arriving.has(id) && this.#ranOut(m, waitedFor)) {
        await this.#sweeping(async () => {
          await this.#o.folder.removeTree(`attachments/${id}`)
          this.#kept.delete(id)
        })
      }
    }
  }

  /** For whoever sends a message with it. */
  state(uploadId: string): { kind: "complete"; path: string } | { kind: "incomplete" } | { kind: "missing" } {
    const m = this.#kept.get(uploadId)
    if (!m || this.#ranOut(m)) return { kind: "missing" }
    if (!isWhole(m)) return { kind: "incomplete" }
    const named = this.#named(m)
    return { kind: "complete", path: existsSync(named) ? named : this.#o.folder.abs(`attachments/${uploadId}/data`) }
  }

  #named(m: AttachmentMeta): string {
    return this.#o.folder.abs(`attachments/${m.uploadId}/named/${nameInPath(m.name)}`)
  }

  /** Its second name. Where the disk knows no second names it goes by `data`. */
  async #giveName(m: AttachmentMeta): Promise<void> {
    const named = this.#named(m)
    try {
      await mkdir(path.dirname(named), { recursive: true, mode: 0o700 })
      await link(this.#o.folder.abs(`attachments/${m.uploadId}/data`), named)
    } catch (e) {
      this.#o.report?.({ kind: "upload_store_failed", why: errorWord(e) })
    }
  }

  async #save(m: AttachmentMeta): Promise<void> {
    await this.#o.folder.writeFile(`attachments/${m.uploadId}/meta.json`, JSON.stringify(m), { mode: 0o600 })
  }

  // ---- routes ---------------------------------------------------------------------------------------------------------

  routes(): HttpRoute[] {
    const at = { path: "/v1/uploads/", credential: "device" } as const
    return [
      { ...at, method: "PUT", takes: { body: "stream", max: UPLOADS.bytes }, handle: (req, reply) => this.#put(req, reply) },
      {
        ...at, method: "HEAD", takes: { body: "none" },
        // Another device's is as if it weren't there.
        handle: async (req, reply) => {
          const m = this.#kept.get(req.param ?? "")
          await reply.send(200, { "x-received": m?.deviceId === req.device.deviceId ? m.received : 0, "content-length": 0 })
        },
      },
    ]
  }

  async #put(req: JudgedRequest, reply: HttpReply): Promise<void> {
    const asked = this.#asked(req)
    if ("cause" in asked) return reply.refuse(asked)
    if (this.#arriving.has(asked.id)) return reply.refuse(busy("That file is already arriving.", UPLOADS.busySeconds))
    this.#arriving.add(asked.id)
    let end: End
    try {
      end = await this.#take(asked, req.stream)
    } catch (e) {
      this.#o.report?.({ kind: "upload_store_failed", why: errorWord(e) })
      end = { refused: serverBroke("The file couldn't be kept on the server.") }
    } finally {
      // Before the answer goes out: the app may send the next part, or the same again, the moment it has it.
      this.#arriving.delete(asked.id)
    }
    // Nobody is there any more to be answered.
    if (end === "cut") return
    if ("whole" in end) {
      const { uploadId, name, size, keepUntil: keptUntil, picture } = end.whole
      return reply.json(200, writeHttp("http.upload.answer", { uploadId, name, size, keptUntil, picture }))
    }
    if ("partUpTo" in end) return reply.send(202, { "x-received": end.partUpTo, "content-length": 0 })
    if (end.received === undefined) return reply.refuse(end.refused)
    return reply.send(409, { "content-type": "application/json", "x-received": end.received }, writeHttp("http.refusal", end.refused))
  }

  /** What the request's head says, or why it can't be taken. Nothing is kept yet. */
  #asked(req: JudgedRequest): Asked | Refusal {
    const id = req.param ?? ""
    const { deviceId } = req.device
    if (!UPLOAD_ID.test(id)) return invalid("An upload's id is made differently. Begin again with a proper one.", "uploadId")
    const wait = this.#puts.count(deviceId, this.#o.clock.now())
    if (wait !== undefined) return asksTooMuch(wait, "This device is sending more files at once than fit. The next can go when one has arrived.")

    const length = /^\d{1,15}$/.test(req.header("content-length") ?? "") ? Number(req.header("content-length")) : undefined
    const range = req.header("content-range")
    let part: Asked["part"] = null
    let total = length
    if (range !== undefined) {
      const [from, to, all] = (/^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15})$/.exec(range.trim()) ?? []).slice(1).map(Number)
      if (from === undefined || to === undefined || all === undefined || from > to || to >= all || (length !== undefined && length !== to - from + 1)) return invalid("That part of the file can't be taken.", "content-range")
      part = { from, to }
      total = all
    }
    if (total !== undefined && total > UPLOADS.bytes) return attachmentTooLarge(UPLOADS.bytes, total)
    if (total === 0) return EMPTY
    const name = cleanUploadName(req.header("x-file-name"))
    if (name === null) return invalid("That file's name can't be written into a message safely. Rename it and attach it again.", "name")

    // On a disk that takes capitals and small letters for the same, two ids would share a folder.
    const had = this.#kept.get(id) ?? [...this.#kept.values()].find((m) => m.uploadId.toLowerCase() === id.toLowerCase())
    if (had && (had.uploadId !== id || had.deviceId !== deviceId)) return invalid("This id belongs to another upload. Begin again with one of your own.", "uploadId")
    return { id, deviceId, name, part, total }
  }

  /** Takes the bytes in. One at a time for each id. */
  async #take(asked: Asked, stream: AsyncIterable<Uint8Array> | null): Promise<End> {
    const { id, deviceId, name, part, total } = asked
    const now = this.#o.clock.now()
    const had = this.#kept.get(id)
    if (had && isWhole(had) && (total === undefined || total === had.size)) {
      // The same once more: the same answer, and nothing written.
      for await (const _ of arriving(stream)) continue
      return { whole: had }
    }
    if (!had) {
      const wait = this.#begun.count(deviceId, now)
      if (wait !== undefined) return { refused: asksTooMuch(wait, "This device has sent its fill of files for the hour.") }
    }
    // Only a part goes on, and only with the file it began with, as far as its size was known.
    const goesOn = had !== undefined && !isWhole(had) && part !== null && (had.size === 0 || had.size === total)
    const here = goesOn ? had.received : 0
    if (part && part.from > here) return { refused: invalid("The server has less of this file than that; send the rest from where it says.", "content-range"), received: here }

    let m: AttachmentMeta
    if (goesOn) m = Object.assign(had, { name, size: total ?? had.size })
    else {
      await this.#o.folder.removeTree(`attachments/${id}`)
      m = { format: 1, uploadId: id, deviceId, name, size: total ?? 0, picture: false, receivedAt: now, keepUntil: now + UPLOADS.days * DAY, received: 0 }
      this.#kept.set(id, m)
      await this.#save(m)
    }

    const end = await this.#write(m, part?.from ?? 0, part ? part.to + 1 : m.size || UPLOADS.bytes, stream)
    if (end === "all" && m.received === 0) {
      this.#kept.delete(id)
      await this.#o.folder.removeTree(`attachments/${id}`)
      return { refused: EMPTY }
    }
    if (end === "all" && isWhole(m)) {
      m.receivedAt = this.#o.clock.now()
      m.keepUntil = m.receivedAt + UPLOADS.days * DAY
      await this.#save(m)
      await this.#giveName(m)
      return { whole: m }
    }
    await this.#save(m)
    if (end === "too_large") return { refused: attachmentTooLarge(UPLOADS.bytes) }
    if (end === "too_long") return { refused: invalid("More arrived than the file's size.", "content-range") }
    return end === "cut" ? end : { partUpTo: m.received }
  }

  /** Writes what arrives to its place in `data`, from `from` to before `until`, and notes in `m` what is known by it. */
  async #write(m: AttachmentMeta, from: number, until: number, stream: AsyncIterable<Uint8Array> | null): Promise<BodyEnd> {
    const data = await this.#o.folder.openPrivate(`attachments/${m.uploadId}/data`)
    try {
      let at = from
      let end: BodyEnd = "all"
      for await (const bytes of arriving(stream)) {
        if (typeof bytes === "string" || at + bytes.length > until) {
          end = typeof bytes === "string" ? bytes : "too_long"
          break
        }
        for (let done = 0; done < bytes.length; ) done += await data.write(bytes, done, bytes.length - done, at + done)
        at += bytes.length
        m.received = Math.max(m.received, at)
      }
      // One whose size nobody said ends where it ended.
      if (end === "all") m.size ||= m.received
      if (isWhole(m)) {
        const head = new Uint8Array(FILES.head)
        m.picture = pictureMime(head.subarray(0, await data.read(head, 0, head.length, 0))) !== null
      }
      await data.sync()
      return end
    } finally {
      await data.close().catch(() => {})
    }
  }
}

const EMPTY = invalid("An empty file can't be attached.", "size")

/** What arrives, and last how it broke off, if it did: so that a broken connection and a full disk are never taken for one another. */
async function* arriving(stream: AsyncIterable<Uint8Array> | null): AsyncGenerator<Uint8Array | "cut" | "too_large"> {
  try {
    for await (const bytes of stream ?? []) yield bytes
  } catch (e) {
    yield bodyOverMost(e) ? "too_large" : "cut"
  }
}
