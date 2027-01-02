/** `session.background_commands`: which commands were left running, and how each stands. What they print is never read (SAFETY VS-20). */
import type { BackgroundCommand } from "../../codec/src/index.ts"
import { shortText } from "./guard.ts"
import { BACKGROUND_COMMANDS, SHORT } from "./limits.ts"
import type { Said } from "./said.ts"

/**
 * `runsSince`: since when the agent's program of this session runs; undefined when none does. A command that program didn't start itself
 * belonged to one that has gone, and can't be told any more. Those that run come first, the latest first in each.
 */
export function backgroundCommands(said: Said, runsSince: number | undefined): BackgroundCommand[] {
  const all = said.backgroundCommands.map((b): BackgroundCommand => ({
    id: b.id,
    command: shortText(b.command, SHORT.summary),
    ...(b.startedAt !== undefined ? { startedAt: b.startedAt } : {}),
    state: b.ended
      ? { kind: "ended", ...b.ended }
      : runsSince !== undefined && b.startedAt !== undefined && b.startedAt >= runsSince
        ? { kind: "running" }
        : { kind: "cant_tell" },
  }))
  const last = (c: BackgroundCommand): number => (c.state.kind === "running" ? 0 : 1)
  return all.sort((a, b) => last(a) - last(b) || (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, BACKGROUND_COMMANDS)
}
