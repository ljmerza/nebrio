/**
 * What a session's own turn is doing, decided from evidence that disagrees and comes late. Pure: the same evidence and the same
 * "now" always give the same answer, and the answer says when to look again. What it set going and waits for comes after that, and
 * makes of it what the card says (`awaited.ts`).
 *
 * Which evidence wins:
 *
 * 1. **An ask** another part holds open (`Parts.asks`) puts the session to the person. Settled asks are taken
 *    away by that piece, so a settled one never counts.
 * 2. **A menu on a held terminal's screen** that shows this session: it asks the person (by menu). A screen that can't
 *    be read but waits: the same, with the unreadable menu. A turn runs under it unless that is known to be over.
 * 3. **The main turn**: on a held terminal whose screen shows the agent's box, the screen decides whether a turn runs
 *    (screens are the freshest evidence); a screen gone quiet counts only after `SCREEN_SETTLES`, so the gap between two steps
 *    isn't taken for the end. Elsewhere the newest claim wins among the conversation file, the agents' own news, Claude
 *    Code's process file and a job's state file, ordered by their own times within one era of the clock, and by arrival
 *    across a setting back of the clock.
 * 4. **How a turn ended** comes only from a source that says so (the file, the news, a job's state). When the turn is
 *    seen to have stopped but nothing says how, the session stays at work for `HOW_ENDED_WITHIN`, then rests as `stopped`:
 *    never `done` for what can't be known.
 * 5. **No carrier** (its process gone, its terminal ended) with a turn still open: the turn is over. Cut off by a restart when the
 *    computer went down under it, else `stopped` (or `failed` when the job says so).
 * 6. A turn open with nothing alive known for `TURN_STALE_AFTER`: rests as `stopped`. Never at work for ever.
 * 7. **At rest with a question** in the agent's last words: it asks the person, until a newer turn starts.
 */
import type { TerminalMenu } from "../../codec/src/index.ts"
import { HOW_ENDED_WITHIN, DIALOG_SETTLES, SCREEN_SETTLES, TURN_STALE_AFTER } from "./limits.ts"

export type TurnHow = "done" | "failed" | "stopped" | "wall"
export type Source = "file" | "job" | "news" | "process"

/** One source's claim about the main turn, with the time it became so. */
export interface Claim {
  source: Source
  /** `open`: a turn runs. `rest`: none runs (with `how` when the source says how it ended). `waiting`: a dialog waits. */
  kind: "open" | "rest" | "waiting"
  at: number
  era: number
  seq: number
  startedAt?: number
  how?: TurnHow
  by?: "agent_software" | "other_session" | "person"
  question?: string
  failure?: string
}

/** What the held terminal's screen shows, when it shows this session. */
export interface WhatScreenSays {
  kind: "box" | "menu" | "starting" | "unreadable"
  working?: boolean
  menu?: TerminalMenu
  /** When the screen last changed between working and not (or to this kind). */
  since: number
  /** The screen before this one showed the agent working (a quiet box after it may be a gap between steps). */
  fromWorking?: boolean
  era: number
  seq: number
  workingWord?: string
}

export interface DecideInput {
  agent: "claude_code" | "codex"
  claims: Claim[]
  screen?: WhatScreenSays
  asks: number
  /** When the last open ask went (answered, or no longer to be answered here). */
  asksWentAt?: number
  /** Whether anything carries the session now: true, false, or not known. */
  alive: boolean | undefined
  /** The computer restarted while this session's turn was open. */
  computerWentDown: boolean
  stirredAt: number
  /** A job said it failed (crashed), with its words. */
  jobFailed?: string
}

/** What it is at work for: its own turn, or what it waits for. */
export type Because = "helpers" | "isolated" | "main" | "set_going" | "watching"

