/**
 * What opening a file gives (`FileView`), decided from its size and its first bytes only: text (its beginning), a picture
 * (by content), too big to view, or a kind the phone can't show. Also the strong ETag every view and download carries (PROTOCOL
 * §2.4: device, inode, size and modification time, hashed).
 */
import { createHash } from "node:crypto"
import * as path from "node:path"
import type { BigIntStats } from "node:fs"
import type { FileHandle } from "node:fs/promises"
import type { FileView } from "../../codec/src/index.ts"
import { pictureMime } from "./names.ts"
import { FILES } from "./values.ts"

/** The strong ETag of a file as it is now: changes when it is replaced, grows, shrinks or is written. */
export function etagOf(st: BigIntStats): string {
  const h = createHash("sha256").update(`${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`).digest("hex")
  return `"${h.slice(0, 40)}"`
}

/**
 * Media types with the endings their registrations name, by the alphabet: what a web page is made of (a link serves it with its type), and what a card can say of a
 * file that isn't shown. From IANA's registry; those with `x-` have no registration and are named as in freedesktop's shared-mime-info.
 */
const ENDINGS: readonly (readonly [type: string, endings: string])[] = [
  ["application/epub+zip", "epub"],
  ["application/gzip", "gz tgz"],
  ["application/java-archive", "jar"],
  ["application/json", "json map"],
  ["application/manifest+json", "webmanifest"],
  ["application/pdf", "pdf"],
  ["application/vnd.android.package-archive", "apk"],
  ["application/vnd.debian.binary-package", "deb"],
  ["application/vnd.efi.iso", "iso"],
  ["application/vnd.microsoft.portable-executable", "dll exe"],
  ["application/vnd.sqlite3", "db sqlite sqlite3"],
  ["application/wasm", "wasm"],
  ["application/x-7z-compressed", "7z"],
  ["application/x-apple-diskimage", "dmg"],
  ["application/x-tar", "tar"],
  ["application/xml", "xml"],
  ["application/zip", "zip"],
  ["application/zstd", "zst"],
  ["audio/flac", "flac"],
  ["audio/mpeg", "mp3"],
  ["audio/ogg", "ogg opus"],
  ["audio/vnd.wave", "wav"],
  ["font/otf", "otf"],
  ["font/ttf", "ttf"],
  ["font/woff", "woff"],
  ["font/woff2", "woff2"],
  ["image/avif", "avif"],
  ["image/bmp", "bmp"],
  ["image/gif", "gif"],
  ["image/heic", "heic"],
  ["image/heif", "heif"],
  ["image/jpeg", "jpeg jpg"],
  ["image/png", "png"],
  ["image/svg+xml", "svg"],
  ["image/tiff", "tif tiff"],
  ["image/vnd.microsoft.icon", "ico"],
  ["image/webp", "webp"],
  ["text/css", "css"],
  ["text/html", "htm html"],
  ["text/javascript", "js mjs"],
  ["text/markdown", "markdown md"],
  ["text/plain", "txt"],
  ["video/mp4", "mp4"],
  ["video/quicktime", "mov"],
  ["video/webm", "webm"],
]
const BY_ENDING: ReadonlyMap<string, string> = new Map(ENDINGS.flatMap(([type, endings]) => endings.split(" ").map((e) => [`.${e}`, type] as const)))

/** What a file begins with by its own format's description, whatever it is called: none of these is text, though a PDF's first lines would pass for it. */
const BEGINNINGS: readonly (readonly [bytes: string, type: string])[] = [
  ["%PDF-", "application/pdf"], // ISO 32000-1 §7.5.2
  ["PK\x03\x04", "application/zip"], // PKWARE's APPNOTE §4.3.7
  ["SQLite format 3\0", "application/vnd.sqlite3"], // sqlite.org, "Database File Format" §1.3.1
  ["\x1f\x8b", "application/gzip"], // RFC 1952 §2.3.1
  ["\x7fELF", "application/x-executable"], // System V ABI, "ELF Identification"
]

/** What kind a file is: by its first bytes where they say it, else by its ending. */
export function mimeOf(name: string, head: Uint8Array = new Uint8Array(0)): string | undefined {
  const begins = Buffer.from(head.subarray(0, FILES.head)).toString("latin1")
  return BEGINNINGS.find(([bytes]) => begins.startsWith(bytes))?.[1] ?? BY_ENDING.get(path.extname(name).toLowerCase())
}

/** The endings a page of Markdown goes by (RFC 7763 §2), and that of the kind with components in it (mdxjs.com). */
const MARKDOWN = new Set([".markdown", ".md", ".mdx"])

/** Bytes as text; null when they are none: a NUL in them, or no UTF-8. `cut`: more follow, so that the last character may have only begun; it is left out. */
export function textOf(b: Uint8Array, cut: boolean): string | null {
  if (b.includes(0)) return null
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b, { stream: cut })
  } catch {
    return null
  }
}

/** Reads up to `n` bytes from the start of an open file. */
export async function readHead(h: FileHandle, n: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of bytesFrom(h, 0, n)) parts.push(part)
  return Buffer.concat(parts)
}

/** The bytes of an open file from `from` to before `to`, or to its end where that comes first, a piece at a time. */
export async function* bytesFrom(h: FileHandle, from: number, to: number): AsyncGenerator<Uint8Array> {
  for (let at = from; at < to; ) {
    const piece = new Uint8Array(Math.min(FILES.chunk, to - at))
    const { bytesRead } = await h.read(piece, 0, piece.length, at)
    if (bytesRead === 0) return
    at += bytesRead
    yield piece.subarray(0, bytesRead)
  }
}

/** The first `max` characters, none cut in half. */
export const firstCharacters = (text: string, max: number): string => (text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""))

/** Decides what opening the file gives, without sending it. `private`: it is only looked at, never fetched (CS-43). */
export async function viewOf(h: FileHandle, st: BigIntStats, name: string, o: { private?: boolean } = {}): Promise<FileView> {
  const size = Number(st.size)
  const etag = etagOf(st)
  const fetched = { downloadable: st.isFile() && o.private !== true && size <= FILES.downloadBytes, downloadLimit: FILES.downloadBytes }
  // A pipe or a socket isn't read: it would wait, or take from somebody else.
  if (!st.isFile()) return { kind: "cant_show", size, ...fetched, etag }
  // A character has up to 4 bytes.
  const head = await readHead(h, Math.min(size, 4 * FILES.textShown))
  const picture = pictureMime(head)
  const text = picture === null && mimeOf("", head) === undefined ? textOf(head, size > head.length) : null
  if (picture === null && text === null) {
    const mime = mimeOf(name, head)
    return { kind: "cant_show", size, ...(mime !== undefined ? { mime } : {}), ...fetched, etag }
  }
  if (size > FILES.viewBytes) return { kind: "too_big", size, viewLimit: FILES.viewBytes, ...fetched, etag }
  if (text === null) return { kind: "picture", size, mime: picture!, etag }
  const shown = firstCharacters(text, FILES.textShown)
  return { kind: "text", size, text: shown, cut: size > head.length || shown.length < text.length, markdown: MARKDOWN.has(path.extname(name).toLowerCase()), etag }
}
