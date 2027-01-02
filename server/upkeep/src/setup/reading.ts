/**
 * What the writers of the agents' files ask of the reader of the pages (`SetupReading`): the covers of a file, numbered as the page has
 * them, and where the things a page names stand in it.
 */
import { basename, dirname } from "node:path"
import type { SetupReading } from "../ports.ts"
import { claudeEverydayPlace, parseRuleId } from "./claude.ts"
import { claudeJsonCovers, elsewhere, mcpJsonCovers, settingsCovers } from "./covers.ts"
import { EDITORS } from "./editors.ts"

export function setupReading(o: { claudeJson: () => string; approved: (folder: string, name: string) => boolean }): SetupReading {
  return {
    covers(agent, _level, file, text) {
      const means = EDITORS[agent === "codex" ? "toml" : "json"].read(text.replace(/^\uFEFF/, ""))
      if (agent === "claude_code" && file === o.claudeJson()) return claudeJsonCovers(means)
      const covers = agent === "claude_code" && basename(file) === ".mcp.json" ? mcpJsonCovers(means, (n) => o.approved(dirname(file), n)) : settingsCovers(agent, means)
      return [...covers, ...elsewhere(text, covers)]
    },
    place(agent, level, of) {
      if (agent !== "claude_code") return undefined
      switch (of.what) {
        case "rule": {
          const r = parseRuleId(of.id)
          return r?.level === level ? ["permissions", r.list, r.index] : undefined
        }
        case "skill":
          // A plugin's skill goes with its plugin.
          return of.name.includes(":") ? undefined : ["skillOverrides", of.name]
        case "everyday":
          return claudeEverydayPlace(of.key)
        default:
          return undefined
      }
    },
  }
}
