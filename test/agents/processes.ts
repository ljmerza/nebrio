/** The processes below one, as a server under test finds them: by their parents, each with its command line in words. Linux only. */
import { readFileSync, readdirSync } from "node:fs"
import { programIn } from "./command.ts"

export interface Below { pid: number; parent: number; words: string[] }
const parentOf = (pid: number): number | undefined => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
    const [state, parent] = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
    return state === "Z" ? undefined : Number(parent)
  } catch {
    return undefined // it ended while we looked
  }
}
export const alive = (pid: number): boolean => parentOf(pid) !== undefined

export function below(top: number): Below[] {
  const parents = new Map(readdirSync("/proc").filter((n) => /^\d+$/.test(n)).map((n) => [Number(n), parentOf(Number(n))]))
  const under = (pid: number): boolean => {
    for (let p = parents.get(pid); p; p = parents.get(p)) if (p === top) return true
    return false
  }
  // Only of those below the test's own process is anything more read than the parent.
  return [...parents.keys()].filter(under).flatMap((pid) => {
    try {
      return [{ pid, parent: parents.get(pid)!, words: readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").slice(0, -1) }]
    } catch {
      return []
    }
  })
}
export const agentsBelow = (top: number) => below(top).flatMap((p) => {
  const agent = programIn(p.words)
  return agent ? [{ pid: p.pid, ...agent }] : []
})
/** Until something holds. The test's own time limit ends a wait that is for nothing. */
export async function until<T>(look: () => T | undefined | false): Promise<T> {
  for (;;) {
    const got = look()
    if (got) return got
    await new Promise((d) => setTimeout(d, 10))
  }
}
