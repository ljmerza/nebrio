/**
 * The newest version of a program, as its maker publishes it (DESIGN §11.5): the version tags of its package in npm's registry, where all three makers
 * put every release (docs.npmjs.com, "npm-dist-tag", tried for Copilot, recorded). Asked for without a key, and nothing of this
 * computer or its person is said.
 */
import { NEWEST_ANSWERS_MS } from "../numbers.ts"
import { USER_AGENT } from "../names.ts"
import type { Program } from "../ports.ts"
import { compareVersions, isPreview, isVersion } from "../versions.ts"

export const REGISTRY = "https://registry.npmjs.org"

/** `preview`: the tag for whoever runs a preview; everybody else is told of the versions alone. */
const TAGS: Record<Program, { name: string; preview: string }> = {
  claude_code: { name: "@anthropic-ai/claude-code", preview: "next" },
  codex: { name: "@openai/codex", preview: "alpha" },
  copilot: { name: "@github/copilot", preview: "prerelease" },
}
/** Six tags of a line each, and room for more. */
const ANSWER_MOST = 100_000

/** Null: it couldn't be learned, which is never "up to date". */
export type Newest = (program: Program, o: { installed: string; stable: boolean }) => Promise<string | null>

export function newestPublished(o: { fetch?: typeof fetch; registry?: string } = {}): Newest {
  return async (program, { installed, stable }) => {
    const { name, preview } = TAGS[program]
    let tags: Record<string, unknown>
    try {
      const res = await (o.fetch ?? fetch)(`${o.registry ?? REGISTRY}/-/package/${name.replace("/", "%2f")}/dist-tags`, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        redirect: "error",
        signal: AbortSignal.timeout(NEWEST_ANSWERS_MS),
      })
      const text = res.ok ? await res.text() : ""
      if (text.length > ANSWER_MOST) return null
      const v: unknown = JSON.parse(text)
      if (typeof v !== "object" || v === null) return null
      tags = v as Record<string, unknown>
    } catch {
      return null
    }
    const told = tags[stable && isVersion(tags.stable) ? "stable" : "latest"]
    const main = isVersion(told) && !isPreview(told) ? told : null
    const next = isPreview(installed) && isVersion(tags[preview]) ? tags[preview] : null
    if (main === null || next === null) return main ?? next
    return compareVersions(next, main) > 0 ? next : main
  }
}
