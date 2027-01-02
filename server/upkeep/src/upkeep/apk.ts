/**
 * What an Android app file says it is: its package, version code and version name. Enough to tell whether a file placed on the server, or fetched from
 * the releases, is a newer Nebrio; Android itself checks the signature on the phone.
 *
 * The file is a zip (PKWARE's APPNOTE.TXT 6.3.10; the numbers below are its sections), and its `AndroidManifest.xml` is Android's binary XML, whose
 * chunks are the structures of `ResourceTypes.h` in the Android Open Source Project (frameworks/base/libs/androidfw), named here as there.
 */
import { open, type FileHandle } from "node:fs/promises"
import { inflateRawSync } from "node:zlib"
import { MB } from "../numbers.ts"

export interface ApkFacts {
  package: string
  versionCode: number
  versionName?: string
  /** Its manifest has a line with the mark that was asked for. */
  marked: boolean
}

/** An app's manifest has some ten thousand bytes, and the list of its files a hundred for each: this is room for a hundred times as many as there are. */
const MANIFEST_MOST = MB
const LIST_MOST = 16 * MB

/** Null when the file isn't an app file that this can read; it never throws for a bad one. `mark` is a `<meta-data>` of its application, by its name. */
export async function readApk(path: string, mark: string): Promise<ApkFacts | null> {
  let file: FileHandle | undefined
  try {
    file = await open(path, "r")
    const xml = await manifestOf(file)
    return xml && factsOf(xml, mark)
  } catch {
    // Not there, or cut off in the middle: a place past its end was to be read.
    return null
  } finally {
    await file?.close()
  }
}

// ---- the zip

/** 4.3.16, the record at the end: its length without the comment behind it, whose own length is the record's last field. */
const END = Buffer.from("PK\x05\x06", "latin1")
const END_LONG = 22
/** By the two bytes for its length. */
const COMMENT_MOST = 0xffff
/** 4.3.12, one file in the list of all, and 4.3.7, what stands before the file itself. */
const LISTED = Buffer.from("PK\x01\x02", "latin1")
const LISTED_LONG = 46
const BEFORE = Buffer.from("PK\x03\x04", "latin1")
const BEFORE_LONG = 30

async function piece(file: FileHandle, from: number, long: number): Promise<Buffer> {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(long), 0, long, from)
  if (bytesRead < long) throw new Error("cut off")
  return buffer
}
const begins = (b: Buffer, sign: Buffer, at = 0): boolean => b.subarray(at, at + sign.length).equals(sign)

async function manifestOf(file: FileHandle): Promise<Buffer | null> {
  const { size } = await file.stat()
  const tail = await piece(file, Math.max(0, size - COMMENT_MOST - END_LONG), Math.min(size, COMMENT_MOST + END_LONG))
  let end = tail.lastIndexOf(END)
  // The four letters may stand in a comment, too: the record is where the comment fills the rest.
  while (end >= 0 && (end + END_LONG > tail.length || end + END_LONG + tail.readUInt16LE(end + 20) !== tail.length)) end = end === 0 ? -1 : tail.lastIndexOf(END, end - 1)
  if (end < 0) return null
  const long = tail.readUInt32LE(end + 12)
  if (long > LIST_MOST) return null
  const list = await piece(file, tail.readUInt32LE(end + 16), long)
  for (let at = 0; begins(list, LISTED, at); ) {
    const nameEnds = at + LISTED_LONG + list.readUInt16LE(at + 28)
    if (list.toString("utf8", at + LISTED_LONG, nameEnds) === "AndroidManifest.xml") return unpacked(file, list.subarray(at))
    at = nameEnds + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32)
  }
  return null
}

async function unpacked(file: FileHandle, listed: Buffer): Promise<Buffer | null> {
  const [method, long, from] = [listed.readUInt16LE(10), listed.readUInt32LE(20), listed.readUInt32LE(42)]
  const before = await piece(file, from, BEFORE_LONG)
  if (long > MANIFEST_MOST || !begins(before, BEFORE)) return null
  const packed = await piece(file, from + BEFORE_LONG + before.readUInt16LE(26) + before.readUInt16LE(28), long)
  // 4.4.5: 0 is stored as it is, 8 is deflated. An app has no others.
  return method === 0 ? packed : method === 8 ? inflateRawSync(packed, { maxOutputLength: MANIFEST_MOST }) : null
}

// ---- the binary XML

const RES_STRING_POOL_TYPE = 0x0001
const RES_XML_TYPE = 0x0003
const RES_XML_START_ELEMENT_TYPE = 0x0102
const RES_XML_RESOURCE_MAP_TYPE = 0x0180
/** `ResStringPool_header.flags`: its texts are UTF-8, not UTF-16. */
const UTF8_FLAG = 1 << 8
/** `Res_value.dataType`: a text of the pool, and whole numbers as written in tens and in sixteens. */
const TYPE_STRING = 0x03
const TYPE_INT_DEC = 0x10
const TYPE_INT_HEX = 0x11

