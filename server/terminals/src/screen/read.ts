/**
 * One entry for reading a screen, whichever agent drew it.
 *
 * A screen caught inside a synchronized-update block (?2026) is half drawn by definition: it is never read, so a menu changing while it is read
 * can't come out as half of each (the tracker also asks for two equal reads in a row before it believes a menu).
 */
import { readClaude } from "./claude.ts"
import { readCodex } from "./codex.ts"
import type { Grid } from "./grid.ts"
import { lines } from "./grid.ts"
import { finishMenu } from "./lists.ts"
import type { BlockedReader } from "./blocked.ts"
import { UNREADABLE, type Reading } from "./reading.ts"

export type AgentKind = "claude_code" | "codex"

/** `folder` is the one the agent was started in, when known: only with it can a path that is wrapped be read for certain (trust.ts).
 * `blocked` are the readers of the prompt after a turn, for the versions it was measured on. */
export function readScreen(agent: AgentKind, grid: Grid, folder?: string, blocked: Iterable<BlockedReader> = []): Reading {
  if (grid.syncing) return UNREADABLE
  try {
    const prompt = agent === "claude_code" ? readBlocked(grid, blocked) : null
    if (prompt) return prompt
    return agent === "codex" ? readCodex(grid) : readClaude(grid, folder)
  } catch {
    // A reader that trips over a screen it doesn't know says so; it never guesses.
    return UNREADABLE
  }
}

function readBlocked(grid: Grid, readers: Iterable<BlockedReader>): Reading | null {
  for (const read of readers) {
    const ls = lines(grid)
    const got = read(ls)
    if (!got) continue
    const { top, bottom, ...blocked } = got
    const menu = finishMenu(ls, {
      which: "blocked", readable: true, question: JSON.stringify([blocked.what, blocked.by]), options: [], multiple: false, more: false, hasSubmit: false,
      keys: "list", top, bottom, blocked,
    })
    return { says: { kind: "menu", which: "blocked" }, menu }
  }
  return null
}
