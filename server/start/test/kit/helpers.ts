/** What every test here needs: a folder of its own, a wait with an end, and an end for every process it began. */
import fs from "node:fs"
import path from "node:path"
import { PLACE } from "../../../../test/place.ts"


export function tempDir(tag: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(PLACE, `s-${tag.slice(0, 8)}-`)))
}
export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Not = null | undefined | false
/** What `test` gives once it gives something; `what` says in words what was waited for in vain. */
export async function until<T>(test: () => T | Not | Promise<T | Not>, what: string, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const got = await test()
    if (got) return got
    if (Date.now() > end) throw new Error(`waited in vain for ${what}`)
    await sleep(25)
  }
}

export const running = (pid: number): boolean => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8")
    return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3))
  } catch {
    return false
  }
}
/** Every process in `pids`, and nothing else, is made to end. */
export async function endAll(pids: Iterable<number>): Promise<void> {
  const left = [...pids].filter((p) => p > 1 && running(p))
  for (const p of left) {
    try {
      process.kill(p, "SIGKILL")
    } catch {
      /* gone */
    }
  }
  await until(() => left.every((p) => !running(p)), "the test's processes to end")
}

/** A file's text; empty when it isn't there. */
export const textOf = (file: string): string => {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
/** All the files below a folder. */
export function filesBelow(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))
}
