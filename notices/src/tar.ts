/** Reads and writes tar files, as POSIX (pax, "ustar") and GNU tar's manual (long names) tell. */
import type { Packed } from "./zip.ts"

const BLOCK = 512
const NAME_MAX = 100
const PREFIX_MAX = 155

const text = (b: Buffer): string => {
  const end = b.indexOf(0)
  return b.toString("utf8", 0, end < 0 ? b.length : end)
}

function number(b: Buffer): number {
  // GNU tar writes what doesn't fit the octal digits as a binary number and marks it with the highest bit.
  if (b[0]! & 0x80) return Number(BigInt(`0x${b.toString("hex")}`) & ((1n << 88n) - 1n))
  const digits = text(b).trim()
  if (!/^[0-7]*$/.test(digits)) throw new Error("the tar file is broken: a number isn't one")
  return digits ? Number.parseInt(digits, 8) : 0
}

function pax(b: Buffer): Map<string, string> {
  const out = new Map<string, string>()
  for (let at = 0; at < b.length; ) {
    const space = b.indexOf(0x20, at)
    const length = Number(b.toString("utf8", at, space))
    if (space < 0 || !Number.isInteger(length) || length <= space - at) throw new Error("the tar file is broken: a further header can't be read")
    const line = b.toString("utf8", space + 1, at + length - 1)
    const cut = line.indexOf("=")
    out.set(line.slice(0, cut), line.slice(cut + 1))
    at += length
  }
  return out
}

/** `part` gives the bytes from one place to another, so a large tar file needn't be in memory. */
export function readTar(length: number, part: (from: number, to: number) => Buffer): Packed[] {
  const files: Packed[] = []
  let next = new Map<string, string>()
  let forAll = new Map<string, string>()
  let at = 0
  let ended = false
  while (at + BLOCK <= length) {
    const head = part(at, at + BLOCK)
    at += BLOCK
    if (head.every((byte) => byte === 0)) {
      ended = true
      break
    }
    const sum = head.reduce((all, byte, i) => all + (i >= 148 && i < 156 ? 0x20 : byte), 0)
    if (sum !== number(head.subarray(148, 156))) throw new Error("the tar file is broken: a header doesn't fit its sum")
    const more = new Map([...forAll, ...next])
    const size = more.has("size") ? Number(more.get("size")) : number(head.subarray(124, 136))
    const from = at
    if (from + size > length) throw new Error("the tar file is cut off")
    at += Math.ceil(size / BLOCK) * BLOCK
    const body = (): Buffer => part(from, from + size)
    const type = String.fromCharCode(head[156]!)
    if (type === "x") next = pax(body())
    else if (type === "g") forAll = new Map([...forAll, ...pax(body())])
    else if (type === "L") next.set("path", text(body()))
    else if (type === "K") next.set("linkpath", text(body()))
    else {
      const prefix = head.toString("latin1", 257, 263) === "ustar\0" ? text(head.subarray(345, 345 + PREFIX_MAX)) : ""
      const name = text(head.subarray(0, NAME_MAX))
      const path = (more.get("path") ?? (prefix ? `${prefix}/${name}` : name)).replace(/^(\.?\/)+/, "")
      const link = more.get("linkpath") ?? text(head.subarray(157, 257))
      next = new Map()
      if (type === "0" || type === "\0" || type === "7") files.push({ path, read: body })
      else if (type === "2") files.push({ path, read: () => Buffer.alloc(0), link })
      // A hard link names its target from the top of the archive and not from where it lies.
      else if (type === "1") files.push({ path, read: () => Buffer.alloc(0), link: `/${link.replace(/^(\.?\/)+/, "")}` })
      // Folders, devices and pipes hold nothing of anybody.
    }
  }
  if (!ended) throw new Error("the tar file is cut off")
  return files
}

/** The same files give the same bytes, on any day and any computer: no owner, no time. */
export function writeTar(files: ReadonlyMap<string, Buffer>): Buffer {
  const out: Buffer[] = []
  for (const [path, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    let name = path
    let prefix = ""
    if (Buffer.byteLength(name) > NAME_MAX) {
      const cut = [...path.matchAll(/\//g)].map((m) => m.index).find((i) => Buffer.byteLength(path.slice(i + 1)) <= NAME_MAX && Buffer.byteLength(path.slice(0, i)) <= PREFIX_MAX)
      if (cut === undefined) throw new Error(`${path}: the name is too long for a tar file`)
      prefix = path.slice(0, cut)
      name = path.slice(cut + 1)
    }
    const head = Buffer.alloc(BLOCK)
    head.write(name, 0)
    head.write("0000644\0" + "0000000\0" + "0000000\0", 100)
    head.write(`${bytes.length.toString(8).padStart(11, "0")}\0`, 124)
    head.write("00000000000\0", 136)
    head.write("        0", 148)
    head.write("ustar\x0000", 257)
    head.write(prefix, 345)
    const sum = head.reduce((all, byte) => all + byte, 0)
    head.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148)
    out.push(head, bytes, Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK))
  }
  // Two empty blocks are the end.
  out.push(Buffer.alloc(2 * BLOCK))
  return Buffer.concat(out)
}
