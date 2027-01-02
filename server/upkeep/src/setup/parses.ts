/** Whether an agent's settings file can be read whole. */
import { parseToml } from "../text/toml.ts"
import { isObj, parseDoc } from "./doc.ts"

/** Claude Code skips a whole file whose rules aren't lists: such a file counts as broken here too. */
export function claudeParses(text: string): boolean {
  const v = parseDoc("json", text)
  const p = v?.permissions
  if (!v || p === undefined) return v !== null
  return isObj(p) && ["allow", "ask", "deny"].every((l) => p[l] === undefined || Array.isArray(p[l]))
}

export const codexParses = (text: string): boolean => parseToml(text) !== null
