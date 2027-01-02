/** Reads a zip file (jar, apk and aar are ones) by the list at its end, as "APPNOTE.TXT" of PKWARE tells. Writes nothing to the disk. */
import { crc32, inflateRawSync } from "node:zlib"

export type Packed = { readonly path: string; readonly read: () => Buffer; readonly link?: string }

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const LOCAL_BYTES = 30
const CENTRAL_BYTES = 46
const END_BYTES = 22
/** The comment after the end record has a length of 16 bits. */
const COMMENT_MAX = 0xffff
const ENCRYPTED = 1
const STORED = 0
const DEFLATED = 8
/** The upper half of the outer attributes holds the Unix mode, when a Unix wrote the file. */
const S_IFMT = 0o170000
const S_IFLNK = 0o120000

export function readZip(bytes: Buffer): Packed[] {
  let end = bytes.length - END_BYTES
  const first = Math.max(0, end - COMMENT_MAX)
  while (end >= first && bytes.readUInt32LE(end) !== END) end--
  if (end < first) throw new Error("the list at the end of the zip file is missing, so it is cut off or no zip file")
  const count = bytes.readUInt16LE(end + 10)
  let at = bytes.readUInt32LE(end + 16)
  // These two values say "look in the zip64 record"; nothing we ship is that large, so it is refused and not half read.
  if (count === 0xffff || at === 0xffffffff) throw new Error("the zip file is of the large kind (zip64), which isn't read here")
  const files: Packed[] = []
  for (let i = 0; i < count; i++) {
    if (at + CENTRAL_BYTES > bytes.length || bytes.readUInt32LE(at) !== CENTRAL) throw new Error("the list of the zip file is broken")
    const flags = bytes.readUInt16LE(at + 8)
    const method = bytes.readUInt16LE(at + 10)
    const sum = bytes.readUInt32LE(at + 16)
    const packed = bytes.readUInt32LE(at + 20)
    const size = bytes.readUInt32LE(at + 24)
    const nameBytes = bytes.readUInt16LE(at + 28)
    const mode = bytes.readUInt32LE(at + 38) >>> 16
    const local = bytes.readUInt32LE(at + 42)
    const path = bytes.toString("utf8", at + CENTRAL_BYTES, at + CENTRAL_BYTES + nameBytes)
    at += CENTRAL_BYTES + nameBytes + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)
    if (path.endsWith("/")) continue
    const read = (): Buffer => {
      if (flags & ENCRYPTED) throw new Error(`${path} is encrypted`)
      if (local + LOCAL_BYTES > bytes.length || bytes.readUInt32LE(local) !== LOCAL) throw new Error(`${path} isn't where the zip file says`)
      const from = local + LOCAL_BYTES + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
      const raw = bytes.subarray(from, from + packed)
      if (method !== STORED && method !== DEFLATED) throw new Error(`${path} is packed in way ${method}, which isn't read here`)
      // One that unpacks to more than it says ends here, before it takes the memory.
      const out = method === STORED ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) })
      if (out.length !== size || crc32(out) !== sum) throw new Error(`${path} doesn't fit its sum in the zip file`)
      return out
    }
    files.push((mode & S_IFMT) === S_IFLNK ? { path, read, link: read().toString("utf8") } : { path, read })
  }
  return files
}
