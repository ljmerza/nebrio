/**
 * The board: every helper and isolated session of one session, together. The app's side is
 * `nebrio.model.sessions` (`Board.kt`).
 */
import { obj, str, int, open, each, lit, union, type Reader, type Unlisted, type Unrecognised } from "./read.ts"
import { readSealedLess, type SealedLess } from "./reach.ts"
import { readAt, readShortText, type At, type HelperId, type SessionId, type ShortText } from "./common.ts"

/** Tokens it used, each reply counted once, and what that costs at list prices. Absent on a row: not known, never nought. */
export interface BoardUse {
  tokens: number
  /** Absent: no price is known for its model, or the agent has none. */
  microUsd?: number
}
const use = obj({ tokens: int({ min: 0 }) }, { microUsd: int({ min: 0 }) }) as Reader<BoardUse>

export type BoardRow =
  | {
      kind: "helper"
      helperId: HelperId
      name: ShortText
      /** Started by another helper. */
      parent?: HelperId
      state: "running" | "succeeded" | "failed" | "stopped" | "ended_unknown" | Unlisted
      /** Absent: the agent's files don't say when it began. */
      startedAt?: At
      endedAt?: At
      /** What it did last, in plain words. Absent: nothing read yet. */
      last?: ShortText
      use?: BoardUse
    }
  | {
      kind: "isolated"
      sessionId: SessionId
      name: ShortText
      state: "asks_you" | "done" | "ended_unknown" | "failed" | "stopped" | "timed_out" | "under_way" | Unlisted
      startedAt: At
      endedAt?: At
      last?: ShortText
      use?: BoardUse
      /** What it reaches less than an ordinary one. Absent: nothing was taken away. */
      less?: SealedLess
    }
  /** Still in the line (`SealedLineState`). */
  | { kind: "waiting"; waitId: string; name: ShortText; place: number; joinedAt: At; less?: SealedLess }
const opt = { endedAt: readAt, last: readShortText, use }
export const readBoardRow: Reader<BoardRow | Unrecognised<string>> = union("kind", {
  helper: obj({ name: readShortText, kind: lit("helper"), helperId: str({ max: 128 }), state: open(["running", "succeeded", "failed", "stopped", "ended_unknown"] as const) }, { ...opt, startedAt: readAt, parent: str({ max: 128 }) }),
  isolated: obj({ name: readShortText, startedAt: readAt, kind: lit("isolated"), sessionId: str({ max: 128 }), state: open(["asks_you", "done", "ended_unknown", "failed", "stopped", "timed_out", "under_way"] as const) }, { ...opt, less: readSealedLess }),
  waiting: obj({ kind: lit("waiting"), waitId: str({ max: 64 }), name: readShortText, place: int({ min: 1 }), joinedAt: readAt }, { less: readSealedLess }),
} as never)

export interface Board {
  sessionId: SessionId
  readAt: At
  /** At work first, then waiting, then ended, newest first in each. At most 200; `total` counts all. */
  rows: (BoardRow | Unrecognised<string>)[]
  total: number
}
export const readBoard: Reader<Board> = obj({ sessionId: str({ max: 128 }), readAt: readAt, rows: each(readBoardRow, { max: 200 }), total: int({ min: 0 }) }) as Reader<Board>

export type { At }
