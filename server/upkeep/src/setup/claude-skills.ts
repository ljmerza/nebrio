/** Claude Code's skills: the person's, the project's, and those plugins bring; each with who decides on it. */
import { join } from "node:path"
import type { SkillItem } from "../../../codec/src/index.ts"
import { CLAUDE_LEVELS, readSkills, skillTokens, type AgentPlaces, type Loaded } from "./common.ts"
import { getIn } from "./doc.ts"

/** As Claude Code writes them (facts Q-6). */
const STATE_OF: Readonly<Record<string, SkillItem["state"]>> = { "name-only": "name_only", off: "off", on: "on", "user-invocable-only": "user_only" }
/** As many as the page takes. */
export const SKILLS_MOST = 1000

/** What the nearest settings file says of a skill: managed, then the folder's own, the project's, the person's. */
function override(files: Loaded[], name: string): { state: SkillItem["state"]; level: Loaded["level"] } | undefined {
  for (const lv of CLAUDE_LEVELS) {
    const v = getIn(files.find((x) => x.level === lv)?.value ?? {}, ["skillOverrides", name])
    if (typeof v === "string" && Object.hasOwn(STATE_OF, v)) return { state: STATE_OF[v]!, level: lv }
  }
  return undefined
}

export async function claudeSkillItems(places: AgentPlaces, files: Loaded[], folder: string | undefined, plugins: { name: string; on: boolean; root?: string }[]): Promise<{ items: SkillItem[]; leftOut: number }> {
  const items: SkillItem[] = []
  let leftOut = 0
  for (const dir of [join(places.claudeConfigDir, "skills"), ...(folder ? [join(folder, ".claude", "skills")] : [])]) {
    const r = await readSkills(dir)
    leftOut += r.broken
    for (const h of r.heads) {
      if (items.some((i) => i.name === h.name)) continue
      const o = override(files, h.name)
      const managed = o?.level === "managed"
      let state = o?.state ?? "on"
      const author = h.personOnly && (state === "on" || state === "name_only")
      if (author) state = "user_only"
      items.push({ name: h.name, state, ...(managed ? { fixedBy: "organisation" as const } : h.personOnly ? { fixedBy: "author" as const } : {}), contextTokens: skillTokens(h.name, h.description, String(state)) })
    }
  }
  for (const p of plugins) {
    if (!p.root) continue
    const r = await readSkills(join(p.root, "skills"))
    leftOut += r.broken
    for (const h of r.heads) {
      const name = `${p.name}:${h.name}`
      if (items.some((i) => i.name === name) || items.length >= SKILLS_MOST) continue
      const state = !p.on ? "off" : h.personOnly ? "user_only" : "on"
      items.push({ name, state, fixedBy: "plugin", contextTokens: skillTokens(name, h.description, state) })
    }
  }
  return { items, leftOut }
}
