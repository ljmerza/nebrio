/**
 * The prompt Claude Code can open after a turn, to allow what its own judgement or the network rule blocked (PROTOCOL §11.8, DESIGN §10.8, TS-25).
 *
 * Its keys are known from the release notes (`Ctrl+X O` this session, `Ctrl+X Y` always); how it is drawn and closed nobody has measured. So
 * no version is read yet: `MEASURED` is empty, the server doesn't announce `after_turn_prompts`, and such a prompt is a screen that can't be read.
 * A version that was measured brings its reader here; everything after it (what is told, and pressing by the digest) is there and tested.
 */
import type { Line } from "./grid.ts"
import type { BlockedRead } from "./reading.ts"

const CTRL_X = "\x18"
export const ALLOW_THIS_SESSION = `${CTRL_X}\x0f`
export const ALLOW_ALWAYS = `${CTRL_X}\x19`

/** Reads the prompt, with the rows it stands on, or says that this isn't one. Nothing is guessed: any part missing is null. */
export type BlockedReader = (ls: Line[]) => (BlockedRead & { top: number; bottom: number }) | null

/** By the version of Claude Code they were measured on. */
export const MEASURED: ReadonlyMap<string, BlockedReader> = new Map()

/** Whether the server may announce `after_turn_prompts` for this version of Claude Code. */
export function readsBlockedPrompts(version: string): boolean {
  return MEASURED.has(version)
}