export type Decided =
  | { kind: "asks_you"; by: "ask" | "menu" | "question_in_words"; question?: string; menu?: TerminalMenu | "unreadable"; turnOpen: boolean; turnStartedAt?: number }
  | { kind: "under_way"; because: Because; turnStartedAt?: number }
  | { kind: "at_rest"; outcome: "computer_went_down" | "done" | "failed" | "stopped"; failure?: string }

export interface Decision {
  state: Decided
  /** Look again then, even if nothing new arrives (settling, confirming, going stale). */
  again?: number
  /** An ask was just answered, and its dialog still stands: whether that waits for somebody is seen in a moment. */
  dialogCloses?: true
  /** When its newest turn began, as far as anybody said. */
  turnBeganAt?: number
}

/** Orders two claims: within an era by their times, across eras by which era is newer. */
export function later(a: { at: number; era: number; seq: number }, b: { at: number; era: number; seq: number }): number {
  if (a.era !== b.era) return a.era - b.era
  return a.at - b.at || a.seq - b.seq
}

/** The newest claim of those there are. */
export const newest = (claims: readonly (Claim | undefined)[]): Claim | undefined => claims.reduce((best, c) => (c && (!best || later(c, best) > 0) ? c : best), undefined)

export function decide(input: DecideInput, now: number): Decision {
  const began = newest(input.claims.filter((c) => c.kind === "open" || c.startedAt !== undefined))
  const turnBeganAt = began && (began.startedAt ?? began.at)
  return { ...ownState(input, now), ...(turnBeganAt !== undefined ? { turnBeganAt } : {}) }
}

function ownState(input: DecideInput, now: number): Decision {
  let again: number | undefined
  const soon = (at: number) => {
    if (at > now && (again === undefined || at < again)) again = at
  }
  const alive = input.alive
  const screen = alive === false ? undefined : input.screen

  const opens = input.claims.filter((c) => c.kind === "open")
  const hows = input.claims.filter((c) => c.kind === "rest" && c.how !== undefined)
  const lastOpen = newest(opens)
  const lastHow = asWritten(newest(hows), hows)
  const lastAny = newest(input.claims)

  // When the turn that is (or was last) open began.
  const turnStartedAt = lastOpen ? (lastOpen.startedAt ?? lastOpen.at) : undefined

  // ---- Is a main turn running?
  let mainOpen: boolean
  let restSignalAt: number | undefined
  if (screen && screen.kind === "box") {
    if (screen.working) mainOpen = true
    else if (screen.fromWorking !== false && now - screen.since < SCREEN_SETTLES) {
      mainOpen = true
      soon(screen.since + SCREEN_SETTLES)
    } else {
      mainOpen = false
      restSignalAt = screen.since
    }
  } else {
    mainOpen = lastAny !== undefined && (lastAny.kind === "open" || lastAny.kind === "waiting")
    if (lastAny && lastAny.kind === "rest" && lastAny.how === undefined) restSignalAt = lastAny.at
  }

  // A turn seen to stop, with nothing yet saying how.
  let unconfirmed = false
  if (!mainOpen && lastOpen && (!lastHow || later(lastOpen, lastHow) > 0)) {
    const since = restSignalAt ?? now
    if (alive !== false && now - since < HOW_ENDED_WITHIN) {
      mainOpen = true
      soon(since + HOW_ENDED_WITHIN)
    } else unconfirmed = true
  }

  // ---- Nothing carries it any more.
  if (alive === false) {
    if (input.asks > 0) return { state: { kind: "asks_you", by: "ask", turnOpen: false }, again }
    const openBefore = mainOpen || unconfirmed
    if (openBefore) {
      if (input.computerWentDown) return { state: { kind: "at_rest", outcome: "computer_went_down" } }
      if (input.jobFailed !== undefined) return { state: { kind: "at_rest", outcome: "failed", failure: input.jobFailed } }
      return { state: { kind: "at_rest", outcome: "stopped" } }
    }
    return { state: rested(input, lastHow) }
  }

  // ---- It asks the person.
  if (input.asks > 0) return { state: { kind: "asks_you", by: "ask", turnOpen: mainOpen, turnStartedAt: mainOpen ? turnStartedAt : undefined }, again }
  // Right after the last ask went, its own dialog may still be closing (or be read only now): only what stays waits for somebody.
  const asksThere = screen ? screen.kind === "menu" || screen.kind === "unreadable" : lastAny?.kind === "waiting"
  if (asksThere && input.asksWentAt !== undefined && now - input.asksWentAt < DIALOG_SETTLES) {
    soon(input.asksWentAt + DIALOG_SETTLES)
    return { state: { kind: "under_way", because: "main", turnStartedAt }, again, dialogCloses: true }
  }
  if (screen && (screen.kind === "menu" || screen.kind === "unreadable")) {
    // One that opens after the turn (somebody chooses a model) belongs to none, unless the agent was seen at work right before it.
    const over = !mainOpen && screen.fromWorking !== true && lastHow !== undefined && (!lastOpen || later(lastHow, lastOpen) > 0)
    return { state: { kind: "asks_you", by: "menu", menu: screen.kind === "menu" && screen.menu ? screen.menu : "unreadable", turnOpen: !over, turnStartedAt: over ? undefined : turnStartedAt }, again }
  }
  if (!screen && lastAny && lastAny.kind === "waiting") {
    return { state: { kind: "asks_you", by: "menu", menu: "unreadable", turnOpen: true, turnStartedAt }, again }
  }

  // ---- A turn runs.
  if (mainOpen) {
    if (alive === undefined) {
      const quietSince = Math.max(input.stirredAt, lastAny?.at ?? 0)
      if (now - quietSince >= TURN_STALE_AFTER) return { state: { kind: "at_rest", outcome: "stopped" }, again }
      soon(quietSince + TURN_STALE_AFTER)
    }
    return { state: { kind: "under_way", because: "main", turnStartedAt }, again }
  }

  // ---- At rest, or a question asked in words.
  if (unconfirmed) return { state: { kind: "at_rest", outcome: "stopped" }, again }
  if (lastHow && lastHow.how === "done" && lastHow.question && lastHow.question.trim() !== "") {
    return { state: { kind: "asks_you", by: "question_in_words", question: lastHow.question, turnOpen: false }, again }
  }
  return { state: rested(input, lastHow), again }
}

