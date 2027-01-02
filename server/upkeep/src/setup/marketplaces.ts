/**
 * The places Claude Code's plugins come from, those without a plugin installed too (`SetupView.marketplaces`), from its own list
 * `plugins/known_marketplaces.json`. The facts don't show that file whole: what isn't understood is left out and counted, never shown.
 */
import { join } from "node:path"
import type { SetupView, ShortText } from "../../../codec/src/index.ts"
import { guard, LENGTHS, shownName } from "../text/shown.ts"
import { isObj } from "./doc.ts"
import { readAgentFile } from "./files.ts"

export type Marketplaces = NonNullable<SetupView["marketplaces"]>
/** As many as the page takes, and as long as it takes a name. */
const MAX = 100
const MAX_NAME = 200

export async function claudeMarketplaces(configDir: string): Promise<{ list?: Marketplaces; leftOut: number }> {
  let known: unknown
  try {
    known = JSON.parse(await readAgentFile(join(configDir, "plugins", "known_marketplaces.json")))
  } catch (e) {
    // Nothing could be read, so nothing is said; that a file is there that can't be is counted.
    return { leftOut: (e as NodeJS.ErrnoException).code === "ENOENT" ? 0 : 1 }
  }
  if (!isObj(known)) return { leftOut: 1 }
  return listed(
    Object.entries(known).map(([name, m]) => {
      if (!isObj(m)) return null
      const source = marketplaceSource(m.source)
      const updatedAt = momentOf(m.lastUpdated)
      return { name, ...(source ? { source } : {}), ...(updatedAt !== undefined ? { updatedAt } : {}) }
    }),
  )
}

/** The list as the page takes it; what doesn't fit is counted. */
export function listed(all: (Marketplaces[number] | null)[]): { list: Marketplaces; leftOut: number } {
  const good = all.flatMap((m) => (m && m.name !== "" ? [{ ...m, name: shownName(m.name, MAX_NAME) }] : []))
  const list = good.slice(0, MAX)
  return { list, leftOut: all.length - list.length }
}

/** Where one comes from, in one line with nothing secret in it. Its headers and whatever else it holds are never looked at. */
export function marketplaceSource(source: unknown): ShortText | undefined {
  const text = typeof source === "string" ? source : !isObj(source) ? undefined : typeof source.repo === "string" && source.repo !== "" ? `github.com/${source.repo}` : [source.url, source.package, source.path].find((v) => typeof v === "string")
  return typeof text === "string" && text.trim() !== "" ? guard(text, LENGTHS.description) : undefined
}

function momentOf(v: unknown): number | undefined {
  const at = typeof v === "string" ? Date.parse(v) : v
  return typeof at === "number" && Number.isSafeInteger(at) && at >= 0 ? at : undefined
}
