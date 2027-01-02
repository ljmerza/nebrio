/**
 * A packed request, read in a copy: what goes on is what came. Unpacked by the four ways Node has, up to a limit, and
 * whole: one that ends too soon, or has something behind its end, isn't read.
 */
import zlib from "node:zlib"

type Packing = "gzip" | "deflate" | "br" | "zstd"
const OPEN = { gzip: zlib.gunzip, deflate: zlib.inflate, br: zlib.brotliDecompress, zstd: zlib.zstdDecompress } as unknown as Record<Packing, (b: Buffer, o: zlib.ZlibOptions, done: (e: Error | null, r: unknown) => void) => void>

/** How a body is packed by its head; "": it isn't; null: in a way that can't be read here, or in more than one. */
export function packingOf(headers: ReadonlyMap<string, string>): Packing | "" | null {
  const said = headers.get("content-encoding")
  if (said === undefined) return ""
  const how = said.toLowerCase()
  if (how === "identity") return ""
  return Object.hasOwn(OPEN, how) ? (how as Packing) : null
}

/** What is in it; `too_large` past `most` bytes; null when it can't be read. */
export function unpack(b: Buffer, how: Packing, most: number): Promise<Buffer | "too_large" | null> {
  return new Promise((done) => {
    try {
      OPEN[how](b, { info: true, maxOutputLength: most }, (e, r) => {
        if (e) return done((e as { code?: unknown }).code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : null)
        const { buffer, engine } = r as { buffer: Buffer; engine: { bytesWritten: number } }
        done(engine.bytesWritten === b.length ? buffer : null)
      })
    } catch {
      done(null)
    }
  })
}