/**
 * How the last turn ended. The agent tells that it failed before it writes down why, and on a busy computer the telling is heard only after the
 * writing was read. So what the file says of the same turn stands (a limit, or in which words it failed), whichever of the two came last.
 */
function asWritten(last: Claim | undefined, hows: readonly Claim[]): Claim | undefined {
  if (last?.source !== "news" || last.how !== "failed") return last
  const ofIt = (c: Claim): boolean => c.source === "file" && (c.how === "wall" || c.how === "failed") && c.era === last.era && last.at - c.at < HOW_ENDED_WITHIN && c.at >= (last.startedAt ?? -Infinity)
  return newest(hows.filter(ofIt)) ?? last
}

function rested(input: DecideInput, lastHow: Claim | undefined): Decided {
  if (!lastHow) {
    // No turn ever ended, and none runs: a session nobody has spoken to yet, or one whose end nobody recorded.
    const anyOpen = input.claims.some((c) => c.kind === "open")
    if (anyOpen) return { kind: "at_rest", outcome: input.computerWentDown ? "computer_went_down" : "stopped" }
    return { kind: "at_rest", outcome: "done" }
  }
  switch (lastHow.how) {
    case "done":
      return { kind: "at_rest", outcome: "done" }
    case "failed":
      return lastHow.failure !== undefined ? { kind: "at_rest", outcome: "failed", failure: lastHow.failure } : { kind: "at_rest", outcome: "failed" }
    case "wall":
      return { kind: "at_rest", outcome: "stopped" }
    case "stopped":
      return { kind: "at_rest", outcome: "stopped" }
    default:
      return { kind: "at_rest", outcome: "stopped" }
  }
}
