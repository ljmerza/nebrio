/**
 * Takes away a folder a session could write (SAFETY TS-81): links in it are removed, never followed, whatever its folders'
 * rights and names are, and however deep they lie. Nothing goes down into it: each folder is lifted to the top before it is emptied,
 * so that no path grows longer than a disk takes and no depth uses up the thread's memory.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import { errnoOf } from "../ports.ts"
import { toBytes } from "../changes/disk.ts"
import { notDone } from "./reader.ts"
import type { Removed } from "./types.ts"

export const remove = (folder: string): Removed => removeRaw(toBytes(path.resolve(folder)))

/** The same by its raw path: also what a job made itself and didn't finish. */
export function removeRaw(top: string): Removed {
  const at = (...parts: string[]): Buffer => Buffer.from([top, ...parts].join("/"), "latin1")
  try {
    const st = fs.lstatSync(at(), { throwIfNoEntry: false })
    if (!st) return { r: "removed" }
    if (!st.isDirectory()) {
      fs.unlinkSync(at())
      return { r: "removed" }
    }
    fs.chmodSync(at(), 0o700)
    let n = 0
    const free = (): string => {
      for (;;) {
        const name = `lifted-${n++}`
        if (!fs.lstatSync(at(name), { throwIfNoEntry: false })) return name
      }
    }
    const waiting = list(at())
    for (let name = waiting.pop(); name !== undefined; name = waiting.pop()) {
      const own = fs.lstatSync(at(name), { throwIfNoEntry: false })
      if (!own) continue
      if (!own.isDirectory()) {
        fs.unlinkSync(at(name))
        continue
      }
      fs.chmodSync(at(name), 0o700)
      for (const inner of list(at(name))) {
        if (!fs.lstatSync(at(name, inner)).isDirectory()) {
          fs.unlinkSync(at(name, inner))
          continue
        }
        // Moving a folder writes into it as well.
        fs.chmodSync(at(name, inner), 0o700)
        const to = free()
        fs.renameSync(at(name, inner), at(to))
        waiting.push(to)
      }
      fs.rmdirSync(at(name))
    }
    fs.rmdirSync(at())
    return { r: "removed" }
  } catch (e) {
    return errnoOf(e) === "ENOENT" && !fs.existsSync(at()) ? { r: "removed" } : { r: "left", why: notDone(e) }
  }
}

const list = (dir: Buffer): string[] => fs.readdirSync(dir, { encoding: "buffer" }).map((n) => n.toString("latin1"))
