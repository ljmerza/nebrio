/** Opens a folder that is this server's own, whatever a session did to the rights in it: it may be read, written and thrown away as any. */
import fs from "node:fs"
import path from "node:path"
import { at, kindsIn, statOf, under } from "./raw.ts"

/** After so many, some hundredths of a second, the server gets its turn: a folder of packages has a hundred thousand. */
const REST_ENTRIES = 1_000

/** Links are left as they are and never followed. Throws at the end when something stayed shut. */
export async function open(root: string): Promise<void> {
  let shut = 0
  let n = 0
  const give = (p: string, want: number): void => {
    const st = statOf(p)
    if (!st || st.isSymbolicLink() || (st.mode & want) === want) return
    try {
      fs.chmodSync(at(p), (st.mode & 0o1777) | want)
    } catch {
      shut++
    }
  }
  const stack = [""]
  while (stack.length > 0) {
    const rel = stack.pop()!
    const dir = path.join(root, rel)
    give(dir, 0o700)
    let all: ReturnType<typeof kindsIn>
    try {
      all = kindsIn(dir)
    } catch {
      shut++
      continue
    }
    for (const { name, kind } of all) {
      if (++n % REST_ENTRIES === 0) await new Promise<void>((r) => setImmediate(r))
      if (kind === "dir") stack.push(under(rel, name))
      else if (kind === "file") give(path.join(dir, name), 0o400)
    }
  }
  if (shut > 0) throw new Error("some of it stayed shut")
}
