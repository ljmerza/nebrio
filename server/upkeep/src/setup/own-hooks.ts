/**
 * The server's own hooks among the hooks of a Claude Code settings file: telling them apart by the address they call, or by the command they run (the
 * one at a session's start, where Claude Code calls no address: DESIGN §10.27), putting them in and taking them out. Every other hook stays as it is.
 */
import { isObj, type Obj } from "./doc.ts"

/** The hooks in the settings the asks' piece gives; null when they are switched off. */
export function hookPart(settings: Record<string, unknown> | null | undefined): Obj | null {
  return settings && isObj(settings.hooks) ? settings.hooks : null
}

/** How one hook is known again: by the address it calls, or by the command it runs, whole and with its arguments. */
function markOf(h: unknown): string | undefined {
  if (!isObj(h)) return undefined
  if (h.type === "http" && typeof h.url === "string") return `${ADDRESS}${h.url}`
  if (h.type === "command" && typeof h.command === "string") return `command ${JSON.stringify([h.command, h.args ?? null])}`
  return undefined
}
const ADDRESS = "address "

/** What this server's own hooks are known by. */
export type HookMarks = ReadonlySet<string>

export function hookMarks(hooks: Obj | null): HookMarks {
  const marks = new Set<string>()
  for (const groups of Object.values(hooks ?? {})) {
    if (!Array.isArray(groups)) continue
    for (const g of groups) if (isObj(g) && Array.isArray(g.hooks)) for (const h of g.hooks) {
      const m = markOf(h)
      if (m !== undefined) marks.add(m)
    }
  }
  return marks
}

/** A group is this server's when every hook in it is: one the person added something to is theirs. */
export function isOwnGroup(g: unknown, marks: HookMarks): boolean {
  return isObj(g) && Array.isArray(g.hooks) && g.hooks.length > 0 && g.hooks.every((h) => marks.has(markOf(h) ?? ""))
}

/** The file's hooks with this server's among them; those of this server already there are replaced. */
export function withOwnHooks(current: unknown, hooks: Obj): Obj {
  const marks = hookMarks(hooks)
  const merged: Obj = {}
  for (const [event, groups] of Object.entries(isObj(current) ? current : {})) {
    const kept = Array.isArray(groups) ? groups.filter((g) => !isOwnGroup(g, marks)) : groups
    if (!Array.isArray(kept) || kept.length > 0) merged[event] = kept
  }
  for (const [event, groups] of Object.entries(hooks)) merged[event] = [...(Array.isArray(merged[event]) ? (merged[event] as unknown[]) : []), ...(groups as unknown[])]
  return merged
}

/** The file's hooks without this server's (undefined: none are left), and how many were taken out. */
export function withoutOwnHooks(current: Obj, marks: HookMarks): { hooks: Obj | undefined; removed: number } {
  let removed = 0
  const next: Obj = {}
  for (const [event, groups] of Object.entries(current)) {
    if (!Array.isArray(groups)) {
      next[event] = groups
      continue
    }
    const kept = groups.filter((g) => !(isOwnGroup(g, marks) && ++removed))
    if (kept.length > 0) next[event] = kept
  }
  return { hooks: Object.keys(next).length ? next : undefined, removed }
}

/** Whether this server's hooks are in there, by an address of theirs: a command alone isn't yet the person's yes to them. */
export function hasOwnHooks(current: unknown, marks: HookMarks): boolean {
  const addresses = new Set([...marks].filter((m) => m.startsWith(ADDRESS)))
  const known = addresses.size > 0 ? addresses : marks
  return isObj(current) && Object.values(current).some((g) => Array.isArray(g) && g.some((x) => isOwnGroup(x, marks) && (x as { hooks: unknown[] }).hooks.some((h) => known.has(markOf(h) ?? ""))))
}
