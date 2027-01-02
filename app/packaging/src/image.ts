/** The app as Gradle builds it (`:desktop:createDistributable`): a folder with the launcher, the app's own files and a Java cut to what it uses. */
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { inflateRawSync } from "node:zlib"
import { readElf, type Needs, type Processor } from "./elf.ts"
import { filesIn } from "./files.ts"
import { DESKTOP, TITLE } from "./numbers.ts"

export type System = "linux" | "mac" | "windows"

/** Where things lie in it. */
const PLACES = {
  linux: { launcher: `bin/${DESKTOP}`, app: "lib/app", java: "lib/runtime", cfg: DESKTOP },
  mac: { launcher: `Contents/MacOS/${TITLE}`, app: "Contents/app", java: "Contents/runtime/Contents/Home", cfg: TITLE },
  windows: { launcher: `${TITLE}.exe`, app: "app", java: "runtime", cfg: TITLE },
} as const

export interface Image {
  folder: string
  system: System
  processor: Processor
  version: string
  /** Its app folder, as a path in it; the notices belong in `resources/notices` there. */
  app: string
  java: { at: string; version: string; modules: string[] }
  /** Linux: every program and library in it, by its path. */
  needs: Map<string, Needs>
  /** Mac: the same as paths, the innermost first, as they have to be signed. */
  native: string[]
}

/** The processor of a Windows program (PE/COFF, "Machine Types"). */
export function readPe(file: Buffer): Processor {
  const at = file.length > 64 && file.toString("latin1", 0, 2) === "MZ" ? file.readUInt32LE(60) : file.length
  const machine = at + 6 <= file.length && file.toString("latin1", at, at + 4) === "PE\0\0" ? file.readUInt16LE(at + 4) : 0
  if (machine === 0x8664) return "x86_64"
  if (machine === 0xaa64) return "arm64"
  throw new Error("isn't a program for Windows on a processor of 64 bits")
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

/**
 * The first bytes tell what runs: a name can say anything. A class of Java begins as a Mac's program for several processors does; there the number of
 * processors comes next, and in a class its format, 45 at the least (JVM specification, §4.1).
 */
function kind(first: Buffer): System | undefined {
  const four = first.toString("hex", 0, 4)
  if (four === "7f454c46") return "linux"
  if (four === "cffaedfe" || (four === "cafebabe" && first.length >= 8 && first.readUInt32BE(4) < 45)) return "mac"
  return first.toString("latin1", 0, 2) === "MZ" ? "windows" : undefined
}
function firstOf(file: string): Buffer {
  const bytes = Buffer.alloc(8)
  const f = openSync(file, "r")
  try {
    return bytes.subarray(0, readSync(f, bytes, 0, 8, 0))
  } finally {
    closeSync(f)
  }
}

/** The files of a jar that are programs or libraries (APPNOTE.TXT, 4.3: the central directory at its end). */
export function nativeInJar(jar: Buffer): string[] {
  const out: string[] = []
  const end = jar.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"))
  if (end < 0) throw new Error("isn't a jar")
  let at = jar.readUInt32LE(end + 16)
  for (let n = jar.readUInt16LE(end + 10); n > 0; n--) {
    const [method, packed, name, extra, comment, local] = [jar.readUInt16LE(at + 10), jar.readUInt32LE(at + 20), jar.readUInt16LE(at + 28), jar.readUInt16LE(at + 30), jar.readUInt16LE(at + 32), jar.readUInt32LE(at + 42)]
    const path = jar.toString("utf8", at + 46, at + 46 + name)
    at += 46 + name + extra + comment
    if (path.endsWith("/") || packed === 0 || path.endsWith(".class")) continue
    const from = local + 30 + jar.readUInt16LE(local + 26) + jar.readUInt16LE(local + 28)
    const bytes = jar.subarray(from, from + packed)
    if (kind((method === 0 ? bytes : inflateRawSync(bytes)).subarray(0, 8))) out.push(path)
  }
  return out
}

/** Opens it and makes sure that it is whole, of one processor, and what it says it is. */
export function openImage(folder: string, system: System): Image {
  const p = PLACES[system]
  const bad = (what: string): never => {
    throw new Error(`${folder}: ${what}`)
  }
  for (const path of [p.launcher, `${p.app}/${p.cfg}.cfg`, `${p.java}/release`]) if (!existsSync(join(folder, path))) bad(`has no ${path}, so it isn't the app as Gradle builds it for ${system}`)
  const cfg = readFileSync(join(folder, p.app, `${p.cfg}.cfg`), "utf8")
  const version = /^java-options=-Dnebrio\.version=(\d+\.\d+\.\d+)\s*$/m.exec(cfg)?.[1] ?? bad("its .cfg says no version")
  const release = readFileSync(join(folder, p.java, "release"), "utf8")
  const java = { at: p.java, version: /^JAVA_VERSION="([^"]+)"/m.exec(release)?.[1] ?? "", modules: (/^MODULES="([^"]+)"/m.exec(release)?.[1] ?? "").split(" ").filter(Boolean) }
  if (java.version === "" || java.modules.length === 0) bad("its Java doesn't say what it is")
  // The licence of Java asks for its texts beside it; each module has its own.
  const without = java.modules.filter((m) => !existsSync(join(folder, p.java, "legal", m)) || readdirSync(join(folder, p.java, "legal", m)).length === 0)
  if (without.length > 0) bad(`its Java comes without the licence texts of ${without.join(", ")}`)

  const needs = new Map<string, Needs>()
  const native: string[] = []
  const processors = new Map<Processor, string>()
  for (const path of filesIn(folder)) {
    const what = kind(firstOf(join(folder, path)))
    if (path.endsWith(".jar") && path.startsWith(p.app)) {
      const inside = nativeInJar(readFileSync(join(folder, path)))
      // Unpacked into a person's folder at the first start, and on a Mac stopped by the notary.
      if (inside.length > 0) bad(`${path} holds ${inside[0]}, a program or library that has to lie beside it`)
    }
    if (!what) continue
    if (what !== system) bad(`${path} is a program for ${what}`)
    const bytes = readFileSync(join(folder, path))
    try {
      if (what === "linux") {
        const read = readElf(bytes)
        needs.set(path, read)
        processors.set(read.processor, path)
      } else if (what === "mac") for (const one of readMachO(bytes)) processors.set(one, path)
      else processors.set(readPe(bytes), path)
    } catch (e) {
      bad(`${path}: ${(e as Error).message}`)
    }
    native.push(path)
  }
  if (processors.size !== 1) bad(processors.size === 0 ? "holds no program" : `is mixed of two processors: ${[...processors].map(([k, v]) => `${v} is for ${k}`).join(", ")}`)
  const depth = (path: string): number => path.split("/").length
  return { folder, system, processor: [...processors.keys()][0]!, version, app: p.app, java, needs, native: native.sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : 1)) }
}