/** Android's own numbers of the three attributes (`android.R.attr`): it goes by them, and a packer may leave the names out. */
const ATTRIBUTES: Readonly<Record<number, "name" | "versionCode" | "versionName">> = { 0x01010003: "name", 0x0101021b: "versionCode", 0x0101021c: "versionName" }

/** One after another, each with its header; the whole file is such a chunk itself, and the others are in it. */
function* chunks(b: Buffer): Generator<{ type: number; header: number; bytes: Buffer }> {
  for (let at = 0; at < b.length; ) {
    const long = b.readUInt32LE(at + 4)
    if (long < 8 || at + long > b.length) throw new Error("cut off")
    yield { type: b.readUInt16LE(at), header: b.readUInt16LE(at + 2), bytes: b.subarray(at, at + long) }
    at += long
  }
}

/** Of the first `<manifest>`, and whether a `<meta-data>` below it has the mark's name. */
function factsOf(xml: Buffer, mark: string): ApkFacts | null {
  if (xml.readUInt16LE(0) !== RES_XML_TYPE) return null
  let facts: ApkFacts | null = null
  let text = (_i: number): string | undefined => undefined
  let ids: Buffer = Buffer.alloc(0)
  for (const { type, header, bytes } of chunks(xml.subarray(xml.readUInt16LE(2)))) {
    if (type === RES_STRING_POOL_TYPE) text = pool(bytes, header)
    else if (type === RES_XML_RESOURCE_MAP_TYPE) ids = bytes.subarray(header)
    // `ResXMLTree_attrExt` comes behind the header: its namespace, its name, then where its attributes begin.
    else if (type === RES_XML_START_ELEMENT_TYPE) {
      const element = text(bytes.readUInt32LE(header + 4))
      if (element === "manifest" && !facts) {
        if (!(facts = factsIn(bytes.subarray(header), text, ids))) return null
      } else if (element === "meta-data" && facts && attributesOf(bytes.subarray(header), text, ids).get("name") === mark) facts.marked = true
    }
  }
  return facts
}

/** `ResXMLTree_attribute`: its namespace and name, its text as it was written (or none), and its value. */
function attributesOf(element: Buffer, text: (i: number) => string | undefined, ids: Buffer): Map<string | undefined, string | number | undefined> {
  const [from, each, count] = [element.readUInt16LE(8), element.readUInt16LE(10), element.readUInt16LE(12)]
  const found = new Map<string | undefined, string | number | undefined>()
  for (let i = 0; i < count; i++) {
    const a = element.subarray(from + i * each)
    const [name, kind, value] = [a.readUInt32LE(4), a.readUInt8(15), a.readUInt32LE(16)]
    const id = name * 4 < ids.length ? ids.readUInt32LE(name * 4) : 0
    found.set(ATTRIBUTES[id] ?? text(name), kind === TYPE_INT_DEC || kind === TYPE_INT_HEX ? value : (text(a.readUInt32LE(8)) ?? (kind === TYPE_STRING ? text(value) : undefined)))
  }
  return found
}

function factsIn(element: Buffer, text: (i: number) => string | undefined, ids: Buffer): ApkFacts | null {
  const found = attributesOf(element, text, ids)
  const [name, code, version] = [found.get("package"), Number(found.get("versionCode")), found.get("versionName")]
  if (typeof name !== "string" || !Number.isInteger(code) || code <= 0) return null
  return { package: name, versionCode: code, ...(typeof version === "string" ? { versionName: version } : {}), marked: false }
}

/** The texts of a `ResStringPool`, by their numbers. "No text" is written as the greatest number there is, so it is found to be past the last. */
function pool(b: Buffer, header: number): (i: number) => string | undefined {
  const [count, utf8, texts] = [b.readUInt32LE(8), (b.readUInt32LE(16) & UTF8_FLAG) !== 0, b.readUInt32LE(20)]
  return (i) => {
    if (i >= count) return undefined
    let at = texts + b.readUInt32LE(header + 4 * i)
    // A length has one unit, or two when the first one's highest bit is set.
    const length = (): number => {
      const unit = utf8 ? 8 : 16
      const next = (): number => (utf8 ? b.readUInt8(at++) : b.readUInt16LE((at += 2) - 2))
      const first = next()
      const high = 1 << (unit - 1)
      return first < high ? first : (first - high) * 2 ** unit + next()
    }
    // UTF-8 says first how many characters it would have in UTF-16, then its bytes.
    if (utf8) length()
    const long = length()
    return utf8 ? b.toString("utf8", at, at + long) : b.toString("utf16le", at, at + long * 2)
  }
}
