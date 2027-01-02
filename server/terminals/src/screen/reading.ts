/**
 * What a reader makes of one screen. `says` is the part other parts see (`ScreenSays` in `ports.ts`, without the showing id,
 * which the tracker gives). The rest is what typing and pressing need: where the box is and what is in it, and where
 * the menu is, where its cursor is and how it takes keys.
 */
import { clean } from "../guard.ts"
import { createHash } from "node:crypto"
import type { Line } from "./grid.ts"

export type MenuWhich =
  | "effort" | "go_back" | "limit" | "model" | "permission" | "pick_up" | "plan" | "question" | "tool_servers" | "trust"
  | "blocked" | "notice" | "sign_in" | "other"

export interface OptionRead {
  label: string
  description?: string
  /** In force now (✔, "(current)"). */
  current: boolean
  /** A ticked box; absent where the menu has none. */
  checked?: boolean
  /** The screen row the option starts on. */
  row: number
}

/** How a menu takes keys. */
export type KeyStyle =
  /** ↑/↓ move, Enter picks (permission, trust, plan, model, rate limit, …). */
  | "list"
  /** ←/→ move along one row of words, Enter picks (the effort slider). */
  | "slider"

/** What was blocked, as the prompt after a turn shows it, and the keys that answer. */
export interface BlockedRead {
  /** The command or the address, whole, as drawn. */
  what: string
  by: "network_rule" | "own_judgement"
  /** Leaving it is always one of them. */
  keys: { once?: string; this_session?: string; always?: string; leave: string }
}

export interface MenuRead {
  which: MenuWhich
  /** Readable choices, or only that something waits (`unreadable`). */
  readable: boolean
  question: string
  options: OptionRead[]
  multiple: boolean
  steps?: { index: number; titles: string[] }
  more: boolean
  /** Where the cursor is: an option's index, `"submit"` (the Next/Submit/Enable row), `"other"` (a row that isn't an option, such as free words), or -1 when not seen. */
  cursor: number | "submit" | "other"
  /** The Next/Submit/Enable row exists. */
  hasSubmit: boolean
  /** For steps: the keys that move between questions. */
  stepKeys?: "arrows" | "tab"
  keys: KeyStyle
  /**
   * Claude Code's model picker only (recorded): what else it shows. Not part of `identity`; it is in `full`.
   * `effort` is the row under the models (absent when that row can't be read); `sessionOnly` is true when the footer offers
   * `s to use this session only` (Enter instead saves the pick as the default for new sessions).
   */
  picker?: { effort?: { level: string; isDefault: boolean }; sessionOnly: boolean }
  /**
   * The trust question only: which choice is the yes and which the no, as indexes into `options`, told by their words. `words` is all it says
   * without its choices and its keys, one line for each run of rows (PROTOCOL §11.17: the digest is over exactly that). `place` is what the
   * words since 2.1.353 name: the folder, or the repository by its top.
   */
  trust?: { yes: number; no: number; words: string; place?: { what: "folder" | "repository"; path: string } }
  /** The prompt after a turn to allow what was blocked: see `blocked.ts`. */
  blocked?: BlockedRead
  /** First and last screen rows of the menu. */
  top: number
  bottom: number
  /** Same for every look at the same menu: what it asks and offers (not where the cursor is or what is ticked). */
  identity: string
  /** Everything in the region, the cursor and the ticks too. */
  full: string
}

export interface BoxRead {
  /** Somebody's words in it; absent when empty or holding only a hint. */
  words?: string
  /** The box shows only a hint or a suggestion (dim words). */
  hint: boolean
  /** Shell mode (`!` in place of the prompt). */
  shell: boolean
  top: number
  bottom: number
}

export type SaysNoMenu =
  | { kind: "starting" }
  | { kind: "box"; working: boolean; words?: string; mode?: string; workingWord?: string }
  | { kind: "unreadable" }

export interface Reading {
  /** What the screen says, the menu without its showing id. */
  says: SaysNoMenu | { kind: "menu"; which: MenuWhich }
  box?: BoxRead
  menu?: MenuRead
}

export function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

/** Rows as words: one line for each run of rows without an empty one between, a wrapped row joined with one space, hidden characters made visible. */
export function linesOfRuns(ls: Line[], from: number, to: number): string {
  const runs: string[][] = [[]]
  for (let r = from; r < to; r++) {
    const t = ls[r]?.text.trim() ?? ""
    if (t) runs.at(-1)!.push(t)
    else if (runs.at(-1)!.length > 0) runs.push([])
  }
  return runs.filter((run) => run.length > 0).map((run) => clean(run.join(" ")).text).join("\n")
}

export function regionText(ls: Line[], top: number, bottom: number): string {
  return ls.slice(top, bottom + 1).map((l) => l.text).join("\n")
}

export const UNREADABLE: Reading = { says: { kind: "unreadable" } }
export const STARTING: Reading = { says: { kind: "starting" } }
