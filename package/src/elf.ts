/** What a Linux program or library says it needs of the system, read from the file itself (System V ABI, chapters 4 and 5; LSB Core, symbol versions). */

export type Processor = "arm64" | "x86_64"

export interface Needs {
  processor: Processor
  /** The libraries by the names they are looked up under, and of each the names of the versions asked for. */
  libraries: Map<string, string[]>
  /** Folders of its own that it would look for libraries in. */
  looksIn: string[]
}

const MACHINES: Readonly<Record<number, Processor>> = { 62: "x86_64", 183: "arm64" }
const LOAD = 1
const DYNAMIC = 2
/** Entries of the dynamic part. */
const NEEDED = 1n
const STRINGS = 5n
const RPATH = 15n
const RUNPATH = 29n
const VERSIONS = 0x6ffffffen
const VERSIONS_COUNT = 0x6fffffffn

/** Throws where it isn't a program for 64-bit Linux on one of the two processors. */
export function readElf(file: Buffer): Needs {
  if (file.length < 64 || file.readUInt32BE(0) !== 0x7f454c46) throw new Error("isn't a program or library for Linux")
  const processor = MACHINES[file.readUInt16LE(18)]
  if (file[4] !== 2 || file[5] !== 1 || !processor) throw new Error("was made neither for x86_64 nor for arm64")

  const size = file.readUInt16LE(54)
  const parts = Array.from({ length: file.readUInt16LE(56) }, (_, n) => Number(file.readBigUInt64LE(32)) + n * size).map((at) => ({
    type: file.readUInt32LE(at),
    offset: Number(file.readBigUInt64LE(at + 8)),
    address: Number(file.readBigUInt64LE(at + 16)),
    length: Number(file.readBigUInt64LE(at + 32)),
  }))
  const inFile = (address: number): number => {
    const part = parts.find((p) => p.type === LOAD && address >= p.address && address < p.address + p.length)
    if (!part) throw new Error("is damaged: it names a place it doesn't have")
    return address - part.address + part.offset
  }

  const entries: [bigint, number][] = []
  const dynamic = parts.find((p) => p.type === DYNAMIC)
  for (let at = dynamic?.offset ?? 0; dynamic && at < dynamic.offset + dynamic.length; at += 16) entries.push([file.readBigInt64LE(at), Number(file.readBigUInt64LE(at + 8))])
  const value = (tag: bigint): number | undefined => entries.find(([t]) => t === tag)?.[1]
  const strings = value(STRINGS)
  const word = (offset: number): string => {
    const from = inFile(strings!) + offset
    return file.toString("latin1", from, file.indexOf(0, from))
  }
  const all = (tag: bigint): string[] => entries.filter(([t]) => t === tag).map(([, v]) => word(v))

  const libraries = new Map<string, string[]>(all(NEEDED).map((name) => [name, []]))
  const versions = value(VERSIONS)
  let at = versions === undefined ? 0 : inFile(versions)
  for (let n = versions === undefined ? 0 : value(VERSIONS_COUNT)!; n > 0; n--) {
    const name = word(file.readUInt32LE(at + 4))
    const asked = libraries.get(name) ?? []
    let one = at + file.readUInt32LE(at + 8)
    for (let m = file.readUInt16LE(at + 2); m > 0; m--) {
      asked.push(word(file.readUInt32LE(one + 8)))
      one += file.readUInt32LE(one + 12)
    }
    libraries.set(name, asked)
    at += file.readUInt32LE(at + 12)
  }
  return { processor, libraries, looksIn: [...all(RPATH), ...all(RUNPATH)] }
}

/** The processors a Mac's program is for (Apple's mach-o/loader.h and fat.h). */
export function readMachO(file: Buffer): Processor[] {
  const kinds: Readonly<Record<number, Processor>> = { 0x01000007: "x86_64", 0x0100000c: "arm64" }
  const first = file.length < 8 ? 0 : file.readUInt32BE(0)
  const found = first === 0xcffaedfe ? [file.readUInt32LE(4)] : first === 0xcafebabe ? Array.from({ length: Math.min(file.readUInt32BE(4), 8) }, (_, n) => file.readUInt32BE(8 + n * 20)) : []
  const named = found.map((k) => kinds[k]).filter((p) => p !== undefined)
  if (named.length === 0) throw new Error("isn't a program or library for a Mac")
  return named
}
