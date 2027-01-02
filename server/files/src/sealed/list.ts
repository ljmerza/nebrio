/**
 * The project's list of what must not be changed, read once when a session on a copy begins, for its record (PROTOCOL §11.2). Read from
 * the real folder, before the copy is made, and never through a link: a list that can't be read marks every file.
 */
import * as fs from "node:fs"
import * as path from "node:path"
import type { SealedFile } from "../../../../contract/ts/storage.ts"
import { errnoOf } from "../ports.ts"
import { KB, WORK } from "../values.ts"
import { PROTECTED_LIST } from "../work/marks.ts"

export type ProtectedAtStart = NonNullable<SealedFile["protectedList"]>

const unreadable = (what: string): ProtectedAtStart => ({ kind: "unreadable", says: `${what}; every file is marked.` })

/** `folder`: the repository's first folder, by its real place. */
export async function protectedListOf(folder: string): Promise<ProtectedAtStart> {
  const [dir, name] = PROTECTED_LIST.split("/") as [string, string]
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants
  try {
    const above = await fs.promises.lstat(path.join(folder, dir))
    if (!above.isDirectory()) return unreadable("The list couldn't be read")
    const h = await fs.promises.open(path.join(folder, dir, name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    try {
      if (!(await h.stat()).isFile()) return unreadable("The list couldn't be read")
      const bytes = Buffer.alloc(WORK.protectedBytes + 1)
      let size = 0
      for (let n: number; size < bytes.length && (n = (await h.read(bytes, size, bytes.length - size, size)).bytesRead) > 0; ) size += n
      if (size > WORK.protectedBytes) return unreadable(`The list was larger than ${WORK.protectedBytes / KB} KB`)
      const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)).split(/\r?\n/)
      if (lines.at(-1) === "") lines.pop()
      if (lines.length > WORK.protectedLines) return unreadable(`The list had more than ${WORK.protectedLines} lines`)
      return { kind: "read", lines }
    } finally {
      await h.close()
    }
  } catch (e) {
    return errnoOf(e) === "ENOENT" ? { kind: "none" } : unreadable("The list couldn't be read")
  }
}
