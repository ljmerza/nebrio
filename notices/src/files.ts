/** Opens what was built: a folder, or an archive. Nothing is unpacked onto the disk. */
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync } from "node:fs"
import { basename, join } from "node:path"
import { posix } from "node:path"
import { gunzipSync } from "node:zlib"
import { readTar } from "./tar.ts"
import { readZip, type Packed } from "./zip.ts"

/** Path from the top of what was built, with `/`, to the file. */
export type Files = ReadonlyMap<string, Packed>

/** What the system's own tool unpacks into a folder, and that folder is given then. */
const UNPACK: readonly (readonly [RegExp, string])[] = [
  [/\.AppImage$/i, "run it with --appimage-extract"],
  [/\.deb$/i, "use dpkg-deb -x"],
  [/\.dmg$/i, "use hdiutil attach"],
  [/\.msi$/i, "use msiexec /a"],
  [/\.pkg$/i, "use pkgutil --expand-full"],
  [/\.rpm$/i, "use rpm2cpio"],
]

function folder(root: string): Packed[] {
  const out: Packed[] = []
  const look = (inside: string): void => {
    for (const entry of readdirSync(join(root, inside), { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name
      if (entry.isDirectory()) look(path)
      else if (entry.isSymbolicLink()) out.push({ path, read: () => Buffer.alloc(0), link: readlinkSync(join(root, path)) })
      else if (entry.isFile()) out.push({ path, read: () => readFileSync(join(root, path)) })
      else throw new Error(`${path} is no file, folder or link`)
    }
  }
  look("")
  return out
}

function tarOnDisk(path: string): Packed[] {
  const file = openSync(path, "r")
  const length = fstatSync(file).size
  closeSync(file)
  return readTar(length, (from, to) => {
    const again = openSync(path, "r")
    try {
      const out = Buffer.alloc(to - from)
      if (readSync(again, out, 0, out.length, from) !== out.length) throw new Error("the tar file became shorter while it was read")
      return out
    } finally {
      closeSync(again)
    }
  })
}

const tarInMemory = (bytes: Buffer): Packed[] => readTar(bytes.length, (from, to) => bytes.subarray(from, to))

/** An archive that lies in another one. */
export function openInner(name: string, bytes: Buffer): Packed[] {
  return /\.(tgz|tar\.gz)$/i.test(name) ? tarInMemory(gunzipSync(bytes)) : readZip(bytes)
}

/** `at`: the folder in it that counts as its top, as an archive's one outer folder. */
export function open(path: string, at = ""): Files {
  let packed: Packed[]
  const name = basename(path)
  const unpack = UNPACK.find(([ending]) => ending.test(name))
  if (lstatSync(path).isDirectory()) packed = folder(path)
  else if (unpack) throw new Error(`${name} can't be opened here: ${unpack[1]} and give the folder`)
  else if (/\.(apk|jar|zip)$/i.test(name)) packed = readZip(readFileSync(path))
  else if (/\.(tgz|tar\.gz)$/i.test(name)) packed = tarInMemory(gunzipSync(readFileSync(path)))
  else if (/\.tar$/i.test(name)) packed = tarOnDisk(path)
  else throw new Error(`${name} is no folder, .tar, .tar.gz, .zip, .jar or .apk`)
  const top = at.replace(/^\/+|\/+$/g, "")
  const files = new Map<string, Packed>()
  for (const file of packed.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (top && !file.path.startsWith(`${top}/`)) throw new Error(`${file.path} lies beside ${top}/, which was said to hold everything`)
    const inside = top ? file.path.slice(top.length + 1) : file.path
    // Which of the two would be unpacked depends on the program that does it.
    if (files.has(inside)) throw new Error(`${inside} is in it twice`)
    files.set(inside, file)
  }
  if (!files.size) throw new Error(`${name} is empty`)
  return files
}

/** Where a path leads once every link on the way was followed, or undefined if a link leads out of the files or in a ring. */
export function follow(files: Files, path: string): string | undefined {
  /** Linux itself gives up after 40 (path_resolution(7)). */
  let left = 40
  let todo = posix.normalize(path).split("/")
  let done: string[] = []
  while (todo.length) {
    const name = todo.shift()!
    if (name === "" || name === ".") continue
    if (name === "..") {
      if (!done.length) return undefined
      done.pop()
      continue
    }
    done.push(name)
    const link = files.get(done.join("/"))?.link
    if (link === undefined) continue
    if (!left--) return undefined
    if (link.startsWith("/")) done = []
    else done.pop()
    todo = [...link.split("/"), ...todo]
  }
  return done.join("/")
}
