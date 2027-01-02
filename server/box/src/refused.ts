/** How this part says no: to a device's request, and to a command typed at the computer. */
import type { Refusal, RefusedLine } from "../../codec/src/index.ts"

export type Refused = { refused: Refusal }
export const isRefused = (v: object): v is Refused => "refused" in v

/**
 * To a command, with the exit code of PROTOCOL §10.7 and §11.10: 1 failed, 64 wrong use, 69 off, 71 what it reaches couldn't be made sure of,
 * 75 every place taken, 77 not this asker's; and its cause as `cli.refused` says it.
 */
export type No = { ok: false; exitCode: 1 | 64 | 69 | 71 | 75 | 77; says: string; cause?: RefusedLine["cause"] }
export const no = (exitCode: No["exitCode"], says: string, cause: NonNullable<No["cause"]> = exitCode === 64 ? "usage" : "other"): No => ({ ok: false, exitCode, says, cause })
