/**
 * Small app files for tests: a zip that holds a binary `AndroidManifest.xml`. Written from the same two documents that `src/upkeep/apk.ts` reads by,
 * PKWARE's APPNOTE.TXT and Android's `ResourceTypes.h`, field by field in their order.
 */
import { writeFileSync } from "node:fs"
import { crc32, deflateRawSync } from "node:zlib"
import { PHONE_MARK } from "../src/names.ts"

/** Numbers of one, two or four bytes, the lowest byte first: `fields([2, 20], [4, 7])`. */
function fields(...of: [bytes: 1 | 2 | 4, value: number][]): Buffer {
  const out = Buffer.alloc(of.reduce((sum, [bytes]) => sum + bytes, 0))
  let at = 0
  for (const [bytes, value] of of) at = out.writeUIntLE(value, at, bytes)
  return out
}

export interface Look {
  /** The texts in UTF-8, as some packers write them; else in UTF-16. */
  utf8?: boolean
  /** Without the attributes' names, which Android itself doesn't need. */
  nameless?: boolean
  /** Without this program's mark, as the older Nebrio's app is. */
  unmarked?: boolean
  /** Not deflated. */
  stored?: boolean
  /** Behind the zip's end. */
  comment?: string
}

const NONE = 0xffffffff
const chunk = (type: number, header: Buffer, body: Buffer): Buffer => Buffer.concat([fields([2, type], [2, 8 + header.length], [4, 8 + header.length + body.length]), header, body])

/** A length of a UTF-8 text: one byte, or two with the first one's highest bit set. */
const length = (n: number): Buffer => (n < 0x80 ? fields([1, n]) : fields([1, 0x80 | (n >> 8)], [1, n & 0xff]))

function pool(texts: string[], utf8: boolean): Buffer {
  const each = texts.map((t) => {
    const b = Buffer.from(t, utf8 ? "utf8" : "utf16le")
    return Buffer.concat(utf8 ? [length(t.length), length(b.length), b, Buffer.alloc(1)] : [fields([2, t.length]), b, Buffer.alloc(2)])
  })
  const long = each.reduce((sum, b) => sum + b.length, 0)
  let from = 0
  const places = each.map((b) => fields([4, (from += b.length) - b.length]))
  // How many texts and styles, the flags, and where the texts and the styles begin.
  const header = fields([4, texts.length], [4, 0], [4, utf8 ? 0x100 : 0], [4, 28 + 4 * texts.length], [4, 0])
  // A chunk's length can be divided by four.
  return chunk(0x0001, header, Buffer.concat([...places, ...each, Buffer.alloc((4 - (long % 4)) % 4)]))
}

function manifest(pkg: string, code: number, version: string, look: Look): Buffer {
  // The first three stand where the map of numbers says which attributes they are.
  const texts = [look.nameless ? "" : "versionCode", look.nameless ? "" : "versionName", look.nameless ? "" : "name", "package", "manifest", pkg, version, "meta-data", look.unmarked ? "nebrio.something.else" : PHONE_MARK]
  const at = (t: string): number => texts.lastIndexOf(t)
  const attribute = (name: number, written: number, kind: number, value: number): Buffer => fields([4, NONE], [4, name], [4, written], [2, 8], [1, 0], [1, kind], [4, value])
  const attributes = [attribute(0, NONE, 0x10, code), attribute(1, at(version), 0x03, at(version)), attribute(3, at(pkg), 0x03, at(pkg))]
  const mark = texts.at(-1)!
  // An element's header says its line and its comment.
  const element = (name: string, has: Buffer[]): Buffer => chunk(0x0102, fields([4, 1], [4, NONE]), Buffer.concat([fields([4, NONE], [4, at(name)], [2, 20], [2, 20], [2, has.length], [2, 0], [2, 0], [2, 0]), ...has]))
  const numbers = chunk(0x0180, Buffer.alloc(0), fields([4, 0x0101021b], [4, 0x0101021c], [4, 0x01010003]))
  return chunk(0x0003, Buffer.alloc(0), Buffer.concat([pool(texts, look.utf8 === true), numbers, element("manifest", attributes), element("meta-data", [attribute(2, at(mark), 0x03, at(mark))])]))
}

function zip(files: [name: string, data: Buffer][], look: Look): Buffer {
  const before: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, data] of files) {
    const packed = look.stored ? data : deflateRawSync(data)
    // What both records say, in the same order: the version needed, flags, method, time, day, checksum, both lengths, and those of the name and the extras.
    const same = fields([2, 20], [2, 0], [2, look.stored ? 0 : 8], [2, 0], [2, 0], [4, crc32(data)], [4, packed.length], [4, data.length], [2, name.length], [2, 0])
    const own = Buffer.concat([Buffer.from("PK\x03\x04"), same, Buffer.from(name), packed])
    // Then the comment's length, the disk, two kinds of marks, and where the file is.
    list.push(Buffer.concat([Buffer.from("PK\x01\x02"), fields([2, 20]), same, fields([2, 0], [2, 0], [2, 0], [4, 0], [4, at]), Buffer.from(name)]))
    before.push(own)
    at += own.length
  }
  const all = Buffer.concat(list)
  const comment = Buffer.from(look.comment ?? "")
  return Buffer.concat([...before, all, Buffer.from("PK\x05\x06"), fields([2, 0], [2, 0], [2, files.length], [2, files.length], [4, all.length], [4, at], [2, comment.length]), comment])
}

export const apk = (pkg: string, code: number, version: string, look: Look = {}): Buffer =>
  zip([["classes.dex", Buffer.from("no program at all")], ["AndroidManifest.xml", manifest(pkg, code, version, look)]], look)
export const writeApk = (path: string, pkg: string, code: number, version: string): void => writeFileSync(path, apk(pkg, code, version))
