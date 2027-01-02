/**
 * How freely a session acts: the contract's words (`Caution`) and each agent's own.
 *
 * Claude Code takes its mode on the command line (`--permission-mode`, which wins over every settings file: facts claude-code §16.1), and while it
 * runs by Shift+Tab, whose round has neither `dontAsk` nor, unless it was started allowing it, `bypassPermissions` (measured, terminal §6.3). Codex's is
 * handed to its server as the contract's word.
 */
import { passesAsksLess } from "../../terminals/src/index.ts"
import type { Agent, Caution } from "./ports.ts"

/** Claude Code's `--permission-mode` for each caution; null where it has none. */
export const CLAUDE_MODE: Readonly<Record<string, string | null>> = {
  ask: "default",
  plan_first: "plan",
  accept_edits: "acceptEdits",
  own_judgement: "auto",
  refuse_unasked: "dontAsk",
  read_only: null,
  skip_asking: "bypassPermissions",
}

/** What each agent can be started with, from the strictest that still works to the freest. `read_only` is no agent's of today. */
export const CAUTIONS: Readonly<Record<Agent, readonly Caution[]>> = {
  claude_code: ["ask", "plan_first", "accept_edits", "own_judgement", "refuse_unasked", "skip_asking"],
  codex: ["ask", "accept_edits", "refuse_unasked", "skip_asking"],
}

/** The contract's word for a mode Claude Code shows or writes (`manual` is the screen's word for `default`). */
export function cautionOfClaudeMode(mode: string | undefined): Caution | undefined {
  if (mode === "manual") return "ask"
  return Object.keys(CLAUDE_MODE).find((c) => CLAUDE_MODE[c] !== null && CLAUDE_MODE[c] === mode) as Caution | undefined
}

export const cautionFits = (agent: Agent, caution: string): caution is Caution => (CAUTIONS[agent] as readonly string[]).includes(caution)

/**
 * What a session comes back with (VS-8): what it had. The mode that skips asking becomes `ask`, as does whatever isn't known. The one that refuses
 * what isn't allowed is given back: it can't do harm by acting.
 */
export function restoredCaution(agent: Agent, had: string | undefined): Caution {
  return had !== undefined && had !== "skip_asking" && cautionFits(agent, had) ? had : "ask"
}

const MODE_LINE: Readonly<Record<string, string>> = {
  default: "manual mode on", acceptEdits: "accept edits on", plan: "plan mode on", auto: "auto mode on", bypassPermissions: "bypass permissions on",
}
/**
 * How the person does it at the computer; undefined where Shift+Tab has no such mode. `from`: the one it is in now, where that is known. Where the round
 * can lead through a mode that asks less than both, they are told to wait first: a turn that runs meanwhile would run in that mode.
 */
export function modeAtTerminal(mode: string, from?: string | null): string | undefined {
  if (!MODE_LINE[mode]) return undefined
  const press = `press Shift+Tab until it says "${MODE_LINE[mode]}".`
  return from && !passesAsksLess(from, mode) ? `In its terminal ${press}` : `Wait until nothing it began is running. Then, in its terminal, ${press}`
}
