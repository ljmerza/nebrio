/** `GET /v1/app.apk` (PROTOCOL §2.4): the app file on offer, whole or from where a download broke off. */
import { open, type FileHandle } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import { pipeline } from "node:stream/promises"
import type { Core } from "./core.ts"
import { BASE_HEADERS, readRange, sendRefusal } from "./http.ts"
import { REFUSED } from "./says.ts"

export async function sendAppFile(core: Core, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const file = core.appFile()
  const opened: FileHandle | null = file && (await open(file.path, "r").catch(() => null))
  if (!file || !opened) return sendRefusal(res, REFUSED.noAppFile())
  try {
    const { size } = await opened.stat()
    const etag = `"${file.offer.sha256}"`
    const { "if-range": ifRange, range } = req.headers
    // The rest of another file is of no use to whoever has the beginning of this one.
    const asked = readRange(ifRange === undefined || ifRange === etag ? range : undefined, size)
    if (asked.kind === "unsatisfiable") return sendRefusal(res, REFUSED.pastTheEnd(), { status: 416, headers: { "content-range": `bytes */${size}` } })
    const { start, end } = asked.kind === "part" ? asked : { start: 0, end: size - 1 }
    // Never `content-disposition`: a file marked as a download is fetched outside the tab and never arrives.
    res.writeHead(asked.kind === "part" ? 206 : 200, {
      ...BASE_HEADERS,
      "accept-ranges": "bytes",
      "content-length": end - start + 1,
      ...(asked.kind === "part" ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
      "content-type": "application/vnd.android.package-archive",
      etag,
    })
    if (size === 0) return void res.end()
    // Cut on either side it is over: the phone asks again from where it is.
    await pipeline(opened.createReadStream({ start, end, autoClose: false }), res).catch(() => res.destroy())
  } finally {
    await opened.close()
  }
}
