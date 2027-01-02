/**
 * `GET /v1/files/content` and `GET /v1/view/<ticket>` (PROTOCOL §2.4), as routes on the way in.
 *
 * What is sent is read from the descriptor that was judged. An app that goes on with a download says which version it has (`If-Range`); any other word than
 * the file's strong ETag now gets the whole file, so that two versions are never joined. A file that changes while it is sent is broken off, never finished
 * as if it were whole.
 */
import * as path from "node:path"
import type { FileHandle } from "node:fs/promises"
import { writeHttp } from "../../codec/src/index.ts"
import type { Judge } from "./judge.ts"
import { refusalOf, usablePath } from "./files.ts"
import type { HttpReply, HttpRoute, JudgedRequest } from "./ports.ts"
import type { Tickets } from "./tickets.ts"
import { bytesFrom, etagOf } from "./view.ts"
import { FILES } from "./values.ts"
import { badPath, fileRefused, gone, invalid, tooLargeBytes } from "./words.ts"

/** The bytes from `from` to before `to`; whether that is all there is; or that none of them are there. */
export type Wanted = { from: number; to: number; all: boolean } | "past_the_end"

/**
 * One range of bytes by RFC 9110 §14.1.2: `bytes=4-9`, `bytes=4-` or, the last six, `bytes=-6`. By §14.2 a server may pass over a `Range` it doesn't take:
 * several of them, one that runs backwards or another unit gets the whole file.
 */
export function wanted(range: string | undefined, size: number): Wanted {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/i.exec((range ?? "").replace(/[ \t]/g, "")) ?? []
  const whole = { from: 0, to: size, all: true }
  if (first === undefined || last === undefined || first + last === "" || (first !== "" && last !== "" && Number(first) > Number(last))) return whole
  const from = first === "" ? Math.max(0, size - Number(last)) : Number(first)
  const to = first === "" || last === "" ? size : Math.min(size, Number(last) + 1)
  return from < to ? { from, to, all: false } : "past_the_end"
}

/** RFC 8187 §3.2.1 leaves these as they are (`attr-char`); `encodeURIComponent` leaves four more, which are written out here. */
const inHeader = (name: string): string => encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** `content-disposition` with the name as RFC 6266 §4.3 has it, and a plain one for a reader that knows only that. No letter of a name can end the header or say something in it. */
export const asAttachment = (name: string): string => `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/gu, "_")}"; filename*=UTF-8''${inHeader(name)}`

export interface DownloadOptions {
  judge: Judge
  tickets: Tickets
  /** Tests: called after each piece sent, to change the file in the middle. */
  afterChunk?(): void | Promise<void>
}

export function downloadRoutes(o: DownloadOptions): HttpRoute[] {
  /** The file's bytes, as long as it stays the version `etag` names. */
  async function* sameVersion(h: FileHandle, from: number, to: number, etag: string): AsyncGenerator<Uint8Array> {
    let sent = 0
    for await (const piece of bytesFrom(h, from, to)) {
      yield piece
      sent += piece.length
      await o.afterChunk?.()
      if (etagOf(await h.stat({ bigint: true })) !== etag) throw new Error("the file changed")
    }
    if (sent < to - from) throw new Error("the file shrank")
  }

  async function content(req: JudgedRequest, reply: HttpReply): Promise<void> {
    const [asked = "", ...more] = req.query.getAll("path")
    if (more.length > 0 || !path.isAbsolute(asked) || !usablePath(asked)) return reply.refuse(badPath())
    const opened = await o.judge.openJudged(asked, "download", "file")
    if (!opened.ok) return reply.refuse(opened.why === "gone" && o.judge.attachmentPath(asked) ? fileRefused("not_kept") : refusalOf(opened, o.judge, asked))
    const { handle, stat } = opened
    try {
      if (!stat.isFile()) return reply.refuse(fileRefused("out_of_reach"))
      const size = Number(stat.size)
      if (size > FILES.downloadBytes) return reply.refuse(tooLargeBytes(FILES.downloadBytes, size, fileRefused("too_big", { size }).says), 413)
      const etag = etagOf(stat)
      const ofThis = (req.header("if-range") ?? etag) === etag
      const part = wanted(ofThis ? req.header("range") : undefined, size)
      if (part === "past_the_end") {
        const says = invalid("That part of the file isn't there; download it again from the start.")
        return await reply.send(416, { "content-type": "application/json", "content-range": `bytes */${size}`, etag }, writeHttp("http.refusal", says))
      }
      const { from, to, all } = part
      const headers = {
        "content-type": "application/octet-stream", "content-disposition": asAttachment(path.basename(opened.real)), "content-length": to - from,
        etag, "accept-ranges": "bytes", ...(all ? {} : { "content-range": `bytes ${from}-${to - 1}/${size}` }),
      }
      await reply.send(all ? 200 : 206, headers, sameVersion(handle, from, to, etag))
    } finally {
      await handle.close().catch(() => {})
    }
  }

  async function view(req: JudgedRequest, reply: HttpReply): Promise<void> {
    const t = o.tickets.take(req.param ?? "", req.device.deviceId)
    if (!t) return reply.refuse(gone("That view has run out. Open the picture again."), 404)
    const headers = {
      "content-type": t.mime, "content-disposition": t.attachment === undefined ? "inline" : asAttachment(t.attachment), "content-length": t.size, "accept-ranges": "none",
    }
    if (t.what instanceof Uint8Array) return reply.send(200, headers, t.what)
    try {
      const stat = await t.what.stat({ bigint: true })
      // Its size was told with the ticket.
      if (Number(stat.size) !== t.size) return reply.refuse(gone(t.attachment !== undefined ? "That patch changed. Ask for it again." : "That picture changed. Open it again."), 404)
      await reply.send(200, headers, sameVersion(t.what, 0, t.size, etagOf(stat)))
    } finally {
      await t.what.close().catch(() => {})
    }
  }

  const both = { method: "GET", credential: "device", takes: { body: "none" } } as const
  return [{ ...both, path: "/v1/files/content", handle: content }, { ...both, path: "/v1/view/", handle: view }]
}
