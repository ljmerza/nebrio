/** The kinds of helper there are inside a session (DESIGN §10.30): the agent's own, and those a folder of definitions names, each a Markdown file with its name on top. */
import { headGuarded, listGuarded } from "./mirror.ts"

/** LISTS 16, of 2026-12: the agent's own types that have `Bash` though they are told only to look; they are held to reading call by call. */
export const LOOKERS: ReadonlySet<string> = new Set(["claude-code-guide", "Explore", "Plan", "web-fetch"])
export const ANY_HELPER = "general-purpose"

/** The agent's word at a start for "work as this kind of sub-agent". */
export const AS_TYPE = "--agent"
export const MAKERS_HELPERS: ReadonlySet<string> = new Set([ANY_HELPER, ...LOOKERS])
/** The name stands in the first lines. */
const HEAD_BYTES = 8 * 1024
/** A large collection of helpers has some hundreds, sorted into folders. A kind that isn't found is started as any helper, which costs little. */
const FILES_MOST = 500
const FOLDERS_DEEP = 3

export function typesIn(dir: string): Set<string> {
  const out = new Set<string>()
  let left = FILES_MOST
  const walk = (folders: string[]): void => {
    for (const n of listGuarded(dir, folders)) {
      if (left-- <= 0) return
      if (!n.endsWith(".md")) {
        if (folders.length < FOLDERS_DEEP) walk([...folders, n])
        continue
      }
      const head = headGuarded(dir, folders, n, HEAD_BYTES)?.toString("utf8") ?? ""
      const top = /^---\r?\n([\s\S]*?)\r?\n---/.exec(head)?.[1]
      const name = top === undefined ? undefined : /^name:[ \t]*(["']?)([^"'\r\n]+?)\1[ \t]*$/m.exec(top)?.[2]
      if (name !== undefined) out.add(name)
    }
  }
  walk([])
  return out
}
